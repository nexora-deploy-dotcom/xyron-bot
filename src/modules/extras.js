const fs = require('fs');
const path = require('path');
const { Events, ChannelType, AttachmentBuilder } = require('discord.js');
const db = require('../db');
const { emb, fmt, parseDuration, fmtDuration, confirm, isStaff, fill, cleanText, withDashboard } = require('../util');
const xp = require('../xp');
const stats = require('../stats');
const identity = require('../identity');
const bank = require('./bank');
const logger = require('../logger');
const settings = require('../settings');
const { makeLevelCard, hexToRgb } = require('../welcomeCard');
const { makeIdCard, idData, resolveTheme, THEME_LIST } = require('../idCard');
const { makeFontArt, resolveStyle, STYLE_LIST, resolveWeight, WEIGHT_LIST, cleanFontText } = require('../fontArt');

const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const adminOnly = (ctx) => (ctx.member.permissions.has('Administrator') || ctx.member.permissions.has('ManageGuild') ? null : 'هذا الأمر للإدارة (Manage Server) فقط.');

// ---------------- XP / مستويات ----------------
function levelEmbed(guild, user, rec) {
  const p = xp.progress(rec.xp || 0);
  const barLen = 16;
  const filled = Math.round((p.percent / 100) * barLen);
  const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled);
  return emb(
    `**المستوى:** ${p.level}\n**XP:** ${fmt(p.xp)} (${fmt(p.intoLevel)}/${fmt(p.needed)} للمستوى التالي)\n\`${bar}\` ${p.percent}%\n` +
    `💬 رسائل محسوبة: ${fmt(rec.messages || 0)}\n🔊 صوت: ${fmt(rec.voiceMinutes || 0)} دقيقة — ⭐ XP الصوت: ${fmt(rec.sources?.voice || 0)}\n🎮 مشاركات ألعاب: ${fmt(rec.gamePlays || 0)} — 🏆 فوز ألعاب: ${fmt(rec.gameWins || 0)}\n` +
    `⭐ XP الألعاب: ${fmt((rec.sources?.['game-participation'] || 0) + (rec.sources?.['game-win'] || 0) + (rec.sources?.['speed-round-win'] || 0) + (rec.sources?.['quiz-round-win'] || 0) + (rec.sources?.['tournament-win'] || 0))}\n💰 الرصيد: ${bank.money(guild.id, bank.bal(guild.id, user.id))}`,
    `⭐ مستوى ${user.username}`,
  ).setThumbnail(user.displayAvatarURL({ size: 128 }));
}

// ---------------- Automod ----------------
function automodCfg(G) {
  return (G.automod ??= {
    enabled: false, links: true, spam: true, mentions: true,
    maxMentions: 5, spamCount: 6, spamWindowSec: 8, duplicateCount: 3,
    action: 'delete', timeoutMinutes: 10, strikesForTimeout: 3,
    logChannel: null, whitelistRoles: [], whitelistChannels: [], allowedDomains: [],
  });
}
const msgWindows = new Map();
const strikes = new Map();
function isWhitelisted(m, cfg) {
  if (cfg.whitelistChannels.includes(m.channelId)) return true;
  return m.member && m.member.roles.cache.some((r) => cfg.whitelistRoles.includes(r.id));
}
async function automodCheck(m) {
  if (m.author.bot || !m.guild || !m.member) return false;
  const G = db.guild(m.guild.id);
  const cfg = automodCfg(G);
  if (!cfg.enabled || isStaff(m.member) || isWhitelisted(m, cfg)) return false;
  const content = m.content || '';
  let reason = null;
  if (cfg.mentions) {
    const count = m.mentions.users.size + m.mentions.roles.size + (m.mentions.everyone ? 10 : 0);
    if (count > cfg.maxMentions) reason = `منشن جماعي (${count})`;
  }
  if (!reason && cfg.links) {
    const urls = content.match(/https?:\/\/[^\s]+|(?:discord\.gg|discord\.com\/invite)\/[^\s]+/gi) || [];
    const bad = urls.find((u) => {
      try {
        const host = new URL(u.startsWith('http') ? u : `https://${u}`).hostname.replace(/^www\./, '');
        return !cfg.allowedDomains.some((d) => host === d || host.endsWith(`.${d}`));
      } catch { return true; }
    });
    if (bad) reason = 'رابط غير مسموح';
  }
  const now = Date.now();
  const key = `${m.guild.id}:${m.author.id}`;
  const win = (msgWindows.get(key) || []).filter((x) => now - x.at < cfg.spamWindowSec * 1000);
  win.push({ at: now, text: content.trim().toLowerCase() });
  msgWindows.set(key, win);
  if (!reason && cfg.spam && win.length > cfg.spamCount) reason = `سبام (${win.length} رسائل بسرعة)`;
  if (!reason && cfg.spam && content.trim()) {
    const dup = win.filter((x) => x.text === content.trim().toLowerCase()).length;
    if (dup >= cfg.duplicateCount) reason = 'تكرار نفس الرسالة';
  }
  if (!reason) return false;
  await m.delete().catch(logger.catch('automod-delete'));
  const sKey = key;
  const count = (strikes.get(sKey)?.count || 0) + 1;
  strikes.set(sKey, { count, at: now });
  let actionText = 'حذف الرسالة';
  if ((cfg.action === 'timeout' || count >= cfg.strikesForTimeout) && m.member.moderatable) {
    await m.member.timeout(cfg.timeoutMinutes * 60000, `Automod: ${reason}`).catch(logger.catch('automod-timeout'));
    actionText = `حذف + تايم أوت ${cfg.timeoutMinutes} دقيقة`;
    strikes.delete(sKey);
  }
  const warn = await m.channel.send({ content: `⚠️ <@${m.author.id}> تم حذف رسالتك: ${reason}.`, allowedMentions: { parse: ['users'] } }).catch(logger.catch('automod-warn'));
  if (warn) setTimeout(() => warn.delete().catch(logger.catch('automod-warn-delete')), 5000);
  const logCh = cfg.logChannel && m.guild.channels.cache.get(cfg.logChannel);
  if (logCh) logCh.send({ embeds: [emb(`**العضو:** ${m.author}\n**الروم:** ${m.channel}\n**السبب:** ${reason}\n**الإجراء:** ${actionText}\n**المحتوى:** ${content.slice(0, 500)}`, '🛡️ Automod')] }).catch(logger.catch('automod-log'));
  return true;
}

// ---------------- تذكيرات وفعاليات ----------------
function scheduleStore(G) { return (G.schedule ??= []); }
async function runSchedule(client) {
  const now = Date.now();
  for (const guild of client.guilds.cache.values()) {
    const G = db.guild(guild.id);
    const list = scheduleStore(G);
    let changed = false;
    for (const item of [...list]) {
      if (item.at > now) continue;
      const ch = guild.channels.cache.get(item.channelId);
      if (ch && ch.isTextBased()) {
        const mention = item.roleId ? `<@&${item.roleId}> ` : item.userId ? `<@${item.userId}> ` : '';
        const title = item.kind === 'event' ? `📅 بدأت الفعالية: ${item.title}` : '⏰ تذكير';
        await ch.send({
          content: `${mention}${title}${item.text ? `\n${item.text}` : ''}`,
          allowedMentions: { parse: ['users', 'roles'] },
        }).catch(logger.catch('schedule-send'));
      }
      list.splice(list.indexOf(item), 1);
      changed = true;
    }
    if (changed) db.save();
  }
}

// ---------------- تحليلات وإحصائيات ----------------
const fmtVoice = (secs) => { const m=Math.round((secs||0)/60); return m>=60?`${Math.floor(m/60)} ساعة و${m%60} دقيقة`:`${m} دقيقة`; };
function barChart(rows, key, width=14) {
  const max=Math.max(1,...rows.map(r=>r[key]||0));
  return rows.map(r=>`\`${r.day.slice(5)}\` ${'█'.repeat(Math.max(0,Math.round((r[key]||0)/max*width))).padEnd(width,'░')} ${fmt(r[key]||0)}`).join('\n');
}
function statsEmbed(guild, period = 'today') {
  const s = stats.summary(guild.id);
  const b = period === 'week' ? s.week : s.today;
  const top = period === 'week' ? s.topWeek : s.topToday;
  const topText = top.length ? top.map((x, i) => `${['🥇', '🥈', '🥉'][i] || `**${i + 1}.**`} <@${x.id}> — ${fmt(x.count)} رسالة`).join('\n') : 'لا نشاط مسجل بعد.';
  const last7 = s.last7.length ? s.last7.map((d) => `\`${d.day}\` 💬 ${fmt(d.messages)} 🔊 ${fmt(d.voiceMinutes)}د 📥 ${d.joins} 📤 ${d.leaves}`).join('\n') : '—';
  return emb(
    `👥 **الأعضاء الآن:** ${fmt(guild.memberCount)}\n💬 **رسائل ${period === 'week' ? 'هذا الأسبوع' : 'اليوم'}:** ${fmt(b.messages)}\n` +
    `🔊 **وقت الصوت:** ${fmtVoice(b.voiceSeconds)}\n📥 **دخول:** ${fmt(b.joins)} — 📤 **خروج:** ${fmt(b.leaves)} — **الصافي:** ${(b.joins-b.leaves)>=0?'+':''}${b.joins-b.leaves}\n` +
    `📊 **الإجمالي المسجل:** 💬 ${fmt(s.totalMessages)} — 🔊 ${fmtVoice(s.totalVoiceSeconds)} — دخول ${fmt(s.totalJoins)} / خروج ${fmt(s.totalLeaves)}\n\n**🏆 توب النشاط:**\n${topText}\n\n**آخر 7 أيام:**\n${last7}`,
    `📊 إحصائيات ${guild.name}`,
  );
}
function analyticsEmbed(guild, days = 30) {
  const a = stats.analytics(guild.id, days);
  const chartRows = a.series.slice(-14);
  const topU = a.topUsers.slice(0,5).map((x,i)=>`${i+1}. <@${x.id}> — ${fmt(x.count)}`).join('\n') || '—';
  const topC = a.topChannels.slice(0,5).map((x,i)=>`${i+1}. <#${x.id}> — ${fmt(x.count)}`).join('\n') || '—';
  const topV = a.topVoiceUsers.slice(0,5).map((x,i)=>`${i+1}. <@${x.id}> — ${fmtVoice(x.count)}`).join('\n') || '—';
  const growth = a.series.filter(d=>d.memberCount!=null);
  const growthText = growth.length>1 ? `${fmt(growth[0].memberCount)} ← ${fmt(growth[growth.length-1].memberCount)}` : fmt(guild.memberCount);
  return emb(
    `👥 **الأعضاء:** ${fmt(guild.memberCount)} (نمو الفترة: ${growthText}، صافي ${a.totals.net>=0?'+':''}${a.totals.net})\n` +
    `💬 **رسائل ${a.days} يوم:** ${fmt(a.totals.messages)} (متوسط ${a.totals.avgMessagesPerDay}/يوم) — 👤 نشطون: ${fmt(a.totals.activeUsers)}\n` +
    `🔊 **صوت:** ${fmtVoice(a.totals.voiceSeconds)} — 📥 ${a.totals.joins} / 📤 ${a.totals.leaves}\n\n` +
    `**📈 رسائل آخر ${chartRows.length} يوم:**\n${barChart(chartRows,'messages')}\n\n` +
    `**🏆 توب الأعضاء:**\n${topU}\n\n**#️⃣ توب القنوات:**\n${topC}\n\n**🔊 توب الصوت:**\n${topV}\n\n📊 رسوم كاملة في لوحة التحكم: \`/dashboard رابط\``,
    `📈 تحليلات ${guild.name} — ${a.days} يوم`,
  );
}
async function autoStats(client) {
  const now = new Date();
  for (const guild of client.guilds.cache.values()) {
    const G = db.guild(guild.id);
    const cfg = stats.cfg(G);
    if (!cfg.enabled || !cfg.channel) continue;
    const ch = guild.channels.cache.get(cfg.channel);
    if (!ch) continue;
    const today = stats.dayKey(now);
    if (now.getUTCHours() >= cfg.dailyHourUtc && cfg.lastDaily !== today) {
      cfg.lastDaily = today; db.save();
      await ch.send({ embeds: [statsEmbed(guild, 'today').setTitle('📊 إحصائيات اليوم')] }).catch(logger.catch('stats-daily'));
    }
    const week = stats.weekKey(now);
    if (now.getUTCHours() >= cfg.dailyHourUtc && now.getUTCDay() === cfg.weeklyDayUtc && cfg.lastWeekly !== week) {
      cfg.lastWeekly = week; db.save();
      await ch.send({ embeds: [statsEmbed(guild, 'week').setTitle('📊 إحصائيات الأسبوع وتوب النشاط')] }).catch(logger.catch('stats-weekly'));
    }
  }
}
// عدادات قنوات: إعادة تسمية قنوات بعدد الأعضاء/البوتات/رسائل اليوم/في الصوت (بفاصل آمن).
async function updateCounters(client, forceGuildId = null) {
  let updated = 0;
  for (const guild of client.guilds.cache.values()) {
    if (forceGuildId && guild.id !== forceGuildId) continue;
    const G = db.guild(guild.id);
    const c = stats.cfg(G).counters;
    if (!c.enabled && !forceGuildId) continue;
    const intervalMs = Math.max(5, c.intervalMin || 10) * 60000;
    if (!forceGuildId && Date.now() - (c.lastUpdateAt || 0) < intervalMs) continue;
    const s = stats.summary(guild.id);
    const bots = guild.members.cache.filter(m=>m.user.bot).size;
    const inVoice = guild.voiceStates.cache.filter(v=>v.channelId && !v.member?.user?.bot).size;
    const jobs = [
      [c.membersChannel, `👥 الأعضاء: ${fmt(guild.memberCount)}`],
      [c.botsChannel, `🤖 البوتات: ${fmt(bots)}`],
      [c.messagesChannel, `💬 رسائل اليوم: ${fmt(s.today.messages)}`],
      [c.voiceChannel, `🔊 في الصوت: ${fmt(inVoice)}`],
    ];
    let changed = false;
    for (const [id, name] of jobs) {
      if (!id) continue;
      const ch = guild.channels.cache.get(id);
      if (ch && ch.name !== name && ch.setName) {
        const ok = await ch.setName(name.slice(0,100), 'عدادات إحصائيات Xyron Bot').then(()=>true).catch(e=>{logger.warn('counter',e.message);return false;});
        if (ok) { updated++; changed = true; }
      }
    }
    c.lastUpdateAt = Date.now();
    if (changed || forceGuildId) db.save();
  }
  return updated;
}
// ---------------- XP صوتي ----------------
const voiceSessions = new Map(); // guildId:userId -> {guildId,userId,channelId,since,lastAwardAt}
function voiceEligible(state, c) {
  if (!state?.channelId || !state.member || state.member.user.bot) return false;
  if (state.guild.afkChannelId && state.channelId === state.guild.afkChannelId) return false;
  if (c.voiceExcludeMuted !== false && (state.selfMute || state.selfDeaf || state.serverMute || state.serverDeaf)) return false;
  if (c.voiceRequireOthers !== false) {
    const humans = state.channel?.members?.filter(m=>!m.user.bot).size ?? 0;
    if (humans < 2) return false;
  }
  return true;
}
function seedVoiceSessions(client) {
  for (const guild of client.guilds.cache.values()) {
    for (const state of guild.voiceStates.cache.values()) {
      if (!state.channelId || state.member?.user?.bot) continue;
      const key = `${guild.id}:${state.id}`;
      if (!voiceSessions.has(key)) voiceSessions.set(key, { guildId: guild.id, userId: state.id, channelId: state.channelId, since: Date.now(), lastAwardAt: Date.now() });
    }
  }
}
async function voiceTick(client, now = Date.now()) {
  seedVoiceSessions(client);
  for (const [key, sess] of [...voiceSessions]) {
    const guild = client.guilds.cache.get(sess.guildId);
    const state = guild?.voiceStates.cache.get(sess.userId);
    if (!guild || !state?.channelId) { voiceSessions.delete(key); continue; }
    sess.channelId = state.channelId;
    const G = db.guild(guild.id);
    const c = xp.cfg(G);
    const elapsedMin = Math.floor((now - sess.lastAwardAt) / 60000);
    if (elapsedMin < 1) continue;
    // نقدّم المؤشر دائمًا حتى لا تتراكم دقائق غير مؤهلة (وحده/كاتم/AFK)
    sess.lastAwardAt += elapsedMin * 60000;
    if (!voiceEligible(state, c)) continue;
    stats.recordVoice(guild.id, sess.userId, sess.channelId, elapsedMin * 60, new Date(now), guild.memberCount);
    if (c.enabled && c.voiceEnabled !== false && c.voiceXpPerMinute > 0) {
      await xp.awardXpInGuild(guild, sess.userId, elapsedMin * c.voiceXpPerMinute, 'voice', null, { voiceMinutes: elapsedMin }).catch(logger.catch('voice-xp'));
    } else {
      // نسجل الدقائق في ملف XP حتى لو XP الصوت معطل
      const rec = xp.userRec(G, sess.userId); rec.voiceMinutes = (rec.voiceMinutes || 0) + elapsedMin; db.save();
    }
  }
}

// ---------------- نسخ احتياطي ----------------
function sanitizeSettings(G) {
  const copy = JSON.parse(JSON.stringify(G || {}));
  if (copy.broadcast) delete copy.broadcast.tokens;
  return copy;
}
function makeSnapshot(guild, label = null) {
  return {
    version: 2,
    label: label ? String(label).slice(0, 100) : null,
    createdAt: new Date().toISOString(),
    guild: {
      id: guild.id, name: guild.name, description: guild.description || null,
      verificationLevel: guild.verificationLevel, explicitContentFilter: guild.explicitContentFilter,
      defaultMessageNotifications: guild.defaultMessageNotifications, afkTimeout: guild.afkTimeout,
      afkChannelId: guild.afkChannelId || null, systemChannelId: guild.systemChannelId || null,
      rulesChannelId: guild.rulesChannelId || null, publicUpdatesChannelId: guild.publicUpdatesChannelId || null,
      memberCount: guild.memberCount,
    },
    settings: sanitizeSettings(db.guild(guild.id)),
    roles: [...guild.roles.cache.values()]
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions.bitfield.toString(), position: r.position, unicodeEmoji: r.unicodeEmoji || null })),
    channels: [...guild.channels.cache.values()]
      .filter((c) => !c.isThread?.())
      .sort((a, b) => a.rawPosition - b.rawPosition)
      .map((c) => ({
        id: c.id, name: c.name, type: c.type, parentId: c.parentId, position: c.rawPosition,
        topic: c.topic || null, nsfw: !!c.nsfw, rateLimitPerUser: c.rateLimitPerUser || 0,
        bitrate: c.bitrate || null, userLimit: c.userLimit || null,
        defaultAutoArchiveDuration: c.defaultAutoArchiveDuration || null,
        overwrites: c.permissionOverwrites ? [...c.permissionOverwrites.cache.values()].map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() })) : [],
      })),
    emojis: [...(guild.emojis?.cache?.values() || [])].map((e) => ({ id: e.id, name: e.name, animated: !!e.animated, url: e.imageURL ? e.imageURL({ size: 128 }) : null })),
  };
}
function validateSnapshot(snap) {
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return 'النسخة ليست كائن JSON صالح.';
  if (![1, 2].includes(snap.version)) return `إصدار نسخة غير مدعوم (${snap.version}).`;
  if (!Array.isArray(snap.roles) || !Array.isArray(snap.channels)) return 'النسخة ناقصة: لازم roles وchannels.';
  if (snap.roles.length > 250) return 'عدد الرتب في النسخة أكبر من حد ديسكورد (250).';
  if (snap.channels.length > 500) return 'عدد القنوات في النسخة أكبر من حد ديسكورد (500).';
  for (const r of snap.roles) if (!r || typeof r.name !== 'string' || !r.name) return 'رتبة بدون اسم في النسخة.';
  for (const c of snap.channels) if (!c || typeof c.name !== 'string' || !c.name || !Number.isFinite(c.type)) return 'قناة بدون اسم/نوع في النسخة.';
  if (snap.settings !== undefined && (typeof snap.settings !== 'object' || Array.isArray(snap.settings))) return 'إعدادات النسخة غير صالحة.';
  return null;
}
function previewSnapshot(guild, snap) {
  const err = validateSnapshot(snap);
  if (err) return { error: err };
  const roleExists = (r) => guild.roles.cache.has(r.id) || guild.roles.cache.some((x) => x.name === r.name && !x.managed);
  const chanExists = (c) => guild.channels.cache.has(c.id) || guild.channels.cache.some((x) => x.name === c.name && x.type === c.type);
  const adminRoles = (snap.roles || []).filter((r) => { try { return (BigInt(r.permissions || '0') & 8n) === 8n; } catch { return false; } }).map((r) => r.name);
  return {
    version: snap.version, label: snap.label || null, createdAt: snap.createdAt || null,
    fromGuild: snap.guild?.name || null, sameGuild: snap.guild?.id === guild.id,
    roles: { total: snap.roles.length, existing: snap.roles.filter(roleExists).length, missing: snap.roles.filter((r) => !roleExists(r)).length },
    channels: { total: snap.channels.length, existing: snap.channels.filter(chanExists).length, missing: snap.channels.filter((c) => !chanExists(c)).length },
    emojis: (snap.emojis || []).length,
    hasSettings: !!snap.settings,
    adminRoles,
    warnings: [
      ...(adminRoles.length ? [`رتب بصلاحية Administrator في النسخة: ${adminRoles.join('، ')}`] : []),
      ...(snap.guild?.id && snap.guild.id !== guild.id ? ['النسخة من سيرفر مختلف؛ سيتم إنشاء الناقص وربط الإعدادات بالآيديات الجديدة.'] : []),
      'الاستعادة لا تحذف أي رتبة/قناة موجودة أبداً.',
    ],
  };
}
function remapIds(value, idMap) {
  if (typeof value === 'string') return idMap.get(value) || value;
  if (Array.isArray(value)) return value.map((v) => remapIds(v, idMap));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[idMap.get(k) || k] = remapIds(v, idMap);
    return out;
  }
  return value;
}
function backupDir(guildId) {
  const dir = path.join(db.DIR, 'guild-backups', guildId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function listBackups(guildId) {
  const dir = backupDir(guildId);
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse();
}
function backupInfo(guildId) {
  const dir = backupDir(guildId);
  return listBackups(guildId).map((file) => {
    let meta = {};
    try { const snap = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); meta = { version: snap.version, label: snap.label || null, createdAt: snap.createdAt || null, roles: snap.roles?.length || 0, channels: snap.channels?.length || 0 }; } catch { meta = { corrupt: true }; }
    let size = 0; try { size = fs.statSync(path.join(dir, file)).size; } catch { /* ignore */ }
    return { file, size, ...meta };
  });
}
function saveBackup(guild, label = null, snapOverride = null) {
  const snap = snapOverride || makeSnapshot(guild, label);
  const err = validateSnapshot(snap);
  if (err) throw new Error(err);
  const dir = backupDir(guild.id);
  const name = `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify(snap, null, 2), { mode: 0o600 });
  for (const old of listBackups(guild.id).slice(10)) fs.unlinkSync(path.join(dir, old));
  return { name, snap };
}
function readBackup(guildId, file) {
  const safe = path.basename(String(file || ''));
  if (!safe.endsWith('.json')) throw new Error('اسم ملف النسخة غير صالح.');
  const full = path.join(backupDir(guildId), safe);
  if (!fs.existsSync(full)) throw new Error('ملف النسخة غير موجود. استخدم /backup قائمة.');
  let snap;
  try { snap = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) { throw new Error('ملف النسخة تالف: ' + e.message); }
  const err = validateSnapshot(snap);
  if (err) throw new Error(err);
  return { safe, snap };
}
// استعادة حذرة: إنشاء الناقص فقط افتراضياً، تحديث الموجود اختياري، بدون حذف أبداً.
async function restoreSnapshot(ctx, snap, opts = {}) {
  const guild = ctx.guild;
  const err = validateSnapshot(snap);
  if (err) throw new Error(err);
  const updateExisting = !!opts.updateExisting;
  const restoreSettings = opts.restoreSettings !== false;
  let rolesCreated = 0, rolesUpdated = 0, channelsCreated = 0, channelsUpdated = 0, emojisCreated = 0, skipped = 0;
  const roleIdMap = new Map([[guild.id, guild.id]]);
  if (snap.guild?.id) roleIdMap.set(snap.guild.id, guild.id);
  for (const r of snap.roles || []) {
    const existing = guild.roles.cache.get(r.id) || guild.roles.cache.find((x) => x.name === r.name && !x.managed);
    if (existing) {
      roleIdMap.set(r.id, existing.id);
      if (updateExisting && existing.editable !== false) {
        const ok = await existing.edit({ name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions || '0'), reason: `استعادة نسخة احتياطية بواسطة ${ctx.user.username}` }).then(() => true).catch((e) => { logger.warn('backup-role-edit', r.name, e.message); return false; });
        if (ok) rolesUpdated++; else skipped++;
      }
      continue;
    }
    try {
      const created = await guild.roles.create({
        name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable,
        permissions: BigInt(r.permissions || '0'), reason: `استعادة نسخة احتياطية بواسطة ${ctx.user.username}`,
      });
      roleIdMap.set(r.id, created.id);
      rolesCreated++;
    } catch (e) { skipped++; logger.warn('backup-role', r.name, e.message); }
  }
  const channelIdMap = new Map();
  const chans = [...(snap.channels || [])].sort((a, b) => (a.type === ChannelType.GuildCategory ? 0 : 1) - (b.type === ChannelType.GuildCategory ? 0 : 1) || (a.position || 0) - (b.position || 0));
  const buildOverwrites = (c) => (c.overwrites || [])
    .map((o) => ({ id: o.type === 0 ? (roleIdMap.get(o.id) || o.id) : o.id, type: o.type, allow: BigInt(o.allow || '0'), deny: BigInt(o.deny || '0') }))
    .filter((o) => (o.type === 0 ? guild.roles.cache.has(o.id) : guild.members.cache.has(o.id)));
  for (const c of chans) {
    const existing = guild.channels.cache.get(c.id) || guild.channels.cache.find((x) => x.name === c.name && x.type === c.type);
    if (existing) {
      channelIdMap.set(c.id, existing.id);
      if (updateExisting && existing.edit) {
        const patch = { name: c.name, reason: `استعادة نسخة احتياطية بواسطة ${ctx.user.username}` };
        if (c.topic !== undefined && 'topic' in existing) patch.topic = c.topic || null;
        if (c.parentId && channelIdMap.get(c.parentId)) patch.parent = channelIdMap.get(c.parentId);
        if (c.rateLimitPerUser !== undefined && 'rateLimitPerUser' in existing) patch.rateLimitPerUser = c.rateLimitPerUser || 0;
        const ok = await existing.edit(patch).then(() => true).catch((e) => { logger.warn('backup-channel-edit', c.name, e.message); return false; });
        if (ok) channelsUpdated++; else skipped++;
      }
      continue;
    }
    try {
      const created = await guild.channels.create({
        name: c.name, type: c.type,
        parent: c.parentId ? channelIdMap.get(c.parentId) || undefined : undefined,
        topic: c.topic || undefined, nsfw: c.nsfw, rateLimitPerUser: c.rateLimitPerUser || 0,
        bitrate: c.bitrate ? Math.min(c.bitrate, guild.maximumBitrate || c.bitrate) : undefined,
        userLimit: c.userLimit || undefined,
        defaultAutoArchiveDuration: c.defaultAutoArchiveDuration || undefined,
        permissionOverwrites: buildOverwrites(c),
        reason: `استعادة نسخة احتياطية بواسطة ${ctx.user.username}`,
      });
      channelIdMap.set(c.id, created.id);
      channelsCreated++;
    } catch (e) { skipped++; logger.warn('backup-channel', c.name, e.message); }
  }
  if (opts.restoreEmojis) {
    for (const e of snap.emojis || []) {
      if (!e.url || guild.emojis.cache.some((x) => x.name === e.name)) continue;
      const ok = await guild.emojis.create({ attachment: e.url, name: e.name, reason: `استعادة نسخة احتياطية بواسطة ${ctx.user.username}` }).then(() => true).catch((er) => { logger.warn('backup-emoji', e.name, er.message); return false; });
      if (ok) emojisCreated++; else skipped++;
    }
  }
  if (restoreSettings && snap.settings && typeof snap.settings === 'object') {
    const current = db.guild(guild.id);
    const idMap = new Map([...roleIdMap, ...channelIdMap]);
    const restored = remapIds(JSON.parse(JSON.stringify(snap.settings)), idMap);
    if (restored.broadcast) delete restored.broadcast.tokens;
    if (current.broadcast?.tokens?.length) (restored.broadcast ??= {}).tokens = current.broadcast.tokens;
    db.replaceGuild(guild.id, restored);
    db.flush();
  }
  return { rolesCreated, rolesUpdated, channelsCreated, channelsUpdated, emojisCreated, skipped };
}

// ---------------- أوامر مخصصة ----------------
const RESERVED = new Set(['help','say','clear','مسح','tax','come','lock','unlock','hide','unhide','server','ping','avatar','user','roles','bots','adminlist','ban','kick','mute','timeout','تايم','nickname','role','رول','rar','warn','warns','unwarn','رتبة-إضافة','رتبة-إزالة','سجن','افراج','إفراج','ترقية','تخفيض','فصل','تقييم','copy-emoji','close','delete','broadcast-panel','setup-logs','logs-info','add-discount-code','list-discount-codes','remove-discount-code','add-nadeko-room','remove-nadeko-room','set-message','ترحيب','ترحيب-تجربة','ترحيب-ضبط','نسخة-احتياطية','مستوى','level','id','ايدي','خط','احصائيات','إحصائيات','stats','تذكير','anti-ban','anti-bots','anti-delete-roles','anti-delete-rooms']);
function customStore(G) { return (G.customCommands ??= {}); }
function validCustomName(name) {
  return /^[^\s]{1,32}$/.test(name || '') && !RESERVED.has(String(name).toLowerCase());
}
const customCooldowns = new Map();
async function runCustomCommand(m) {
  if (m.author.bot || !m.guild || !m.content) return false;
  const prefix = settings.prefix || '$';
  if (!m.content.startsWith(prefix)) return false;
  const rest = m.content.slice(prefix.length).trim();
  const name = rest.split(/\s+/)[0]?.toLowerCase();
  if (!name) return false;
  const cmd = customStore(db.guild(m.guild.id))[name];
  if (!cmd || !cmd.enabled) return false;
  const key = `${m.guild.id}:${m.author.id}:${name}`;
  const cd = (cmd.cooldownSec || 5) * 1000;
  if (Date.now() - (customCooldowns.get(key) || 0) < cd) return true;
  customCooldowns.set(key, Date.now());
  cmd.uses = (cmd.uses || 0) + 1;
  db.save();
  const member = m.member || { id: m.author.id, user: m.author, guild: m.guild };
  const text = fill(cleanText(cmd.response), member).replace(/\{channel\}/gi, `<#${m.channelId}>`);
  await m.channel.send({ content: text.slice(0, 2000), allowedMentions: { parse: ['users', 'roles'] } }).catch(logger.catch('custom-command'));
  return true;
}

// ---------------- أحداث ----------------
let timersStarted = false;
function init(client) {
  client.on(Events.MessageCreate, async (m) => {
    if (m.author.bot || !m.guild) return;
    try {
      stats.recordMessage(m.guild.id, m.author.id, m.channelId, new Date(), m.guild.memberCount);
      const blocked = await automodCheck(m);
      if (blocked) return;
      // XP رسائل
      const G = db.guild(m.guild.id);
      const c = xp.cfg(G);
      if (c.enabled && m.content && !m.content.startsWith(settings.prefix)) {
        const rec = xp.userRec(G, m.author.id);
        if (Date.now() - (rec.lastMessageXpAt || 0) >= c.messageCooldownSec * 1000) {
          rec.lastMessageXpAt = Date.now();
          rec.messages = (rec.messages || 0) + 1;
          const amount = c.messageXpMin + Math.floor(Math.random() * Math.max(1, c.messageXpMax - c.messageXpMin + 1));
          await xp.awardXpInGuild(m.guild, m.author.id, amount, 'message', m.channel);
        }
      }
      await runCustomCommand(m);
    } catch (e) { logger.error('extras-message', e); }
  });
  client.on(Events.GuildMemberAdd, (m) => { if (!m.user.bot) stats.recordMember(m.guild.id, 'join', new Date(), m.guild.memberCount); });
  client.on(Events.GuildMemberRemove, (m) => { if (!m.user?.bot) stats.recordMember(m.guild.id, 'leave', new Date(), m.guild.memberCount); });
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const guild = newState.guild || oldState.guild;
    const userId = newState.id || oldState.id;
    if (!guild || newState.member?.user?.bot || oldState.member?.user?.bot) return;
    const key = `${guild.id}:${userId}`;
    if (!newState.channelId) {
      // خروج: احسب الدقائق الكاملة المتبقية فوراً
      const sess = voiceSessions.get(key);
      if (sess) {
        const mins = Math.floor((Date.now() - sess.lastAwardAt) / 60000);
        if (mins >= 1) {
          const c = xp.cfg(db.guild(guild.id));
          const fakeState = { ...oldState, channelId: sess.channelId, member: oldState.member, guild, channel: oldState.channel };
          if (voiceEligible(fakeState, c)) {
            stats.recordVoice(guild.id, userId, sess.channelId, mins * 60, new Date(), guild.memberCount);
            if (c.enabled && c.voiceEnabled !== false && c.voiceXpPerMinute > 0) {
              xp.awardXpInGuild(guild, userId, mins * c.voiceXpPerMinute, 'voice', null, { voiceMinutes: mins }).catch(logger.catch('voice-xp-leave'));
            }
          }
        }
        voiceSessions.delete(key);
      }
      return;
    }
    if (!voiceSessions.has(key)) {
      voiceSessions.set(key, { guildId: guild.id, userId, channelId: newState.channelId, since: Date.now(), lastAwardAt: Date.now() });
    } else {
      voiceSessions.get(key).channelId = newState.channelId;
    }
  });
}
function onReady(client) {
  if (timersStarted) return;
  timersStarted = true;
  seedVoiceSessions(client);
  const tick = () => {
    runSchedule(client).catch(logger.catch('schedule'));
    autoStats(client).catch(logger.catch('auto-stats'));
    voiceTick(client).catch(logger.catch('voice-tick'));
    updateCounters(client).catch(logger.catch('counters'));
  };
  tick();
  const t = setInterval(tick, 30000);
  if (t.unref) t.unref();
}

const commands = [
  {
    name: 'level', description: 'المستوى وXP: عرض / توب / إعداد / إعطاء', prefix: ['مستوى', 'level'],
    prefixPresets: { 'مستوى': { sub: 'عرض' }, level: { sub: 'عرض' } },
    subs: [
      { name: 'عرض', description: 'عرض مستواك أو مستوى عضو', options: [{ name: 'member', type: 'user', description: 'العضو' }] },
      { name: 'توب', description: 'توب المستويات وXP الألعاب', options: [] },
      { name: 'بطاقة', description: 'بطاقة مستوى بصورة PNG مولدة', options: [{ name: 'member', type: 'user', description: 'العضو' }, { name: 'color', type: 'string', description: 'لون البطاقة hex مثل #ff5500' }] },
      { name: 'لون', description: 'لون رتبة شخصي لك أو إزالته', options: [
        { name: 'color', type: 'string', description: 'اللون hex مثل #ff5500 أو اسم: احمر/ازرق/اخضر/ذهبي/بنفسجي/وردي' },
        { name: 'remove', type: 'boolean', description: 'إزالة لونك الشخصي' },
      ] },
      { name: 'اعداد', description: 'للإدارة: إعداد XP والمكافآت ورتب المستوى', options: [
        { name: 'enabled', type: 'boolean', description: 'تفعيل XP' },
        { name: 'message-xp-min', type: 'integer', description: 'أقل XP للرسالة', min: 0, max: 1000 },
        { name: 'message-xp-max', type: 'integer', description: 'أعلى XP للرسالة', min: 0, max: 1000 },
        { name: 'cooldown', type: 'integer', description: 'ثواني بين XP الرسائل', min: 0, max: 3600 },
        { name: 'coins-per-level', type: 'integer', description: 'عملات البنك عند كل مستوى', min: 0, max: 1000000 },
        { name: 'announce-channel', type: 'channel', description: 'روم إعلان المستوى', channelTypes: textTypes },
        { name: 'role-level', type: 'integer', description: 'مستوى رتبة المكافأة', min: 1, max: 1000 },
        { name: 'role', type: 'role', description: 'رتبة مكافأة المستوى' },
        { name: 'remove-reward', type: 'boolean', description: 'حذف رتبة مكافأة role-level' },
        { name: 'rewards-mode', type: 'string', description: 'رتب المكافآت: تجميع كلها أو الأعلى فقط', choices: [['تجميع كل الرتب', 'stack'], ['الأعلى فقط (استبدال)', 'replace']] },
        { name: 'voice-enabled', type: 'boolean', description: 'تفعيل XP الصوتي' },
        { name: 'voice-xp', type: 'integer', description: 'XP لكل دقيقة صوت', min: 0, max: 1000 },
        { name: 'voice-require-others', type: 'boolean', description: 'XP صوتي فقط لو مش وحده في الروم' },
        { name: 'voice-exclude-muted', type: 'boolean', description: 'لا XP صوتي للكاتم/الأصم' },
        { name: 'card-enabled', type: 'boolean', description: 'تفعيل بطاقات المستوى' },
        { name: 'card-color', type: 'string', description: 'لون بطاقة المستوى الافتراضي hex' },
        { name: 'color-roles', type: 'boolean', description: 'السماح بألوان رتب شخصية' },
        { name: 'id-card-enabled', type: 'boolean', description: 'تفعيل بطاقة الهوية #id' },
        { name: 'id-card-theme', type: 'string', description: 'ثيم بطاقة الهوية الافتراضي', choices: THEME_LIST.map((t) => [`${t.num} - ${t.name}`, t.id]) },
        { name: 'font-enabled', type: 'boolean', description: 'تفعيل أمر الخط (خط بدون #)' },
        { name: 'font-style', type: 'string', description: 'ستايل الخط الافتراضي', choices: STYLE_LIST.map((t) => [`${t.num} - ${t.name}`, t.id]) },
        { name: 'font-weight', type: 'string', description: 'سمك خط أمر الخط', choices: WEIGHT_LIST.map((t) => [t.name, t.id]) },
        { name: 'id-background', type: 'string', description: 'خلفية بطاقة id', choices: [['خلفية FARYAL', 'faryal'], ['بدون خلفية', 'none'], ['مخصصة من الموقع', 'custom']] },
      ] },
      { name: 'اعطاء', description: 'للإدارة: إعطاء XP لعضو', options: [
        { name: 'member', type: 'user', description: 'العضو', required: true },
        { name: 'amount', type: 'integer', description: 'كمية XP', required: true, min: 1, max: 1000000 },
      ] },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const c = xp.cfg(G);
      if (ctx.sub === 'عرض') {
        const u = ctx.args.member || ctx.user;
        return ctx.reply({ embeds: [levelEmbed(ctx.guild, u, xp.userRec(G, u.id))] });
      }
      if (ctx.sub === 'توب') {
        const rows = xp.leaderboard(ctx.guild.id, 10).map((x, i) => `${['🥇', '🥈', '🥉'][i] || `**${i + 1}.**`} <@${x.id}> — مستوى **${x.level}** — ${fmt(x.xp)} XP — 🔊 ${fmt(x.voiceMinutes || 0)}د — 🎮 ${x.gameWins || 0} فوز`);
        return ctx.reply({ embeds: [emb(rows.join('\n') || 'لا يوجد XP مسجل بعد.', '⭐ توب المستويات')] });
      }
      if (ctx.sub === 'بطاقة') {
        if (c.cardEnabled === false) return ctx.err('بطاقات المستوى معطلة من الإدارة.');
        const u = ctx.args.member || ctx.user;
        const rec = xp.userRec(G, u.id);
        const p = xp.progress(rec.xp || 0);
        const board = xp.leaderboard(ctx.guild.id, 1000);
        const rank = board.findIndex((x) => x.id === u.id) + 1 || null;
        const member = await ctx.guild.members.fetch(u.id).catch(() => null);
        const personal = G.colorRoles?.[u.id];
        const roleColor = personal && ctx.guild.roles.cache.get(personal)?.hexColor;
        const color = ctx.args.color || roleColor || c.cardColor || '#5865f2';
        const png = makeLevelCard({ username: member?.displayName || u.username, server: ctx.guild.name, level: p.level, xp: p.xp, intoLevel: p.intoLevel, needed: p.needed, percent: p.percent, rank, color, gameWins: rec.gameWins || 0 });
        const e = levelEmbed(ctx.guild, u, rec).setImage('attachment://level-card.png');
        return ctx.reply({ embeds: [e], files: [new AttachmentBuilder(png, { name: 'level-card.png' })] });
      }
      if (ctx.sub === 'لون') {
        if (c.colorRolesEnabled === false) return ctx.err('ألوان الرتب الشخصية معطلة من الإدارة.');
        const store = (G.colorRoles ??= {});
        const existingId = store[ctx.user.id];
        const existing = existingId && ctx.guild.roles.cache.get(existingId);
        if (ctx.args.remove) {
          if (existing) await ctx.member.roles.remove(existing, 'إزالة لون شخصي').catch(logger.catch('color-role-remove'));
          if (existing && existing.members.size <= 1) await existing.delete('لون شخصي غير مستخدم').catch(logger.catch('color-role-delete'));
          delete store[ctx.user.id]; db.save();
          return ctx.ok('تمت إزالة لونك الشخصي.');
        }
        const named = { 'احمر':'#e74c3c','أحمر':'#e74c3c','ازرق':'#3498db','أزرق':'#3498db','اخضر':'#2ecc71','أخضر':'#2ecc71','ذهبي':'#f1c40f','بنفسجي':'#9b59b6','وردي':'#ff6b9d','برتقالي':'#e67e22','سماوي':'#00bcd4','ابيض':'#ffffff','أسود':'#111111','اسود':'#111111' };
        const raw = String(ctx.args.color || '').trim().toLowerCase();
        const hex = named[raw] || (raw.match(/^#?[0-9a-f]{6}$/i) ? (raw.startsWith('#') ? raw : `#${raw}`) : null);
        if (!hex) return ctx.err('اكتب لون hex مثل #ff5500 أو اسم لون: احمر، ازرق، اخضر، ذهبي، بنفسجي، وردي.');
        const rgb = hexToRgb(hex);
        const colorInt = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
        try {
          let role = existing;
          if (role) {
            if (role.position >= ctx.guild.members.me.roles.highest.position) return ctx.err('رتبة لونك أعلى من رتبة البوت، ارفع رتبة Xyron Bot فوقها.');
            await role.setColor(colorInt, `لون شخصي بواسطة ${ctx.user.username}`);
          } else {
            role = await ctx.guild.roles.create({ name: `🎨 ${ctx.member.displayName}`.slice(0, 100), color: colorInt, permissions: [], mentionable: false, hoist: false, reason: `لون شخصي بواسطة ${ctx.user.username}` });
            store[ctx.user.id] = role.id;
          }
          await ctx.member.roles.add(role, 'لون شخصي');
          db.save();
          return ctx.reply({ embeds: [emb(`تم ضبط لونك الشخصي إلى **${hex}** ${role}.\nتقدر تستخدمه في بطاقة المستوى: \`/level بطاقة\``, '🎨 لون الرتبة').setColor(colorInt)], ephemeral: true });
        } catch (err) {
          return ctx.err('تعذر ضبط اللون. تأكد أن رتبة Xyron Bot فوق رتب الألوان وعنده Manage Roles. ' + err.message);
        }
      }
      const e = adminOnly(ctx);
      if (e) return ctx.err(e);
      if (ctx.sub === 'اعطاء') {
        const r = await xp.awardXpInGuild(ctx.guild, ctx.args.member.id, ctx.args.amount, 'admin', ctx.channel);
        return ctx.ok(`تم إعطاء <@${ctx.args.member.id}> **${fmt(ctx.args.amount)} XP** — الآن مستوى **${r.level}**.`);
      }
      const a = ctx.args;
      if (a.enabled !== undefined) c.enabled = a.enabled;
      if (a['message-xp-min'] !== undefined) c.messageXpMin = a['message-xp-min'];
      if (a['message-xp-max'] !== undefined) c.messageXpMax = Math.max(c.messageXpMin, a['message-xp-max']);
      if (a.cooldown !== undefined) c.messageCooldownSec = a.cooldown;
      if (a['coins-per-level'] !== undefined) c.coinsPerLevel = a['coins-per-level'];
      if (a['announce-channel']) c.announceChannel = a['announce-channel'].id;
      if (a['role-level'] && a['remove-reward']) delete c.roleRewards[String(a['role-level'])];
      else if (a['role-level'] && a.role) c.roleRewards[String(a['role-level'])] = a.role.id;
      if (a['rewards-mode']) c.roleRewardsMode = a['rewards-mode'];
      if (a['voice-enabled'] !== undefined) c.voiceEnabled = a['voice-enabled'];
      if (a['voice-xp'] !== undefined) c.voiceXpPerMinute = a['voice-xp'];
      if (a['voice-require-others'] !== undefined) c.voiceRequireOthers = a['voice-require-others'];
      if (a['voice-exclude-muted'] !== undefined) c.voiceExcludeMuted = a['voice-exclude-muted'];
      if (a['card-enabled'] !== undefined) c.cardEnabled = a['card-enabled'];
      if (a['card-color']) { if (!/^#?[0-9a-f]{6}$/i.test(a['card-color'])) return ctx.err('لون البطاقة لازم يكون hex مثل #5865f2'); c.cardColor = a['card-color'].startsWith('#') ? a['card-color'] : `#${a['card-color']}`; }
      if (a['color-roles'] !== undefined) c.colorRolesEnabled = a['color-roles'];
      if (a['id-card-enabled'] !== undefined) c.idCardEnabled = a['id-card-enabled'];
      if (a['id-card-theme']) c.idCardTheme = resolveTheme(a['id-card-theme']).id;
      if (a['font-enabled'] !== undefined) c.fontEnabled = a['font-enabled'];
      if (a['font-style']) c.fontStyle = resolveStyle(a['font-style']).id;
      if (a['font-weight']) c.fontWeight = resolveWeight(a['font-weight']).id;
      if (a['id-background']) c.idCardBackground = a['id-background'];
      db.save();
      return ctx.reply({ embeds: [emb(`**الحالة:** ${c.enabled ? '✅' : '❌'}\n**XP الرسالة:** ${c.messageXpMin}-${c.messageXpMax} كل ${c.messageCooldownSec} ثانية\n**عملات كل مستوى:** ${fmt(c.coinsPerLevel)}\n**روم الإعلان:** ${c.announceChannel ? `<#${c.announceChannel}>` : 'نفس الروم'}\n**رتب المستوى (${c.roleRewardsMode === 'replace' ? 'الأعلى فقط' : 'تجميع'}):** ${Object.entries(c.roleRewards).sort((x,y)=>x[0]-y[0]).map(([l, r]) => `${l}: <@&${r}>`).join('، ') || 'لا يوجد'}\n🔊 **XP الصوتي:** ${c.voiceEnabled === false ? '❌' : '✅'} ${c.voiceXpPerMinute ?? 5} XP/دقيقة — مش وحده: ${c.voiceRequireOthers === false ? 'لا يشترط' : 'يشترط'} — استبعاد الكاتم: ${c.voiceExcludeMuted === false ? 'لا' : 'نعم'}\n🎮 XP الألعاب يضبط من \`/العاب اعداد\`.\n**بطاقة المستوى:** ${c.cardEnabled === false ? '❌' : '✅'} — اللون ${c.cardColor || '#5865f2'}\n**ألوان رتب شخصية:** ${c.colorRolesEnabled === false ? '❌' : '✅'}\n🪪 **بطاقة الهوية #id:** ${c.idCardEnabled === false ? '❌' : '✅'} — الثيم ${resolveTheme(c.idCardTheme).num} ${resolveTheme(c.idCardTheme).name}\n✒️ **أمر الخط (خط بدون #):** ${c.fontEnabled === false ? '❌' : '✅'} — الستايل ${resolveStyle(c.fontStyle).num} ${resolveStyle(c.fontStyle).name} — السمك ${resolveWeight(c.fontWeight).name} — خلفية id: ${c.idCardBackground || 'faryal'}`, '⭐ إعدادات XP')], ephemeral: true });
    },
  },
  {
    name: 'stats', description: 'تحليلات السيرفر: عرض / تحليلات / توب / قنوات / صوت / عدادات / إعداد', prefix: ['احصائيات', 'إحصائيات', 'stats'],
    prefixPresets: { 'احصائيات': { sub: 'عرض' }, 'إحصائيات': { sub: 'عرض' }, stats: { sub: 'عرض' } },
    subs: [
      { name: 'عرض', description: 'إحصائيات اليوم والأسبوع والنشاط والصوت والنمو', options: [{ name: 'period', type: 'string', description: 'الفترة', choices: [['اليوم', 'today'], ['الأسبوع', 'week']] }] },
      { name: 'تحليلات', description: 'تحليلات فترة: رسم رسائل ونمو وصوت وتوب', options: [{ name: 'days', type: 'integer', description: 'عدد الأيام (1-365)', min: 1, max: 365 }] },
      { name: 'توب', description: 'توب نشاط الأعضاء', options: [{ name: 'period', type: 'string', description: 'الفترة', choices: [['اليوم', 'today'], ['الأسبوع', 'week']] }, { name: 'days', type: 'integer', description: 'أو آخر عدد أيام', min: 1, max: 365 }] },
      { name: 'قنوات', description: 'توب القنوات رسائل وصوت', options: [{ name: 'days', type: 'integer', description: 'آخر عدد أيام', min: 1, max: 365 }] },
      { name: 'صوت', description: 'توب وقت الصوت', options: [{ name: 'days', type: 'integer', description: 'آخر عدد أيام', min: 1, max: 365 }] },
      { name: 'عدادات', description: 'للإدارة: قنوات عدادات الأعضاء/البوتات/الرسائل/الصوت', options: [
        { name: 'enabled', type: 'boolean', description: 'تفعيل العدادات' },
        { name: 'members-channel', type: 'channel', description: 'قناة عداد الأعضاء' },
        { name: 'bots-channel', type: 'channel', description: 'قناة عداد البوتات' },
        { name: 'messages-channel', type: 'channel', description: 'قناة عداد رسائل اليوم' },
        { name: 'voice-channel', type: 'channel', description: 'قناة عداد في الصوت' },
        { name: 'interval', type: 'integer', description: 'دقائق بين التحديث (5-120)', min: 5, max: 120 },
        { name: 'update-now', type: 'boolean', description: 'تحديث العدادات الآن' },
      ] },
      { name: 'اعداد', description: 'للإدارة: روم ووقت الإحصائيات التلقائية', options: [
        { name: 'enabled', type: 'boolean', description: 'تفعيل الإحصائيات' },
        { name: 'channel', type: 'channel', description: 'روم الإرسال التلقائي', channelTypes: textTypes },
        { name: 'hour-utc', type: 'integer', description: 'ساعة الإرسال UTC', min: 0, max: 23 },
        { name: 'weekly-day', type: 'integer', description: 'يوم الأسبوع UTC (0 الأحد - 6 السبت)', min: 0, max: 6 },
      ] },
    ],
    async run(ctx) {
      if (ctx.sub === 'اعداد' || ctx.sub === 'عدادات') {
        const e = adminOnly(ctx);
        if (e) return ctx.err(e);
        const cfg = stats.cfg(db.guild(ctx.guild.id));
        if (ctx.sub === 'عدادات') {
          const c = cfg.counters;
          if (ctx.args.enabled !== undefined) c.enabled = ctx.args.enabled;
          if (ctx.args['members-channel']) c.membersChannel = ctx.args['members-channel'].id;
          if (ctx.args['bots-channel']) c.botsChannel = ctx.args['bots-channel'].id;
          if (ctx.args['messages-channel']) c.messagesChannel = ctx.args['messages-channel'].id;
          if (ctx.args['voice-channel']) c.voiceChannel = ctx.args['voice-channel'].id;
          if (ctx.args.interval !== undefined) c.intervalMin = ctx.args.interval;
          db.save();
          let note = '';
          if (ctx.args['update-now'] || c.enabled) {
            const n = await updateCounters(ctx.client, ctx.guild.id);
            note = ` — تم تحديث ${n} عداد الآن.`;
          }
          return ctx.reply({ embeds: [emb(`**العدادات:** ${c.enabled ? '✅ مفعلة' : '❌ معطلة'} كل ${c.intervalMin} دقيقة${note}\n👥 أعضاء: ${c.membersChannel ? `<#${c.membersChannel}>` : '—'}\n🤖 بوتات: ${c.botsChannel ? `<#${c.botsChannel}>` : '—'}\n💬 رسائل اليوم: ${c.messagesChannel ? `<#${c.messagesChannel}>` : '—'}\n🔊 في الصوت: ${c.voiceChannel ? `<#${c.voiceChannel}>` : '—'}\n⚠️ البوت يحتاج Manage Channels، وديسكورد يحدّ إعادة التسمية (لذلك الفاصل 5 دقائق على الأقل).`, '🔢 عدادات القنوات')], ephemeral: true });
        }
        if (ctx.args.enabled !== undefined) cfg.enabled = ctx.args.enabled;
        if (ctx.args.channel) cfg.channel = ctx.args.channel.id;
        if (ctx.args['hour-utc'] !== undefined) cfg.dailyHourUtc = ctx.args['hour-utc'];
        if (ctx.args['weekly-day'] !== undefined) cfg.weeklyDayUtc = ctx.args['weekly-day'];
        db.save();
        return ctx.ok(`إحصائيات السيرفر: ${cfg.enabled ? '✅ مفعلة' : '❌ معطلة'}${cfg.channel ? ` — الإرسال التلقائي في <#${cfg.channel}> الساعة ${cfg.dailyHourUtc} UTC` : ''}.`);
      }
      if (ctx.sub === 'تحليلات') return ctx.reply(withDashboard({ embeds: [analyticsEmbed(ctx.guild, ctx.args.days || 30)] }, ctx.guild.id, 'analytics', '📈 الرسوم في الموقع'));
      if (ctx.sub === 'قنوات' || ctx.sub === 'صوت' || (ctx.sub === 'توب' && ctx.args.days)) {
        const a = stats.analytics(ctx.guild.id, ctx.args.days || 30);
        if (ctx.sub === 'قنوات') {
          const rows = a.topChannels.map((x,i)=>`${i+1}. <#${x.id}> — 💬 ${fmt(x.count)}`).join('\n') || 'لا بيانات بعد.';
          const vrows = a.topVoiceChannels.map((x,i)=>`${i+1}. <#${x.id}> — 🔊 ${fmtVoice(x.count)}`).join('\n') || 'لا بيانات صوت بعد.';
          return ctx.reply({ embeds: [emb(`**💬 رسائل:**\n${rows}\n\n**🔊 صوت:**\n${vrows}`, `📊 توب القنوات — ${a.days} يوم`)] });
        }
        if (ctx.sub === 'صوت') {
          const rows = a.topVoiceUsers.map((x,i)=>`${['🥇','🥈','🥉'][i]||`**${i+1}.**`} <@${x.id}> — 🔊 ${fmtVoice(x.count)}`).join('\n') || 'لا بيانات صوت بعد.';
          return ctx.reply({ embeds: [emb(rows, `🔊 توب الصوت — ${a.days} يوم`)] });
        }
        const rows = a.topUsers.map((x,i)=>`${['🥇','🥈','🥉'][i]||`**${i+1}.**`} <@${x.id}> — 💬 ${fmt(x.count)}`).join('\n') || 'لا نشاط بعد.';
        return ctx.reply({ embeds: [emb(rows, `🏆 توب النشاط — ${a.days} يوم`)] });
      }
      const period = ctx.args.period || (ctx.sub === 'توب' ? 'week' : 'today');
      return ctx.reply({ embeds: [statsEmbed(ctx.guild, period)] });
    },
  },
  {
    name: 'automod', description: 'حماية الروابط والسبام والمنشن الجماعي', perm: 'ManageGuild', check: adminOnly,
    subs: [
      { name: 'اعداد', description: 'ضبط Automod', options: [
        { name: 'enabled', type: 'boolean', description: 'تفعيل' },
        { name: 'links', type: 'boolean', description: 'منع الروابط' },
        { name: 'spam', type: 'boolean', description: 'منع السبام والتكرار' },
        { name: 'mentions', type: 'boolean', description: 'منع المنشن الجماعي' },
        { name: 'max-mentions', type: 'integer', description: 'أقصى منشن في رسالة', min: 1, max: 50 },
        { name: 'spam-count', type: 'integer', description: 'رسائل سريعة قبل الحذف', min: 2, max: 30 },
        { name: 'action', type: 'string', description: 'الإجراء', choices: [['حذف فقط', 'delete'], ['حذف + تايم أوت', 'timeout']] },
        { name: 'timeout-minutes', type: 'integer', description: 'دقائق التايم أوت', min: 1, max: 10080 },
        { name: 'log-channel', type: 'channel', description: 'روم لوج Automod', channelTypes: textTypes },
        { name: 'whitelist-role', type: 'role', description: 'رتبة مستثناة (تبديل)' },
        { name: 'whitelist-channel', type: 'channel', description: 'روم مستثنى (تبديل)', channelTypes: textTypes },
        { name: 'allowed-domain', type: 'string', description: 'دومين مسموح مثل youtube.com (تبديل)' },
      ] },
      { name: 'حالة', description: 'عرض حالة Automod', options: [] },
    ],
    async run(ctx) {
      const cfg = automodCfg(db.guild(ctx.guild.id));
      if (ctx.sub === 'اعداد') {
        const a = ctx.args;
        for (const [arg, key] of [['enabled', 'enabled'], ['links', 'links'], ['spam', 'spam'], ['mentions', 'mentions'], ['max-mentions', 'maxMentions'], ['spam-count', 'spamCount'], ['action', 'action'], ['timeout-minutes', 'timeoutMinutes']]) {
          if (a[arg] !== undefined) cfg[key] = a[arg];
        }
        if (a['log-channel']) cfg.logChannel = a['log-channel'].id;
        const toggle = (arr, id) => { const i = arr.indexOf(id); if (i >= 0) arr.splice(i, 1); else arr.push(id); };
        if (a['whitelist-role']) toggle(cfg.whitelistRoles, a['whitelist-role'].id);
        if (a['whitelist-channel']) toggle(cfg.whitelistChannels, a['whitelist-channel'].id);
        if (a['allowed-domain']) toggle(cfg.allowedDomains, a['allowed-domain'].trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]);
        db.save();
      }
      return ctx.reply({ embeds: [emb(`**الحالة:** ${cfg.enabled ? '✅ مفعلة' : '❌ معطلة'}\n🔗 روابط: ${cfg.links ? 'منع' : 'سماح'} — دومينات مسموحة: ${cfg.allowedDomains.join(', ') || 'لا يوجد'}\n💬 سبام: ${cfg.spam ? `منع بعد ${cfg.spamCount} رسائل/${cfg.spamWindowSec} ثواني أو تكرار ${cfg.duplicateCount}` : 'سماح'}\n📣 منشن: ${cfg.mentions ? `أقصى ${cfg.maxMentions}` : 'سماح'}\n**الإجراء:** ${cfg.action === 'timeout' ? `حذف + تايم ${cfg.timeoutMinutes} دقيقة` : `حذف، وتايم بعد ${cfg.strikesForTimeout} مخالفات`}\n**اللوج:** ${cfg.logChannel ? `<#${cfg.logChannel}>` : 'لا يوجد'}`, '🛡️ Automod')], ephemeral: true });
    },
  },
  {
    name: 'schedule', description: 'تذكيرات وفعاليات مجدولة', prefix: ['تذكير'],
    prefixPresets: { 'تذكير': { sub: 'تذكير' } },
    subs: [
      { name: 'تذكير', description: 'إنشاء تذكير بعد مدة', options: [
        { name: 'duration', type: 'string', description: 'المدة مثل 30m أو 2h أو 1d', required: true },
        { name: 'text', type: 'string', description: 'نص التذكير', required: true, rest: true, maxLength: 1000 },
        { name: 'channel', type: 'channel', description: 'روم التذكير', channelTypes: textTypes },
      ] },
      { name: 'فعالية', description: 'للإدارة: جدولة فعالية', perm: 'ManageGuild', options: [
        { name: 'duration', type: 'string', description: 'تبدأ بعد مثل 2h أو 1d', required: true },
        { name: 'title', type: 'string', description: 'عنوان الفعالية', required: true, maxLength: 200 },
        { name: 'text', type: 'string', description: 'وصف الفعالية', maxLength: 1000 },
        { name: 'channel', type: 'channel', description: 'روم الفعالية', channelTypes: textTypes },
        { name: 'role', type: 'role', description: 'رتبة يتم منشنها عند البدء' },
      ] },
      { name: 'قائمة', description: 'عرض المجدول القادم', options: [] },
      { name: 'حذف', description: 'حذف عنصر مجدول برقمه من القائمة', options: [{ name: 'id', type: 'string', description: 'آيدي العنصر', required: true }] },
    ],
    async run(ctx) {
      const list = scheduleStore(db.guild(ctx.guild.id));
      if (ctx.sub === 'قائمة') {
        const rows = [...list].sort((a, b) => a.at - b.at).slice(0, 20).map((x) => `\`${x.id}\` ${x.kind === 'event' ? '📅' : '⏰'} <t:${Math.floor(x.at / 1000)}:R> — ${x.title || x.text?.slice(0, 80)} — <#${x.channelId}>`);
        return ctx.reply({ embeds: [emb(rows.join('\n') || 'لا يوجد شيء مجدول.', '🗓️ المجدول')], ephemeral: true });
      }
      if (ctx.sub === 'حذف') {
        const i = list.findIndex((x) => x.id === ctx.args.id && (x.userId === ctx.user.id || ctx.member.permissions.has('ManageGuild')));
        if (i < 0) return ctx.err('ما لقيت العنصر أو ليس لك.');
        list.splice(i, 1); db.save();
        return ctx.ok('تم حذف العنصر المجدول.');
      }
      const ms = parseDuration(ctx.args.duration);
      if (!ms || ms < 60000) return ctx.err('المدة غير صحيحة أو أقل من دقيقة. أمثلة: 30m أو 2h أو 1d');
      if (ms > 365 * 864e5) return ctx.err('الحد الأقصى سنة.');
      const item = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        kind: ctx.sub === 'فعالية' ? 'event' : 'reminder',
        title: ctx.args.title || null,
        text: ctx.args.text || '',
        channelId: (ctx.args.channel || ctx.channel).id,
        userId: ctx.user.id,
        roleId: ctx.args.role?.id || null,
        at: Date.now() + ms,
      };
      list.push(item); db.save();
      if (item.kind === 'event') {
        await (ctx.args.channel || ctx.channel).send({ embeds: [emb(`📅 **${item.title}**\n${item.text || ''}\nتبدأ <t:${Math.floor(item.at / 1000)}:R>`, 'فعالية مجدولة')] }).catch(logger.catch('event-announce'));
      }
      return ctx.ok(`تمت الجدولة بعد **${fmtDuration(ms)}** في <#${item.channelId}> — الآيدي \`${item.id}\``);
    },
  },
  {
    name: 'backup', description: 'نسخ احتياطي واستعادة إعدادات وقنوات ورتب السيرفر', perm: 'Administrator', check: adminOnly, cooldown: 10,
    prefix: ['نسخة-احتياطية'], prefixPresets: { 'نسخة-احتياطية': { sub: 'انشاء' } },
    subs: [
      { name: 'انشاء', description: 'إنشاء نسخة احتياطية وإرسال ملفها', options: [{ name: 'label', type: 'string', description: 'اسم/وصف النسخة', maxLength: 100 }] },
      { name: 'قائمة', description: 'عرض النسخ المحفوظة', options: [] },
      { name: 'معاينة', description: 'معاينة نسخة: الموجود والناقص والتحذيرات قبل الاستعادة', options: [{ name: 'file', type: 'string', description: 'اسم ملف النسخة من القائمة', required: true }] },
      { name: 'استعادة', description: 'استعادة نسخة (إنشاء الناقص، بدون حذف أبداً)', options: [
        { name: 'file', type: 'string', description: 'اسم ملف النسخة من القائمة', required: true },
        { name: 'update-existing', type: 'boolean', description: 'تحديث الرتب/القنوات الموجودة أيضاً' },
        { name: 'restore-settings', type: 'boolean', description: 'استعادة إعدادات البوت (افتراضي نعم)' },
        { name: 'restore-emojis', type: 'boolean', description: 'استعادة الإيموجي الناقص' },
      ] },
      { name: 'استيراد', description: 'استيراد ملف نسخة JSON مرفق وحفظه', options: [{ name: 'file', type: 'attachment', description: 'ملف النسخة JSON', required: true }] },
      { name: 'حذف', description: 'حذف نسخة محفوظة', options: [{ name: 'file', type: 'string', description: 'اسم ملف النسخة', required: true }] },
    ],
    async run(ctx) {
      if (ctx.sub === 'انشاء') {
        await ctx.defer(true);
        const { name, snap } = saveBackup(ctx.guild, ctx.args.label);
        return ctx.reply(withDashboard({
          content: `✅ تم إنشاء نسخة احتياطية: \`${name}\`${snap.label ? ` (${snap.label})` : ''}\nالرتب: ${snap.roles.length} — القنوات: ${snap.channels.length} — إيموجي: ${snap.emojis.length} — بدون توكنات برودكاست.`,
          files: [new AttachmentBuilder(Buffer.from(JSON.stringify(snap, null, 2)), { name })],
          ephemeral: true,
        }, ctx.guild.id, 'backups', '💾 إدارة النسخ في الموقع'));
      }
      if (ctx.sub === 'قائمة') {
        const rows = backupInfo(ctx.guild.id).map((b, i) => `**${i + 1}.** \`${b.file}\`${b.label ? ` — ${b.label}` : ''} — رتب ${b.roles ?? '?'} / قنوات ${b.channels ?? '?'} — ${Math.round((b.size || 0) / 1024)}KB${b.corrupt ? ' ⚠️ تالفة' : ''}`);
        return ctx.reply(withDashboard({ embeds: [emb(rows.join('\n') || 'لا توجد نسخ محفوظة.', '💾 النسخ الاحتياطية')], ephemeral: true }, ctx.guild.id, 'backups', '💾 إدارة النسخ في الموقع'));
      }
      if (ctx.sub === 'استيراد') {
        const att = ctx.args.file;
        if (!att || !String(att.name || '').endsWith('.json')) return ctx.err('ارفع ملف نسخة بصيغة JSON.');
        if (att.size > 5 * 1024 * 1024) return ctx.err('الملف أكبر من 5MB.');
        await ctx.defer(true);
        let snap;
        try {
          const res = await fetch(att.url, { signal: AbortSignal.timeout(15000) });
          if (!res.ok) throw new Error(String(res.status));
          snap = JSON.parse(await res.text());
        } catch (e) { return ctx.err('تعذر قراءة الملف: ' + e.message); }
        const err = validateSnapshot(snap);
        if (err) return ctx.err(err);
        const { name } = saveBackup(ctx.guild, snap.label || 'مستوردة', snap);
        const prev = previewSnapshot(ctx.guild, snap);
        return ctx.ok(`تم استيراد النسخة وحفظها باسم \`${name}\`. الناقص: رتب ${prev.roles.missing} / قنوات ${prev.channels.missing}. عاينها بـ /backup معاينة قبل الاستعادة.`);
      }
      let safe, snap;
      try { ({ safe, snap } = readBackup(ctx.guild.id, ctx.args.file)); } catch (e) { return ctx.err(e.message); }
      if (ctx.sub === 'معاينة') {
        const prev = previewSnapshot(ctx.guild, snap);
        return ctx.reply(withDashboard({ embeds: [emb(
          `**الملف:** \`${safe}\`${prev.label ? ` — ${prev.label}` : ''}\n**من سيرفر:** ${prev.fromGuild || '—'}${prev.sameGuild ? ' (نفس السيرفر)' : ''} — ${prev.createdAt || ''}\n` +
          `🎭 **رتب:** ${prev.roles.total} (موجود ${prev.roles.existing} / ناقص ${prev.roles.missing})\n#️⃣ **قنوات:** ${prev.channels.total} (موجود ${prev.channels.existing} / ناقص ${prev.channels.missing})\n` +
          `😀 **إيموجي:** ${prev.emojis} — ⚙️ **إعدادات بوت:** ${prev.hasSettings ? 'نعم' : 'لا'}\n` +
          (prev.warnings.length ? `\n⚠️ ${prev.warnings.join('\n⚠️ ')}` : ''),
          '🔎 معاينة النسخة الاحتياطية')], ephemeral: true }, ctx.guild.id, 'backups', '💾 إدارة النسخ في الموقع'));
      }
      if (ctx.sub === 'حذف') {
        if (!(await confirm(ctx, `حذف النسخة ${safe}؟`))) return;
        fs.unlinkSync(path.join(backupDir(ctx.guild.id), safe));
        return ctx.ok('تم حذف النسخة.');
      }
      const prev = previewSnapshot(ctx.guild, snap);
      const warn = prev.adminRoles.length ? `\n⚠️ فيها رتب Administrator: ${prev.adminRoles.join('، ')}` : '';
      if (!(await confirm(ctx, `استعادة ${safe}؟ سيُنشأ الناقص (رتب ${prev.roles.missing} / قنوات ${prev.channels.missing})${ctx.args['update-existing'] ? ' وسيُحدّث الموجود' : ''}، وستُحفظ نسخة تلقائية من الحالة الحالية أولاً، بدون حذف أي شيء.${warn}`))) return;
      await ctx.defer(true);
      const auto = saveBackup(ctx.guild, 'قبل الاستعادة تلقائياً');
      const r = await restoreSnapshot(ctx, snap, {
        updateExisting: !!ctx.args['update-existing'],
        restoreSettings: ctx.args['restore-settings'] !== false,
        restoreEmojis: !!ctx.args['restore-emojis'],
      });
      return ctx.ok(`تمت الاستعادة. رتب جديدة ${r.rolesCreated} / محدثة ${r.rolesUpdated} — قنوات جديدة ${r.channelsCreated} / محدثة ${r.channelsUpdated} — إيموجي ${r.emojisCreated} — تعذر ${r.skipped}.\nنسخة ما قبل الاستعادة: \`${auto.name}\``);
    },
  },
  {
    name: 'identity', description: 'هوية البوت في هذا السيرفر: لقب وصورة وبانر وbio', perm: 'ManageGuild', check: adminOnly, cooldown: 10,
    subs: [
      { name: 'عرض', description: 'عرض هوية البوت الحالية في السيرفر', options: [] },
      { name: 'ضبط', description: 'ضبط لقب/صورة/بانر/bio البوت في هذا السيرفر فقط', options: [
        { name: 'nick', type: 'string', description: 'لقب البوت في السيرفر (حتى 32 حرف)', maxLength: 32 },
        { name: 'bio', type: 'string', description: 'نبذة البوت في السيرفر', maxLength: 320 },
        { name: 'avatar-url', type: 'string', description: 'رابط https لصورة البوت في السيرفر (512x512)' },
        { name: 'banner-url', type: 'string', description: 'رابط https لبانر البوت في السيرفر (680x240)' },
        { name: 'accent-color', type: 'string', description: 'لون هوية hex للترحيب/الموقع' },
      ] },
      { name: 'مسح', description: 'مسح الهوية المخصصة والرجوع للهوية العامة', options: [] },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const c = identity.cfg(G);
      if (ctx.sub === 'عرض') {
        const e = emb(
          `**اللقب:** ${c.nick || identity.displayName(ctx.guild.id) + ' (عام)'}\n**Bio:** ${c.bio || '—'}\n` +
          `**الصورة:** ${c.avatarUrl || 'العامة'}\n**البانر:** ${c.bannerUrl || 'العام'}\n**لون الهوية:** ${c.accentColor || '—'}\n` +
          `**آخر تطبيق:** ${c.appliedAt ? `<t:${Math.floor(c.appliedAt / 1000)}:R>` : 'لم يُطبق بعد'}\n` +
          `ℹ️ ديسكورد يتيح للبوت صورة وبانر وbio مختلفة في كل سيرفر؛ لو رفضها سيرفر معين يطبق البوت اللقب والـbio ويحفظ الصور للترحيب/الموقع.`,
          `🪪 هوية ${identity.displayName(ctx.guild.id)} في ${ctx.guild.name}`,
        );
        if (c.bannerUrl) e.setImage(c.bannerUrl);
        if (c.avatarUrl) e.setThumbnail(c.avatarUrl);
        return ctx.reply(withDashboard({ embeds: [e], ephemeral: true }, ctx.guild.id, 'identity', '🪪 تعديل الهوية في الموقع'));
      }
      if (ctx.sub === 'مسح') {
        if (!(await confirm(ctx, 'مسح هوية البوت المخصصة في هذا السيرفر والرجوع للاسم والصورة العامة؟'))) return;
        await ctx.defer(true);
        await identity.clearIdentity(ctx.client, ctx.guild, `مسح هوية بواسطة ${ctx.user.username}`);
        return ctx.ok('تم مسح الهوية المخصصة في هذا السيرفر.');
      }
      const input = {};
      if (ctx.args.nick !== undefined) input.nick = ctx.args.nick;
      if (ctx.args.bio !== undefined) input.bio = ctx.args.bio;
      if (ctx.args['avatar-url'] !== undefined) input.avatarUrl = ctx.args['avatar-url'];
      if (ctx.args['banner-url'] !== undefined) input.bannerUrl = ctx.args['banner-url'];
      if (ctx.args['accent-color'] !== undefined) input.accentColor = ctx.args['accent-color'];
      if (!Object.keys(input).length) return ctx.err('حدد لقب أو bio أو رابط صورة/بانر أو لون.');
      await ctx.defer(true);
      try {
        const r = await identity.applyIdentity(ctx.client, ctx.guild, input, { reason: `هوية سيرفر بواسطة ${ctx.user.username}` });
        return ctx.reply(withDashboard({ embeds: [emb(`✅ تم تطبيق هوية **${identity.displayName(ctx.guild.id)}** في هذا السيرفر.${r.warning ? `\n⚠️ ${r.warning}` : ''}`, '🪪 الهوية المخصصة')], ephemeral: true }, ctx.guild.id, 'identity', '🪪 تعديل الهوية في الموقع'));
      } catch (e) {
        return ctx.err('تعذر تطبيق الهوية: ' + String(e.message || e).slice(0, 300));
      }
    },
  },
  {
    name: 'custom', description: 'الأوامر المخصصة: إضافة/حذف/قائمة/تفعيل', perm: 'ManageGuild', check: adminOnly,
    subs: [
      { name: 'اضافة', description: 'إضافة أمر مخصص يبدأ ببرفكس البوت', options: [
        { name: 'name', type: 'string', description: 'اسم الأمر بدون برفكس وبدون مسافات', required: true, maxLength: 32 },
        { name: 'response', type: 'string', description: 'الرد ({user} {server} {channel} {count})', required: true, maxLength: 1900 },
        { name: 'cooldown', type: 'integer', description: 'ثواني التهدئة', min: 0, max: 3600 },
      ] },
      { name: 'حذف', description: 'حذف أمر مخصص', options: [{ name: 'name', type: 'string', description: 'اسم الأمر', required: true }] },
      { name: 'قائمة', description: 'عرض الأوامر المخصصة', options: [] },
      { name: 'تفعيل', description: 'تفعيل أو تعطيل أمر مخصص', options: [
        { name: 'name', type: 'string', description: 'اسم الأمر', required: true },
        { name: 'enabled', type: 'boolean', description: 'مفعل؟', required: true },
      ] },
    ],
    async run(ctx) {
      const store = customStore(db.guild(ctx.guild.id));
      const name = String(ctx.args.name || '').trim().toLowerCase().replace(/^\$/, '');
      if (ctx.sub === 'قائمة') {
        const rows = Object.entries(store).map(([n, c]) => `\`${settings.prefix}${n}\` ${c.enabled ? '✅' : '⏸️'} — استخدام ${c.uses || 0} — ${String(c.response).slice(0, 80)}`);
        return ctx.reply({ embeds: [emb(rows.join('\n').slice(0, 3900) || 'لا توجد أوامر مخصصة. أضفها من هنا أو من لوحة التحكم.', '🧩 الأوامر المخصصة')], ephemeral: true });
      }
      if (!validCustomName(name)) return ctx.err('اسم غير صالح أو محجوز لأمر أساسي. استخدم كلمة واحدة بدون مسافات.');
      if (ctx.sub === 'اضافة') {
        store[name] = { response: ctx.args.response, enabled: true, cooldownSec: ctx.args.cooldown ?? 5, uses: store[name]?.uses || 0, createdBy: ctx.user.id, updatedAt: Date.now() };
        db.save();
        return ctx.ok(`تم حفظ الأمر \`${settings.prefix}${name}\` وسيعمل فوراً.`);
      }
      if (!store[name]) return ctx.err('الأمر غير موجود.');
      if (ctx.sub === 'حذف') { delete store[name]; db.save(); return ctx.ok(`تم حذف \`${settings.prefix}${name}\`.`); }
      store[name].enabled = ctx.args.enabled; db.save();
      return ctx.ok(`${ctx.args.enabled ? '✅ تم تفعيل' : '⏸️ تم تعطيل'} \`${settings.prefix}${name}\`.`);
    },
  },
  {
    name: 'id', description: 'بطاقة هوية: مستوى الرسائل والصوت والترتيب', prefix: ['id', 'ايدي'], prefixChar: '#', cooldown: 5,
    options: [
      { name: 'member', type: 'user', description: 'العضو' },
      { name: 'theme', type: 'string', description: 'ثيم البطاقة', choices: THEME_LIST.map((t) => [`${t.num} - ${t.name}`, t.id]) },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const c = xp.cfg(G);
      if (c.idCardEnabled === false) return ctx.err('بطاقة الهوية معطلة من الإدارة.');
      const u = ctx.args.member || ctx.user;
      const member = await ctx.guild.members.fetch(u.id).catch(() => null);
      const theme = resolveTheme(ctx.args.theme || c.idCardTheme);
      let avatarBuffer = null;
      try {
        const url = (member || u).displayAvatarURL({ extension: 'png', size: 256 });
        const res = await fetch(url);
        if (res.ok) avatarBuffer = Buffer.from(await res.arrayBuffer());
      } catch (e) { logger.warn('id-avatar', e.message); }
      let backgroundBuffer = null;
      if (c.idCardBackground === 'custom' && c.idCardBackgroundUrl) {
        try {
          const v = String(c.idCardBackgroundUrl);
          if (v.startsWith('data:image/')) backgroundBuffer = Buffer.from(v.split(',')[1] || '', 'base64');
          else if (/^https:\/\//.test(v)) { const r = await fetch(v); if (r.ok) backgroundBuffer = Buffer.from(await r.arrayBuffer()); }
          if (backgroundBuffer && backgroundBuffer.length > 8 * 1024 * 1024) backgroundBuffer = null;
        } catch (e) { logger.warn('id-background', e.message); }
      }
      const data = idData(G, u.id, c.voiceXpPerMinute);
      const png = await makeIdCard({ displayName: member?.displayName || u.globalName || u.username, username: u.username, avatarBuffer, serverName: ctx.guild.name, theme: theme.id, data, background: c.idCardBackground || 'faryal', backgroundBuffer });
      return ctx.reply({ content: `🪪 بطاقة هوية <@${u.id}> — ثيم ${theme.num} ${theme.name}`, files: [new AttachmentBuilder(png, { name: 'id-card.png' })], allowedMentions: { parse: [] } });
    },
  },
  {
    name: 'خط', description: 'نص كصورة بخط serif رفيع أنيق — اكتب: خط FARYAL (5 ستايلات)', prefix: ['خط'], prefixChar: '#', barePrefix: ['خط'], bareMaxLength: 40, bareMaxWords: 4, cooldown: 5,
    options: [
      { name: 'text', type: 'string', description: 'النص المراد تحويله لصورة خط', required: true, rest: true, maxLength: 80 },
      { name: 'style', type: 'string', description: 'ستايل الخط', choices: STYLE_LIST.map((t) => [`${t.num} - ${t.name}`, t.id]) },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const c = xp.cfg(G);
      if (c.fontEnabled === false) return ctx.err('أمر الخط معطل من الإدارة.');
      // الأساسي بدون #: خط <نص> أو خط 3 <نص> لاختيار الستايل برقمه (و#خط يعمل أيضًا)
      let raw = String(ctx.args.text || '').trim();
      let styleArg = ctx.args.style;
      if (!ctx.isSlash) {
        const m = raw.match(/^([1-5])\s+([\s\S]+)$/);
        if (m) { styleArg = m[1]; raw = m[2]; }
      }
      const text = cleanFontText(raw);
      if (!text) return ctx.err('اكتب نصًا بعد الأمر، مثال: `خط FARYAL` أو `خط 3 فيريال`');
      const style = resolveStyle(styleArg || c.fontStyle);
      await ctx.defer();
      const png = await makeFontArt({ text, style: style.id, weight: c.fontWeight, serverName: ctx.guild.name });
      return ctx.reply({ content: `✒️ ستايل ${style.num} ${style.name} — جرّب: \`خط 1 ${text.slice(0, 30)}\` لستايل آخر`, files: [new AttachmentBuilder(png, { name: 'font-art.png' })], allowedMentions: { parse: [] } });
    },
  },
  {
    name: 'dashboard', description: 'رابط موقع ولوحة تحكم البوت', perm: 'ManageGuild', check: adminOnly,
    subs: [
      { name: 'رابط', description: 'عرض رابط اللوحة وحالة OAuth', options: [] },
      { name: 'حالة', description: 'حالة إعدادات الموقع', options: [] },
    ],
    async run(ctx) {
      const url = process.env.DASHBOARD_URL || `http://localhost:${process.env.DASHBOARD_PORT || process.env.PORT || 3000}`;
      const oauth = !!(process.env.CLIENT_SECRET && process.env.SESSION_SECRET && process.env.REDIRECT_URI);
      return ctx.reply(withDashboard({ embeds: [emb(`🌐 **الموقع/اللوحة:** ${url}\n🔐 **Discord OAuth:** ${oauth ? '✅ مضبوط' : '❌ يحتاج CLIENT_SECRET وSESSION_SECRET وREDIRECT_URI في البيئة'}\n➕ من الموقع تقدر تضيف البوت لسيرفراتك، تعدل الإعدادات، وتدير الأوامر المخصصة.`, '🖥️ لوحة التحكم')], ephemeral: true }, ctx.guild.id, 'features', '🖥️ فتح لوحة التحكم'));
    },
  },
];

module.exports = {
  commands, init, onReady,
  automodCfg, automodCheck, makeSnapshot, restoreSnapshot, sanitizeSettings, validateSnapshot, previewSnapshot, saveBackup, readBackup, backupInfo, listBackups, remapIds,
  customStore, validCustomName, runCustomCommand, statsEmbed, analyticsEmbed, levelEmbed, voiceEligible, voiceTick, voiceSessions, updateCounters, fmtVoice,
};
