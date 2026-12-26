const { Events, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const db = require('../db');
const lines = require('../lines');
const { emb, parseAmount, cleanText } = require('../util');
const { taxEmbed } = require('./general');
const { calcTax, fmt } = require('../util');
const logger = require('../logger');
const greetings = require('../greetings');
const { fill } = require('../util');

const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const lineOpts = [
  { name: 'url', type: 'string', description: 'رابط صورة الخط' },
  { name: 'image', type: 'attachment', description: 'أو ارفع صورة الخط' },
];
const lineCmd = (name, key) => ({
  name, description: 'تحديد الخط', perm: 'Administrator', options: lineOpts,
  async run(ctx) {
    await ctx.defer(true);
    try { await lines.setLine(ctx.guild.id, key, { url: ctx.args.url, attachment: ctx.args.image }); } catch (e) { return ctx.err(e.message); }
    return ctx.ok('تم حفظ الخط.');
  },
});
const chOpt = { name: 'channel', type: 'channel', description: 'الروم', required: true, channelTypes: textTypes };

const sgRow = (up, down) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('ch:sg:up').setLabel(String(up)).setEmoji('👍').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('ch:sg:down').setLabel(String(down)).setEmoji('👎').setStyle(ButtonStyle.Danger),
);

async function onMessage(m) {
  if (m.author.bot || !m.guild) return;
  const G = db.guild(m.guild.id);

  // ضريبة تلقائية
  if (G.tax?.room === m.channelId) {
    const n = parseAmount(m.content);
    if (n) {
      const t = calcTax(n);
      if (G.tax.mode === 'message') await m.reply({ content: `💰 المبلغ مع الضريبة: **${fmt(t.total)}** (الضريبة ${fmt(t.tax)})`, allowedMentions: { repliedUser: false } }).catch(logger.catch('channels'));
      else await m.reply({ embeds: [taxEmbed(n)], allowedMentions: { repliedUser: false } }).catch(logger.catch('channels'));
      await lines.sendLine(m.channel, 'tax');
    }
  }

  // خط تلقائي
  if (G.autoline?.channels?.includes(m.channelId)) await lines.sendLine(m.channel, 'autoline', G.autoline.mode || 'image');

  // اقتراحات
  if (G.sugg?.room === m.channelId && (m.content || m.attachments.size)) {
    const e = emb(m.content || null, '💡 اقتراح جديد').setAuthor({ name: m.author.username, iconURL: m.author.displayAvatarURL() }).setTimestamp();
    const img = m.attachments.find((a) => a.contentType?.startsWith('image/'));
    if (img) e.setImage(img.url);
    await m.delete().catch(logger.catch('channels'));
    const payload = { embeds: [e] };
    if ((G.sugg.mode || 'buttons') === 'buttons') payload.components = [sgRow(0, 0)];
    const sent = await m.channel.send(payload).catch(() => null);
    if (sent) {
      if (payload.components) { (G.suggVotes ??= {})[sent.id] = { up: [], down: [] }; db.save(); }
      else { await sent.react('👍').catch(logger.catch('channels')); await sent.react('👎').catch(logger.catch('channels')); }
      await lines.sendLine(m.channel, 'suggestions');
    }
  }

  // رد تلقائي مخصص أولاً، ثم تحيات Xyron Bot الافتراضية.
  let replied = false;
  if (G.keywords?.length && m.content && !/^[$\-\/!]/.test(m.content.trim())) {
    const c = greetings.normalize(m.content);
    const hit = G.keywords.find((k) => {
      const key = greetings.normalize(k.k);
      return key && (k.exact ? c === key : ` ${c} `.includes(` ${key} `) || c.startsWith(`${key} `));
    });
    if (hit && greetings.shouldReply(m.guild.id, m.channelId, m.author.id, `keyword:${greetings.normalize(hit.k)}`, G)) {
      const member = m.member || { id: m.author.id, user: m.author, guild: m.guild, channelId: m.channelId };
      const text = fill(cleanText(hit.r), member).replace(/\{channel\}/gi, `<#${m.channelId}>`);
      await m.reply({ content: text.slice(0, 1900), allowedMentions: { parse: ['users'], repliedUser: false } }).catch(logger.catch('channels-keyword'));
      replied = true;
    }
  }
  if (!replied && m.content) {
    const hit = greetings.matchGreeting(m.content, G);
    if (hit && greetings.shouldReply(m.guild.id, m.channelId, m.author.id, hit.rule.id, G)) {
      const member = m.member || { id: m.author.id, user: m.author, guild: m.guild, channelId: m.channelId };
      member.channelId = m.channelId;
      await m.reply({ content: greetings.renderReply(hit.rule, member, G), allowedMentions: { parse: ['users'], repliedUser: false } }).catch(logger.catch('channels-greeting'));
    }
  }

  // رياكشن تلقائي
  const ar = G.autoReact?.[m.channelId];
  if (ar) for (const em of ar) await m.react(em).catch(logger.catch('channels'));
}

async function onComponent(i) {
  const dir = i.customId.split(':')[2];
  const G = db.guild(i.guild.id);
  const v = G.suggVotes?.[i.message.id];
  if (!v) return i.reply({ content: 'هذا الاقتراح غير مسجل.', flags: MessageFlags.Ephemeral });
  const other = dir === 'up' ? 'down' : 'up';
  v[other] = v[other].filter((x) => x !== i.user.id);
  const n = v[dir].indexOf(i.user.id);
  if (n >= 0) v[dir].splice(n, 1); else v[dir].push(i.user.id);
  db.save();
  return i.update({ components: [sgRow(v.up.length, v.down.length)] });
}

const commands = [
  {
    name: 'set-tax-room', description: 'تحديد روم الضريبة التلقائية', perm: 'Administrator', options: [chOpt],
    async run(ctx) { (db.guild(ctx.guild.id).tax ??= {}).room = ctx.args.channel.id; db.save(); return ctx.ok(`تم تحديد ${ctx.args.channel} لروم الضريبة التلقائية.`); },
  },
  lineCmd('set-tax-line', 'tax'),
  {
    name: 'tax-mode', description: 'اختيار بين استخدام امبد أو رسالة عادية', perm: 'Administrator',
    options: [{ name: 'mode', type: 'string', description: 'الوضع', required: true, choices: [['امبد', 'embed'], ['رسالة عادية', 'message']] }],
    async run(ctx) { (db.guild(ctx.guild.id).tax ??= {}).mode = ctx.args.mode; db.save(); return ctx.ok('تم حفظ الوضع.'); },
  },
  {
    name: 'add-autoline-channel', description: 'اضافة روم خط تلقائي', perm: 'Administrator', options: [chOpt],
    async run(ctx) {
      const al = (db.guild(ctx.guild.id).autoline ??= { channels: [], mode: 'image' });
      if (al.channels.includes(ctx.args.channel.id)) return ctx.err('الروم مضاف من قبل.');
      al.channels.push(ctx.args.channel.id); db.save();
      return ctx.ok(`تمت إضافة ${ctx.args.channel}`);
    },
  },
  {
    name: 'remove-autoline-channel', description: 'ازالة روم خط تلقائي', perm: 'Administrator', options: [chOpt],
    async run(ctx) {
      const al = db.guild(ctx.guild.id).autoline;
      const n = al ? al.channels.indexOf(ctx.args.channel.id) : -1;
      if (n < 0) return ctx.err('الروم غير مضاف.');
      al.channels.splice(n, 1); db.save();
      return ctx.ok('تمت إزالة الروم.');
    },
  },
  {
    name: 'line-mode', description: 'اختر بين إرسال صورة أو رابط', perm: 'Administrator',
    options: [{ name: 'mode', type: 'string', description: 'الوضع', required: true, choices: [['صورة', 'image'], ['رابط', 'link']] }],
    async run(ctx) { (db.guild(ctx.guild.id).autoline ??= { channels: [], mode: 'image' }).mode = ctx.args.mode; db.save(); return ctx.ok('تم حفظ الوضع.'); },
  },
  lineCmd('set-autoline-line', 'autoline'),
  {
    name: 'set-suggestions-room', description: 'تحديد روم الاقتراحات', perm: 'Administrator', options: [chOpt],
    async run(ctx) { (db.guild(ctx.guild.id).sugg ??= {}).room = ctx.args.channel.id; db.save(); return ctx.ok(`تم تحديد ${ctx.args.channel} لروم الاقتراحات.`); },
  },
  lineCmd('set-suggestions-line', 'suggestions'),
  {
    name: 'suggestion-mode', description: 'أزرار أو رياكشنات', perm: 'Administrator',
    options: [{ name: 'mode', type: 'string', description: 'الوضع', required: true, choices: [['أزرار', 'buttons'], ['رياكشنات', 'reactions']] }],
    async run(ctx) { (db.guild(ctx.guild.id).sugg ??= {}).mode = ctx.args.mode; db.save(); return ctx.ok('تم حفظ الوضع.'); },
  },
  {
    name: 'keyword-reply', description: 'نظام الردود التلقائية على الكلمات', perm: 'ManageGuild',
    subs: [
      {
        name: 'add', description: 'إضافة كلمة ورد تلقائي',
        options: [
          { name: 'keyword', type: 'string', description: 'الكلمة', required: true, maxLength: 100 },
          { name: 'reply', type: 'string', description: 'الرد (\\n لسطر جديد)', required: true, maxLength: 1500 },
          { name: 'exact', type: 'boolean', description: 'تطابق كامل للرسالة؟ (الافتراضي: إذا احتوت الكلمة)' },
        ],
      },
      { name: 'remove', description: 'حذف رد تلقائي', options: [{ name: 'keyword', type: 'string', description: 'الكلمة', required: true, autocomplete: true }] },
      { name: 'list', description: 'عرض الردود التلقائية', options: [] },
      { name: 'settings', description: 'إعداد تحيات وردود Xyron Bot التلقائية', options: [
        { name: 'enabled', type: 'boolean', description: 'تفعيل الرد على التحيات' },
        { name: 'cooldown', type: 'integer', description: 'ثواني تهدئة لكل عضو', min: 0, max: 3600 },
        { name: 'channel-cooldown', type: 'integer', description: 'ثواني تهدئة لكل روم', min: 0, max: 3600 },
        { name: 'mention', type: 'boolean', description: 'منشن العضو في الرد' },
      ] },
      { name: 'greetings', description: 'عرض تحيات افتراضية أو تعطيل/تفعيل واحدة', options: [
        { name: 'toggle', type: 'string', description: 'معرف تحية لتبديلها مثل back أو salam', autocomplete: true },
      ] },
    ],
    async autocomplete(i, n, v) {
      if (n === 'toggle') return greetings.DEFAULT_RULES.filter((r) => r.id.includes(v.toLowerCase()) || r.triggers.join(' ').includes(v)).map((r) => ({ name: `${r.id} — ${r.triggers[0]}`.slice(0, 100), value: r.id }));
      return (db.guild(i.guild.id).keywords || []).filter((k) => k.k.includes(v.toLowerCase())).map((k) => ({ name: k.k.slice(0, 100), value: k.k.slice(0, 100) }));
    },
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const list = (G.keywords ??= []);
      if (ctx.sub === 'add') {
        const k = ctx.args.keyword.trim().toLowerCase();
        const old = list.findIndex((x) => x.k === k);
        const item = { k, r: ctx.args.reply, exact: !!ctx.args.exact };
        if (old >= 0) list[old] = item; else list.push(item);
        db.save();
        return ctx.ok(`تم حفظ الرد على **${k}**`);
      }
      if (ctx.sub === 'remove') {
        const n = list.findIndex((x) => x.k === ctx.args.keyword.trim().toLowerCase());
        if (n < 0) return ctx.err('ما لقيت الكلمة.');
        list.splice(n, 1); db.save();
        return ctx.ok('تم حذف الرد.');
      }
      if (ctx.sub === 'settings') {
        const c = greetings.cfg(G);
        if (ctx.args.enabled !== undefined) c.enabled = ctx.args.enabled;
        if (ctx.args.cooldown !== undefined) c.cooldownSec = ctx.args.cooldown;
        if (ctx.args['channel-cooldown'] !== undefined) c.channelCooldownSec = ctx.args['channel-cooldown'];
        if (ctx.args.mention !== undefined) c.mention = ctx.args.mention;
        db.save();
        return ctx.reply({ embeds: [emb(`**تحيات Xyron Bot:** ${c.enabled ? '✅ مفعلة' : '❌ معطلة'}\n**تهدئة العضو:** ${c.cooldownSec} ثانية\n**تهدئة الروم:** ${c.channelCooldownSec} ثانية\n**المنشن:** ${c.mention ? 'نعم' : 'لا'}\n\nأمثلة: السلام عليكم ← وعليكم السلام ورحمة الله وبركاته، باك ← ولكم باك نورت، صباح الخير ← صباح النور.`, '👋 الردود التلقائية')], ephemeral: true });
      }
      if (ctx.sub === 'greetings') {
        const c = greetings.cfg(G);
        if (ctx.args.toggle) {
          const id = ctx.args.toggle.trim().toLowerCase();
          if (!greetings.DEFAULT_RULES.some((r) => r.id === id)) return ctx.err('معرف تحية غير معروف. استخدم الإكمال التلقائي.');
          const at = c.disabled.indexOf(id);
          if (at >= 0) c.disabled.splice(at, 1); else c.disabled.push(id);
          db.save();
          return ctx.ok(`${at >= 0 ? '✅ تم تفعيل' : '⏸️ تم تعطيل'} تحية \`${id}\`.`);
        }
        const rows = greetings.DEFAULT_RULES.map((r) => `${c.disabled.includes(r.id) ? '⏸️' : '✅'} \`${r.id}\` ${r.triggers.slice(0, 3).join(' / ')} ← ${r.replies[0]}`);
        return ctx.reply({ embeds: [emb(rows.join('\n').slice(0, 3900), '👋 تحيات Xyron Bot الافتراضية')], ephemeral: true });
      }
      const c = greetings.cfg(G);
      const customRows = list.map((x, n) => `**${n + 1}.** \`${x.k}\` ${x.exact ? '(مطابق)' : ''} ← ${x.r.slice(0, 60)}`);
      return ctx.reply({ embeds: [emb(`**التحيات الافتراضية:** ${c.enabled ? '✅ مفعلة' : '❌ معطلة'} — تهدئة ${c.cooldownSec}ث للعضو / ${c.channelCooldownSec}ث للروم\nالسلام عليكم، باك، صباح الخير، مساء الخير، هاي، أهلا، شكرا، باي وغيرها.\n\n**ردود مخصصة:**\n${customRows.join('\n') || 'لا توجد ردود مخصصة.'}`.slice(0, 3900), '💬 الردود التلقائية')], ephemeral: true });
    },
  },
  {
    name: 'auto-reaction', description: 'نظام الرياكشن التلقائي', perm: 'ManageGuild',
    subs: [
      { name: 'add', description: 'اضافة رياكشن تلقائي في روم (تقدر تحط اكثر من ايموجي)', options: [chOpt, { name: 'emojis', type: 'string', description: 'الإيموجيات مفصولة بمسافة', required: true }] },
      { name: 'remove', description: 'حذف رياكشن تلقائي من روم', options: [chOpt] },
      { name: 'list', description: 'عرض الرومات اللي فيها رياكشن تلقائي', options: [] },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const ar = (G.autoReact ??= {});
      if (ctx.sub === 'add') {
        const list = ctx.args.emojis.split(/\s+/).filter(Boolean).slice(0, 10);
        if (!list.length) return ctx.err('حط إيموجي واحد على الأقل.');
        ar[ctx.args.channel.id] = list; db.save();
        return ctx.ok(`تم ضبط الرياكشن في ${ctx.args.channel}: ${list.join(' ')}`);
      }
      if (ctx.sub === 'remove') {
        if (!ar[ctx.args.channel.id]) return ctx.err('هذا الروم ما فيه رياكشن تلقائي.');
        delete ar[ctx.args.channel.id]; db.save();
        return ctx.ok('تم الحذف.');
      }
      const rows = Object.entries(ar).map(([id, l]) => `<#${id}> ← ${l.join(' ')}`);
      return ctx.reply({ embeds: [emb(rows.join('\n') || 'لا توجد رومات.', '😍 الرياكشن التلقائي')], ephemeral: true });
    },
  },

  {
    name: 'قفل', description: 'قفل الروم: منع @everyone من الكتابة', perm: 'ManageChannels',
    prefix: ['قفل'], barePrefix: ['قفل', 'ق'], bareAlone: true, bareMaxLength: 60, bareMaxWords: 6,
    options: [{ name: 'channel', type: 'channel', description: 'الروم (افتراضي: الحالي)', required: false, channelTypes: textTypes }],
    async run(ctx) {
      const ch = ctx.args.channel || ctx.channel;
      try {
        await ch.permissionOverwrites.edit(ctx.guild.roles.everyone, { SendMessages: false }, { reason: `قفل بواسطة ${ctx.user.tag || ctx.user.username}` });
        return ctx.ok(`🔒 تم قفل <#${ch.id}>.`);
      } catch (e) { return ctx.err(`تعذر القفل: ${e.message}`); }
    },
  },
  {
    name: 'فتح', description: 'فتح الروم: السماح لـ@everyone بالكتابة', perm: 'ManageChannels',
    prefix: ['فتح'], barePrefix: ['فتح', 'ف'], bareAlone: true, bareMaxLength: 60, bareMaxWords: 6,
    options: [{ name: 'channel', type: 'channel', description: 'الروم (افتراضي: الحالي)', required: false, channelTypes: textTypes }],
    async run(ctx) {
      const ch = ctx.args.channel || ctx.channel;
      try {
        await ch.permissionOverwrites.edit(ctx.guild.roles.everyone, { SendMessages: null }, { reason: `فتح بواسطة ${ctx.user.tag || ctx.user.username}` });
        return ctx.ok(`🔓 تم فتح <#${ch.id}>.`);
      } catch (e) { return ctx.err(`تعذر الفتح: ${e.message}`); }
    },
  },

];

function init(client) { client.on(Events.MessageCreate, (m) => onMessage(m).catch((e) => console.error('[channels]', e))); }

module.exports = { ns: 'ch', commands, init, onComponent, onMessage };
