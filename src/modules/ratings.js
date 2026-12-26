const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags, Events, ChannelType,
} = require('discord.js');
const db = require('../db');
const { emb, confirm, ts, hasSupportRole } = require('../util');
const lines = require('../lines');
const logger = require('../logger');

const F = (G) => (G.feedback ??= { mode: 'embed' });

async function postRating(guild, r) {
  const G = db.guild(guild.id);
  const ch = F(G).channelId && guild.channels.cache.get(F(G).channelId);
  if (!ch) return;
  const e = emb(null, '⭐ تقييم جديد').addFields(
    { name: 'الإداري', value: r.admin ? `<@${r.admin}>` : '—', inline: true },
    { name: 'المقيّم', value: `<@${r.user}>`, inline: true },
    { name: 'التقييم', value: '⭐'.repeat(r.stars) + '☆'.repeat(5 - r.stars), inline: true },
    { name: 'التعليق', value: r.comment || 'بدون تعليق' },
  ).setTimestamp();
  await ch.send({ embeds: [e] }).catch(logger.catch('ratings'));
  await lines.sendLine(ch, 'feedback');
}

async function submitRating(guild, r) {
  const G = db.guild(guild.id);
  (G.ratings ??= []).push({ ...r, at: Date.now() });
  db.save();
  await postRating(guild, r);
}

async function askRating(channel, t) {
  const row = new ActionRowBuilder().addComponents(
    [1, 2, 3, 4, 5].map((n) => new ButtonBuilder().setCustomId(`rt:go:${n}`).setLabel('⭐'.repeat(n)).setStyle(ButtonStyle.Secondary)),
  );
  await channel.send({
    content: `<@${t.owner}>`,
    embeds: [emb('كيف كانت خدمة الدعم؟ اضغط على عدد النجوم لتقييم الإداري.', '⭐ قيّم الخدمة')],
    components: [row],
  }).catch(logger.catch('ratings'));
}

async function onComponent(i) {
  const [, action, n] = i.customId.split(':');
  const G = db.guild(i.guild.id);
  const t = G.tickets?.open?.[i.channelId];
  if (action === 'go') {
    if (!t || t.owner !== i.user.id) return i.reply({ content: 'فقط صاحب التذكرة يقدر يقيّم.', flags: MessageFlags.Ephemeral });
    if (t.rated) return i.reply({ content: 'تم التقييم من قبل، شكراً لك.', flags: MessageFlags.Ephemeral });
    const modal = new ModalBuilder().setCustomId(`rt:m:${n}`).setTitle('تعليقك (اختياري)').addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('comment').setLabel('اكتب تعليقك').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500),
      ),
    );
    return i.showModal(modal);
  }
  if (action === 'm') {
    if (!t || t.owner !== i.user.id || t.rated) return i.reply({ content: 'ما تقدر تقيّم هذي التذكرة.', flags: MessageFlags.Ephemeral });
    t.rated = true;
    db.save();
    const stars = Math.min(5, Math.max(1, parseInt(n, 10) || 5));
    await submitRating(i.guild, { admin: t.claimedBy || null, user: i.user.id, stars, comment: i.fields.getTextInputValue('comment') || '', source: 'ticket' });
    const done = emb(`شكراً لتقييمك! ${'⭐'.repeat(stars)}`);
    return i.isFromMessage() ? i.update({ content: '', embeds: [done], components: [] }) : i.reply({ embeds: [done], flags: MessageFlags.Ephemeral });
  }
}

async function onMessage(m) {
  if (m.author.bot || !m.guild) return;
  const G = db.guild(m.guild.id);
  const f = G.feedback;
  if (!f || f.channelId !== m.channelId) return;
  if (f.mode === 'reaction') {
    await m.react(f.emoji || '❤️').catch(logger.catch('ratings'));
    return lines.sendLine(m.channel, 'feedback');
  }
  const e = emb(m.content || null, '💬 رأي جديد').setAuthor({ name: m.author.username, iconURL: m.author.displayAvatarURL() }).setTimestamp();
  const img = m.attachments.find((a) => a.contentType?.startsWith('image/'));
  if (img) e.setImage(img.url);
  if (!m.content && !img) return;
  await m.delete().catch(logger.catch('ratings'));
  await m.channel.send({ embeds: [e] }).catch(logger.catch('ratings'));
  await lines.sendLine(m.channel, 'feedback');
}

const lineOpts = [
  { name: 'url', type: 'string', description: 'رابط صورة الخط' },
  { name: 'image', type: 'attachment', description: 'أو ارفع صورة الخط' },
];

const commands = [
  {
    name: 'setup-rating', description: 'تسطيب اعدادات التقييم', perm: 'Administrator',
    options: [
      { name: 'channel', type: 'channel', description: 'روم التقييمات والآراء', required: true, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
      { name: 'emoji', type: 'string', description: 'إيموجي الرياكشن (للوضع reaction)' },
    ],
    async run(ctx) {
      const f = F(db.guild(ctx.guild.id));
      f.channelId = ctx.args.channel.id;
      if (ctx.args.emoji) f.emoji = ctx.args.emoji;
      db.save();
      return ctx.ok(`تم تحديد ${ctx.args.channel} لروم التقييمات والآراء.`);
    },
  },
  {
    name: 'feedback-mode', description: 'امبد أو رياكشن فقط', perm: 'Administrator',
    options: [{ name: 'mode', type: 'string', description: 'الوضع', required: true, choices: [['امبد', 'embed'], ['رياكشن فقط', 'reaction']] }],
    async run(ctx) {
      F(db.guild(ctx.guild.id)).mode = ctx.args.mode;
      db.save();
      return ctx.ok(`وضع الآراء: ${ctx.args.mode === 'embed' ? 'امبد' : 'رياكشن فقط'}`);
    },
  },
  {
    name: 'set-feedback-line', description: 'تحديد الخط', perm: 'Administrator', options: lineOpts,
    async run(ctx) {
      await ctx.defer(true);
      await lines.setLine(ctx.guild.id, 'feedback', { url: ctx.args.url, attachment: ctx.args.image });
      return ctx.ok('تم حفظ الخط.');
    },
  },
  {
    name: 'عدد-تقييمات', description: 'عرض إحصائيات تقييمات الإداريين', perm: 'ManageGuild',
    async run(ctx) {
      const list = db.guild(ctx.guild.id).ratings || [];
      const by = {};
      for (const r of list) { if (!r.admin) continue; (by[r.admin] ??= []).push(r.stars); }
      const rows = Object.entries(by)
        .map(([id, a]) => ({ id, n: a.length, avg: a.reduce((x, y) => x + y, 0) / a.length }))
        .sort((x, y) => y.n - x.n).slice(0, 25)
        .map((r, i) => `**${i + 1}.** <@${r.id}> — ${r.n} تقييم — متوسط **${r.avg.toFixed(2)}** ⭐`);
      return ctx.reply({ embeds: [emb(rows.join('\n') || 'لا توجد تقييمات بعد.', `📊 تقييمات الإداريين (إجمالي ${list.length})`)] });
    },
  },
  {
    name: 'حذف-تقييمات', description: 'حذف جميع سجلات تقييمات التذاكر', perm: 'Administrator',
    async run(ctx) {
      if (!(await confirm(ctx, 'متأكد تبي تحذف كل سجلات التقييمات؟'))) return;
      const G = db.guild(ctx.guild.id);
      const n = (G.ratings || []).length;
      G.ratings = [];
      db.save();
      return ctx.ok(`تم حذف ${n} تقييم.`);
    },
  },
  {
    name: 'تقييم', description: 'تقييم إداري (لمن عنده رتبة الدعم)', prefix: ['تقييم'],
    options: [
      { name: 'admin', type: 'user', description: 'الإداري', required: true },
      { name: 'stars', type: 'integer', description: 'التقييم من 1 إلى 5', required: true, min: 1, max: 5 },
      { name: 'comment', type: 'string', description: 'تعليق', rest: true },
    ],
    check(ctx) { return hasSupportRole(ctx.member) ? null : 'هذا الأمر لأصحاب رتبة الدعم فقط.'; },
    async run(ctx) {
      const u = ctx.args.admin;
      if (u.id === ctx.user.id) return ctx.err('ما تقدر تقيّم نفسك.');
      await submitRating(ctx.guild, { admin: u.id, user: ctx.user.id, stars: ctx.args.stars, comment: ctx.args.comment || '', source: 'staff' });
      return ctx.reply({ embeds: [emb(`✅ تم تقييم <@${u.id}> بـ ${'⭐'.repeat(ctx.args.stars)}`)] });
    },
  },
];

function init(client) { client.on(Events.MessageCreate, (m) => onMessage(m).catch((e) => console.error('[feedback]', e))); }

module.exports = { ns: 'rt', commands, onComponent, init, askRating, ts };
