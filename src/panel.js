const db = require('./db');
const stats = require('./stats');
const xp = require('./xp');
const identity = require('./identity');

// منطق لوحة التحكم المتقدم: محاكاة (27)، حالة المميزات (29)، سجل تغييرات (30)، نسخ إعدادات (31).
function isPlain(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function diffValues(before, after, path = '', out = []) {
  if (JSON.stringify(before) === JSON.stringify(after)) return out;
  if (isPlain(before) && isPlain(after)) {
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      diffValues(before[k], after[k], path ? `${path}.${k}` : k, out);
    }
    return out;
  }
  out.push({ path, from: before === undefined ? null : before, to: after === undefined ? null : after });
  return out;
}
const SENSITIVE = /token|secret|password/i;
function redact(v) {
  if (Array.isArray(v)) return v.map(redact);
  if (isPlain(v)) {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = SENSITIVE.test(k) ? '[محجوب]' : redact(val);
    return out;
  }
  return typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : v;
}
function audit(G, user, action, changes = []) {
  const list = (G.panelAudit ??= []);
  const entry = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    at: Date.now(),
    userId: user?.id || null,
    username: user?.username || 'غير معروف',
    action,
    changes: redact(changes).map((c) => (c && SENSITIVE.test(c.path || '') ? { ...c, from: '[محجوب]', to: '[محجوب]' } : c)).slice(0, 100),
  };
  list.unshift(entry);
  G.panelAudit = list.slice(0, 200);
  db.save();
  return entry;
}
function auditLog(G, limit = 50) { return (G.panelAudit || []).slice(0, limit); }

// ---- 29: حالة كل ميزة والناقص ----
function featureStatus(guild, G) {
  const hasChannel = (id) => !!(id && guild.channels.cache.has(id));
  const hasRole = (id) => !!(id && guild.roles.cache.has(id));
  const xpCfg = xp.cfg(G);
  const statsCfg = stats.cfg(G);
  const idn = identity.cfg(G);
  const gw = G.giveawayCfg || {};
  const F = [];
  const add = (key, name, icon, status, detail, fix) => F.push({ key, name, icon, status, detail, fix: fix || null });
  add('welcome', 'الترحيب', '👋',
    !G.welcome || G.welcome.enabled === false ? 'off' : hasChannel(G.welcome.channel) ? 'ok' : 'missing',
    !G.welcome ? 'غير مضبوط' : G.welcome.enabled === false ? 'موقوف من الإعدادات' : hasChannel(G.welcome.channel) ? `روم <#${G.welcome.channel}>` : 'روم الترحيب محذوف/غير موجود',
    !G.welcome || (G.welcome.enabled !== false && !hasChannel(G.welcome.channel)) ? 'اختر روم ترحيب' : null);
  add('identity', 'هوية السيرفر', '🪪',
    idn.nick || idn.avatarUrl || idn.bannerUrl ? (idn.appliedAt ? 'ok' : 'missing') : 'off',
    idn.nick ? `اللقب: ${idn.nick}` : 'هوية عامة (بدون تخصيص)',
    idn.nick && !idn.appliedAt ? 'تطبيق الهوية الآن' : null);
  add('xp', 'XP والمستويات', '⭐',
    xpCfg.enabled ? 'ok' : 'off',
    xpCfg.enabled ? `رسالة ${xpCfg.messageXpMin}-${xpCfg.messageXpMax}، صوت ${xpCfg.voiceEnabled === false ? 'معطل' : (xpCfg.voiceXpPerMinute ?? 5) + '/دقيقة'}` : 'معطل',
    !xpCfg.enabled ? 'تفعيل XP' : null);
  const rewards = xp.rewardLevels(xpCfg);
  const badRewards = rewards.filter((r) => !hasRole(r.roleId));
  add('role-rewards', 'مكافآت رتب المستويات', '🎖️',
    !rewards.length ? 'off' : badRewards.length ? 'missing' : 'ok',
    !rewards.length ? 'لا رتب مكافآت مضبوطة' : `${rewards.length} رتبة (${xpCfg.roleRewardsMode === 'replace' ? 'الأعلى فقط' : 'تجميع'})${badRewards.length ? ` — ${badRewards.length} محذوفة` : ''}`,
    badRewards.length ? 'حذف المكافآت المحذوفة' : null);
  add('analytics', 'التحليلات والعدادات', '📈',
    !statsCfg.enabled ? 'off' : statsCfg.counters.enabled && ![statsCfg.counters.membersChannel, statsCfg.counters.messagesChannel, statsCfg.counters.voiceChannel].some(hasChannel) ? 'missing' : 'ok',
    statsCfg.enabled ? `تسجيل نشط${statsCfg.counters.enabled ? ' + عدادات قنوات' : ''}` : 'التسجيل معطل',
    !statsCfg.enabled ? 'تفعيل التحليلات' : null);
  add('automod', 'Automod', '🛡️', G.automod?.enabled ? 'ok' : 'off',
    G.automod?.enabled ? 'روابط/سبام/منشن حسب الإعداد' : 'معطل', !G.automod?.enabled ? 'تفعيل Automod' : null);
  add('giveaways', 'الجيف أواي', '🎁', gw.enabled === false ? 'off' : 'ok',
    gw.enabled === false ? 'معطل' : `شغال — ${Object.values(G.giveaways || {}).filter((g) => !g.ended && !g.cancelled).length} سحب جارٍ`,
    gw.enabled === false ? 'تفعيل الجيف أواي' : null);
  add('greetings', 'التحيات التلقائية', '💬', G.greetings?.enabled === false ? 'off' : 'ok',
    G.greetings?.enabled === false ? 'معطلة' : 'السلام/باك وغيرها', G.greetings?.enabled === false ? 'تفعيل التحيات' : null);
  add('custom-commands', 'الأوامر المخصصة', '🧩', Object.keys(G.customCommands || {}).length ? 'ok' : 'off',
    `${Object.keys(G.customCommands || {}).length} أمر مخصص`, null);
  add('games', 'الألعاب والبطولات', '🎮', 'ok',
    G.games?.channel ? `روم <#${G.games.channel}>` : 'أي روم', null);
  return F;
}
// إصلاح بضغطة: إجراءات آمنة فقط (تفعيل/تنظيف مراجع محذوفة)، بدون حذف محتوى.
function fixFeature(guild, G, key) {
  switch (key) {
    case 'xp': xp.cfg(G).enabled = true; return 'تم تفعيل XP.';
    case 'analytics': stats.cfg(G).enabled = true; return 'تم تفعيل التحليلات.';
    case 'automod': (G.automod ??= {}).enabled = true; return 'تم تفعيل Automod.';
    case 'giveaways': (G.giveawayCfg ??= {}).enabled = true; return 'تم تفعيل الجيف أواي.';
    case 'greetings': (G.greetings ??= {}).enabled = true; return 'تم تفعيل التحيات.';
    case 'role-rewards': {
      const c = xp.cfg(G);
      let removed = 0;
      for (const [lvl, roleId] of Object.entries(c.roleRewards || {})) {
        if (!guild.roles.cache.has(roleId)) { delete c.roleRewards[lvl]; removed++; }
      }
      return `تم حذف ${removed} مكافأة رتبة محذوفة.`;
    }
    case 'welcome': {
      const firstText = [...guild.channels.cache.values()].find((c) => c.type === 0 && c.viewable !== false);
      if (!firstText) throw new Error('لا يوجد روم نصي متاح لاختياره للترحيب.');
      G.welcome = { ...(G.welcome || {}), channel: firstText.id, message: G.welcome?.message || 'أهلاً بك {user} في {server}، أنت العضو رقم {count}', embed: true, card: true };
      return `تم ضبط روم الترحيب إلى #${firstText.name}. غيّره من الإعدادات لو عايز روم تاني.`;
    }
    default: throw new Error('لا يوجد إصلاح تلقائي لهذه الميزة.');
  }
}

// ---- 27: محاكاة إعدادات قبل التطبيق (بدون حفظ) ----
function simulate(guild, G, clean) {
  const before = {};
  const after = {};
  for (const key of Object.keys(clean)) { before[key] = G[key] ?? null; after[key] = { ...(isPlain(G[key]) ? G[key] : {}), ...clean[key] }; }
  const changes = diffValues(before, after);
  const warnings = [];
  const effects = [];
  const w = clean.welcome;
  if (w) {
    if (!w.channel) warnings.push('الترحيب بدون روم صالح: لن تُرسل رسائل ترحيب.');
    else effects.push(`رسالة ترحيب تجريبية: "${String(w.message || '').replace(/\{user\}/g, '@عضو').replace(/\{server\}/g, guild.name).replace(/\{count\}/g, String(guild.memberCount))}" في <#${w.channel}>`);
  }
  const x = clean.xpCfg;
  if (x) {
    if (x.enabled === false) warnings.push('XP سيتعطل: لا XP رسائل/صوت/ألعاب ولا مكافآت مستوى.');
    if (x.voiceEnabled !== false && x.enabled !== false) effects.push(`XP صوتي: ${x.voiceXpPerMinute ?? 5} كل دقيقة${x.voiceRequireOthers === false ? ' حتى لو وحده' : ' بشرط وجود عضو آخر'}${x.voiceExcludeMuted === false ? '' : ' واستبعاد الكاتم'}.`);
    const rewards = xp.rewardLevels(x);
    if (rewards.length) effects.push(`مكافآت رتب: ${rewards.map((r) => `مستوى ${r.level} ← <@&${r.roleId}>`).join('، ')} (${x.roleRewardsMode === 'replace' ? 'الأعلى فقط' : 'تجميع'}).`);
    if ((x.messageXpMax ?? 0) < (x.messageXpMin ?? 0)) warnings.push('أعلى XP رسالة أقل من الأدنى؛ سيُرفع للأدنى.');
  }
  const st = clean.statsCfg;
  if (st) {
    if (st.enabled === false) warnings.push('التحليلات ستتوقف عن التسجيل.');
    if (st.counters?.enabled) {
      const s = stats.summary(guild.id);
      effects.push(`عدادات ستظهر: أعضاء ${guild.memberCount}، رسائل اليوم ${s.today.messages}، تحديث كل ${st.counters.intervalMin || 10} دقيقة.`);
      if (![st.counters.membersChannel, st.counters.botsChannel, st.counters.messagesChannel, st.counters.voiceChannel].some(Boolean)) warnings.push('العدادات مفعلة بدون أي قناة عداد مختارة.');
    }
  }
  const idn = clean.identity;
  if (idn) {
    effects.push(`هوية السيرفر ستصبح: لقب "${idn.nick || '(عام)'}"${idn.avatarUrl ? ' + صورة خاصة' : ''}${idn.bannerUrl ? ' + بانر خاص' : ''}${idn.bio ? ` + bio "${String(idn.bio).slice(0, 80)}"` : ''}.`);
    if (idn.avatarUrl || idn.bannerUrl) warnings.push('تطبيق الصورة/البانر يعتمد على قبول Discord لهذا السيرفر؛ عند الرفض يُطبق اللقب والـbio فقط.');
  }
  if (clean.automod?.enabled) effects.push('Automod سيحذف الروابط/السبام/المنشن الجماعي حسب الإعداد (الإدارة مستثناة).');
  if (clean.giveawayCfg?.enabled === false) warnings.push('الجيف أواي سيتعطل: لن تُنشأ سحوبات جديدة.');
  if (clean.greetings?.enabled === false) warnings.push('ردود التحيات التلقائية ستتوقف.');
  return { changes, warnings, effects, willSave: false };
}

// ---- 31: نسخ إعدادات بين سيرفرات (تنقية آيديات غير موجودة في الهدف) ----
const CLONE_SECTIONS = ['welcome', 'xpCfg', 'automod', 'statsCfg', 'games', 'greetings', 'giveawayCfg', 'identity', 'customCommands', 'keywords'];
function cloneSettings(sourceG, targetGuild, sections) {
  const wanted = (sections && sections.length ? sections : CLONE_SECTIONS).filter((s) => CLONE_SECTIONS.includes(s));
  const hasChannel = (id) => !!(id && targetGuild.channels.cache.has(id));
  const hasRole = (id) => !!(id && targetGuild.roles.cache.has(id));
  const out = {};
  const notes = [];
  for (const key of wanted) {
    if (sourceG[key] === undefined) continue;
    const v = JSON.parse(JSON.stringify(sourceG[key]));
    if (key === 'welcome') {
      if (v.channel && !hasChannel(v.channel)) { v.channel = null; notes.push('روم الترحيب غير موجود في الهدف: نُسخت الرسالة بدون روم.'); }
      if (v.role && !hasRole(v.role)) { delete v.role; notes.push('رتبة الترحيب غير موجودة في الهدف: حُذفت من النسخ.'); }
    }
    if (key === 'xpCfg') {
      if (v.announceChannel && !hasChannel(v.announceChannel)) v.announceChannel = null;
      const before = Object.keys(v.roleRewards || {}).length;
      v.roleRewards = Object.fromEntries(Object.entries(v.roleRewards || {}).filter(([, r]) => hasRole(r)));
      const dropped = before - Object.keys(v.roleRewards).length;
      if (dropped) notes.push(`حُذفت ${dropped} مكافأة رتبة غير موجودة في الهدف.`);
    }
    if (key === 'statsCfg') {
      if (v.channel && !hasChannel(v.channel)) v.channel = null;
      if (v.counters) for (const k of ['membersChannel', 'botsChannel', 'messagesChannel', 'voiceChannel']) {
        if (v.counters[k] && !hasChannel(v.counters[k])) v.counters[k] = null;
      }
      delete v.lastDaily; delete v.lastWeekly;
      if (v.counters) delete v.counters.lastUpdateAt;
    }
    if (key === 'games' && v.channel && !hasChannel(v.channel)) v.channel = null;
    if (key === 'automod') {
      if (v.logChannel && !hasChannel(v.logChannel)) v.logChannel = null;
      v.whitelistRoles = (v.whitelistRoles || []).filter(hasRole);
      v.whitelistChannels = (v.whitelistChannels || []).filter(hasChannel);
    }
    if (key === 'giveawayCfg') {
      if (v.defaultChannel && !hasChannel(v.defaultChannel)) v.defaultChannel = null;
      if (v.logChannel && !hasChannel(v.logChannel)) v.logChannel = null;
      v.managerRoles = (v.managerRoles || []).filter(hasRole);
    }
    if (key === 'identity') { delete v.appliedAt; delete v.avatarBannerApplied; notes.push('الهوية نُسخت كإعدادات؛ طبّقها من قسم الهوية لتغيير لقب/صورة البوت فعلياً.'); }
    out[key] = v;
  }
  return { settings: out, notes, sections: Object.keys(out) };
}
module.exports = { diffValues, redact, audit, auditLog, featureStatus, fixFeature, simulate, cloneSettings, CLONE_SECTIONS };
