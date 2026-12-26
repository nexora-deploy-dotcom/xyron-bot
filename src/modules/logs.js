const { Events, EmbedBuilder, AuditLogEvent: A } = require('discord.js');
const db = require('../db');
const { emb } = require('../util');
const audit = require('../audit');
const logger = require('../logger');

const TYPES = [['الرسائل', 'messages'], ['الأعضاء', 'members'], ['الرتب', 'roles'], ['الرومات', 'channels'], ['الصوت', 'voice'], ['العقوبات', 'moderation']];

function sendLog(guild, type, embed) {
  const id = db.guild(guild.id).logs?.[type];
  if (!id) return;
  const ch = guild.channels.cache.get(id);
  if (ch) ch.send({ embeds: [embed.setTimestamp()] }).catch(logger.catch('send-log'));
}
const L = (title, desc, color = 0x5865f2) => new EmbedBuilder().setTitle(title).setDescription(String(desc).slice(0, 4000)).setColor(color);
const enabled = (guild, type) => !!db.guild(guild.id).logs?.[type];

function init(client) {
  client.on(Events.MessageDelete, async (m) => {
    if (!m.guild || m.author?.bot || !enabled(m.guild, 'messages')) return;
    const files = m.attachments?.size ? `\n📎 ${[...m.attachments.values()].map((a) => a.url).join('\n')}` : '';
    let by = 'غير معروف (غالباً الكاتب نفسه)';
    if (m.author) {
      const e = await audit.find(m.guild, A.MessageDelete, m.author.id, { within: 8000, filter: (x) => x.extra?.channel?.id === m.channelId });
      if (e && e.executor) by = audit.actor(m.guild, e);
    }
    sendLog(m.guild, 'messages', L('🗑️ حذف رسالة', `**الكاتب:** ${m.author ? `${m.author} (${m.author.id})` : 'غير معروف'}\n**حذفها:** ${by}\n**الروم:** <#${m.channelId}>\n**المحتوى:** ${m.content || '—'}${files}`, 0xe74c3c));
  });
  client.on(Events.MessageBulkDelete, async (msgs, ch) => {
    if (!ch.guild || !enabled(ch.guild, 'messages')) return;
    const e = await audit.find(ch.guild, A.MessageBulkDelete, ch.id, { within: 10000 });
    sendLog(ch.guild, 'messages', L('🧹 حذف جماعي', `تم حذف **${msgs.size}** رسالة في ${ch}\n**المنفذ:** ${audit.actor(ch.guild, e)}`, 0xe67e22));
  });
  client.on(Events.MessageUpdate, (o, n) => {
    if (!n.guild || n.author?.bot || o.content === n.content || o.partial) return;
    sendLog(n.guild, 'messages', L('✏️ تعديل رسالة', `**الكاتب:** ${n.author}\n**الروم:** ${n.channel}\n[الرسالة](${n.url})\n**قبل:** ${o.content || '—'}\n**بعد:** ${n.content || '—'}`, 0xf1c40f));
  });
  client.on(Events.GuildMemberAdd, (m) => sendLog(m.guild, 'members', L('📥 دخول عضو', `${m} (${m.id})\nإنشاء الحساب: <t:${Math.floor(m.user.createdTimestamp / 1000)}:R>${m.user.bot ? '\n🤖 بوت' : ''}`, 0x2ecc71)));
  client.on(Events.GuildMemberRemove, async (m) => {
    if (!enabled(m.guild, 'members') && !enabled(m.guild, 'moderation')) return;
    const e = await audit.find(m.guild, A.MemberKick, m.id, { within: 10000 });
    if (e) sendLog(m.guild, 'moderation', L('👢 طرد عضو', `**العضو:** ${m.user?.username || m.id} (${m.id})\n**المنفذ:** ${audit.actor(m.guild, e)}`, 0xe67e22));
    else sendLog(m.guild, 'members', L('📤 خروج عضو', `${m.user?.username || m.id} (${m.id})`, 0xe74c3c));
  });
  client.on(Events.GuildMemberUpdate, async (o, n) => {
    if (o.partial) return;
    const g = n.guild;
    const added = n.roles.cache.filter((r) => !o.roles.cache.has(r.id));
    const removed = o.roles.cache.filter((r) => !n.roles.cache.has(r.id));
    if ((added.size || removed.size) && enabled(g, 'roles')) {
      const e = await audit.find(g, A.MemberRoleUpdate, n.id, { within: 10000 });
      sendLog(g, 'roles', L(added.size && removed.size ? '🔁 تغيير رتب' : added.size ? '➕ إعطاء رتبة' : '➖ سحب رتبة',
        `**العضو:** ${n} (${n.user.username})\n**المنفذ:** ${audit.actor(g, e)}${added.size ? `\n**➕ أُعطي:** ${added.map((r) => r).join(' ')}` : ''}${removed.size ? `\n**➖ سُحب منه:** ${removed.map((r) => r).join(' ')}` : ''}`,
        added.size && !removed.size ? 0x2ecc71 : removed.size && !added.size ? 0xe74c3c : 0xf1c40f));
    }
    if (o.nickname !== n.nickname && enabled(g, 'members')) {
      const e = await audit.find(g, A.MemberUpdate, n.id, { within: 10000, filter: (x) => x.changes?.some((c) => c.key === 'nick') });
      sendLog(g, 'members', L('✏️ تغيير اسم مستعار', `**العضو:** ${n}\n**المنفذ:** ${audit.actor(g, e)}\n**قبل:** ${o.nickname || '—'}\n**بعد:** ${n.nickname || '—'}`));
    }
    if (o.communicationDisabledUntilTimestamp !== n.communicationDisabledUntilTimestamp && enabled(g, 'moderation')) {
      const e = await audit.find(g, A.MemberUpdate, n.id, { within: 10000, filter: (x) => x.changes?.some((c) => c.key === 'communication_disabled_until') });
      const until = n.communicationDisabledUntilTimestamp;
      sendLog(g, 'moderation', L(until && until > Date.now() ? '⏳ تايم أوت' : '🔊 فك تايم أوت', `**العضو:** ${n}\n**المنفذ:** ${audit.actor(g, e)}${until && until > Date.now() ? `\n**ينتهي:** <t:${Math.floor(until / 1000)}:R>` : ''}`, 0xe67e22));
    }
  });
  client.on(Events.GuildBanAdd, async (b) => {
    if (!enabled(b.guild, 'moderation')) return;
    const e = await audit.find(b.guild, A.MemberBanAdd, b.user.id, { within: 10000 });
    sendLog(b.guild, 'moderation', L('🔨 حظر', `**العضو:** ${b.user.username} (${b.user.id})\n**المنفذ:** ${audit.actor(b.guild, e)}${!e?.reason && b.reason ? `\n**السبب:** ${b.reason}` : ''}`, 0xe74c3c));
  });
  client.on(Events.GuildBanRemove, async (b) => {
    if (!enabled(b.guild, 'moderation')) return;
    const e = await audit.find(b.guild, A.MemberBanRemove, b.user.id, { within: 10000 });
    sendLog(b.guild, 'moderation', L('✅ فك حظر', `**العضو:** ${b.user.username} (${b.user.id})\n**المنفذ:** ${audit.actor(b.guild, e)}`, 0x2ecc71));
  });
  client.on(Events.GuildRoleCreate, async (r) => {
    if (!enabled(r.guild, 'roles')) return;
    const e = await audit.find(r.guild, A.RoleCreate, r.id);
    sendLog(r.guild, 'roles', L('🆕 إنشاء رتبة', `${r} (${r.name})\n**المنفذ:** ${audit.actor(r.guild, e)}`, 0x2ecc71));
  });
  client.on(Events.GuildRoleDelete, async (r) => {
    if (!enabled(r.guild, 'roles')) return;
    const e = await audit.find(r.guild, A.RoleDelete, r.id);
    sendLog(r.guild, 'roles', L('🗑️ حذف رتبة', `${r.name} (${r.id})\n**المنفذ:** ${audit.actor(r.guild, e)}`, 0xe74c3c));
  });
  client.on(Events.ChannelCreate, async (c) => {
    if (!c.guild || !enabled(c.guild, 'channels')) return;
    const e = await audit.find(c.guild, A.ChannelCreate, c.id);
    sendLog(c.guild, 'channels', L('🆕 إنشاء روم', `${c} (${c.name})\n**المنفذ:** ${audit.actor(c.guild, e)}`, 0x2ecc71));
  });
  client.on(Events.ChannelDelete, async (c) => {
    if (!c.guild || !enabled(c.guild, 'channels')) return;
    const e = await audit.find(c.guild, A.ChannelDelete, c.id);
    sendLog(c.guild, 'channels', L('🗑️ حذف روم', `${c.name} (${c.id})\n**المنفذ:** ${audit.actor(c.guild, e)}`, 0xe74c3c));
  });
  client.on(Events.VoiceStateUpdate, (o, n) => {
    const m = n.member || o.member;
    if (!m || m.user.bot) return;
    if (!o.channelId && n.channelId) sendLog(n.guild, 'voice', L('🔊 دخول صوتي', `${m} دخل <#${n.channelId}>`, 0x2ecc71));
    else if (o.channelId && !n.channelId) sendLog(n.guild, 'voice', L('🔇 خروج صوتي', `${m} خرج من <#${o.channelId}>`, 0xe74c3c));
    else if (o.channelId !== n.channelId) sendLog(n.guild, 'voice', L('🔁 تنقل صوتي', `${m}\nمن <#${o.channelId}> إلى <#${n.channelId}>`));
  });
}

const commands = [{
  name: 'logs', description: 'نظام اللوج: إعداد / معلومات', perm: 'Administrator',
  prefix: ['setup-logs', 'logs-info'],
  prefixPresets: { 'setup-logs': { sub: 'setup' }, 'logs-info': { sub: 'info' } },
  subs: [
    { name: 'setup', description: 'تسطيب نظام اللوج', options: [
      { name: 'type', type: 'string', description: 'نوع اللوج', required: true, choices: [...TYPES, ['الكل', 'all']] },
      { name: 'channel', type: 'channel', description: 'روم اللوج (بدون روم = تعطيل)', channelTypes: [0] },
    ] },
    { name: 'info', description: 'معلومات نظام اللوج في السيرفر', options: [] },
  ],
  async run(ctx) {
    const G = db.guild(ctx.guild.id);
    const logs = (G.logs ??= {});
    if (ctx.sub === 'setup') {
      const keys = ctx.args.type === 'all' ? TYPES.map((t) => t[1]) : [ctx.args.type];
      for (const k of keys) { if (ctx.args.channel) logs[k] = ctx.args.channel.id; else delete logs[k]; }
      db.save();
      return ctx.ok(ctx.args.channel ? `تم تحديد ${ctx.args.channel} للوج (${keys.length} نوع).` : 'تم تعطيل اللوج المحدد.');
    }
    const me = ctx.guild.members.me;
    return ctx.reply({ embeds: [emb(TYPES.map(([n, k]) => `**${n}:** ${logs[k] ? `<#${logs[k]}>` : '❌ غير مفعل'}`).join('\n') + `\n\n🔎 إظهار المنفذ يحتاج صلاحية **View Audit Log**: ${me.permissions.has('ViewAuditLog') ? '✅ موجودة' : '❌ ناقصة'}`, '📜 نظام اللوج')] });
  },
}];

module.exports = { commands, init, sendLog, TYPES };
