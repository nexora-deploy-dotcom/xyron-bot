const { Events, AuditLogEvent, ChannelType } = require('discord.js');
const config = require('../settings');
const db = require('../db');
const { emb, sleep, isOwner } = require('../util');
const logger = require('../logger');

const PR = (G) => (G.protect ??= {});
const hits = new Map();

function plog(guild, text) {
  const id = PR(db.guild(guild.id)).logs;
  const ch = id && guild.channels.cache.get(id);
  if (ch) ch.send({ embeds: [emb(text, '🛡️ نظام الحماية').setTimestamp()] }).catch(logger.catch('protection-log'));
}

async function findExecutor(guild, type, targetId) {
  await sleep(1000);
  const logs = await guild.fetchAuditLogs({ type, limit: 8 }).catch(() => null);
  if (!logs) return null;
  const e = logs.entries.find((x) => x.targetId === targetId && Date.now() - x.createdTimestamp < 20000);
  return e ? e.executor : null;
}

function trusted(guild, user) {
  if (!user) return true;
  return user.id === guild.client.user.id || user.id === guild.ownerId || config.ownerIds.includes(user.id) || config.protectionWhitelist.includes(user.id);
}

function overLimit(guild, key, userId, limit) {
  const k = `${guild.id}:${key}:${userId}`;
  const arr = (hits.get(k) || []).filter((t) => Date.now() - t < 60000);
  arr.push(Date.now());
  hits.set(k, arr);
  return arr.length >= limit;
}

async function punish(guild, user, mode, reason) {
  const m = await guild.members.fetch(user.id).catch(() => null);
  if (!m) return 'العضو غير موجود';
  try {
    if (mode === 'ban') await guild.members.ban(user.id, { reason });
    else if (mode === 'kick') await m.kick(reason);
    else {
      const roles = m.roles.cache.filter((r) => !r.managed && r.id !== guild.id);
      await m.roles.remove(roles, reason);
    }
    return null;
  } catch (e) {
    try { await m.kick(reason); return null; } catch { return e.message; }
  }
}

async function guardEvent(guild, key, type, targetId, label) {
  const cfg = PR(db.guild(guild.id))[key];
  if (!cfg || !cfg.on) return null;
  const exec = await findExecutor(guild, type, targetId);
  if (trusted(guild, exec)) return null;
  const over = overLimit(guild, key, exec.id, cfg.limit || 2);
  let res = '';
  if (over) {
    const err = await punish(guild, exec, cfg.punish || 'strip', `${label} — نظام الحماية`);
    res = err ? `\n⚠️ تعذر معاقبته: ${err}` : `\n⛔ تمت معاقبته (${{ strip: 'سحب الرتب', kick: 'طرد', ban: 'حظر' }[cfg.punish || 'strip']})`;
  }
  plog(guild, `**${label}**\n**المنفذ:** <@${exec.id}> (${exec.id})${res}`);
  return exec;
}

async function restoreChannel(ch) {
  const data = {
    name: ch.name, type: ch.type, parent: ch.parentId || undefined, position: ch.rawPosition,
    permissionOverwrites: ch.permissionOverwrites.cache.map((o) => ({ id: o.id, type: o.type, allow: o.allow, deny: o.deny })),
  };
  if (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement) {
    data.topic = ch.topic || undefined; data.nsfw = ch.nsfw; data.rateLimitPerUser = ch.rateLimitPerUser || 0;
  } else if (ch.type === ChannelType.GuildVoice) {
    data.bitrate = Math.min(ch.bitrate, ch.guild.maximumBitrate); data.userLimit = ch.userLimit;
  }
  return ch.guild.channels.create(data);
}

function init(client) {
  client.on(Events.GuildBanAdd, (ban) => {
    guardEvent(ban.guild, 'anti_ban', AuditLogEvent.MemberBanAdd, ban.user.id, `حظر عضو (${ban.user.username})`).catch((e) => console.error('[anti-ban]', e));
  });
  client.on(Events.GuildMemberAdd, async (member) => {
    if (!member.user.bot) return;
    const cfg = PR(db.guild(member.guild.id)).anti_bots;
    if (!cfg || !cfg.on) return;
    const exec = await findExecutor(member.guild, AuditLogEvent.BotAdd, member.id);
    if (trusted(member.guild, exec)) return;
    await member.kick('نظام الحماية: منع إضافة البوتات').catch(logger.catch('protection'));
    let res = '';
    if (exec) { const err = await punish(member.guild, exec, cfg.punish || 'strip', 'إضافة بوت'); res = err ? `\n⚠️ تعذر معاقبته: ${err}` : '\n⛔ تمت معاقبته'; }
    plog(member.guild, `**إضافة بوت (${member.user.username}) — تم طرده**\n**المنفذ:** ${exec ? `<@${exec.id}>` : 'غير معروف'}${res}`);
  });
  client.on(Events.GuildRoleDelete, async (role) => {
    try {
      const exec = await guardEvent(role.guild, 'anti_roles', AuditLogEvent.RoleDelete, role.id, `حذف رتبة (${role.name})`);
      if (!exec) return;
      const members = [...role.members.values()].slice(0, 100);
      const nr = await role.guild.roles.create({ name: role.name, color: role.color, hoist: role.hoist, permissions: role.permissions, mentionable: role.mentionable, reason: 'استرجاع رتبة محذوفة' });
      await nr.setPosition(role.position).catch(logger.catch('protection'));
      for (const m of members) { await m.roles.add(nr).catch(logger.catch('protection')); await sleep(300); }
      plog(role.guild, `♻️ تم استرجاع الرتبة **${role.name}**`);
    } catch (e) { console.error('[anti-roles]', e); }
  });
  client.on(Events.ChannelDelete, async (ch) => {
    try {
      if (!ch.guild) return;
      const exec = await guardEvent(ch.guild, 'anti_rooms', AuditLogEvent.ChannelDelete, ch.id, `حذف روم (${ch.name})`);
      if (!exec) return;
      await restoreChannel(ch);
      plog(ch.guild, `♻️ تم استرجاع الروم **${ch.name}**`);
    } catch (e) { console.error('[anti-rooms]', e); }
  });
}

const opts = (withLimit) => [
  { name: 'status', type: 'string', description: 'تفعيل أو تعطيل', required: true, choices: [['تفعيل', 'on'], ['تعطيل', 'off']] },
  ...(withLimit ? [{ name: 'limit', type: 'integer', description: 'الحد خلال دقيقة قبل المعاقبة (الافتراضي 2)', min: 1, max: 10 }] : []),
  { name: 'punishment', type: 'string', description: 'العقوبة (الافتراضي سحب الرتب)', choices: [['سحب الرتب', 'strip'], ['طرد', 'kick'], ['حظر', 'ban']] },
];

function applyProtect(ctx, key, withLimit) {
  const cfg = (PR(db.guild(ctx.guild.id))[key] ??= {});
  cfg.on = ctx.args.status === 'on';
  if (ctx.args.limit) cfg.limit = ctx.args.limit;
  if (ctx.args.punishment) cfg.punish = ctx.args.punishment;
  db.save();
  return ctx.reply({ embeds: [emb(`${cfg.on ? '✅ تم تفعيل' : '❌ تم تعطيل'} هذا النظام.${withLimit ? `\nالحد: ${cfg.limit || 2}` : ''}\nالعقوبة: ${{ strip: 'سحب الرتب', kick: 'طرد', ban: 'حظر' }[cfg.punish || 'strip']}\n\n⚠️ يحتاج البوت رتبة أعلى من الرتب المستهدفة وصلاحية View Audit Log فقط لهذا النظام.`)] });
}
const PROTECT_SUBS = [
  ['anti-ban', 'anti_ban', 'الحماية من الباند', true],
  ['anti-bots', 'anti_bots', 'الحماية من إضافة البوتات', false],
  ['anti-delete-roles', 'anti_roles', 'الحماية من حذف الرتب', true],
  ['anti-delete-rooms', 'anti_rooms', 'الحماية من حذف الرومات', true],
];
const commands = [{
  name: 'protection', description: 'نظام الحماية: باند/بوتات/حذف رتب ورومات/حالة/لوج', perm: 'Administrator',
  check: (ctx) => (isOwner(ctx.member) || ctx.member.permissions.has('Administrator') ? null : 'للأدمن فقط.'),
  prefix: PROTECT_SUBS.map(([n]) => n),
  prefixPresets: Object.fromEntries(PROTECT_SUBS.map(([n]) => [n, { sub: n }])),
  subs: [
    ...PROTECT_SUBS.map(([name, , desc, withLimit]) => ({ name, description: `تسطيب ${desc}`, options: opts(withLimit) })),
    { name: 'status', description: 'الاستعلام عن حالة نظام الحماية', options: [] },
    { name: 'logs', description: 'تحديد روم لوج الحماية', options: [{ name: 'channel', type: 'channel', description: 'روم اللوج', required: true, channelTypes: [ChannelType.GuildText] }] },
  ],
  async run(ctx) {
    const found = PROTECT_SUBS.find(([n]) => n === ctx.sub);
    if (found) return applyProtect(ctx, found[1], found[3]);
    if (ctx.sub === 'logs') {
      PR(db.guild(ctx.guild.id)).logs = ctx.args.channel.id;
      db.save();
      return ctx.ok(`تم تحديد ${ctx.args.channel} للوج الحماية.`);
    }
    const pr = PR(db.guild(ctx.guild.id));
    const line = (k, n, lim) => `${pr[k]?.on ? '✅' : '❌'} **${n}**${pr[k]?.on ? ` — ${lim ? `حد ${pr[k].limit || 2} — ` : ''}${{ strip: 'سحب الرتب', kick: 'طرد', ban: 'حظر' }[pr[k].punish || 'strip']}` : ''}`;
    return ctx.reply({ embeds: [emb([line('anti_ban', 'الحماية من الباند', 1), line('anti_bots', 'الحماية من البوتات'), line('anti_roles', 'الحماية من حذف الرتب', 1), line('anti_rooms', 'الحماية من حذف الرومات', 1), `📜 **لوج الحماية:** ${pr.logs ? `<#${pr.logs}>` : '❌ غير محدد'}`].join('\n'), '🛡️ حالة الحماية')] });
  },
}];

module.exports = { commands, init };
