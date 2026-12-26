const { ChannelType } = require('discord.js');
const { emb, ts, fmt, parseAmount, calcTax, addEmojis, sleep } = require('../util');
const logger = require('../logger');

const chOpt = {
  name: 'channel', type: 'channel', description: 'الروم (الافتراضي: الروم الحالي)',
  channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice],
};

function taxEmbed(n) {
  const t = calcTax(n);
  return emb(null, '🧾 حساب الضريبة').addFields(
    { name: 'المبلغ', value: `\`${fmt(t.amount)}\``, inline: true },
    { name: 'الضريبة', value: `\`${fmt(t.tax)}\``, inline: true },
    { name: 'المبلغ مع الضريبة', value: `\`${fmt(t.total)}\``, inline: true },
  );
}

async function roomAction(ctx, action, channel) {
  const ch = channel || ctx.channel;
  const map = {
    lock: [{ SendMessages: false }, '🔒 تم قفل الروم'],
    unlock: [{ SendMessages: null }, '🔓 تم فتح الروم'],
    hide: [{ ViewChannel: false }, '🙈 تم إخفاء الروم'],
    unhide: [{ ViewChannel: null }, '👁️ تم إظهار الروم'],
  };
  const [perm, msg] = map[action];
  await ch.permissionOverwrites.edit(ctx.guild.roles.everyone, perm, { reason: `${action} by ${ctx.user.username}` });
  return ctx.reply({ embeds: [emb(`${msg} ${ch}`)] });
}

async function avatarCmd(ctx) {
  const u = ctx.args.user || ctx.user;
  const png = u.displayAvatarURL({ extension: 'png', size: 1024 });
  const webp = u.displayAvatarURL({ extension: 'webp', size: 1024 });
  return ctx.reply({ embeds: [emb(`[PNG](${png}) • [WEBP](${webp})`, `🖼️ صورة ${u.username}`).setImage(u.displayAvatarURL({ size: 1024 }))] });
}

async function userCmd(ctx) {
  const u = ctx.args.user || ctx.user;
  const m = await ctx.guild.members.fetch(u.id).catch(() => null);
  const e = emb(null, u.username).setThumbnail(u.displayAvatarURL({ size: 256 })).addFields(
    { name: '🆔 الآيدي', value: u.id, inline: true },
    { name: '🤖 بوت؟', value: u.bot ? 'نعم' : 'لا', inline: true },
    { name: '📅 إنشاء الحساب', value: ts(u.createdTimestamp, 'D'), inline: true },
  );
  if (m) {
    const roles = m.roles.cache.filter((r) => r.id !== ctx.guild.id).sort((x, y) => y.position - x.position).first(15);
    e.addFields(
      { name: '📥 دخول السيرفر', value: m.joinedTimestamp ? ts(m.joinedTimestamp, 'D') : '—', inline: true },
      { name: '🎭 الرتب', value: roles.length ? roles.join(' ') : 'لا يوجد' },
    );
  }
  return ctx.reply({ embeds: [e] });
}

const commands = [
  {
    name: 'say', description: 'يرسل البوت كلامك ويحذف رسالتك', perm: 'ManageMessages', prefix: ['say'],
    options: [
      { name: 'text', type: 'string', description: 'الكلام', rest: true },
      { name: 'image', type: 'attachment', description: 'صورة مرفقة (اختياري)' },
    ],
    async run(ctx) {
      const { text, image } = ctx.args;
      if (!text && !image) return ctx.err('اكتب الكلام اللي تبي البوت يقوله.');
      if (ctx.message) ctx.message.delete().catch(logger.catch('general'));
      const canEveryone = ctx.member.permissions.has('MentionEveryone');
      await ctx.channel.send({
        content: text || undefined,
        files: image ? [image.url] : [],
        allowedMentions: { parse: canEveryone ? ['users', 'roles', 'everyone'] : ['users', 'roles'] },
      });
      if (ctx.isSlash) await ctx.ok('تم الإرسال.');
    },
  },
  {
    name: 'clear', description: 'مسح عدد من الرسائل، ويمكن تحديد عضو لمسح رسائله فقط', perm: 'ManageMessages', prefix: ['clear', 'مسح'], cooldown: 5,
    options: [
      { name: 'count', type: 'integer', description: 'العدد (1-500)', min: 1, max: 500 },
      { name: 'member', type: 'user', description: 'مسح رسائل هذا العضو فقط' },
    ],
    async run(ctx) {
      const n = ctx.args.count || 99;
      const member = ctx.args.member;
      if (ctx.message) await ctx.message.delete().catch(logger.catch('clear-command-message'));
      let deleted = 0;
      if (!member) {
        let left = n;
        while (left > 0) {
          const del = await ctx.channel.bulkDelete(Math.min(100, left), true);
          deleted += del.size;
          if (!del.size) break;
          left -= del.size;
        }
      } else {
        let before;
        for (let batch = 0; batch < 10 && deleted < n; batch++) {
          const msgs = await ctx.channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
          if (!msgs.size) break;
          before = msgs.last().id;
          const mine = msgs.filter((m) => m.author.id === member.id && Date.now() - m.createdTimestamp < 14 * 864e5).first(n - deleted);
          if (mine.length) {
            const del = await ctx.channel.bulkDelete(mine, true);
            deleted += del.size;
          }
          if (msgs.size < 100) break;
        }
      }
      const text = `🧹 تم حذف ${deleted} رسالة${member ? ` من <@${member.id}>` : ''}.`;
      if (ctx.isSlash) return ctx.ok(text);
      const m = await ctx.channel.send({ embeds: [emb(text)] });
      setTimeout(() => m.delete().catch(logger.catch('clear-notice')), 3000);
    },
  },
  {
    name: 'tax', description: 'يحسب ضريبة مبلغ (يقبل k و m مثل 5k)', prefix: ['tax'],
    options: [{ name: 'amount', type: 'string', description: 'المبلغ مثل 5k أو 1m أو 25000', required: true }],
    async run(ctx) {
      const n = parseAmount(ctx.args.amount);
      if (!n) return ctx.err('المبلغ غير صحيح. مثال: 5k أو 1.5m أو 25000');
      return ctx.reply({ embeds: [taxEmbed(n)] });
    },
  },
  {
    name: 'come', description: 'يرسل للعضو خاص يستدعيه للروم الحالي', perm: 'ManageMessages', prefix: ['come'],
    options: [{ name: 'member', type: 'user', description: 'العضو', required: true }],
    async run(ctx) {
      const m = await ctx.getMember('member');
      if (!m) return ctx.err('العضو غير موجود في السيرفر.');
      try {
        await m.send({ embeds: [emb(`📢 تم استدعاؤك بواسطة ${ctx.user} في ${ctx.channel}\n${ctx.channel.url}`, ctx.guild.name)] });
        return ctx.ok(`تم إرسال الاستدعاء إلى ${m}`);
      } catch {
        await ctx.channel.send(`${m} تم استدعاؤك هنا بواسطة ${ctx.user}`);
        return ctx.ok('خاص العضو مقفل، تم منشنه في الروم.');
      }
    },
  },
  {
    name: 'room', description: 'قفل / فتح / إخفاء / إظهار روم', perm: 'ManageChannels',
    subs: ['lock', 'unlock', 'hide', 'unhide'].map((n) => ({
      name: n,
      description: { lock: 'قفل الروم عن الجميع', unlock: 'فتح الروم', hide: 'إخفاء الروم عن الجميع', unhide: 'إظهار الروم' }[n],
      options: [chOpt],
    })),
    run(ctx) { return roomAction(ctx, ctx.sub, ctx.args.channel); },
  },
  ...['lock', 'unlock', 'hide', 'unhide'].map((a) => ({
    name: a, slash: false, description: a, perm: 'ManageChannels', prefix: [a], run: (ctx) => roomAction(ctx, a),
  })),
  {
    name: 'server', description: 'معلومات السيرفر', prefix: ['server'],
    async run(ctx) {
      const g = ctx.guild;
      const owner = await g.fetchOwner().catch(() => null);
      const e = emb(null, g.name).setThumbnail(g.iconURL({ size: 256 })).addFields(
        { name: '🆔 الآيدي', value: g.id, inline: true },
        { name: '👑 المالك', value: owner ? `${owner}` : g.ownerId, inline: true },
        { name: '📅 تاريخ الإنشاء', value: ts(g.createdTimestamp, 'D'), inline: true },
        { name: '👥 الأعضاء', value: fmt(g.memberCount), inline: true },
        { name: '💬 الرومات', value: fmt(g.channels.cache.size), inline: true },
        { name: '🎭 الرتب', value: fmt(g.roles.cache.size), inline: true },
        { name: '💎 البوستات', value: `${g.premiumSubscriptionCount || 0} (لفل ${g.premiumTier})`, inline: true },
      );
      return ctx.reply({ embeds: [e] });
    },
  },
  {
    name: 'ping', description: 'سرعة استجابة البوت', prefix: ['ping'],
    async run(ctx) {
      const created = ctx.interaction ? ctx.interaction.createdTimestamp : ctx.message.createdTimestamp;
      return ctx.reply({ embeds: [emb(`🏓 الاستجابة: \`${Math.max(0, Date.now() - created)}ms\`\n📡 الويب سوكيت: \`${Math.round(ctx.client.ws.ping)}ms\``)] });
    },
  },
  {
    name: 'user', description: 'معلومات حساب أو صورته', perm: undefined,
    subs: [
      { name: 'info', description: 'معلومات حسابك أو حساب عضو', options: [{ name: 'user', type: 'user', description: 'العضو (اختياري)' }] },
      { name: 'avatar', description: 'صورة حسابك أو حساب عضو', options: [{ name: 'user', type: 'user', description: 'العضو (اختياري)' }] },
    ],
    run(ctx) { return ctx.sub === 'avatar' ? avatarCmd(ctx) : userCmd(ctx); },
  },
  { name: 'avatar', slash: false, description: 'avatar', prefix: ['avatar'], options: [{ name: 'user', type: 'user', description: 'العضو' }], run: avatarCmd },
  { name: 'userinfo', slash: false, description: 'user', prefix: ['user'], options: [{ name: 'user', type: 'user', description: 'العضو' }], run: userCmd },
  {
    name: 'roles', description: 'رتب السيرفر وعدد أعضاء كل رتبة', perm: 'ManageRoles', prefix: ['roles'],
    async run(ctx) {
      const list = ctx.guild.roles.cache.filter((r) => r.id !== ctx.guild.id).sort((a, b) => b.position - a.position)
        .map((r) => `${r} — **${r.members.size}**`);
      let text = '';
      for (const l of list) { if (text.length + l.length > 3900) { text += '\n…'; break; } text += l + '\n'; }
      return ctx.reply({ embeds: [emb(text || 'لا توجد رتب', `🎭 رتب السيرفر (${list.length})`)] });
    },
  },
  {
    name: 'list', description: 'عرض البوتات أو الإداريين في السيرفر', perm: 'Administrator',
    prefix: ['bots', 'adminlist'], prefixChar: '-',
    prefixPresets: { bots: { type: 'bots' }, adminlist: { type: 'admins' } },
    options: [{
      name: 'type', type: 'string', description: 'نوع القائمة', required: true,
      choices: [['البوتات', 'bots'], ['الإداريين (Administrator)', 'admins']],
    }],
    async run(ctx) {
      const members = ctx.guild.members.cache;
      const isBots = ctx.args.type === 'bots';
      const list = (isBots ? members.filter((m) => m.user.bot) : members.filter((m) => !m.user.bot && m.permissions.has('Administrator')))
        .map((m) => `${m} \`${m.id}\``);
      let text = '';
      for (const l of list) { if (text.length + l.length > 3900) { text += '\n…'; break; } text += l + '\n'; }
      return ctx.reply({ embeds: [emb(text || 'لا يوجد', `${isBots ? '🤖 البوتات' : '🛡️ الإداريين'} (${list.length})`)] });
    },
  },
];
// ملاحظة: $copy-emoji موجود كاسم بديل للأمر /add-emoji في system.js

module.exports = { commands, taxEmbed, roomAction, sleep, addEmojis };
