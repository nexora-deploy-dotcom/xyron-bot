// ردود تلقائية على التحيات والكلمات اليومية، مع تطبيع عربي وCooldown.
const DEFAULT_RULES = [
  { id: 'salam-full', triggers: ['السلام عليكم ورحمة الله وبركاته', 'السلام عليكم ورحمة الله', 'السلام عليكم'], replies: ['وعليكم السلام ورحمة الله وبركاته {user} 🌹', 'وعليكم السلام ورحمة الله وبركاته، نورت {user} ✨'] },
  { id: 'salam', triggers: ['السلام', 'سلام عليكم', 'سلام'], replies: ['وعليكم السلام ورحمة الله وبركاته {user} 🌹'] },
  { id: 'back', triggers: ['باك', 'back', 'رجعت', 'انا رجعت', 'أنا رجعت'], replies: ['ولكم باك نورت {user} ✨', 'ولكم باك، نورت الشات {user} 🔥'] },
  { id: 'morning', triggers: ['صباح الخير', 'صباح النور', 'صباح الورد', 'good morning'], replies: ['صباح النور والسرور {user} ☀️', 'صباح الورد {user} 🌹'] },
  { id: 'evening', triggers: ['مساء الخير', 'مساء النور', 'مساء الورد', 'good evening'], replies: ['مساء النور {user} 🌙', 'مساء الورد والياسمين {user} ✨'] },
  { id: 'hello', triggers: ['هاي', 'هلا', 'اهلا', 'أهلا', 'اهلين', 'أهلين', 'مرحبا', 'مرحباً', 'hello', 'hi', 'hey'], replies: ['أهلاً وسهلاً {user} 👋 نورت!', 'هلا وغلا {user} ✨'] },
  { id: 'how', triggers: ['ازيك', 'إزيك', 'عامل ايه', 'عامل إيه', 'اخبارك ايه', 'أخبارك إيه', 'كيفك', 'شلونك'], replies: ['تمام الحمد لله {user} 😄 إنت عامل إيه؟', 'بخير والحمد لله، نورت {user} ✨'] },
  { id: 'thanks', triggers: ['شكرا', 'شكراً', 'متشكر', 'تسلم', 'thanks', 'thank you'], replies: ['العفو {user} 🌹 أي خدمة!', 'تسلم إنت {user} ✨'] },
  { id: 'bye', triggers: ['باي', 'مع السلامه', 'مع السلامة', 'اشوفك بعدين', 'أشوفك بعدين', 'bye', 'goodbye'], replies: ['مع السلامة {user} 👋 نشوفك على خير!', 'باي باي {user}، ما تطولش علينا 🌹'] },
  { id: 'night', triggers: ['تصبح على خير', 'تصبحون على خير', 'good night'], replies: ['وإنت من أهل الخير {user} 🌙 نوم هادي!'] },
  { id: 'friday', triggers: ['جمعة مباركة', 'جمعه مباركه'], replies: ['جمعة مباركة عليك وعلينا {user} 🌹'] },
  { id: 'congrats', triggers: ['مبروك', 'الف مبروك', 'ألف مبروك', 'congrats', 'congratulations'], replies: ['الله يبارك فيك {user} 🎉 عقبال عندك!'] },
  { id: 'welcome', triggers: ['نورت', 'منور', 'اهلا بيك', 'أهلا بيك'], replies: ['النور نورك {user} ✨'] },
  { id: 'afk', triggers: ['افك', 'afk', 'مشغول شوية', 'راجع كمان شوية'], replies: ['تمام {user}، خد وقتك وإحنا مستنيينك 👋'] },
];

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // تشكيل وتطويل
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[؟?!.,،؛:؛"'`~@#$%^&*()[\]{}<>|\\/+=_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cfg(G) {
  const c = (G.greetings ??= {});
  if (c.enabled === undefined) c.enabled = true;
  if (c.cooldownSec === undefined) c.cooldownSec = 30;
  if (c.channelCooldownSec === undefined) c.channelCooldownSec = 8;
  if (c.mention === undefined) c.mention = true;
  if (!Array.isArray(c.disabled)) c.disabled = [];
  if (!Array.isArray(c.custom)) c.custom = [];
  return c;
}

function allRules(G) {
  const c = cfg(G || {});
  const custom = (c.custom || [])
    .filter((r) => r && r.enabled !== false && r.trigger && r.reply)
    .map((r, i) => ({ id: r.id || `custom-${i}`, triggers: [r.trigger], replies: [r.reply], exact: !!r.exact, custom: true }));
  // المخصص أولاً حتى يستطيع المشرف تجاوز الرد الافتراضي.
  return [...custom, ...DEFAULT_RULES.filter((r) => !c.disabled.includes(r.id))];
}

function matchGreeting(text, G) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 220) return null;
  if (/^[$\-/!]/.test(raw)) return null; // أوامر
  const msg = normalize(raw);
  if (!msg) return null;
  const words = msg.split(' ');
  for (const rule of allRules(G || {})) {
    for (const triggerRaw of rule.triggers) {
      const trigger = normalize(triggerRaw);
      if (!trigger) continue;
      const exact = msg === trigger;
      // نقبل التحية في بداية رسالة قصيرة، أو كرسالة كاملة، حتى لا نرد على كل ذكر عابر داخل نقاش طويل.
      const starts = msg.startsWith(`${trigger} `) && words.length <= 8;
      const containsShort = words.length <= 5 && ` ${msg} `.includes(` ${trigger} `);
      if (rule.exact ? exact : (exact || starts || containsShort)) {
        return { rule, trigger: triggerRaw };
      }
    }
  }
  return null;
}

const cooldowns = new Map();
function shouldReply(guildId, channelId, userId, ruleId, G, now = Date.now()) {
  const c = cfg(G || {});
  if (!c.enabled) return false;
  const userKey = `u:${guildId}:${userId}:${ruleId}`;
  const channelKey = `c:${guildId}:${channelId}:${ruleId}`;
  const userCd = Math.max(0, Number(c.cooldownSec) || 0) * 1000;
  const channelCd = Math.max(0, Number(c.channelCooldownSec) || 0) * 1000;
  if (now - (cooldowns.get(userKey) || 0) < userCd) return false;
  if (now - (cooldowns.get(channelKey) || 0) < channelCd) return false;
  cooldowns.set(userKey, now);
  cooldowns.set(channelKey, now);
  if (cooldowns.size > 5000) {
    for (const [k, at] of cooldowns) if (now - at > 3600000) cooldowns.delete(k);
  }
  return true;
}

function renderReply(rule, member, G, random = Math.random) {
  const c = cfg(G || {});
  const replies = rule.replies?.length ? rule.replies : ['أهلاً {user} 👋'];
  const pick = replies[Math.min(replies.length - 1, Math.floor(random() * replies.length))];
  const user = c.mention ? `<@${member.id}>` : (member.displayName || member.user?.username || 'صديقي');
  return String(pick)
    .replace(/\\n/g, '\n')
    .replace(/\{user\}/gi, user)
    .replace(/\{username\}/gi, member.user?.username || member.displayName || '')
    .replace(/\{server\}/gi, member.guild?.name || '')
    .replace(/\{channel\}/gi, member.channelId ? `<#${member.channelId}>` : '')
    .slice(0, 1900);
}

module.exports = { DEFAULT_RULES, normalize, cfg, allRules, matchGreeting, shouldReply, renderReply, _cooldowns: cooldowns };
