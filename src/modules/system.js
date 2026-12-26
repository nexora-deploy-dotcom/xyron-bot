const { Events, ChannelType, ButtonBuilder, ButtonStyle, MessageFlags, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const { emb, fill, cleanText, parseColor, sleep, confirm, addEmojis, addButtonToMessage } = require('../util');
const config = require('../settings');
const logger = require('../logger');
const { makeWelcomeCard, makeWelcomeCardImage } = require('../welcomeCard');
const identity = require('../identity');
const lines = require('../lines');

const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const locks = new Set();

async function sendWelcome(member, channel, w = {}) {
  const withDivider = lines.hasDividerToken(w.message || '');
  const rawText = fill(w.message || 'أهلاً بك {user} في {server}', member);
  const text = withDivider ? lines.stripDivider(rawText) : rawText;
  const files = [];
  let cardName = null;
  if (w.card !== false) {
    try {
      cardName = 'welcome.png';
      const imgBuf = w.imageData ? Buffer.from(String(w.imageData).split(',').pop(), 'base64') : null;
      const png = imgBuf
        ? await makeWelcomeCardImage({ username: member.user.displayName || member.user.username, server: member.guild.name, count: member.guild.memberCount, imageBuffer: imgBuf, layout: w.imageLayout || {} })
        : makeWelcomeCard({ username: member.user.username, server: member.guild.name, count: member.guild.memberCount });
      files.push(new AttachmentBuilder(png, { name: cardName }));
    } catch (e) { logger.error('welcome-card', e); }
  }
  if (w.embed !== false) {
    const idn = db.guild(member.guild.id).identity || {};
    const e = emb(text, `مرحباً ${member.user.username}`).setThumbnail(member.user.displayAvatarURL({ size: 256 }));
    e.setAuthor({ name: identity.displayName(member.guild.id), iconURL: idn.avatarUrl || undefined });
    if (idn.accentColor) e.setColor(parseInt(idn.accentColor.replace('#', ''), 16));
    if (idn.bio) e.setFooter({ text: idn.bio.slice(0, 200) });
    if (w.image) e.setImage(w.image);
    else if (cardName) e.setImage(`attachment://${cardName}`);
    const sent = await channel.send({ content: `<@${member.id}>`, embeds: [e], files });
    if (withDivider) await lines.sendDivider(channel, member.guild.id);
    return sent;
  }
  const sent = await channel.send({ content: text + (w.image ? `\n${w.image}` : ''), files });
  if (withDivider) await lines.sendDivider(channel, member.guild.id);
  return sent;
}

function init(client) {
  client.on(Events.GuildMemberAdd, async (m) => {
    const G = db.guild(m.guild.id);
    // ترحيب
    const w = G.welcome;
    if (w && w.enabled !== false) {
      if (w.role && !m.user.bot) m.roles.add(w.role).catch(logger.catch('welcome-role'));
      const ch = w.channel && m.guild.channels.cache.get(w.channel);
      if (ch) sendWelcome(m, ch, w).catch(logger.catch('welcome-send'));
    }
    // ناديكو
    const nd = G.nadeko;
    if (nd && nd.rooms?.length && !m.user.bot) {
      for (const id of nd.rooms) {
        const ch = m.guild.channels.cache.get(id);
        if (!ch) continue;
        ch.send({ content: fill(nd.message || '{user}', m) }).then((msg) => setTimeout(() => msg.delete().catch(logger.catch('system')), config.nadekoDeleteAfter || 3000)).catch(logger.catch('system'));
      }
    }
  });

  client.on(Events.GuildMemberRemove, async (m) => {
    const G = db.guild(m.guild.id);
    const gb = G.goodbye;
    if (!gb || gb.enabled === false || !gb.channel) return;
    const ch = m.guild.channels.cache.get(gb.channel);
    if (!ch) return;
    const withDivider = lines.hasDividerToken(gb.message || '');
    const raw = fill(gb.message || 'وداعاً {user} 👋 نورت السيرفر ولو لفترة قصيرة.', m);
    const text = withDivider ? lines.stripDivider(raw) : raw;
    ch.send({ content: text }).catch(logger.catch('goodbye'));
    if (withDivider) lines.sendDivider(ch, m.guild.id).catch(logger.catch('goodbye'));
  });

  client.on(Events.GuildMemberUpdate, (o, n) => {
    if (o.partial) return;
    if (!o.premiumSince && n.premiumSince) {
      const b = db.guild(n.guild.id).boost;
      const ch = b && b.channel && n.guild.channels.cache.get(b.channel);
      if (ch) ch.send({ content: fill(b.message || 'شكراً {user} على البوست! 💎', n) }).catch(logger.catch('system'));
    }
  });

  client.on(Events.MessageCreate, async (m) => {
    if (m.author.bot || !m.guild) return;
    // كلمة «خط» لوحدها = إرسال الخط الفاصل
    const bareLine = m.content.trim().replace(/^[{]|[}]$/g, '');
    if (bareLine === 'خط' || bareLine === 'الخط') {
      lines.sendDivider(m.channel, m.guild.id).catch(logger.catch('divider'));
      return;
    }
    const am = db.guild(m.guild.id).autoMessage?.[m.channelId];
    if (!am || locks.has(m.channelId)) return;
    locks.add(m.channelId);
    try {
      await sleep(1500);
      if (am.last) { const old = await m.channel.messages.fetch(am.last).catch(() => null); if (old) await old.delete().catch(logger.catch('system')); }
      const sent = await m.channel.send({ content: cleanText(am.text) });
      am.last = sent.id;
      db.save();
    } catch (e) { logger.warn('system', e.message); } finally { locks.delete(m.channelId); }
  });
}

async function onComponent(i) {
  const id = i.customId.split(':')[2];
  const info = db.guild(i.guild.id).info?.[id];
  if (!info) return i.reply({ content: 'لا توجد معلومات لهذا الزر.', flags: MessageFlags.Ephemeral });
  return i.reply({ content: cleanText(info.text), flags: MessageFlags.Ephemeral });
}

const msgOpt = { name: 'message', type: 'string', description: 'الرسالة (استخدم {user} {server} {count} و \\n لسطر جديد)', required: true };

const commands = [
  {
    name: 'add-emoji', description: 'اضافة ايموجي او اكثر للسيرفر', perm: 'ManageGuildExpressions', prefix: ['copy-emoji'],
    options: [
      { name: 'emojis', type: 'string', description: 'إيموجيات مخصصة للنسخ (واحد أو أكثر)', rest: true },
      { name: 'image', type: 'attachment', description: 'أو صورة لإنشاء إيموجي منها' },
      { name: 'name', type: 'string', description: 'اسم الإيموجي (للصورة)', maxLength: 32 },
    ],
    async run(ctx) {
      const { emojis, image, name } = ctx.args;
      if (!emojis && !image) return ctx.err('حط إيموجي مخصص أو ارفع صورة.');
      await ctx.defer();
      const res = [];
      if (emojis) res.push(...(await addEmojis(ctx.guild, emojis, `by ${ctx.user.username}`)));
      if (image) {
        const nm = (name || image.name.split('.')[0]).replace(/[^\w]/g, '_').slice(0, 32).padEnd(2, '_');
        try { res.push({ ok: true, e: await ctx.guild.emojis.create({ attachment: image.url, name: nm }) }); } catch (e) { res.push({ ok: false, name: nm, err: e.message }); }
      }
      if (!res.length) return ctx.err('ما لقيت إيموجي مخصص بالنص (لازم يكون بصيغة <:name:id>).');
      const ok = res.filter((r) => r.ok), bad = res.filter((r) => !r.ok);
      return ctx.reply({ embeds: [emb(`${ok.length ? `✅ تمت إضافة: ${ok.map((r) => r.e.toString()).join(' ')}` : ''}${bad.length ? `\n❌ فشل: ${bad.map((r) => `${r.name} (${r.err})`).join('، ')}` : ''}`)] });
    },
  },
  {
    name: 'add-sticker', description: 'اضافة ستكر للسيرفر', perm: 'ManageGuildExpressions',
    options: [
      { name: 'name', type: 'string', description: 'اسم الستكر', required: true, maxLength: 30 },
      { name: 'image', type: 'attachment', description: 'صورة الستكر (PNG/APNG/GIF حتى 512KB)', required: true },
      { name: 'tags', type: 'string', description: 'إيموجي أو كلمة مرتبطة بالستكر', maxLength: 200 },
      { name: 'description', type: 'string', description: 'وصف الستكر', maxLength: 100 },
    ],
    async run(ctx) {
      await ctx.defer();
      try {
        const s = await ctx.guild.stickers.create({ file: ctx.args.image.url, name: ctx.args.name.padEnd(2, '_'), tags: ctx.args.tags || ctx.args.name, description: ctx.args.description || undefined });
        return ctx.reply({ embeds: [emb(`✅ تمت إضافة الستكر **${s.name}**`)] });
      } catch (e) { return ctx.err('تعذر إضافة الستكر: ' + e.message); }
    },
  },
  {
    name: 'add-info-button', description: 'إضافة زر برسالة محددة', perm: 'Administrator',
    options: [
      { name: 'message-id', type: 'string', description: 'آيدي رسالة من البوت', required: true },
      { name: 'label', type: 'string', description: 'اسم الزر', required: true },
      { name: 'text', type: 'string', description: 'النص اللي يظهر عند الضغط على الزر', required: true, maxLength: 1900 },
      { name: 'channel', type: 'channel', description: 'روم الرسالة (الافتراضي الحالي)', channelTypes: textTypes },
      { name: 'emoji', type: 'string', description: 'إيموجي الزر' },
    ],
    async run(ctx) {
      const a = ctx.args;
      const ch = a.channel || ctx.channel;
      const msg = await ch.messages.fetch(a['message-id']).catch(() => null);
      if (!msg) return ctx.err('ما لقيت الرسالة.');
      if (msg.author.id !== ctx.client.user.id) return ctx.err('لازم تكون رسالة من البوت (مثلاً من /embed).');
      const id = Date.now().toString(36);
      const G = db.guild(ctx.guild.id);
      try {
        const b = new ButtonBuilder().setCustomId(`sys:info:${id}`).setLabel(a.label.slice(0, 80)).setStyle(ButtonStyle.Primary);
        if (a.emoji) b.setEmoji(a.emoji);
        await addButtonToMessage(msg, b);
      } catch (e) { return ctx.err(e.message); }
      (G.info ??= {})[id] = { text: a.text };
      db.save();
      return ctx.ok('تمت إضافة الزر.');
    },
  },
  {
    name: 'create-room', description: 'إنشاء روم جديد و إرسال رسالة بداخله', perm: 'ManageChannels',
    options: [
      { name: 'name', type: 'string', description: 'اسم الروم', required: true, maxLength: 100 },
      { name: 'type', type: 'string', description: 'النوع (الافتراضي كتابي)', choices: [['كتابي', 'text'], ['صوتي', 'voice']] },
      { name: 'category', type: 'channel', description: 'الكاتجوري', channelTypes: [ChannelType.GuildCategory] },
      { name: 'message', type: 'string', description: 'رسالة تنرسل داخل الروم', maxLength: 2000 },
    ],
    async run(ctx) {
      const a = ctx.args;
      const ch = await ctx.guild.channels.create({ name: a.name, type: a.type === 'voice' ? ChannelType.GuildVoice : ChannelType.GuildText, parent: a.category?.id });
      if (a.message && ch.isTextBased()) await ch.send({ content: cleanText(a.message) }).catch(logger.catch('system'));
      return ctx.ok(`تم إنشاء ${ch}`);
    },
  },
  {
    name: 'delete-category-rooms', description: 'حذف عدة رومات من كاتجوري محدد', perm: 'Administrator',
    options: [
      { name: 'category', type: 'channel', description: 'الكاتجوري', required: true, channelTypes: [ChannelType.GuildCategory] },
      { name: 'starts-with', type: 'string', description: 'حذف الرومات اللي يبدأ اسمها بهذا النص فقط' },
      { name: 'count', type: 'integer', description: 'أقصى عدد للحذف', min: 1, max: 500 },
    ],
    async run(ctx) {
      let list = [...ctx.guild.channels.cache.filter((c) => c.parentId === ctx.args.category.id).values()];
      if (ctx.args['starts-with']) list = list.filter((c) => c.name.toLowerCase().startsWith(ctx.args['starts-with'].toLowerCase()));
      if (ctx.args.count) list = list.slice(0, ctx.args.count);
      if (!list.length) return ctx.err('ما لقيت رومات مطابقة.');
      if (!(await confirm(ctx, `راح يتم حذف ${list.length} روم من ${ctx.args.category.name}. متأكد؟`))) return;
      let n = 0;
      for (const c of list) if (await c.delete('delete-category-rooms').then(() => true).catch(() => false)) n++;
      return ctx.ok(`تم حذف ${n} روم.`);
    },
  },
  {
    name: 'embed', description: 'قول كلام في ايمبد', perm: 'ManageMessages',
    options: [
      { name: 'text', type: 'string', description: 'النص (\\n لسطر جديد)', required: true, maxLength: 4000 },
      { name: 'title', type: 'string', description: 'العنوان', maxLength: 256 },
      { name: 'color', type: 'string', description: 'اللون hex مثل #ff0000' },
      { name: 'image', type: 'string', description: 'رابط صورة' },
      { name: 'channel', type: 'channel', description: 'الروم (الافتراضي الحالي)', channelTypes: textTypes },
    ],
    async run(ctx) {
      const a = ctx.args;
      const e = emb(cleanText(a.text), a.title).setColor(parseColor(a.color));
      if (a.image && /^https?:\/\//i.test(a.image)) e.setImage(a.image);
      try { await (a.channel || ctx.channel).send({ embeds: [e] }); } catch (err) { return ctx.err('تعذر الإرسال: ' + err.message); }
      return ctx.ok('تم الإرسال.');
    },
  },
  {
    name: 'send', description: 'إرسال رسالة لشخص ما', perm: 'ManageMessages',
    options: [
      { name: 'member', type: 'user', description: 'الشخص', required: true },
      { name: 'text', type: 'string', description: 'الرسالة', required: true, maxLength: 2000 },
    ],
    async run(ctx) {
      try {
        await ctx.args.member.send({ embeds: [emb(cleanText(ctx.args.text), `📩 رسالة من ${ctx.guild.name}`)] });
        return ctx.ok(`تم إرسال الرسالة إلى <@${ctx.args.member.id}>`);
      } catch { return ctx.err('ما قدرت أرسل له (خاصه مقفل).'); }
    },
  },
  {
    name: 'set-auto-message', description: 'تحديد روم تُرسل فيه رسالة ثابتة عند كتابة أي عضو', perm: 'Administrator',
    options: [
      { name: 'channel', type: 'channel', description: 'الروم', required: true, channelTypes: textTypes },
      { name: 'message', type: 'string', description: 'الرسالة (\\n لسطر جديد)', required: true, maxLength: 2000 },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      (G.autoMessage ??= {})[ctx.args.channel.id] = { text: ctx.args.message, last: null };
      db.save();
      return ctx.ok(`تم تفعيل الرسالة التلقائية في ${ctx.args.channel}`);
    },
  },
  {
    name: 'disable-auto-message', description: 'إيقاف الرسالة التلقائية في روم محدد', perm: 'Administrator',
    options: [{ name: 'channel', type: 'channel', description: 'الروم', required: true, channelTypes: textTypes }],
    async run(ctx) {
      const am = db.guild(ctx.guild.id).autoMessage;
      if (!am || !am[ctx.args.channel.id]) return ctx.err('ما فيه رسالة تلقائية في هذا الروم.');
      delete am[ctx.args.channel.id];
      db.save();
      return ctx.ok('تم إيقاف الرسالة التلقائية.');
    },
  },
  {
    name: 'set-boost-thanks', description: 'تحديد روم ورسالة الشكر عند بوست السيرفر', perm: 'Administrator',
    options: [
      { name: 'channel', type: 'channel', description: 'الروم', required: true, channelTypes: textTypes },
      msgOpt,
    ],
    async run(ctx) {
      db.guild(ctx.guild.id).boost = { channel: ctx.args.channel.id, message: ctx.args.message };
      db.save();
      return ctx.ok(`تم ضبط شكر البوست في ${ctx.args.channel}`);
    },
  },
  {
    name: 'setup-welcome', description: 'إعدادات الترحيب', perm: 'Administrator',
    options: [
      { name: 'channel', type: 'channel', description: 'روم الترحيب (بدونه = تعطيل الترحيب)', channelTypes: textTypes },
      { name: 'message', type: 'string', description: 'الرسالة (استخدم {user} {server} {count})', maxLength: 1500 },
      { name: 'embed', type: 'boolean', description: 'إرسال الترحيب كإمبد؟' },
      { name: 'image', type: 'string', description: 'رابط صورة الترحيب' },
      { name: 'role', type: 'role', description: 'رتبة تنعطى للعضو عند الدخول' },
      { name: 'card', type: 'boolean', description: 'بطاقة ترحيب PNG مولدة؟ (الافتراضي نعم)' },
      { name: 'enabled', type: 'boolean', description: 'تشغيل/إيقاف الترحيب' },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const a = ctx.args;
      if (!a.channel && !a.role && a.enabled === undefined) { delete G.welcome; db.save(); return ctx.ok('تم تعطيل الترحيب.'); }
      G.welcome = { enabled: a.enabled ?? G.welcome?.enabled ?? true, channel: a.channel?.id || G.welcome?.channel, message: a.message || G.welcome?.message, embed: a.embed ?? G.welcome?.embed ?? true, image: a.image || G.welcome?.image, role: a.role?.id || G.welcome?.role, card: a.card ?? G.welcome?.card ?? true };
      db.save();
      return ctx.ok('تم حفظ إعدادات الترحيب.');
    },
  },
  {
    name: 'nadeko', description: 'ناديكو: إضافة/إزالة روم وضبط رسالة الدخول', perm: 'Administrator',
    prefix: ['add-nadeko-room', 'remove-nadeko-room', 'set-message'],
    prefixPresets: { 'add-nadeko-room': { sub: 'add-room' }, 'remove-nadeko-room': { sub: 'remove-room' }, 'set-message': { sub: 'message' } },
    subs: [
      { name: 'add-room', description: 'اضافة روم يتم تفعيل الخاصية فيها', options: [{ name: 'channel', type: 'channel', description: 'الروم', required: true, channelTypes: textTypes }] },
      { name: 'remove-room', description: 'ازالة روم مفعل الخاصية فيها', options: [{ name: 'channel', type: 'channel', description: 'الروم', required: true, channelTypes: textTypes }] },
      { name: 'message', description: 'تحديد الرسالة عند الدخول (ناديكو)', options: [msgOpt] },
    ],
    async run(ctx) {
      const nd = (db.guild(ctx.guild.id).nadeko ??= { rooms: [], message: '{user}' });
      if (ctx.sub === 'add-room') {
        if (nd.rooms.includes(ctx.args.channel.id)) return ctx.err('الروم مضاف من قبل.');
        nd.rooms.push(ctx.args.channel.id); db.save();
        return ctx.ok(`تم تفعيل ناديكو في ${ctx.args.channel} (منشن العضو الجديد ثم حذف الرسالة).`);
      }
      if (ctx.sub === 'remove-room') {
        const n = nd.rooms.indexOf(ctx.args.channel.id);
        if (n < 0) return ctx.err('الروم غير مفعل.');
        nd.rooms.splice(n, 1); db.save();
        return ctx.ok('تمت إزالة الروم.');
      }
      nd.message = ctx.args.message; db.save();
      return ctx.ok('تم حفظ رسالة ناديكو.');
    },
  },
  {
    name: 'ترحيب', description: 'الترحيب: تجربة الرسالة والبطاقة أو ضبط الإعدادات', perm: 'Administrator',
    prefix: ['ترحيب', 'ترحيب-تجربة', 'ترحيب-ضبط'],
    prefixPresets: { 'ترحيب-تجربة': { sub: 'تجربة' }, 'ترحيب-ضبط': { sub: 'ضبط' } },
    subs: [
      { name: 'تجربة', description: 'إرسال رسالة ترحيب تجريبية لك في الروم الحالي أو روم الترحيب', options: [
        { name: 'channel', type: 'channel', description: 'روم التجربة (الافتراضي روم الترحيب أو الحالي)', channelTypes: textTypes },
      ] },
      { name: 'ضبط', description: 'ضبط روم ورسالة وبطاقة الترحيب', options: [
        { name: 'channel', type: 'channel', description: 'روم الترحيب', channelTypes: textTypes },
        { name: 'message', type: 'string', description: 'الرسالة ({user} {server} {count})', rest: true, maxLength: 1500 },
        { name: 'embed', type: 'boolean', description: 'إمبد؟' },
        { name: 'card', type: 'boolean', description: 'بطاقة PNG مولدة؟' },
        { name: 'image', type: 'string', description: 'رابط صورة بدل البطاقة' },
        { name: 'role', type: 'role', description: 'رتبة عند الدخول' },
        { name: 'enabled', type: 'boolean', description: 'تشغيل/إيقاف الترحيب' },
      ] },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const w = G.welcome || { message: 'أهلاً بك {user} في {server}، أنت العضو رقم {count}', embed: true, card: true };
      if (ctx.sub === 'تجربة') {
        const ch = ctx.args.channel || (w.channel && ctx.guild.channels.cache.get(w.channel)) || ctx.channel;
        await sendWelcome(ctx.member, ch, w);
        return ctx.ok(`تم إرسال تجربة الترحيب في ${ch}`);
      }
      const a = ctx.args;
      G.welcome = {
        enabled: a.enabled ?? w.enabled ?? true,
        channel: a.channel?.id || w.channel,
        message: a.message || w.message,
        embed: a.embed ?? w.embed ?? true,
        card: a.card ?? w.card ?? true,
        image: a.image || w.image,
        role: a.role?.id || w.role,
      };
      db.save();
      return ctx.ok(`تم ضبط الترحيب${G.welcome.channel ? ` في <#${G.welcome.channel}>` : ''}. جرّبه بـ \`$ترحيب تجربة\`.`);
    },
  },
];

module.exports = { ns: 'sys', commands, init, onComponent, sendWelcome };
