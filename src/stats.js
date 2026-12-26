const db = require('./db');
// تحليلات سيرفر (نمط Statbot): رسائل/صوت/نمو أعضاء/قنوات + عدادات قنوات.
function dayKey(date = new Date()) { return date.toISOString().slice(0, 10); }
function weekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d - yearStart) / 864e5) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
const DEFAULT_CFG = {
  enabled: true, channel: null, dailyHourUtc: 0, weeklyDayUtc: 1, lastDaily: null, lastWeekly: null,
  counters: { enabled: false, membersChannel: null, botsChannel: null, messagesChannel: null, voiceChannel: null, intervalMin: 10, lastUpdateAt: 0 },
};
function cfg(G) {
  const c = (G.statsCfg ??= JSON.parse(JSON.stringify(DEFAULT_CFG)));
  for (const [k, v] of Object.entries(DEFAULT_CFG)) if (c[k] === undefined) c[k] = JSON.parse(JSON.stringify(v));
  c.counters = { ...DEFAULT_CFG.counters, ...(c.counters || {}) };
  return c;
}
function store(G) {
  const s = (G.stats ??= { days: {}, weeks: {}, totalMessages: 0, totalJoins: 0, totalLeaves: 0, totalVoiceSeconds: 0, lastMemberCount: null });
  s.totalVoiceSeconds ??= 0;
  if (s.lastMemberCount === undefined) s.lastMemberCount = null;
  return s;
}
function bucket(map, key) {
  const b = (map[key] ??= { messages: 0, joins: 0, leaves: 0, users: {}, channels: {}, voiceSeconds: 0, voiceUsers: {}, voiceChannels: {}, memberCount: null });
  b.voiceSeconds ??= 0; b.voiceUsers ??= {}; b.voiceChannels ??= {};
  if (b.memberCount === undefined) b.memberCount = null;
  return b;
}
function prune(map, keep) {
  const keys = Object.keys(map).sort().reverse();
  for (const k of keys.slice(keep)) delete map[k];
}
function touchMemberCount(s, memberCount, date) {
  if (!Number.isFinite(memberCount)) return;
  s.lastMemberCount = memberCount;
  bucket(s.days, dayKey(date)).memberCount = memberCount;
  bucket(s.weeks, weekKey(date)).memberCount = memberCount;
}
function recordMessage(guildId, userId, channelId, date = new Date(), memberCount = null) {
  return db.transaction(() => {
    const G = db.guild(guildId);
    if (!cfg(G).enabled) return null;
    const s = store(G);
    s.totalMessages++;
    for (const b of [bucket(s.days, dayKey(date)), bucket(s.weeks, weekKey(date))]) {
      b.messages++;
      if (userId) b.users[userId] = (b.users[userId] || 0) + 1;
      if (channelId) b.channels[channelId] = (b.channels[channelId] || 0) + 1;
    }
    touchMemberCount(s, memberCount, date);
    prune(s.days, 370); prune(s.weeks, 60);
    return s;
  });
}
function recordMember(guildId, kind, date = new Date(), memberCount = null) {
  return db.transaction(() => {
    const G = db.guild(guildId);
    if (!cfg(G).enabled) return null;
    const s = store(G);
    if (kind === 'join') s.totalJoins++; else s.totalLeaves++;
    for (const b of [bucket(s.days, dayKey(date)), bucket(s.weeks, weekKey(date))]) {
      if (kind === 'join') b.joins++; else b.leaves++;
    }
    touchMemberCount(s, memberCount, date);
    prune(s.days, 370); prune(s.weeks, 60);
    return s;
  });
}
function recordVoice(guildId, userId, channelId, seconds, date = new Date(), memberCount = null) {
  const secs = Math.floor(Number(seconds) || 0);
  if (secs <= 0) return null;
  return db.transaction(() => {
    const G = db.guild(guildId);
    if (!cfg(G).enabled) return null;
    const s = store(G);
    s.totalVoiceSeconds += secs;
    for (const b of [bucket(s.days, dayKey(date)), bucket(s.weeks, weekKey(date))]) {
      b.voiceSeconds += secs;
      if (userId) b.voiceUsers[userId] = (b.voiceUsers[userId] || 0) + secs;
      if (channelId) b.voiceChannels[channelId] = (b.voiceChannels[channelId] || 0) + secs;
    }
    touchMemberCount(s, memberCount, date);
    prune(s.days, 370); prune(s.weeks, 60);
    return s;
  });
}
function topMap(map, limit = 10) {
  return Object.entries(map || {}).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id, count]) => ({ id, count }));
}
function topUsers(bucketData, limit = 10) { return topMap(bucketData?.users, limit); }
function emptyBucket() { return { messages: 0, joins: 0, leaves: 0, users: {}, channels: {}, voiceSeconds: 0, voiceUsers: {}, voiceChannels: {}, memberCount: null }; }
function summary(guildId, date = new Date()) {
  const G = db.guild(guildId);
  const s = store(G);
  const today = { ...emptyBucket(), ...(s.days[dayKey(date)] || {}) };
  const week = { ...emptyBucket(), ...(s.weeks[weekKey(date)] || {}) };
  const last7 = analytics(guildId, 7, date).series;
  return {
    today, week, last7,
    totalMessages: s.totalMessages, totalJoins: s.totalJoins, totalLeaves: s.totalLeaves,
    totalVoiceSeconds: s.totalVoiceSeconds || 0, lastMemberCount: s.lastMemberCount,
    topToday: topUsers(today), topWeek: topUsers(week),
    topChannelsToday: topMap(today.channels), topChannelsWeek: topMap(week.channels),
    topVoiceToday: topMap(today.voiceUsers), topVoiceWeek: topMap(week.voiceUsers),
  };
}
function analytics(guildId, days = 30, date = new Date()) {
  const n = Math.max(1, Math.min(365, Math.floor(days) || 30));
  const G = db.guild(guildId);
  const s = store(G);
  const series = [];
  const users = {}, channels = {}, voiceUsers = {}, voiceChannels = {};
  let lastKnownMembers = null;
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - (n - 1)));
  for (const [day, b] of Object.entries(s.days).sort()) {
    if (day < dayKey(start) && b.memberCount != null) lastKnownMembers = b.memberCount;
  }
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - i));
    const key = dayKey(d);
    const b = s.days[key] || emptyBucket();
    if (b.memberCount != null) lastKnownMembers = b.memberCount;
    series.push({
      day: key, messages: b.messages || 0, joins: b.joins || 0, leaves: b.leaves || 0,
      net: (b.joins || 0) - (b.leaves || 0), voiceSeconds: b.voiceSeconds || 0,
      voiceMinutes: Math.round((b.voiceSeconds || 0) / 60), memberCount: lastKnownMembers,
    });
    for (const [id, c] of Object.entries(b.users || {})) users[id] = (users[id] || 0) + c;
    for (const [id, c] of Object.entries(b.channels || {})) channels[id] = (channels[id] || 0) + c;
    for (const [id, c] of Object.entries(b.voiceUsers || {})) voiceUsers[id] = (voiceUsers[id] || 0) + c;
    for (const [id, c] of Object.entries(b.voiceChannels || {})) voiceChannels[id] = (voiceChannels[id] || 0) + c;
  }
  const totals = series.reduce((a, d) => ({
    messages: a.messages + d.messages, joins: a.joins + d.joins, leaves: a.leaves + d.leaves,
    net: a.net + d.net, voiceSeconds: a.voiceSeconds + d.voiceSeconds,
  }), { messages: 0, joins: 0, leaves: 0, net: 0, voiceSeconds: 0 });
  totals.voiceMinutes = Math.round(totals.voiceSeconds / 60);
  totals.activeUsers = Object.keys(users).length;
  totals.avgMessagesPerDay = Math.round((totals.messages / n) * 10) / 10;
  return {
    days: n, series, totals,
    topUsers: topMap(users), topChannels: topMap(channels),
    topVoiceUsers: topMap(voiceUsers), topVoiceChannels: topMap(voiceChannels),
    allTime: { messages: s.totalMessages, joins: s.totalJoins, leaves: s.totalLeaves, voiceSeconds: s.totalVoiceSeconds || 0, lastMemberCount: s.lastMemberCount },
    cfg: cfg(G),
  };
}
module.exports = { dayKey, weekKey, cfg, store, recordMessage, recordMember, recordVoice, topUsers, topMap, summary, analytics, DEFAULT_CFG };
