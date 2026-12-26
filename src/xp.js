const db = require('./db');
const bank = require('./modules/bank');
const logger = require('./logger');

// XP ومستويات: رسائل + صوت + ألعاب، مكافآت بنك ورتب مستوى (تجميع أو استبدال).
const DEFAULTS = {
  enabled: true,
  messageXpMin: 15,
  messageXpMax: 25,
  messageCooldownSec: 60,
  voiceEnabled: true,
  voiceXpPerMinute: 5,
  voiceRequireOthers: true, // لا XP صوتي لو العضو وحده (منع تجميع فارغ)
  voiceExcludeMuted: true, // لا XP لو كاتم/أصم بنفسه
  gameParticipationXp: 20,
  gameWinXp: 75,
  speedRoundWinXp: 15,
  coinsPerLevel: 100,
  announceChannel: null,
  announceInChannel: true,
  roleRewards: {}, // level -> roleId
  roleRewardsMode: 'stack', // stack: يحتفظ بكل رتب المكافآت | replace: الأعلى فقط
  cardEnabled: true,
  cardColor: '#5865f2',
  colorRolesEnabled: true,
  idCardEnabled: true,
  idCardTheme: 'faryal', // faryal|emerald|silver|violet|gold|blue
  fontEnabled: true,
  fontStyle: 'royal', // royal|emerald|gold|violet|chrome
  fontWeight: 'xthin', // xthin|thin|regular — سمك خط أمر «خط»
  idCardBackground: 'faryal', // faryal|none|custom — خلفية بطاقة id
  idCardBackgroundUrl: null, // رابط https أو data:image مرفوعة من الموقع
};
function cfg(G) { const c=(G.xpCfg ??= { ...DEFAULTS, roleRewards: {} }); for (const [k,v] of Object.entries(DEFAULTS)) if (c[k]===undefined) c[k]=Array.isArray(v)?[...v]:v&&typeof v==='object'?{...v}:v; return c; }
function store(G) { return (G.xp ??= { users: {} }); }
function userRec(G, uid) {
  const s = store(G);
  const u = (s.users[uid] ??= { xp: 0, level: 1, messages: 0, voiceMinutes: 0, gamePlays: 0, gameWins: 0, lastMessageXpAt: 0, sources: {} });
  u.voiceMinutes ??= 0; u.sources ??= {};
  return u;
}
const xpForLevel = (level) => 100 * Math.max(0, level - 1) ** 2;
function levelFromXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1);
}
function progress(xp) {
  const level = levelFromXp(xp);
  const cur = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, xp, intoLevel: xp - cur, needed: next - cur, nextLevelAt: next, percent: Math.min(100, Math.floor(((xp - cur) / (next - cur)) * 100)) };
}
function rewardLevels(c) {
  return Object.entries(c.roleRewards || {})
    .map(([lvl, roleId]) => ({ level: parseInt(lvl, 10), roleId }))
    .filter((x) => Number.isFinite(x.level) && x.level >= 1 && x.roleId)
    .sort((a, b) => a.level - b.level);
}
// الرتب المستحقة عند مستوى معين حسب الوضع.
function dueRewards(c, level) {
  const all = rewardLevels(c).filter((x) => x.level <= level);
  if (!all.length) return { add: [], remove: [] };
  if (c.roleRewardsMode === 'replace') {
    const top = all[all.length - 1];
    return { add: [top], remove: all.slice(0, -1) };
  }
  return { add: all, remove: [] };
}
function awardXp(guildId, userId, amount, source = 'message', meta = {}) {
  const n = Math.floor(Number(amount) || 0);
  if (!guildId || !userId || n <= 0) return null;
  return db.transaction(() => {
    const G = db.guild(guildId);
    const c = cfg(G);
    if (!c.enabled) return null;
    if (source === 'voice' && c.voiceEnabled === false) return null;
    const u = userRec(G, userId);
    const before = levelFromXp(u.xp);
    u.xp += n;
    u.level = levelFromXp(u.xp);
    u.sources[source] = (u.sources[source] || 0) + n;
    if (source === 'voice') u.voiceMinutes += Math.max(0, Math.floor(meta.voiceMinutes || 0));
    if (source === 'game-participation') u.gamePlays++;
    if (['game-win','speed-round-win','quiz-round-win','tournament-win'].includes(source)) u.gameWins++;
    const levelsGained = Math.max(0, u.level - before);
    const coins = levelsGained * Math.max(0, c.coinsPerLevel || 0);
    return { userId, amount: n, source, xp: u.xp, level: u.level, before, levelsGained, coins, progress: progress(u.xp) };
  });
}
async function applyLevelRewards(guild, result, fallbackChannel) {
  if (!guild || !result) return { addedRoles: [], removedRoles: [] };
  const G = db.guild(guild.id);
  const c = cfg(G);
  const due = dueRewards(c, result.level);
  const addedRoles = [], removedRoles = [];
  // نطبق الرتب حتى لو لم يرتفع المستوى الآن (تعويض رتبة أضيفت بعد الوصول للمستوى) فقط عند الارتفاع أو الإعطاء الإداري
  if (!result.levelsGained && result.source !== 'admin') return { addedRoles, removedRoles };
  if (result.coins > 0 && result.levelsGained) bank.add(guild.id, result.userId, result.coins);
  const member = await guild.members.fetch(result.userId).catch(() => null);
  if (member) {
    const has = (id) => (member.roles.cache.has ? member.roles.cache.has(id) : [...member.roles.cache.values()].some((r) => r.id === id));
    for (const { level, roleId } of due.add) {
      if (guild.roles.cache.has(roleId) && !has(roleId)) {
        const ok = await member.roles.add(roleId, `مكافأة مستوى ${level}`).then(() => true).catch((e) => { logger.warn('xp-role', e.message); return false; });
        if (ok) addedRoles.push(roleId);
      }
    }
    for (const { level, roleId } of due.remove) {
      if (has(roleId)) {
        const ok = await member.roles.remove(roleId, `استبدال مكافأة مستوى ${level} بالأعلى`).then(() => true).catch((e) => { logger.warn('xp-role-remove', e.message); return false; });
        if (ok) removedRoles.push(roleId);
      }
    }
  }
  if (result.levelsGained) {
    const ch = (c.announceChannel && guild.channels.cache.get(c.announceChannel)) || (c.announceInChannel ? fallbackChannel : null);
    if (ch && ch.isTextBased && ch.isTextBased()) {
      const roleText = addedRoles.length ? ` وحصل على ${addedRoles.map((id) => `<@&${id}>`).join(' ')}` : '';
      await ch.send({
        content: `🎉 <@${result.userId}> وصل للمستوى **${result.level}**!${result.coins ? ` وحصل على ${bank.money(guild.id, result.coins)}` : ''}${roleText}`,
        allowedMentions: { parse: ['users', 'roles'] },
      }).catch(logger.catch('xp-announce'));
    }
  }
  return { addedRoles, removedRoles };
}
async function awardXpInGuild(guild, userId, amount, source, fallbackChannel, meta) {
  const result = awardXp(guild.id, userId, amount, source, meta);
  if (result) result.rewards = await applyLevelRewards(guild, result, fallbackChannel);
  return result;
}
function leaderboard(guildId, limit = 10) {
  const users = store(db.guild(guildId)).users;
  return Object.entries(users)
    .map(([id, u]) => ({ id, ...u, level: levelFromXp(u.xp || 0) }))
    .sort((a, b) => b.xp - a.xp)
    .slice(0, limit);
}
module.exports = { DEFAULTS, cfg, store, userRec, xpForLevel, levelFromXp, progress, awardXp, awardXpInGuild, applyLevelRewards, leaderboard, rewardLevels, dueRewards };
