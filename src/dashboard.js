// موقع ولوحة تحكم احترافية للبوت: Discord OAuth2 + إضافة البوت + إعدادات + أوامر مخصصة.
// الأسرار من البيئة فقط: CLIENT_ID, CLIENT_SECRET, SESSION_SECRET, REDIRECT_URI.
const http = require('http');
const crypto = require('crypto');
const { PermissionFlagsBits } = require('discord.js');
const db = require('./db');
const logger = require('./logger');
const settings = require('./settings');
const stats = require('./stats');
const identity = require('./identity');
const panel = require('./panel');
const fs = require('fs');
const path = require('path');

const PERMISSIONS = [
  'ViewChannel', 'SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads',
  'EmbedLinks', 'AttachFiles', 'ReadMessageHistory', 'AddReactions', 'UseExternalEmojis', 'UseExternalStickers',
  'ManageMessages', 'ManageChannels', 'ManageRoles', 'ManageNicknames', 'ManageGuildExpressions',
  'KickMembers', 'BanMembers', 'ModerateMembers', 'ViewAuditLog', 'ManageGuild',
  'Connect', 'Speak', 'MoveMembers', 'MentionEveryone',
];
function permissionBits() {
  return PERMISSIONS.reduce((acc, name) => acc | PermissionFlagsBits[name], 0n);
}
function clientId() {
  return process.env.CLIENT_ID || process.env.DISCORD_CLIENT_ID || process.env.CLIENTID || require('../config').clientId;
}
function inviteUrl(guildId) {
  const id = clientId();
  if (!id || String(id).includes('ضع')) return '#';
  const q = new URLSearchParams({
    client_id: String(id),
    permissions: permissionBits().toString(),
    scope: 'bot applications.commands',
  });
  if (guildId) { q.set('guild_id', String(guildId)); q.set('disable_guild_select', 'true'); }
  return `https://discord.com/oauth2/authorize?${q.toString()}`;
}
function oauthConfigured() {
  return !!(clientId() && !String(clientId()).includes('ضع') && (process.env.CLIENT_SECRET || process.env.DISCORD_CLIENT_SECRET) && process.env.SESSION_SECRET && (process.env.REDIRECT_URI || process.env.DISCORD_REDIRECT_URI));
}
function publicUrl(req) {
  if (process.env.DASHBOARD_URL) return process.env.DASHBOARD_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${req.headers.host || 'localhost:3000'}`;
}
function redirectUri(req) {
  return process.env.REDIRECT_URI || process.env.DISCORD_REDIRECT_URI || `${publicUrl(req)}/auth/callback`;
}

// جلسات خادمية؛ الكوكي يحمل معرفاً موقعاً فقط، ولا يحمل توكن ديسكورد.
const sessions = new Map();
const SESSION_TTL = 7 * 24 * 3600 * 1000;
function sign(value) {
  const secret = process.env.SESSION_SECRET || 'dev-only-change-me';
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}
const pgstore = require('./pgstore');
function persistSession(id, data) {
  if (!pgstore.enabled()) return;
  const pool = pgstore.getPool();
  if (!pool) return;
  pool.query('INSERT INTO bot_sessions (id, data, expires_at) VALUES ($1, $2::jsonb, to_timestamp($3 / 1000.0)) ON CONFLICT (id) DO UPDATE SET data = $2::jsonb, expires_at = to_timestamp($3 / 1000.0)', [id, JSON.stringify(data), data.expiresAt])
    .catch((e) => logger.warn('session-db', e.message));
}
function dropSession(id) {
  sessions.delete(id);
  if (!pgstore.enabled()) return;
  const pool = pgstore.getPool();
  if (!pool) return;
  pool.query('DELETE FROM bot_sessions WHERE id = $1', [id]).catch((e) => logger.warn('session-db', e.message));
}
async function hydrateSession(id) {
  if (!pgstore.enabled()) return null;
  const pool = pgstore.getPool();
  if (!pool) return null;
  try {
    const r = await pool.query('SELECT data FROM bot_sessions WHERE id = $1 AND expires_at > now()', [id]);
    if (!r.rows[0]) return null;
    const data = r.rows[0].data;
    if (!data || typeof data !== 'object' || !data.expiresAt || data.expiresAt < Date.now()) return null;
    sessions.set(id, data);
    return data;
  } catch (e) { logger.warn('session-db', e.message); return null; }
}
function makeSession(data = {}) {
  const id = crypto.randomBytes(32).toString('base64url');
  const rec = { ...data, expiresAt: Date.now() + SESSION_TTL };
  sessions.set(id, rec);
  persistSession(id, rec);
  return `${id}.${sign(id)}`;
}
function readSession(req) {
  const cookie = parseCookies(req).sid;
  if (!cookie) return null;
  const [id, sig] = cookie.split('.');
  if (!id || !sig || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(id)))) return null;
  const s = sessions.get(id);
  if (!s || s.expiresAt < Date.now()) { sessions.delete(id); return null; }
  return { id, data: s };
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function cookieSameSite() {
  return process.env.COOKIE_SAMESITE || (String(process.env.ALLOWED_ORIGINS || '').trim() ? 'None' : 'Lax');
}
function sessionCookie(req, value, maxAge = SESSION_TTL / 1000) {
  const secure = publicUrl(req).startsWith('https://') || process.env.NODE_ENV === 'production';
  return `sid=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=${cookieSameSite()}; Max-Age=${Math.floor(maxAge)}${secure ? '; Secure' : ''}`;
}
function stateCookie(req, value) {
  const secure = publicUrl(req).startsWith('https://') || process.env.NODE_ENV === 'production';
  return `oauth_state=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=900${secure ? '; Secure' : ''}`;
}

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
function corsHeaders(req) {
  const origin = req && req.headers && req.headers.origin;
  if (!origin) return {};
  const clean = String(origin).replace(/\/$/, '');
  if (!ALLOWED_ORIGINS.includes(clean)) return {};
  return {
    'Access-Control-Allow-Origin': clean,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}
function send(res, status, body, type = 'text/html; charset=utf-8', headers = {}) {
  const cors = corsHeaders(res.req);
  res.writeHead(status, {
    ...cors,
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' https://cdn.discordapp.com data:; connect-src 'self'; frame-ancestors 'none'",
    ...headers,
  });
  res.end(body);
}
const json = (res, status, obj, headers) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', headers);
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1024 * 1024) reject(new Error('body too large')); else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const raw = await readBody(req);
  return raw ? JSON.parse(raw) : {};
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
:root{--bg:#0b0f1a;--card:#151b2d;--card2:#1b2440;--line:#2a3557;--txt:#eef2ff;--mut:#a7b0c8;--acc:#5865f2;--acc2:#8b0000;--ok:#3fb950;--warn:#d29922}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,"Segoe UI",Tahoma,Arial,sans-serif;background:radial-gradient(900px 500px at 85% -10%,#26306b,transparent),radial-gradient(700px 420px at 0 110%,#4a0d12,transparent),var(--bg);color:var(--txt)}
a{color:#9db2ff}.wrap{max-width:1120px;margin:0 auto;padding:28px 18px 56px}
nav{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}.brand{font-weight:900;font-size:22px}.brand span{color:#ffcf6b}
.btn{display:inline-block;background:var(--acc);color:#fff!important;text-decoration:none;border:0;border-radius:12px;padding:12px 18px;font-weight:800;cursor:pointer}
.btn.alt{background:transparent;border:1px solid var(--line);color:var(--txt)!important}.btn.danger{background:#b42318}.btn.sm{padding:8px 12px;border-radius:9px}
.hero{padding:64px 0 34px;text-align:center}.hero h1{font-size:clamp(34px,6vw,62px);margin:0 0 14px;line-height:1.15}.hero p{color:var(--mut);font-size:18px;max-width:760px;margin:0 auto 26px;line-height:1.9}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-top:22px}.card{background:linear-gradient(180deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:18px;padding:20px;box-shadow:0 18px 45px rgba(0,0,0,.25)}
.card h3{margin:0 0 10px}.muted{color:var(--mut);line-height:1.8}.pill{display:inline-block;padding:3px 10px;border:1px solid var(--line);border-radius:999px;color:var(--mut);font-size:12px}.pill.ok{color:var(--ok);border-color:var(--ok)}
input,textarea,select{width:100%;background:#0d1324;color:var(--txt);border:1px solid var(--line);border-radius:10px;padding:10px;margin:6px 0 12px;font-family:inherit}
label{font-size:13px;color:var(--mut)} .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.guild{display:flex;gap:14px;align-items:center}.guild img{width:56px;height:56px;border-radius:16px;background:#222}
pre{white-space:pre-wrap;word-break:break-word;background:#0d1324;border:1px solid var(--line);border-radius:12px;padding:12px;direction:ltr;text-align:left}
footer{color:var(--mut);text-align:center;padding:28px}.hidden{display:none}
.bars{display:flex;align-items:flex-end;gap:3px;height:120px;border-bottom:1px solid var(--line);padding-top:10px}.bar{flex:1;background:linear-gradient(180deg,#7c8cff,var(--acc));border-radius:4px 4px 0 0;min-height:2px}.bar.voice{background:linear-gradient(180deg,#3fb950,#1f6f43)}.bar.growth{background:linear-gradient(180deg,#ffcf6b,#b8860b)}.chartlabels{display:flex;gap:3px;color:var(--mut);font-size:10px}.chartlabels span{flex:1;text-align:center;overflow:hidden}.status-ok{color:var(--ok)}.status-missing{color:var(--warn)}.status-off{color:var(--mut)}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid var(--line);padding:8px;text-align:right;vertical-align:top}
/* Discord brand mark (inline SVG data URI) */
:root{--discord-mark:url("data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2316232b'%3E%3Cpath d='M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.6 12.6 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.028C.533 9.046-.32 13.58.099 18.058a.082.082 0 0 0 .031.056 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.873-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .078-.011c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .079.01c.12.099.246.198.373.292a.077.077 0 0 1-.007.128 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.04.107c.36.698.772 1.363 1.225 1.993a.076.076 0 0 0 .084.029 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.055c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.029zM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.419 0 1.333-.956 2.419-2.157 2.419zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.419 0 1.333-.946 2.419-2.157 2.419z'/%3E%3C/svg%3E")}
.brand::before,.nav .brand::before{content:"";display:inline-block;width:26px;height:20px;background:var(--discord-mark) center/contain no-repeat;flex:none}
.btn.discord::before{content:"";display:inline-block;width:18px;height:14px;background:var(--discord-mark) center/contain no-repeat;filter:brightness(0) invert(1);flex:none}
footer::before,.footer::before{content:"";display:inline-block;width:22px;height:17px;background:var(--discord-mark) center/contain no-repeat;margin-inline-end:8px;vertical-align:-3px;opacity:.85}
footer,.footer{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;color:var(--ink-2);font-weight:600}
/* ── Xyron dashboard layer v3 ───────────────────────────────── */
.wrap{max-width:1180px}
.wrap>nav{position:sticky;top:0;z-index:30;background:rgba(250,246,238,.94);backdrop-filter:blur(8px);border-bottom:1.5px solid var(--line);margin:-26px -20px 24px;padding:14px 20px}
.brand{font-size:21px;letter-spacing:-.02em}
.grid{display:grid;gap:18px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}
.card{transition:transform .16s ease,box-shadow .16s ease}
.card:hover{transform:translate(-2px,-2px);box-shadow:6px 6px 0 rgba(22,35,43,.9)}
.card img{border-radius:14px;border:2px solid var(--ink);background:var(--paper-2)}
.card b{font-size:16.5px;display:block;margin-bottom:4px}
.card .muted{font-size:13.5px;line-height:1.6}
.card .btn{margin-top:12px}
.pill{font-size:12px;padding:5px 11px}
.pill.warn{background:#fdecec;color:#8a2b22;border-color:#8a2b22}
.sep{height:1.5px;background:var(--line);margin:18px 0;border:0}
.row{gap:12px}
input,select,textarea{font:inherit;color:var(--ink);background:#fff;border:2px solid var(--ink);border-radius:12px;padding:10px 13px;box-shadow:2px 2px 0 rgba(22,35,43,.18);transition:box-shadow .15s,border-color .15s}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:3px 3px 0 rgba(14,107,92,.45)}
.btn:focus-visible,a:focus-visible,.card:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.card-flat{background:var(--paper-2);border:2px solid var(--ink);border-radius:var(--r);padding:16px}
table{border-collapse:separate;border-spacing:0;width:100%}
table th{background:var(--paper-2);font-weight:800;text-align:right;padding:12px;border-bottom:2px solid var(--ink)}
table td{padding:12px;border-bottom:1px solid var(--line)}
table tr:last-child td{border-bottom:0}
.muted a{color:var(--accent-2);text-decoration:underline;text-underline-offset:3px}
h1,h2,h3{letter-spacing:-.02em}
h2{font-size:clamp(20px,2.4vw,26px);margin:6px 0 10px}
@media(max-width:820px){.grid{grid-template-columns:1fr}.wrap>nav{margin:-18px -14px 18px;padding:12px 14px}.card:hover{transform:none;box-shadow:3px 3px 0 rgba(22,35,43,.92)}}
`;
function layout(title, body) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">${body}</div><footer>${esc(settings.botName || 'Xyron Bot')} — إدارة احترافية لسيرفرات ديسكورد</footer></body></html>`;
}
function landing(req, session) {
  const invite = inviteUrl();
  const login = session?.data?.user ? '<a class="btn" href="/dashboard">فتح لوحة التحكم</a>' : '<a class="btn alt" href="/login">تسجيل الدخول بحساب Discord</a>';
  return layout(settings.botName || 'Xyron Bot', `
  <nav><div class="brand">${esc((settings.botName || 'Xyron Bot').replace(/ Bot$/, ''))} <span>Bot</span></div><div class="row"><a class="btn alt sm" href="#features">المميزات</a>${login}</div></nav>
  <section class="hero">
    <span class="pill ok">بوت إدارة عربي متكامل</span>
    <h1>أدر سيرفرك من مكان واحد</h1>
    <p>Xyron Bot: تكتات، حماية، بنك، روليت ومافيا وأسئلة ثقافية وXO وحجر ورقة مقص وتخمين وبطولات XP، ردود تحيات تلقائية، بطاقات مستوى وألوان رتب، إحصائيات، نسخ احتياطي، وأوامر مخصصة من اللوحة.</p>
    <div class="row" style="justify-content:center"><a class="btn" href="${esc(invite)}">➕ إضافة البوت إلى سيرفرك</a>${login}</div>
    <p class="muted">رابط الإضافة يستخدم OAuth2 بصلاحيات محددة بدون Administrator. تسجيل الدخول يطلب identify وguilds فقط لعرض سيرفراتك التي تديرها.</p>
  </section>
  <section id="features" class="grid">
    ${[
      ['🎫 التكتات والتقديمات', 'لوحات تكت، تقييم إداريين، نماذج تقديم وقبول ورفض.'],
      ['🛡️ الحماية وAutomod', 'روابط وسبام ومنشن جماعي، حماية من حذف الرتب والرومات والباند.'],
      ['⭐ XP والألعاب والبطولات', 'روليت، مافيا، كراسي، ثقافية، XO، حجر ورقة مقص، تخمين، وبطولات بجوائز XP وبنك.'],
      ['👋 تحيات تلقائية', 'السلام عليكم، باك، صباح الخير، هاي، شكرا، باي وغيرها، مع كلمات مخصصة وتهدئة.'],
      ['🎨 تخصيص', 'بطاقة مستوى PNG، لون بطاقة، وألوان رتب شخصية من اللوحة أو الأوامر.'],
      ['📈 تحليلات وعدادات', 'رسوم رسائل وصوت ونمو أعضاء وتوب قنوات وعدادات قنوات مثل Statbot.'],
      ['🪪 هوية لكل سيرفر', 'لقب وصورة وبانر وbio مختلفة للبوت في كل سيرفر.'],
      ['🎁 جيف أواي احترافي', 'سحوبات بفائزين متعددين وعد تنازلي وreroll وسجل فائزين، إنشاء وإدارة من اللوحة.'],
      ['🧩 أوامر مخصصة', 'أضف أمرك ورده من اللوحة وسيعمل في السيرفر فوراً.'],
      ['💾 نسخ احتياطي', 'معاينة واستيراد واستعادة حذرة للإعدادات والقنوات والرتب بدون حذف الموجود.'],
      ['🧪 محاكاة وسجل تغييرات', 'جرّب الإعدادات قبل التطبيق، وشوف حالة كل ميزة ومين غيّر إيه.'],
    ].map(([t, d]) => `<div class="card"><h3>${t}</h3><p class="muted">${d}</p></div>`).join('')}
  </section>`);
}
function dashboardPage() {
  return layout('لوحة التحكم', `
  <nav><div class="brand">${esc((settings.botName || 'Xyron Bot').replace(/ Bot$/, ''))} <span>Bot</span></div><div class="row"><a class="btn alt sm" href="/">الرئيسية</a><a class="btn danger sm" href="/logout">تسجيل الخروج</a></div></nav>
  <h1>لوحة التحكم</h1><p class="muted" id="me">جاري التحميل...</p>
  <div id="guilds" class="grid"></div>
  <section id="panel" class="card hidden" style="margin-top:22px">
    <h2 id="panelTitle">إعدادات السيرفر</h2>
    <div class="grid">
      <div>
        <h3>الترحيب</h3>
        <label><input type="checkbox" id="welcomeEnabled" style="width:auto"> تشغيل رسالة الترحيب</label>
        <label>آيدي روم الترحيب</label><input id="welcomeChannel" placeholder="123456789012345678">
        <label>رسالة الترحيب ({user} {server} {count})</label><textarea id="welcomeMessage" rows="3"></textarea>
        <label><input type="checkbox" id="welcomeCard" style="width:auto"> بطاقة PNG مولدة</label>
      </div>
      <div>
        <h3>XP والمستويات</h3>
        <label><input type="checkbox" id="xpEnabled" style="width:auto"> تفعيل XP</label>
        <label>XP الرسالة (الأدنى / الأعلى)</label><div class="row"><input id="xpMin" type="number"><input id="xpMax" type="number"></div>
        <label>عملات كل مستوى</label><input id="coinsPerLevel" type="number">
        <label><input type="checkbox" id="voiceEnabled" style="width:auto"> XP صوتي</label>
        <label>XP لكل دقيقة صوت</label><input id="voiceXp" type="number">
        <label><input type="checkbox" id="voiceRequireOthers" style="width:auto"> فقط لو مش وحده في الروم</label>
        <label><input type="checkbox" id="voiceExcludeMuted" style="width:auto"> استبعاد الكاتم/الأصم</label>
        <label>مكافآت رتب المستويات (سطر لكل: المستوى=آيدي الرتبة)</label><textarea id="roleRewards" rows="3" placeholder="5=123456789012345678"></textarea>
        <label>وضع المكافآت</label><select id="rewardsMode"><option value="stack">تجميع كل الرتب</option><option value="replace">الأعلى فقط (استبدال)</option></select>
        <p class="muted">XP الألعاب: مشاركة وفوز يضبط من أمر /العاب اعداد داخل ديسكورد.</p>
      </div>
      <div>
        <h3>🎨 التخصيص وبطاقة المستوى</h3>
        <label><input type="checkbox" id="cardEnabled" style="width:auto"> تفعيل بطاقة المستوى PNG</label>
        <label>لون بطاقة المستوى</label><input id="cardColor" type="color" value="#5865f2">
        <label><input type="checkbox" id="colorRolesEnabled" style="width:auto"> السماح بألوان رتب شخصية (/level لون)</label>
        <label><input type="checkbox" id="idCardEnabled" style="width:auto"> تفعيل بطاقة الهوية (#id / /id / #ايدي)</label>
        <label>خلفية بطاقة الهوية</label><select id="idCardBackground"><option value="signature">الخلفية الاحترافية الافتراضية</option><option value="none">بدون خلفية (ثيم فقط)</option><option value="custom">صورة مخصصة (رابط أو رفع)</option></select>
        <label>رابط صورة خلفية بطاقة id</label><input id="idCardBackgroundUrl" placeholder="https://...">
        <label>أو ارفع صورة خلفية (حتى 650KB)</label><input id="idCardBackgroundFile" type="file" accept="image/png,image/jpeg,image/webp" onchange="uploadIdBg(this)">
        <label>ثيم بطاقة الهوية</label><select id="idCardTheme"><option value="signature">6 - الاحترافي (افتراضي)</option><option value="emerald">1 - زمردي</option><option value="silver">2 - فضي داكن</option><option value="violet">3 - بنفسجي</option><option value="gold">4 - ذهبي</option><option value="blue">5 - أزرق</option></select>
        <label><input type="checkbox" id="fontEnabled" style="width:auto"> تفعيل أمر الخط (خط بدون # / /خط)</label>
        <label>ستايل الخط الافتراضي</label><select id="fontStyle"><option value="royal">1 - رفيع فضي</option><option value="emerald">2 - زمردي حاد</option><option value="gold">3 - ذهبي فاخر</option><option value="violet">4 - بنفسجي نيون</option><option value="chrome">5 - كروم أزرق</option></select>
        <label>سمك الخط</label><select id="fontWeight"><option value="xthin">رفيع جدًا (نفس سمك المرجع)</option><option value="thin">رفيع</option><option value="regular">عادي</option></select>
        <p class="muted">العضو يقدر يعرض بطاقته بـ /level بطاقة، وبطاقة هويته بـ #id، ونصًا بخط رفيع أنيق بـ خط مثال أو خط 3 مثال.</p>
      </div>
      <div>
        <h3>🎮 الألعاب والبطولات</h3>
        <label>آيدي روم الألعاب (فارغ = أي روم)</label><input id="gamesChannel" placeholder="123456789012345678">
        <label>جائزة بنك للفوز</label><input id="gamesReward" type="number">
        <label>XP مشاركة / فوز</label><div class="row"><input id="gamesParticipationXp" type="number"><input id="gamesWinXp" type="number"></div>
        <label>XP جولة ثقافية</label><input id="gamesQuizXp" type="number">
        <label>جائزة بطولة XP / عملات</label><div class="row"><input id="tournamentWinXp" type="number"><input id="tournamentPrizeCoins" type="number"></div>
      </div>
      <div>
        <h3>👋 التحيات والردود التلقائية</h3>
        <label><input type="checkbox" id="greetingsEnabled" style="width:auto"> تفعيل الرد على التحيات</label>
        <label><input type="checkbox" id="greetingsMention" style="width:auto"> منشن العضو في الرد</label>
        <label>تهدئة العضو / الروم بالثواني</label><div class="row"><input id="greetingsCooldown" type="number"><input id="greetingsChannelCooldown" type="number"></div>
        <p class="muted">السلام عليكم ← وعليكم السلام ورحمة الله وبركاته<br>باك ← ولكم باك نورت<br>صباح الخير، مساء الخير، هاي، أهلا، شكرا، باي وغيرها.</p>
      </div>
      <div>
        <h3>Automod والإحصائيات</h3>
        <label><input type="checkbox" id="automodEnabled" style="width:auto"> تفعيل Automod</label>
        <label><input type="checkbox" id="automodLinks" style="width:auto"> منع الروابط</label>
        <label><input type="checkbox" id="automodSpam" style="width:auto"> منع السبام</label>
        <label><input type="checkbox" id="automodMentions" style="width:auto"> منع المنشن الجماعي</label>
        <label>آيدي روم الإحصائيات التلقائية</label><input id="statsChannel" placeholder="123456789012345678">
        <label><input type="checkbox" id="countersEnabled" style="width:auto"> عدادات قنوات</label>
        <label>قناة عداد الأعضاء / البوتات</label><div class="row"><input id="counterMembers" placeholder="آيدي قناة الأعضاء"><input id="counterBots" placeholder="آيدي قناة البوتات"></div>
        <label>قناة عداد رسائل اليوم / في الصوت</label><div class="row"><input id="counterMessages" placeholder="آيدي قناة الرسائل"><input id="counterVoice" placeholder="آيدي قناة الصوت"></div>
        <label>دقائق بين تحديث العدادات (5-120)</label><input id="counterInterval" type="number" min="5" max="120">
      </div>
    </div>
    <button class="btn" onclick="saveSettings()">حفظ الإعدادات</button>
    <button class="btn alt" onclick="simulateSettings()">🧪 محاكاة قبل التطبيق</button> <span id="saveMsg" class="muted"></span>
    <div id="simulateResult"></div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3 id="features">🧭 حالة المميزات</h3><div id="featuresList"></div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3 id="analytics">📈 التحليلات</h3>
    <div class="row"><label>الفترة</label><select id="analyticsDays" style="width:auto"><option value="7">7 أيام</option><option value="30" selected>30 يوم</option><option value="90">90 يوم</option><option value="365">سنة</option></select><button class="btn alt sm" onclick="loadAnalytics()">تحديث الرسوم</button></div>
    <div id="analyticsBox"></div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3 id="identity">🪪 هوية البوت في هذا السيرفر</h3>
    <div class="grid">
      <div><label>اللقب في السيرفر</label><input id="idNick" maxlength="32" placeholder="Xyron Bot"><label>Bio</label><textarea id="idBio" rows="2" maxlength="320"></textarea><label>لون الهوية</label><input id="idColor" type="color" value="#10b981"></div>
      <div><label>رابط صورة السيرفر 512×512</label><input id="idAvatar" placeholder="https://..."><label>رابط بانر السيرفر 680×240</label><input id="idBanner" placeholder="https://...">
      <div class="row"><button class="btn" onclick="applyIdentity()">تطبيق الهوية</button><button class="btn danger" onclick="clearIdentity()">مسح الهوية</button></div><span id="idMsg" class="muted"></span>
      <p class="muted">ديسكورد يتيح صورة وبانر وbio لكل سيرفر. لو رفضها سيرفر، يُطبق اللقب والـbio وتُحفظ الصور للترحيب/الموقع.</p></div>
    </div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3 id="backups">💾 النسخ الاحتياطية</h3>
    <div class="row"><input id="backupLabel" placeholder="اسم النسخة (اختياري)" style="max-width:320px"><button class="btn" onclick="createBackup()">إنشاء نسخة</button><span id="backupMsg" class="muted"></span></div>
    <div id="backupsList"></div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3 id="clone">📋 نسخ الإعدادات من سيرفر آخر</h3>
    <div class="row"><select id="cloneFrom" style="max-width:420px"></select><button class="btn alt" onclick="cloneSettings()">نسخ إلى هذا السيرفر</button><span id="cloneMsg" class="muted"></span></div>
    <p class="muted">تُنسخ الإعدادات والأوامر المخصصة والتحيات والهوية كإعدادات؛ آيديات القنوات/الرتب غير الموجودة هنا تُنقّى تلقائياً ولا تُنسخ بيانات الأعضاء أو الأرصدة.</p>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3 id="audit">🧾 سجل تغييرات اللوحة</h3><div id="auditList"></div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3>🎁 الجيف أواي</h3>
    <div class="grid">
      <div>
        <label><input type="checkbox" id="gwEnabled" style="width:auto"> تفعيل نظام الجيف أواي</label>
        <label>آيدي الروم الافتراضي للسحوبات</label><input id="gwDefaultChannel" placeholder="123456789012345678">
        <label>آيدي روم سجل السحوبات</label><input id="gwLogChannel" placeholder="123456789012345678">
        <label>إيموجي الدخول الافتراضي</label><input id="gwEmoji" placeholder="🎉">
        <label>نص زر الدخول</label><input id="gwButtonLabel" placeholder="دخول السحب">
        <label><input type="checkbox" id="gwDmWinners" style="width:auto"> إشعار الفائزين في الخاص</label>
        <label><input type="checkbox" id="gwAllowWithdraw" style="width:auto"> السماح بالانسحاب</label>
        <label>رسائل التهنئة (سطر لكل رسالة، {winners} {prize})</label><textarea id="gwCongrats" rows="3"></textarea>
      </div>
      <div>
        <h4>إنشاء سحب من الموقع</h4>
        <label>الجائزة</label><input id="gwPrize" placeholder="نيترو شهر">
        <label>المدة (30m / 2h / 1d)</label><input id="gwDuration" placeholder="2h">
        <label>عدد الفائزين</label><input id="gwWinners" type="number" value="1" min="1" max="50">
        <label>آيدي روم السحب (فارغ = الافتراضي)</label><input id="gwChannel" placeholder="123456789012345678">
        <button class="btn" onclick="createGiveaway()">🎉 نشر السحب</button> <span id="gwMsg" class="muted"></span>
      </div>
    </div>
    <h4>السحوبات الشغالة</h4><div id="gwActive"></div>
    <h4>سجل الفائزين</h4><div id="gwHistory"></div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3>🧩 الأوامر المخصصة</h3>
    <div class="grid">
      <div><label>اسم الأمر بدون $</label><input id="cmdName" placeholder="قوانين"></div>
      <div><label>الرد ({user} {server} {channel} {count})</label><textarea id="cmdResponse" rows="3" placeholder="أهلاً {user}، قوانين السيرفر..."></textarea></div>
      <div><label>ثواني التهدئة</label><input id="cmdCooldown" type="number" value="5"><button class="btn" onclick="addCommand()">إضافة / تحديث الأمر</button></div>
    </div>
    <div id="commands"></div>
    <hr style="border-color:var(--line);margin:26px 0">
    <h3>💬 كلمات وردود تلقائية مخصصة</h3>
    <p class="muted">أضف كلمة مثل «باك» أو «نورت» وردها. تقدر تستخدم {user} و{server} و{channel}.</p>
    <div class="grid">
      <div><label>الكلمة</label><input id="kwKeyword" placeholder="باك"></div>
      <div><label>الرد</label><textarea id="kwReply" rows="3" placeholder="ولكم باك نورت {user} ✨"></textarea></div>
      <div><label><input type="checkbox" id="kwExact" style="width:auto"> تطابق كامل للرسالة</label><br><button class="btn" onclick="addKeyword()">إضافة / تحديث الرد</button></div>
    </div>
    <div id="keywords"></div>
  </section>
  <script>
  let currentGuild=null;let allGuilds=[];
  const $=id=>document.getElementById(id);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  async function api(path,opts={}){const r=await fetch(path,{headers:{'Content-Type':'application/json'},...opts});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||r.status);return d}
  async function load(){
    try{
      const me=await api('/api/me');$('me').textContent='مرحباً '+me.user.username+' — اختر سيرفراً تديره:';
      const {guilds}=await api('/api/guilds');allGuilds=guilds;
      $('guilds').innerHTML=guilds.length?guilds.map(g=>'<div class="card"><div class="guild">'+(g.icon?'<img src="'+esc(g.icon)+'" alt="">':'<img alt="">')+'<div><h3>'+esc(g.name)+'</h3><span class="pill '+(g.botPresent?'ok':'')+'">'+(g.botPresent?'البوت موجود':'البوت غير موجود')+'</span></div></div><p class="muted">'+(g.owner?'أنت المالك':'لديك صلاحية إدارة')+'</p>'+(g.botPresent?'<button class="btn sm" onclick="openGuild(\\''+g.id+'\\',\\''+esc(g.name).replace(/'/g,'')+'\\')">الإعدادات والأوامر</button>':'<a class="btn sm" href="'+esc(g.inviteUrl)+'">إضافة البوت لهذا السيرفر</a>')+'</div>').join(''):'<div class="card">لا توجد سيرفرات تديرها في حسابك.</div>';
      const q=new URLSearchParams(location.search);const wanted=q.get('guild');
      if(wanted){const g=allGuilds.find(x=>x.id===wanted&&x.botPresent);if(g)await openGuild(g.id,g.name);}
      if(location.hash){const el=document.querySelector(location.hash);if(el)setTimeout(()=>el.scrollIntoView({behavior:'smooth'}),300);}
    }catch(e){$('me').innerHTML='يلزم تسجيل الدخول أولاً. <a href="/login">تسجيل الدخول بحساب Discord</a>'}
  }
  async function openGuild(id,name){
    currentGuild=id;$('panel').classList.remove('hidden');$('panelTitle').textContent='إعدادات: '+name;
    const s=await api('/api/guilds/'+id+'/settings');
    $('welcomeEnabled').checked=s.welcome?.enabled!==false;$('welcomeChannel').value=s.welcome?.channel||'';$('welcomeMessage').value=s.welcome?.message||'';$('welcomeCard').checked=s.welcome?.card!==false;
    $('xpEnabled').checked=s.xpCfg?.enabled!==false;$('xpMin').value=s.xpCfg?.messageXpMin??15;$('xpMax').value=s.xpCfg?.messageXpMax??25;$('coinsPerLevel').value=s.xpCfg?.coinsPerLevel??100;
    $('automodEnabled').checked=!!s.automod?.enabled;$('automodLinks').checked=s.automod?.links!==false;$('automodSpam').checked=s.automod?.spam!==false;$('automodMentions').checked=s.automod?.mentions!==false;
    $('statsChannel').value=s.statsCfg?.channel||'';
    const ctr=s.statsCfg?.counters||{};$('countersEnabled').checked=!!ctr.enabled;$('counterMembers').value=ctr.membersChannel||'';$('counterBots').value=ctr.botsChannel||'';$('counterMessages').value=ctr.messagesChannel||'';$('counterVoice').value=ctr.voiceChannel||'';$('counterInterval').value=ctr.intervalMin??10;
    $('voiceEnabled').checked=s.xpCfg?.voiceEnabled!==false;$('voiceXp').value=s.xpCfg?.voiceXpPerMinute??5;$('voiceRequireOthers').checked=s.xpCfg?.voiceRequireOthers!==false;$('voiceExcludeMuted').checked=s.xpCfg?.voiceExcludeMuted!==false;
    $('roleRewards').value=Object.entries(s.xpCfg?.roleRewards||{}).sort((a,b)=>a[0]-b[0]).map(([l,r])=>l+'='+r).join('\n');$('rewardsMode').value=s.xpCfg?.roleRewardsMode||'stack';
    const idn=s.identity||{};$('idNick').value=idn.nick||'';$('idBio').value=idn.bio||'';$('idAvatar').value=idn.avatarUrl||'';$('idBanner').value=idn.bannerUrl||'';if(idn.accentColor)$('idColor').value=idn.accentColor;
    $('cloneFrom').innerHTML=allGuilds.filter(g=>g.botPresent&&g.id!==id).map(g=>'<option value="'+g.id+'">'+esc(g.name)+'</option>').join('')||'<option value="">لا سيرفر آخر</option>';
    loadFeatures();loadAnalytics();loadBackups();loadAudit();
    $('cardEnabled').checked=s.xpCfg?.cardEnabled!==false;$('cardColor').value=s.xpCfg?.cardColor||'#5865f2';$('colorRolesEnabled').checked=s.xpCfg?.colorRolesEnabled!==false;$('idCardEnabled').checked=s.xpCfg?.idCardEnabled!==false;$('idCardTheme').value=s.xpCfg?.idCardTheme||'signature';$('fontEnabled').checked=s.xpCfg?.fontEnabled!==false;$('fontStyle').value=s.xpCfg?.fontStyle||'royal';$('fontWeight').value=s.xpCfg?.fontWeight||'xthin';$('idCardBackground').value=s.xpCfg?.idCardBackground||'signature';$('idCardBackgroundUrl').value=(s.xpCfg?.idCardBackgroundUrl&&!String(s.xpCfg.idCardBackgroundUrl).startsWith('data:'))?s.xpCfg.idCardBackgroundUrl:'';window._idBgData=(s.xpCfg?.idCardBackgroundUrl&&String(s.xpCfg.idCardBackgroundUrl).startsWith('data:'))?s.xpCfg.idCardBackgroundUrl:null;
    $('gamesChannel').value=s.games?.channel||'';$('gamesReward').value=s.games?.reward??0;$('gamesParticipationXp').value=s.games?.participationXp??20;$('gamesWinXp').value=s.games?.winXp??75;$('gamesQuizXp').value=s.games?.quizRoundXp??20;$('tournamentWinXp').value=s.games?.tournamentWinXp??300;$('tournamentPrizeCoins').value=s.games?.tournamentPrizeCoins??0;
    $('greetingsEnabled').checked=s.greetings?.enabled!==false;$('greetingsMention').checked=s.greetings?.mention!==false;$('greetingsCooldown').value=s.greetings?.cooldownSec??30;$('greetingsChannelCooldown').value=s.greetings?.channelCooldownSec??8;
    renderCommands(s.customCommands||{});renderKeywords(s.keywords||[]);
    const gw=s.giveawayCfg||{};$('gwEnabled').checked=gw.enabled!==false;$('gwDefaultChannel').value=gw.defaultChannel||'';$('gwLogChannel').value=gw.logChannel||'';$('gwEmoji').value=gw.entryEmoji||'🎉';$('gwButtonLabel').value=gw.buttonLabel||'دخول السحب';$('gwDmWinners').checked=!!gw.dmWinners;$('gwAllowWithdraw').checked=gw.allowWithdraw!==false;$('gwCongrats').value=(gw.congratsMessages||[]).join('\n');
    renderGiveaways(s.giveaways||{active:[],history:[]});
    $('panel').scrollIntoView({behavior:'smooth'});
  }
  function renderCommands(cmds){
    const rows=Object.entries(cmds);
    $('commands').innerHTML=rows.length?rows.map(([n,c])=>'<div class="card" style="margin-top:10px"><b>$'+esc(n)+'</b> <span class="pill '+(c.enabled?'ok':'')+'">'+(c.enabled?'مفعل':'معطل')+'</span><p class="muted">'+esc(c.response)+'</p><div class="row"><button class="btn alt sm" onclick="toggleCommand(\\''+esc(n)+'\\','+(!c.enabled)+')">'+(c.enabled?'تعطيل':'تفعيل')+'</button><button class="btn danger sm" onclick="deleteCommand(\\''+esc(n)+'\\')">حذف</button></div></div>').join(''):'<p class="muted">لا توجد أوامر مخصصة بعد.</p>';
  }
  function renderKeywords(list){
    $('keywords').innerHTML=list.length?list.map(k=>'<div class="card" style="margin-top:10px"><b>'+esc(k.k)+'</b> '+(k.exact?'<span class="pill">مطابق</span>':'')+'<p class="muted">'+esc(k.r)+'</p><button class="btn danger sm" onclick="deleteKeyword(\\''+esc(k.k).replace(/'/g,'')+'\\')">حذف</button></div>').join(''):'<p class="muted">لا توجد ردود مخصصة بعد. التحيات الافتراضية شغالة لو مفعلة فوق.</p>';
  }
  async function addKeyword(){
    try{const d=await api('/api/guilds/'+currentGuild+'/keywords',{method:'POST',body:JSON.stringify({keyword:$('kwKeyword').value,reply:$('kwReply').value,exact:$('kwExact').checked})});renderKeywords(d.keywords||[]);$('kwKeyword').value='';$('kwReply').value=''}catch(e){alert(e.message)}
  }
  async function deleteKeyword(keyword){if(!confirm('حذف الرد على '+keyword+'؟'))return;const d=await api('/api/guilds/'+currentGuild+'/keywords/'+encodeURIComponent(keyword),{method:'DELETE'});renderKeywords(d.keywords||[])}
  function renderGiveaways(data){
    $('gwActive').innerHTML=data.active.length?data.active.map(g=>'<div class="card" style="margin-top:10px"><b>🎉 '+esc(g.prize)+'</b> <span class="pill ok">شغال</span><p class="muted">المشاركين: '+g.entries+' — الفائزون: '+g.winners+' — ينتهي: '+new Date(g.endsAt).toLocaleString('ar-EG')+'<br>آيدي: '+esc(g.id)+'</p><div class="row"><button class="btn alt sm" onclick="gwAction(\''+g.id+'\',\'end\')">إنهاء الآن</button><button class="btn danger sm" onclick="gwAction(\''+g.id+'\',\'cancel\')">إلغاء</button></div></div>').join(''):'<p class="muted">لا توجد سحوبات شغالة.</p>';
    $('gwHistory').innerHTML=data.history.length?data.history.map(h=>'<div class="card" style="margin-top:10px"><b>🏆 '+esc(h.prize)+'</b><p class="muted">الفائزون: '+(h.winners.map(w=>'<@'+w+'>').join(' ')||'بدون فائزين')+' — المشاركين: '+h.entries+' — '+new Date(h.endedAt).toLocaleString('ar-EG')+'</p><button class="btn alt sm" onclick="gwAction(\''+h.id+'\',\'reroll\')">🔄 إعادة سحب</button></div>').join(''):'<p class="muted">لا يوجد سجل فائزين بعد.</p>';
  }
  async function refreshGiveaways(){try{const d=await api('/api/guilds/'+currentGuild+'/giveaways');renderGiveaways(d)}catch(e){}}
  async function createGiveaway(){
    try{const d=await api('/api/guilds/'+currentGuild+'/giveaways',{method:'POST',body:JSON.stringify({prize:$('gwPrize').value,duration:$('gwDuration').value,winners:+$('gwWinners').value,channelId:$('gwChannel').value||null})});$('gwMsg').textContent='✅ تم نشر السحب، آيدي '+d.id;$('gwPrize').value='';refreshGiveaways()}catch(e){$('gwMsg').textContent='❌ '+e.message}
  }
  async function gwAction(id,action){
    if(action==='cancel'&&!confirm('إلغاء هذا السحب؟'))return;
    try{await api('/api/guilds/'+currentGuild+'/giveaways/'+id+'/'+action,{method:'POST',body:'{}'});refreshGiveaways()}catch(e){alert(e.message)}
  }

  function uploadIdBg(input){const file=input.files&&input.files[0];if(!file)return;if(file.size>650*1024){alert('الصورة أكبر من 650KB، اختر صورة أصغر أو استخدم رابطًا.');input.value='';return}const r=new FileReader();r.onload=()=>{window._idBgData=r.result;$('idCardBackground').value='custom';$('idCardBackgroundUrl').value='';alert('تم تجهيز الصورة، اضغط حفظ الإعدادات لتطبيقها.')};r.readAsDataURL(file)}
  function settingsBody(){
    const rewards={};$('roleRewards').value.split('\n').map(x=>x.trim()).filter(Boolean).forEach(line=>{const m=line.match(/^(\d{1,4})\s*=\s*(\d{17,20})$/);if(m)rewards[m[1]]=m[2]});
    return {welcome:{enabled:$('welcomeEnabled').checked,channel:$('welcomeChannel').value||null,message:$('welcomeMessage').value,card:$('welcomeCard').checked,embed:true},
      xpCfg:{enabled:$('xpEnabled').checked,messageXpMin:+$('xpMin').value,messageXpMax:+$('xpMax').value,coinsPerLevel:+$('coinsPerLevel').value,cardEnabled:$('cardEnabled').checked,cardColor:$('cardColor').value,colorRolesEnabled:$('colorRolesEnabled').checked,idCardEnabled:$('idCardEnabled').checked,idCardTheme:$('idCardTheme').value,fontEnabled:$('fontEnabled').checked,fontStyle:$('fontStyle').value,fontWeight:$('fontWeight').value,idCardBackground:$('idCardBackground').value,idCardBackgroundUrl:$('idCardBackgroundUrl').value||window._idBgData||null,voiceEnabled:$('voiceEnabled').checked,voiceXpPerMinute:+$('voiceXp').value,voiceRequireOthers:$('voiceRequireOthers').checked,voiceExcludeMuted:$('voiceExcludeMuted').checked,roleRewards:rewards,roleRewardsMode:$('rewardsMode').value},
      automod:{enabled:$('automodEnabled').checked,links:$('automodLinks').checked,spam:$('automodSpam').checked,mentions:$('automodMentions').checked},
      statsCfg:{enabled:true,channel:$('statsChannel').value||null,counters:{enabled:$('countersEnabled').checked,membersChannel:$('counterMembers').value||null,botsChannel:$('counterBots').value||null,messagesChannel:$('counterMessages').value||null,voiceChannel:$('counterVoice').value||null,intervalMin:+$('counterInterval').value}},
      games:{channel:$('gamesChannel').value||null,reward:+$('gamesReward').value,participationXp:+$('gamesParticipationXp').value,winXp:+$('gamesWinXp').value,quizRoundXp:+$('gamesQuizXp').value,tournamentWinXp:+$('tournamentWinXp').value,tournamentPrizeCoins:+$('tournamentPrizeCoins').value},
      greetings:{enabled:$('greetingsEnabled').checked,mention:$('greetingsMention').checked,cooldownSec:+$('greetingsCooldown').value,channelCooldownSec:+$('greetingsChannelCooldown').value},giveawayCfg:{enabled:$('gwEnabled').checked,defaultChannel:$('gwDefaultChannel').value||null,logChannel:$('gwLogChannel').value||null,entryEmoji:$('gwEmoji').value,buttonLabel:$('gwButtonLabel').value,dmWinners:$('gwDmWinners').checked,allowWithdraw:$('gwAllowWithdraw').checked,congratsMessages:$('gwCongrats').value.split('\n').map(x=>x.trim()).filter(Boolean)},
      identity:{nick:$('idNick').value||null,bio:$('idBio').value||null,avatarUrl:$('idAvatar').value||null,bannerUrl:$('idBanner').value||null,accentColor:$('idColor').value||null}};
  }
  async function simulateSettings(){
    try{const d=await api('/api/guilds/'+currentGuild+'/simulate',{method:'POST',body:JSON.stringify(settingsBody())});
      $('simulateResult').innerHTML='<div class="card" style="margin-top:14px"><h4>🧪 نتيجة المحاكاة (لم يُحفظ شيء)</h4>'
      +'<p class="muted">تغييرات: '+d.changes.length+'</p>'
      +(d.changes.length?'<table>'+d.changes.slice(0,40).map(c=>'<tr><td>'+esc(c.path)+'</td><td>'+esc(JSON.stringify(c.from))+'</td><td>←</td><td>'+esc(JSON.stringify(c.to))+'</td></tr>').join('')+'</table>':'<p class="muted">لا تغييرات عن الحالي.</p>')
      +(d.effects.length?'<h4>الأثر المتوقع</h4><ul>'+d.effects.map(e=>'<li>'+esc(e)+'</li>').join('')+'</ul>':'')
      +(d.warnings.length?'<h4>⚠️ تحذيرات</h4><ul>'+d.warnings.map(e=>'<li>'+esc(e)+'</li>').join('')+'</ul>':'')
      +'</div>';
    }catch(e){alert(e.message)}
  }
  async function loadFeatures(){
    try{const d=await api('/api/guilds/'+currentGuild+'/features');
      $('featuresList').innerHTML='<div class="grid">'+d.features.map(f=>'<div class="card"><h3>'+esc(f.icon)+' '+esc(f.name)+' <span class="status-'+f.status+'">'+(f.status==='ok'?'✅ شغالة':f.status==='missing'?'⚠️ ناقص':'⏸️ معطلة/غير مضبوطة')+'</span></h3><p class="muted">'+esc(f.detail)+'</p>'+(f.fix?'<button class="btn alt sm" onclick="fixFeature(\''+f.key+'\')">'+esc(f.fix)+'</button>':'')+'</div>').join('')+'</div>';
    }catch(e){}
  }
  async function fixFeature(key){try{const d=await api('/api/guilds/'+currentGuild+'/features/'+key+'/fix',{method:'POST',body:'{}'});alert(d.message);loadFeatures();loadAudit()}catch(e){alert(e.message)}}
  function bars(series,key,cls){const max=Math.max(1,...series.map(d=>d[key]||0));return '<div class="bars">'+series.map(d=>'<div class="bar '+cls+'" title="'+d.day+': '+(d[key]??'—')+'" style="height:'+Math.max(2,Math.round((d[key]||0)/max*100))+'%"></div>').join('')+'</div><div class="chartlabels">'+series.map(d=>'<span>'+d.day.slice(5)+'</span>').join('')+'</div>'}
  async function loadAnalytics(){
    if(!currentGuild)return;
    try{const d=await api('/api/guilds/'+currentGuild+'/analytics?days='+$('analyticsDays').value);
      const t=d.totals;
      $('analyticsBox').innerHTML='<p class="muted">💬 رسائل '+t.messages+' (متوسط '+t.avgMessagesPerDay+'/يوم) — 🔊 صوت '+t.voiceMinutes+' دقيقة — 📥 '+t.joins+' / 📤 '+t.leaves+' (صافي '+(t.net>=0?'+':'')+t.net+') — 👤 نشطون '+t.activeUsers+'</p>'
      +'<h4>💬 الرسائل</h4>'+bars(d.series,'messages','')
      +'<h4>🔊 دقائق الصوت</h4>'+bars(d.series,'voiceMinutes','voice')
      +'<h4>👥 نمو الأعضاء</h4>'+bars(d.series,'memberCount','growth')
      +'<div class="grid"><div><h4>🏆 توب الأعضاء</h4><p class="muted">'+(d.topUsers.map((x,i)=>(i+1)+'. <@'+x.id+'> — '+x.count).join('<br>')||'—')+'</p></div>'
      +'<div><h4>#️⃣ توب القنوات</h4><p class="muted">'+(d.topChannels.map((x,i)=>(i+1)+'. <#'+x.id+'> — '+x.count).join('<br>')||'—')+'</p></div>'
      +'<div><h4>🔊 توب الصوت</h4><p class="muted">'+(d.topVoiceUsers.map((x,i)=>(i+1)+'. <@'+x.id+'> — '+Math.round(x.count/60)+' دقيقة').join('<br>')||'—')+'</p></div></div>';
    }catch(e){$('analyticsBox').innerHTML='<p class="muted">'+esc(e.message)+'</p>'}
  }
  async function applyIdentity(){
    try{const d=await api('/api/guilds/'+currentGuild+'/identity',{method:'POST',body:JSON.stringify({nick:$('idNick').value||null,bio:$('idBio').value||null,avatarUrl:$('idAvatar').value||null,bannerUrl:$('idBanner').value||null,accentColor:$('idColor').value||null})});
      $('idMsg').textContent='✅ تم تطبيق الهوية.'+(d.warning?' ⚠️ '+d.warning:'');loadFeatures();loadAudit();
    }catch(e){$('idMsg').textContent='❌ '+e.message}
  }
  async function clearIdentity(){if(!confirm('مسح هوية البوت في هذا السيرفر؟'))return;try{await api('/api/guilds/'+currentGuild+'/identity',{method:'DELETE'});$('idNick').value='';$('idBio').value='';$('idAvatar').value='';$('idBanner').value='';$('idMsg').textContent='✅ تم المسح.';loadFeatures();loadAudit()}catch(e){alert(e.message)}}
  async function loadBackups(){
    try{const d=await api('/api/guilds/'+currentGuild+'/backups');
      $('backupsList').innerHTML=d.backups.length?d.backups.map(b=>'<div class="card" style="margin-top:10px"><b>'+esc(b.file)+'</b>'+(b.label?' — '+esc(b.label):'')+'<p class="muted">رتب '+(b.roles??'?')+' / قنوات '+(b.channels??'?')+' — '+Math.round((b.size||0)/1024)+'KB'+(b.corrupt?' ⚠️ تالفة':'')+'</p><div class="row"><button class="btn alt sm" onclick="previewBackup(\''+b.file+'\')">معاينة</button><button class="btn sm" onclick="restoreBackup(\''+b.file+'\')">استعادة</button><button class="btn danger sm" onclick="deleteBackup(\''+b.file+'\')">حذف</button></div><div id="prev-'+b.file.replace(/[^a-z0-9]/gi,'')+'"></div></div>').join(''):'<p class="muted">لا توجد نسخ بعد.</p>';
    }catch(e){$('backupsList').innerHTML='<p class="muted">'+esc(e.message)+'</p>'}
  }
  async function createBackup(){try{const d=await api('/api/guilds/'+currentGuild+'/backups',{method:'POST',body:JSON.stringify({label:$('backupLabel').value||null})});$('backupMsg').textContent='✅ '+d.file;loadBackups();loadAudit()}catch(e){alert(e.message)}}
  async function previewBackup(file){try{const d=await api('/api/guilds/'+currentGuild+'/backups/'+encodeURIComponent(file)+'/preview',{method:'POST',body:'{}'});
    document.getElementById('prev-'+file.replace(/[^a-z0-9]/gi,'')).innerHTML='<p class="muted">رتب: موجود '+d.roles.existing+' / ناقص '+d.roles.missing+' — قنوات: موجود '+d.channels.existing+' / ناقص '+d.channels.missing+(d.warnings.length?'<br>⚠️ '+d.warnings.map(esc).join('<br>⚠️ '):'')+'</p>';
  }catch(e){alert(e.message)}}
  async function restoreBackup(file){
    const update=confirm('استعادة '+file+'؟\nOK = إنشاء الناقص + تحديث الموجود\nCancel = إلغاء');
    if(!update)return;
    try{const d=await api('/api/guilds/'+currentGuild+'/backups/'+encodeURIComponent(file)+'/restore',{method:'POST',body:JSON.stringify({confirm:true,updateExisting:true,restoreSettings:true})});
      alert('تمت الاستعادة. رتب جديدة '+d.rolesCreated+' / قنوات جديدة '+d.channelsCreated+' — نسخة قبل الاستعادة: '+d.autoBackup);loadBackups();loadAudit();loadFeatures();
    }catch(e){alert(e.message)}
  }
  async function deleteBackup(file){if(!confirm('حذف '+file+'؟'))return;try{await api('/api/guilds/'+currentGuild+'/backups/'+encodeURIComponent(file),{method:'DELETE'});loadBackups();loadAudit()}catch(e){alert(e.message)}}
  async function cloneSettings(){
    const from=$('cloneFrom').value;if(!from)return alert('اختر سيرفر مصدر');
    if(!confirm('نسخ إعدادات السيرفر المختار إلى هذا السيرفر؟ ستُستبدل الإعدادات الحالية (بدون بيانات أعضاء/أرصدة).'))return;
    try{const d=await api('/api/guilds/'+currentGuild+'/clone',{method:'POST',body:JSON.stringify({fromGuildId:from,confirm:true})});
      $('cloneMsg').textContent='✅ نُسخت: '+d.sections.join('، ')+(d.notes.length?' — '+d.notes.join(' '):'');loadAudit();loadFeatures();
    }catch(e){alert(e.message)}
  }
  async function loadAudit(){
    try{const d=await api('/api/guilds/'+currentGuild+'/audit');
      $('auditList').innerHTML=d.audit.length?'<table><tr><th>الوقت</th><th>مين</th><th>الإجراء</th><th>التغييرات</th></tr>'+d.audit.map(a=>'<tr><td>'+new Date(a.at).toLocaleString('ar-EG')+'</td><td>'+esc(a.username)+'</td><td>'+esc(a.action)+'</td><td>'+(a.changes.length?a.changes.slice(0,10).map(c=>esc(c.path)+': '+esc(JSON.stringify(c.from))+' ← '+esc(JSON.stringify(c.to))).join('<br>'):'—')+'</td></tr>').join('')+'</table>':'<p class="muted">لا تغييرات مسجلة بعد.</p>';
    }catch(e){}
  }
  async function saveSettings(){
    if(!currentGuild)return;
    const body=settingsBody();
    try{await api('/api/guilds/'+currentGuild+'/settings',{method:'PUT',body:JSON.stringify(body)});$('saveMsg').textContent='✅ تم الحفظ وسيطبق فوراً.';loadFeatures();loadAudit();}catch(e){$('saveMsg').textContent='❌ '+e.message}
  }
  async function addCommand(){
    try{const d=await api('/api/guilds/'+currentGuild+'/commands',{method:'POST',body:JSON.stringify({name:$('cmdName').value,response:$('cmdResponse').value,cooldownSec:+$('cmdCooldown').value})});renderCommands(d.customCommands);$('cmdName').value='';$('cmdResponse').value=''}catch(e){alert(e.message)}
  }
  async function toggleCommand(name,enabled){const d=await api('/api/guilds/'+currentGuild+'/commands/'+encodeURIComponent(name),{method:'PATCH',body:JSON.stringify({enabled})});renderCommands(d.customCommands)}
  async function deleteCommand(name){if(!confirm('حذف الأمر $'+name+'؟'))return;const d=await api('/api/guilds/'+currentGuild+'/commands/'+encodeURIComponent(name),{method:'DELETE'});renderCommands(d.customCommands)}
  load();
  </script>`);
}

function canManageGuild(g) {
  const perms = BigInt(g.permissions || '0');
  return !!g.owner || (perms & 0x8n) === 0x8n || (perms & 0x20n) === 0x20n; // Administrator or ManageGuild
}
function sanitizeSettings(G) {
  const xpCfg = G.xpCfg ? { ...G.xpCfg,
    idCardTheme: G.xpCfg.idCardTheme === 'faryal' ? 'signature' : (G.xpCfg.idCardTheme || 'signature'),
    idCardBackground: G.xpCfg.idCardBackground === 'faryal' ? 'signature' : (G.xpCfg.idCardBackground || 'signature'),
  } : null;
  return {
    welcome: G.welcome || null,
    panelSettings: G.panelSettings || { prefix: '$', language: 'ar', timezone: 'Africa/Cairo', botEnabled: true, logChannel: null },
    commandToggles: G.commandToggles || {},
    aliases: G.aliases || {},
    rolePermissions: G.rolePermissions || [],
    syncRuns: (G.syncRuns || []).slice(0, 10),
    xpCfg,
    automod: G.automod || null,
    statsCfg: G.statsCfg || null,
    games: G.games ? { channel: G.games.channel || null, reward: G.games.reward || 0, participationXp: G.games.participationXp ?? 20, winXp: G.games.winXp ?? 75, speedRoundWinXp: G.games.speedRoundWinXp ?? 15, quizRoundXp: G.games.quizRoundXp ?? 20, tournamentWinXp: G.games.tournamentWinXp ?? 300, tournamentPrizeCoins: G.games.tournamentPrizeCoins ?? 0 } : null,
    greetings: G.greetings || { enabled: true, cooldownSec: 30, channelCooldownSec: 8, mention: true, disabled: [], custom: [] },
    giveawayCfg: G.giveawayCfg || null,
    giveaways: {
      active: Object.entries(G.giveaways || {}).filter(([, g]) => !g.ended && !g.cancelled).map(([id, g]) => ({ id, prize: g.prize, entries: (g.entries || []).length, winners: g.winners, endsAt: g.endsAt, channelId: g.channelId, hostId: g.hostId })),
      history: (G.giveawayHistory || []).slice(0, 20),
    },
    keywords: G.keywords || [],
    identity: G.identity || null,
    customCommands: G.customCommands || {},
  };
}
const isId = (v) => typeof v === 'string' && /^\d{17,20}$/.test(v);
function validateSettings(guild, body) {
  const out = {};
  if (body.welcome) {
    const w = body.welcome;
    out.welcome = {
      enabled: w.enabled !== false,
      channel: isId(w.channel) && guild.channels.cache.has(w.channel) ? w.channel : null,
      message: String(w.message || 'أهلاً بك {user} في {server}').slice(0, 1500),
      embed: w.embed !== false,
      card: w.card !== false,
      image: typeof w.image === 'string' && /^https?:\/\//.test(w.image) ? w.image.slice(0, 500) : undefined,
      role: isId(w.role) && guild.roles.cache.has(w.role) ? w.role : undefined,
      leaveEnabled: !!w.leaveEnabled,
      leaveChannel: isId(w.leaveChannel) && guild.channels.cache.has(w.leaveChannel) ? w.leaveChannel : null,
      leaveMessage: String(w.leaveMessage || 'غادرنا {user}، نتمنى له التوفيق').slice(0, 1500),
    };
  }
  if (body.xpCfg) {
    const x = body.xpCfg;
    const num = (v, d, min, max) => Math.max(min, Math.min(max, Number.isFinite(+v) ? Math.floor(+v) : d));
    out.xpCfg = {
      enabled: x.enabled !== false,
      messageXpMin: num(x.messageXpMin, 15, 0, 1000),
      messageXpMax: num(x.messageXpMax, 25, 0, 1000),
      messageCooldownSec: num(x.messageCooldownSec, 60, 0, 3600),
      coinsPerLevel: num(x.coinsPerLevel, 100, 0, 1000000),
      announceChannel: isId(x.announceChannel) && guild.channels.cache.has(x.announceChannel) ? x.announceChannel : null,
      announceInChannel: x.announceInChannel !== false,
      roleRewards: {},
      voiceEnabled: x.voiceEnabled !== false,
      voiceXpPerMinute: num(x.voiceXpPerMinute, 5, 0, 1000),
      voiceRequireOthers: x.voiceRequireOthers !== false,
      voiceExcludeMuted: x.voiceExcludeMuted !== false,
      roleRewardsMode: x.roleRewardsMode === 'replace' ? 'replace' : 'stack',
      cardEnabled: x.cardEnabled !== false,
      cardColor: /^#?[0-9a-f]{6}$/i.test(String(x.cardColor || '')) ? (String(x.cardColor).startsWith('#') ? String(x.cardColor) : `#${x.cardColor}`) : '#5865f2',
      colorRolesEnabled: x.colorRolesEnabled !== false,
      idCardEnabled: x.idCardEnabled !== false,
      idCardTheme: ({signature:'faryal',faryal:'faryal',emerald:'emerald',silver:'silver',violet:'violet',gold:'gold',blue:'blue'})[x.idCardTheme] || 'faryal',
      fontEnabled: x.fontEnabled !== false,
      fontStyle: ['royal','emerald','gold','violet','chrome'].includes(x.fontStyle) ? x.fontStyle : 'royal',
      fontWeight: ['xthin','thin','regular'].includes(x.fontWeight) ? x.fontWeight : 'xthin',
      idCardBackground: ({signature:'faryal',faryal:'faryal',none:'none',custom:'custom'})[x.idCardBackground] || 'faryal',
      idCardBackgroundUrl: (typeof x.idCardBackgroundUrl === 'string' && (/^https:\/\//.test(x.idCardBackgroundUrl) || /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(x.idCardBackgroundUrl)) && x.idCardBackgroundUrl.length <= 950000) ? x.idCardBackgroundUrl : null,
    };
    if (out.xpCfg.messageXpMax < out.xpCfg.messageXpMin) out.xpCfg.messageXpMax = out.xpCfg.messageXpMin;
    for (const [lvl, role] of Object.entries(x.roleRewards || {})) {
      if (/^\d{1,4}$/.test(lvl) && isId(role) && guild.roles.cache.has(role)) out.xpCfg.roleRewards[lvl] = role;
    }
  }
  if (body.automod) {
    const a = body.automod;
    out.automod = {
      enabled: !!a.enabled, links: a.links !== false, spam: a.spam !== false, mentions: a.mentions !== false,
      maxMentions: Math.max(1, Math.min(50, Math.floor(+a.maxMentions) || 5)),
      spamCount: Math.max(2, Math.min(30, Math.floor(+a.spamCount) || 6)),
      spamWindowSec: Math.max(2, Math.min(60, Math.floor(+a.spamWindowSec) || 8)),
      duplicateCount: Math.max(2, Math.min(20, Math.floor(+a.duplicateCount) || 3)),
      action: a.action === 'timeout' ? 'timeout' : 'delete',
      timeoutMinutes: Math.max(1, Math.min(10080, Math.floor(+a.timeoutMinutes) || 10)),
      strikesForTimeout: Math.max(1, Math.min(20, Math.floor(+a.strikesForTimeout) || 3)),
      logChannel: isId(a.logChannel) && guild.channels.cache.has(a.logChannel) ? a.logChannel : null,
      whitelistRoles: (a.whitelistRoles || []).filter((id) => isId(id) && guild.roles.cache.has(id)).slice(0, 50),
      whitelistChannels: (a.whitelistChannels || []).filter((id) => isId(id) && guild.channels.cache.has(id)).slice(0, 50),
      allowedDomains: (a.allowedDomains || []).map((d) => String(d).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)).slice(0, 50),
    };
  }
  if (body.statsCfg) {
    const s = body.statsCfg;
    const ctr = s.counters || {};
    const chanOrNull = (v) => (isId(v) && guild.channels.cache.has(v) ? v : null);
    out.statsCfg = {
      enabled: s.enabled !== false,
      channel: chanOrNull(s.channel),
      dailyHourUtc: Math.max(0, Math.min(23, Math.floor(+s.dailyHourUtc) || 0)),
      weeklyDayUtc: Math.max(0, Math.min(6, Math.floor(+s.weeklyDayUtc) || 1)),
      counters: {
        enabled: !!ctr.enabled,
        membersChannel: chanOrNull(ctr.membersChannel),
        botsChannel: chanOrNull(ctr.botsChannel),
        messagesChannel: chanOrNull(ctr.messagesChannel),
        voiceChannel: chanOrNull(ctr.voiceChannel),
        intervalMin: Math.max(5, Math.min(120, Math.floor(+ctr.intervalMin) || 10)),
      },
    };
  }
  if (body.games) {
    const g = body.games;
    const num = (v, d, min, max) => Math.max(min, Math.min(max, Number.isFinite(+v) ? Math.floor(+v) : d));
    out.games = {
      channel: isId(g.channel) && guild.channels.cache.has(g.channel) ? g.channel : null,
      reward: num(g.reward, 0, 0, 1000000),
      participationXp: num(g.participationXp, 20, 0, 1000),
      winXp: num(g.winXp, 75, 0, 5000),
      speedRoundWinXp: num(g.speedRoundWinXp, 15, 0, 1000),
      quizRoundXp: num(g.quizRoundXp, 20, 0, 1000),
      tournamentWinXp: num(g.tournamentWinXp, 300, 0, 100000),
      tournamentPrizeCoins: num(g.tournamentPrizeCoins, 0, 0, 10000000),
    };
  }
  if (body.greetings) {
    const g = body.greetings;
    const num = (v, d, min, max) => Math.max(min, Math.min(max, Number.isFinite(+v) ? Math.floor(+v) : d));
    out.greetings = {
      enabled: g.enabled !== false,
      mention: g.mention !== false,
      cooldownSec: num(g.cooldownSec, 30, 0, 3600),
      channelCooldownSec: num(g.channelCooldownSec, 8, 0, 3600),
      disabled: Array.isArray(g.disabled) ? g.disabled.map(String).slice(0, 50) : undefined,
      custom: Array.isArray(g.custom) ? g.custom.slice(0, 100) : undefined,
    };
  }
  if (body.giveawayCfg) {
    const g = body.giveawayCfg;
    out.giveawayCfg = {
      enabled: g.enabled !== false,
      defaultChannel: isId(g.defaultChannel) && guild.channels.cache.has(g.defaultChannel) ? g.defaultChannel : null,
      logChannel: isId(g.logChannel) && guild.channels.cache.has(g.logChannel) ? g.logChannel : null,
      entryEmoji: String(g.entryEmoji || '🎉').slice(0, 64),
      buttonLabel: String(g.buttonLabel || 'دخول السحب').slice(0, 40),
      dmWinners: !!g.dmWinners,
      allowWithdraw: g.allowWithdraw !== false,
      announceWinners: g.announceWinners !== false,
      managerRoles: (g.managerRoles || []).filter((id) => isId(id) && guild.roles.cache.has(id)).slice(0, 50),
      congratsMessages: (Array.isArray(g.congratsMessages) ? g.congratsMessages : []).map((m) => String(m).slice(0, 500)).filter(Boolean).slice(0, 20),
    };
  }
  if (body.panelSettings) {
    const ps = body.panelSettings;
    out.panelSettings = {
      prefix: /^[^\s]{1,5}$/.test(String(ps.prefix || '$')) ? String(ps.prefix) : '$',
      language: ps.language === 'en' ? 'en' : 'ar',
      timezone: /^[A-Za-z_]+\/[A-Za-z_]+$/.test(String(ps.timezone || '')) ? String(ps.timezone) : 'Africa/Cairo',
      botEnabled: ps.botEnabled !== false,
      logChannel: isId(ps.logChannel) && guild.channels.cache.has(ps.logChannel) ? ps.logChannel : null,
    };
  }
  if (body.identity) {
    const v = identity.validateIdentity(body.identity);
    if (v.error) out.identityError = v.error;
    else out.identity = v.value;
  }
  return out;
}

const admin = require('./admin');
const UPLOAD_DIR = path.join(process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data'), 'uploads');
const WEB_DIST = path.join(__dirname, '..', 'apps', 'web', 'dist');
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.ico':'image/x-icon', '.json':'application/json', '.woff2':'font/woff2' };
function serveWeb(res, pathname) {
  const index = path.join(WEB_DIST, 'index.html');
  if (!fs.existsSync(index)) return false;
  let file = path.join(WEB_DIST, pathname.replace(/^\/+/, ''));
  if (!file.startsWith(WEB_DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = index;
  send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream',
    file === index ? { 'Cache-Control': 'no-cache' } : { 'Cache-Control': 'public, max-age=31536000, immutable' });
  return true;
}
const PERM_PERM_LABEL = {
  Administrator: 'أدمن', ManageGuild: 'إدارة السيرفر', ManageRoles: 'إدارة الرتب', ManageChannels: 'إدارة القنوات',
  ManageMessages: 'إدارة الرسائل', ManageNicknames: 'إدارة الأسماء', KickMembers: 'طرد', BanMembers: 'حظر',
  ModerateMembers: 'تايم أوت', ViewAuditLog: 'سجل التدقيق', ManageWebhooks: 'ويب هوك', MentionEveryone: 'منشن الكل',
  ManageEmojisAndStickers: 'إيموجي', ManageEvents: 'فعاليات', CreateInvite: 'إنشاء دعوة', ManageThreads: 'ثريدات',
};
function builtinCommands(G) {
  let registry; try { registry = require('./registry'); } catch { registry = { slash: new Map(), prefix: new Map() }; }
  const toggles = G.commandToggles || {};
  const CAT = (n) => /^(ban|kick|mute|timeout|warn|clear|purge|lock|unlock|slowmode|nick|role|unban)/.test(n) ? 'إدارة'
    : /^(ticket|tickets)/.test(n) ? 'تكت'
    : /^(bank|balance|daily|work|pay|xp|level|rank|top|leaderboard|shop|buy)/.test(n) ? 'اقتصاد وXP'
    : /^(welcome|greet|bye|goodbye)/.test(n) ? 'ترحيب'
    : /^(giveaway|gw|reroll)/.test(n) ? 'جيف أواي'
    : /^(play|game|mafia|trivia|guess)/.test(n) ? 'ألعاب'
    : 'عام';
  return [...registry.slash.values()].map((d) => ({
    name: d.name, description: d.description || '', enabled: toggles[d.name] !== false, category: CAT(d.name),
    subs: (d.subs || []).map((x) => x.name),
    prefixes: [...registry.prefix.entries()].filter(([, v]) => v === d).map(([k]) => k),
    words: d.bareWords || [],
    word: (d.bareWords && d.bareWords[0]) || null,
    perm: d.perm || null,
    permLabel: d.perm ? (PERM_PERM_LABEL[d.perm] || d.perm) : 'الكل',
  })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}
function createServer(client) {
  const hits = new Map();
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, publicUrl(req));
      const ip = req.socket.remoteAddress || 'unknown';
      const now = Date.now();
      const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
      arr.push(now); hits.set(ip, arr);
      if (arr.length > 180) return json(res, 429, { error: 'طلبات كثيرة، انتظر دقيقة.' });
      const sidRaw = parseCookies(req).sid;
      if (sidRaw) {
        const sidId = String(sidRaw).split('.')[0];
        if (sidId && !sessions.has(sidId) && pgstore.enabled()) await hydrateSession(sidId);
      }
      if (req.method === 'OPTIONS') { res.writeHead(204, { ...corsHeaders(req), 'Access-Control-Max-Age': '600' }); return res.end(); }

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/servers' || url.pathname.startsWith('/g/') || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest' || url.pathname === '/sw.js' || url.pathname === '/favicon.ico')) { if (serveWeb(res, url.pathname)) return; if (url.pathname === '/') return send(res, 200, landing(req, readSession(req))); }
      if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, bot: client.user?.tag || null, oauthConfigured: oauthConfigured(), database: process.env.DATABASE_URL ? 'neon-configured' : 'json-fallback', webBuilt: require('fs').existsSync(require('path').join(WEB_DIST, 'index.html')) });
      if (req.method === 'GET' && url.pathname === '/invite') {
        res.writeHead(302, { Location: inviteUrl(url.searchParams.get('guild_id') || undefined) });
        return res.end();
      }
      if (req.method === 'GET' && (url.pathname === '/login' || url.pathname === '/api/auth/discord')) {
        if (!oauthConfigured()) {
          return send(res, 503, layout('إعداد OAuth', '<div class="card"><h1>تسجيل الدخول غير مضبوط بعد</h1><p class="muted">اضبط في البيئة: CLIENT_ID وCLIENT_SECRET وSESSION_SECRET وREDIRECT_URI، وأضف نفس REDIRECT_URI في Discord Developer Portal &gt; OAuth2 &gt; Redirects.</p><a class="btn" href="/">العودة</a></div>'));
        }
        const state = crypto.randomBytes(24).toString('base64url');
        const q = new URLSearchParams({
          client_id: String(clientId()), redirect_uri: redirectUri(req), response_type: 'code',
          scope: 'identify guilds', state, prompt: 'consent',
        });
        res.writeHead(302, { Location: `https://discord.com/oauth2/authorize?${q}`, 'Set-Cookie': stateCookie(req, `${state}.${sign(state)}`) });
        return res.end();
      }
      if (req.method === 'GET' && (url.pathname === '/auth/callback' || url.pathname === '/api/auth/callback')) {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state') || '';
        const saved = parseCookies(req).oauth_state || '';
        const [savedState, savedSig] = saved.split('.');
        if (!code || !state || state !== savedState || savedSig !== sign(state)) {
          logger.warn('oauth', `state check failed: hasCode=${!!code} hasState=${!!state} hasCookie=${!!saved} match=${state === savedState}`);
          return send(res, 400, layout('خطأ', '<div class="card"><h1>طلب تسجيل دخول غير صالح</h1><a class="btn" href="/login">حاول مرة ثانية</a></div>'));
        }
        const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: String(clientId()), client_secret: process.env.CLIENT_SECRET || process.env.DISCORD_CLIENT_SECRET,
            grant_type: 'authorization_code', code, redirect_uri: redirectUri(req),
          }),
        });
        if (!tokenRes.ok) throw new Error(`Discord token exchange failed: ${tokenRes.status}`);
        const token = await tokenRes.json();
        const headers = { Authorization: `Bearer ${token.access_token}` };
        const [userRes, guildsRes] = await Promise.all([
          fetch('https://discord.com/api/users/@me', { headers }),
          fetch('https://discord.com/api/users/@me/guilds', { headers }),
        ]);
        if (!userRes.ok || !guildsRes.ok) throw new Error('Discord user/guilds fetch failed');
        const user = await userRes.json();
        const guilds = await guildsRes.json();
        const cookie = makeSession({ user: { id: user.id, username: user.username, avatar: user.avatar }, guilds, accessToken: token.access_token, tokenExpiresAt: Date.now() + (token.expires_in || 3600) * 1000 });
        res.writeHead(302, { Location: '/dashboard', 'Set-Cookie': [sessionCookie(req, cookie), stateCookie(req, '')] });
        return res.end();
      }
      if (req.method === 'GET' && (url.pathname === '/logout' || url.pathname === '/api/auth/logout')) {
        const s = readSession(req);
        if (s) dropSession(s.id);
        res.writeHead(302, { Location: '/', 'Set-Cookie': sessionCookie(req, '', 0) });
        return res.end();
      }
      if (req.method === 'GET' && url.pathname.startsWith('/app/')) {
        const sid = readSession(req);
        if (!sid) { res.writeHead(302, { Location: '/login' }); return res.end(); }
        const gid = url.pathname.split('/')[2];
        const ug = (sid.data.guilds || []).find((g) => g.id === gid);
        if (!ug || !canManageGuild(ug)) return send(res, 403, layout('ممنوع', '<div class="card"><h1>لا تملك صلاحية إدارة هذا السيرفر</h1></div>'));
        const g = client.guilds.cache.get(gid);
        if (!g) return send(res, 404, layout('غير موجود', '<div class="card"><h1>البوت غير موجود في هذا السيرفر — أضفه أولاً</h1></div>'));
        const G2 = db.guild(gid);
        const chList = [...g.channels.cache.values()].filter((c) => c.isTextBased() && !c.isVoiceBased()).map((c) => ({ id: c.id, name: c.name })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
        const roleList = [...g.roles.cache.values()].filter((r) => r.id !== g.id).sort((a, b) => b.position - a.position).map((r) => ({ id: r.id, name: r.name, color: r.hexColor }));
        const memList = [...g.members.cache.values()].slice(0, 500).map((m) => ({ id: m.id, name: m.user.username }));
        return send(res, 200, admin.page({ session: sid, guild: g, design: G2.design || {}, commands: builtinCommands(G2), welcome: G2.welcome || null, goodbye: G2.goodbye || null, channels: chList, roles: roleList, members: memList }));
      }
      if (req.method === 'GET' && url.pathname.startsWith('/uploads/')) {
        const f = path.join(UPLOAD_DIR, path.basename(url.pathname));
        if (!fs.existsSync(f)) return json(res, 404, { error: 'not found' });
        return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'image/png', { 'Cache-Control': 'public, max-age=86400' });
      }
      if (req.method === 'GET' && url.pathname === '/dashboard') {
        if (!readSession(req)) { res.writeHead(302, { Location: '/login' }); return res.end(); }
        if (serveWeb(res, '/')) return;
        return send(res, 200, dashboardPage());
      }

      const session = readSession(req);
      const requireAuth = () => {
        if (!session?.data?.user) { json(res, 401, { error: 'يلزم تسجيل الدخول بحساب Discord.' }); return false; }
        return true;
      };
      if (req.method === 'GET' && url.pathname === '/api/me') {
        if (!requireAuth()) return;
        return json(res, 200, { user: session.data.user });
      }
      if (req.method === 'GET' && url.pathname === '/api/guilds') {
        if (!requireAuth()) return;
        const guilds = (session.data.guilds || []).filter(canManageGuild).map((g) => ({
          id: g.id, name: g.name, owner: !!g.owner, permissions: g.permissions,
          icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128` : null,
          botPresent: client.guilds.cache.has(g.id),
          inviteUrl: inviteUrl(g.id),
        }));
        return json(res, 200, { guilds });
      }
      const cardPrev = url.pathname.match(/^\/api\/guilds\/(\d{17,20})\/card\/preview\.png$/);
      if (cardPrev) {
        if (!requireAuth()) return;
        const gid = cardPrev[1];
        const ug = (session.data.guilds || []).find((g) => g.id === gid);
        if (!ug || !canManageGuild(ug)) return json(res, 403, { error: 'لا تملك صلاحية' });
        const g2 = client.guilds.cache.get(gid);
        if (!g2) return json(res, 404, { error: 'السيرفر غير موجود' });
        const G2 = db.guild(gid);
        const idCard = require('./idCard');
        const sample = { msgLevel: 45, messages: 10811, msgInto: 120, msgNeeded: 250, msgPercent: 52, msgRank: 34, voiceLevel: 0, voiceMinutes: 1, voiceIntoMin: 1, voiceNeededMin: 60, voicePercent: 18, voiceRank: null };
        try {
          const me = session.data.user || {};
          const png = await idCard.makeIdCard({ displayName: me.global_name || me.username || 'عضو', username: me.username || 'member', serverName: g2.name, theme: (G2.design || {}).cardTheme || 'faryal', data: sample, layout: (G2.design || {}).cardLayout || {}, backgroundBuffer: null });
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
          return res.end(png);
        } catch (e) { return json(res, 500, { error: e.message }); }
      }
      const wPrev = url.pathname.match(/^\/api\/guilds\/(\d{17,20})\/welcome\/card\.png$/);
      if (wPrev) {
        if (!requireAuth()) return;
        const gid = wPrev[1];
        const ug = (session.data.guilds || []).find((g) => g.id === gid);
        if (!ug || !canManageGuild(ug)) return json(res, 403, { error: 'لا تملك صلاحية' });
        const g2 = client.guilds.cache.get(gid);
        if (!g2) return json(res, 404, { error: 'السيرفر غير موجود' });
        const G2 = db.guild(gid);
        const w = G2.welcome || {};
        const wc = require('./welcomeCard');
        const me = session.data.user || {};
        try {
          const imgBuf = w.imageData ? Buffer.from(String(w.imageData).split(',').pop(), 'base64') : null;
          const png = imgBuf
            ? await wc.makeWelcomeCardImage({ username: me.global_name || me.username || 'عضو', server: g2.name, count: g2.memberCount, imageBuffer: imgBuf, layout: w.imageLayout || {} })
            : wc.makeWelcomeCard({ username: me.username || 'member', server: g2.name, count: g2.memberCount });
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
          return res.end(png);
        } catch (e) { return json(res, 500, { error: e.message }); }
      }
      const guildMatch = url.pathname.match(/^\/api\/guilds\/(\d{17,20})\/(settings|commands|keywords|giveaways|analytics|features|audit|simulate|clone|backups|identity|meta|builtin|aliases|roles|roles2|welcome|goodbye|lines|send|broadcast|sync)(?:\/([^/]+))?(?:\/([^/]+))?$/);
      if (guildMatch) {
        if (!requireAuth()) return;
        const [, guildId, kind, rawName, rawAction] = guildMatch;
        const userGuild = (session.data.guilds || []).find((g) => g.id === guildId);
        if (!userGuild || !canManageGuild(userGuild)) return json(res, 403, { error: 'لا تملك صلاحية Manage Server أو Administrator في هذا السيرفر.' });
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return json(res, 404, { error: 'البوت غير موجود في هذا السيرفر بعد. أضفه أولاً من زر الإضافة.' });
        const G = db.guild(guildId);
        const actor = session.data.user;

        if (kind === 'meta' && req.method === 'GET') {
          const channels = [...guild.channels.cache.values()].map((c) => ({ id: c.id, name: c.name, type: c.type, position: c.rawPosition ?? c.position ?? 0 })).sort((a,b)=>a.position-b.position);
          const roles = [...guild.roles.cache.values()].map((r) => ({ id: r.id, name: r.name, color: r.color || 0, position: r.position || 0, managed: !!r.managed })).sort((a,b)=>b.position-a.position);
          return json(res, 200, { guild: { id: guild.id, name: guild.name, memberCount: guild.memberCount, icon: guild.iconURL ? guild.iconURL({ size: 128 }) : null }, channels, roles });
        }
        if (kind === 'builtin') {
          if (req.method === 'GET') return json(res, 200, { commands: builtinCommands(G) });
          if (req.method === 'PATCH' && rawName) {
            const body = await readJson(req);
            const name = decodeURIComponent(rawName);
            if (!builtinCommands(G).some((c) => c.name === name)) return json(res, 404, { error: 'الأمر غير موجود.' });
            const before = (G.commandToggles || {})[name] !== false;
            (G.commandToggles ??= {})[name] = body.enabled !== false;
            panel.audit(G, actor, 'تبديل أمر أساسي من اللوحة', [{ path: `commandToggles.${name}`, from: before, to: G.commandToggles[name] }]);
            db.save(); db.flush();
            return json(res, 200, { commands: builtinCommands(G) });
          }
          return json(res, 404, { error: 'إجراء أوامر غير معروف.' });
        }
        if (kind === 'design') {
          if (req.method === 'GET') return json(res, 200, { design: G.design || {} });
          if (req.method === 'PUT') {
            const body = await readJson(req);
            const d = (G.design ??= {});
            if (typeof body.bannerUrl === 'string' && body.bannerUrl.startsWith('data:image/')) {
              const m = body.bannerUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
              if (!m) return json(res, 400, { error: 'صورة غير مدعومة' });
              fs.mkdirSync(UPLOAD_DIR, { recursive: true });
              const name = `${guildId}-banner-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
              fs.writeFileSync(path.join(UPLOAD_DIR, name), Buffer.from(m[2], 'base64'));
              d.bannerUrl = '/uploads/' + name;
            } else if (typeof body.bannerUrl === 'string') { d.bannerUrl = body.bannerUrl; }
            if (body.bannerHeight) d.bannerHeight = Math.max(40, Math.min(400, +body.bannerHeight));
            if (body.bannerAlign) d.bannerAlign = String(body.bannerAlign).slice(0, 10);
            if (body.cardBg) d.cardBg = String(body.cardBg).slice(0, 20);
            if (typeof body.cardBgUrl === 'string' && body.cardBgUrl.startsWith('data:image/')) {
              const mm = body.cardBgUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
              if (mm) {
                fs.mkdirSync(UPLOAD_DIR, { recursive: true });
                const nm = `${guildId}-cardbg-${Date.now()}.${mm[1] === 'jpeg' ? 'jpg' : mm[1]}`;
                fs.writeFileSync(path.join(UPLOAD_DIR, nm), Buffer.from(mm[2], 'base64'));
                d.cardBgUrl = '/uploads/' + nm;
              }
            }
            if (body.cardLayout && typeof body.cardLayout === 'object') {
              const L = {};
              for (const k of ['avatarX', 'avatarY', 'avatarR', 'nameX', 'nameY', 'bar1Y', 'bar2Y', 'nameSize']) {
                if (body.cardLayout[k] !== undefined && body.cardLayout[k] !== '') L[k] = Math.round(Math.max(-400, Math.min(1600, +body.cardLayout[k] || 0)));
              }
              if (body.cardLayout.font) L.font = String(body.cardLayout.font).replace(/[^a-z]/gi, '').slice(0, 10);
              d.cardLayout = L;
            }
            if (body.cardText) d.cardText = String(body.cardText).slice(0, 20);
            if (body.cardBar) d.cardBar = String(body.cardBar).slice(0, 20);
            panel.audit(G, actor, 'تحديث التصميم من اللوحة', []);
            db.save(); db.flush();
            return json(res, 200, { ok: true, design: d });
          }
        }
        if (kind === 'broadcast') {
          if (req.method !== 'POST') return json(res, 405, { error: 'method' });
          const body = await readJson(req);
          const linesMod = require('./lines');
          const ids = Array.isArray(body.channels) ? body.channels.map((x) => String(x).replace(/[^0-9]/g, '')).filter(Boolean).slice(0, 60) : [];
          if (!ids.length) return json(res, 400, { error: 'اختر قناة واحدة على الأقل' });
          const rawText = String(body.message || '').slice(0, 1900);
          if (!rawText.trim()) return json(res, 400, { error: 'الرسالة فاضية' });
          const withDivider = linesMod.hasDividerToken(rawText);
          const text = withDivider ? linesMod.stripDivider(rawText) : rawText;
          let sent = 0; const failed = [];
          for (const id of ids) {
            const ch = guild.channels.cache.get(id);
            if (!ch || !ch.isTextBased()) { failed.push({ id, error: 'قناة غير متاحة' }); continue; }
            try { await ch.send({ content: text }); if (withDivider) await linesMod.sendDivider(ch, guildId); sent++; }
            catch (e) { failed.push({ id, error: e.message }); }
            await new Promise((r) => setTimeout(r, 350));
          }
          panel.audit(G, actor, 'بث رسالة من اللوحة', [{ path: 'broadcast', from: null, to: sent }]);
          return json(res, 200, { ok: true, sent, total: ids.length, failed, divider: withDivider });
        }
        if (kind === 'send') {
          if (req.method !== 'POST') return json(res, 405, { error: 'method' });
          const body = await readJson(req);
          const raw = String(body.channel || '').trim().replace(/^#/, '');
          const ch = guild.channels.cache.get(raw) || guild.channels.cache.find((c) => c.name === raw);
          if (!ch || !ch.isTextBased()) return json(res, 400, { error: 'قناة غير موجودة أو لا تدعم الرسائل' });
          const linesMod = require('./lines');
          const rawText = String(body.message || '').slice(0, 1900);
          if (!rawText.trim()) return json(res, 400, { error: 'الرسالة فاضية' });
          const withDivider = linesMod.hasDividerToken(rawText);
          const text = withDivider ? linesMod.stripDivider(rawText) : rawText;
          await ch.send({ content: text });
          if (withDivider) await linesMod.sendDivider(ch, guildId);
          return json(res, 200, { ok: true, channel: ch.id, divider: withDivider });
        }
        if (kind === 'aliases') {
          const store = (G.aliases ??= {});
          if (req.method === 'GET') return json(res, 200, { aliases: store, shortcuts: G.shortcuts || {} });
          if (req.method === 'POST') {
            const body = await readJson(req);
            const alias = String(body.alias || '').trim().toLowerCase().replace(/^[$#-]/, '');
            const target = String(body.target || '').trim().slice(0, 200);
            if (!/^[^\s]{1,32}$/.test(alias) || !target) return json(res, 400, { error: 'اكتب اختصارًا من كلمة واحدة والأمر الهدف.' });
            const prev = store[alias] || null;
            store[alias] = target;
            (G.shortcuts ??= {})['$' + alias] = target.startsWith('$') || target.startsWith('#') || target.startsWith('-') ? target : '$' + target;
            panel.audit(G, actor, 'حفظ اختصار من اللوحة', panel.diffValues({ alias: prev }, { alias: target }));
            db.save(); db.flush();
            return json(res, 200, { aliases: store });
          }
          if (req.method === 'DELETE' && rawName) {
            const alias = decodeURIComponent(rawName).toLowerCase();
            if (!(alias in store)) return json(res, 404, { error: 'الاختصار غير موجود.' });
            delete store[alias]; if (G.shortcuts) delete G.shortcuts['$' + alias];
            panel.audit(G, actor, 'حذف اختصار من اللوحة', [{ path: `aliases.${alias}`, from: alias, to: null }]);
            db.save(); db.flush();
            return json(res, 200, { aliases: store });
          }
          return json(res, 404, { error: 'إجراء اختصارات غير معروف.' });
        }
        if (kind === 'roles2') {
          const body = req.method === 'GET' ? {} : await readJson(req);
          if (req.method === 'POST' && rawName === 'assign') {
            const role = guild.roles.cache.get(String(body.roleId || '').replace(/[^0-9]/g, ''));
            if (!role) return json(res, 404, { error: 'الرتبة غير موجودة' });
            if (!role.editable) return json(res, 403, { error: 'البوت لا يستطيع تعديل هذه الرتبة (أعلى من رتبته)' });
            const member = await guild.members.fetch(String(body.userId || '').replace(/[^0-9]/g, '')).catch(() => null);
            if (!member) return json(res, 404, { error: 'العضو غير موجود في السيرفر' });
            try {
              if (body.action === 'remove') await member.roles.remove(role, 'من اللوحة');
              else await member.roles.add(role, 'من اللوحة');
              panel.audit(G, actor, `${body.action === 'remove' ? 'إزالة' : 'إعطاء'} رتبة ${role.name}`, [{ path: `member.${member.id}.roles`, from: null, to: role.id }]);
              db.flush();
              return json(res, 200, { ok: true, member: member.user.username, role: role.name });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          if (req.method === 'POST' && rawName === 'create') {
            const name = String(body.name || '').trim().slice(0, 90);
            if (!name) return json(res, 400, { error: 'اسم الرتبة مطلوب' });
            const color = /^#[0-9a-f]{6}$/i.test(String(body.color || '')) ? String(body.color) : null;
            try {
              const role = await guild.roles.create({ name, color: color || undefined, reason: 'من اللوحة' });
              panel.audit(G, actor, `إنشاء رتبة ${name}`, []);
              db.flush();
              return json(res, 200, { ok: true, role: { id: role.id, name: role.name } });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          if (req.method === 'DELETE' && rawName) {
            const role = guild.roles.cache.get(String(rawName).replace(/[^0-9]/g, ''));
            if (!role) return json(res, 404, { error: 'الرتبة غير موجودة' });
            if (role.managed || role.id === guild.id) return json(res, 400, { error: 'لا يمكن حذف هذه الرتبة' });
            try { await role.delete('من اللوحة'); panel.audit(G, actor, `حذف رتبة ${role.name}`, []); db.flush(); return json(res, 200, { ok: true }); }
            catch (e) { return json(res, 400, { error: e.message }); }
          }
          return json(res, 405, { error: 'method' });
        }
        if (kind === 'roles') {
          if (req.method === 'GET') return json(res, 200, { rolePermissions: G.rolePermissions || [] });
          if (req.method === 'PUT') {
            const body = await readJson(req);
            const items = Array.isArray(body.items) ? body.items : [];
            const cleanItems = items.filter((x) => isId(x.roleId) && guild.roles.cache.has(x.roleId) && /^[^\s]{1,64}$/.test(String(x.command || '')) && ['view','use','manage'].includes(x.level))
              .map((x) => ({ roleId: x.roleId, command: String(x.command), level: x.level })).slice(0, 500);
            const before = G.rolePermissions || [];
            G.rolePermissions = cleanItems;
            panel.audit(G, actor, 'حفظ صلاحيات الرتب من اللوحة', panel.diffValues({ rolePermissions: before }, { rolePermissions: cleanItems }));
            db.save(); db.flush();
            return json(res, 200, { rolePermissions: cleanItems });
          }
          return json(res, 404, { error: 'إجراء رتب غير معروف.' });
        }
        if (kind === 'welcome' || kind === 'goodbye') {
          const key = kind;
          if (req.method === 'GET') return json(res, 200, { [key]: G[key] || null });
          if (req.method === 'POST' && rawName === 'preview') {
            const body = await readJson(req);
            const def = key === 'welcome' ? 'أهلاً بك {user} في {server}' : 'وداعاً {user} 👋';
            const msg = String(body.message || G[key]?.message || def);
            return json(res, 200, { rendered: msg.replace(/\{user\}/g, '@' + actor.username).replace(/\{server\}/g, guild.name).replace(/\{count\}/g, String(guild.memberCount)) });
          }
          if (req.method === 'PUT' || req.method === 'POST') {
            const body = await readJson(req);
            const inc = body[key] || body;
            const cur = (G[key] ??= {});
            if (inc.enabled !== undefined) cur.enabled = !!inc.enabled;
            if (inc.channel !== undefined) cur.channel = inc.channel ? String(inc.channel).replace(/[^0-9]/g, '') || null : null;
            if (inc.message !== undefined) cur.message = String(inc.message).slice(0, 1500);
            if (key === 'welcome' && typeof body.imageData === 'string') {
              if (body.imageData === '') { delete cur.imageData; }
              else {
                const mm = String(body.imageData).match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
                if (!mm) return json(res, 400, { error: 'صورة غير مدعومة (PNG/JPG/WebP)' });
                const buf = Buffer.from(mm[2], 'base64');
                if (buf.length > 4 * 1024 * 1024) return json(res, 400, { error: 'الصورة كبيرة (الحد 4MB)' });
                cur.imageData = 'data:image/' + (mm[1] === 'jpg' ? 'jpeg' : mm[1]) + ';base64,' + mm[2];
              }
            }
            if (key === 'welcome' && body.imageLayout && typeof body.imageLayout === 'object') {
              const L = {};
              for (const k of ['x', 'y']) if (body.imageLayout[k] !== undefined) L[k] = Math.round(Math.max(-900, Math.min(900, +body.imageLayout[k] || 0)));
              if (body.imageLayout.scale !== undefined) L.scale = Math.max(0.2, Math.min(3, +body.imageLayout.scale || 1));
              cur.imageLayout = L;
            }
            if (cur.channel === undefined) cur.channel = guild.systemChannelId || null;
            if (key === 'welcome' && cur.embed === undefined) cur.embed = true;
            panel.audit(G, actor, key === 'welcome' ? 'تبديل رسالة الترحيب من اللوحة' : 'تبديل رسالة الوداع من اللوحة', [{ path: `${key}.enabled`, from: null, to: cur.enabled }]);
            db.save(); db.flush();
            return json(res, 200, { ok: true, [key]: cur });
          }
          return json(res, 404, { error: 'إجراء غير معروف.' });
        }
        if (kind === 'lines') {
          const linesMod = require('./lines');
          const key = String(rawName || 'divider').replace(/[^a-z0-9_-]/gi, '') || 'divider';
          if (req.method === 'GET') {
            const L = (G.lines || {})[key] || {};
            return json(res, 200, {
              key,
              id: L.at ? `div-${L.at}` : 'default',
              url: L.data ? `data:${L.mime || 'image/png'};base64,${L.data}` : (L.url || '/assets/divider.png'),
              custom: !!L.data,
              size: L.data ? Math.round(L.data.length * 0.75) : 0,
            });
          }
          if (req.method === 'PUT' || req.method === 'POST') {
            const body = await readJson(req);
            const m = String(body.dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
            if (!m) return json(res, 400, { error: 'صورة غير مدعومة (PNG/JPG/WebP)' });
            const buf = Buffer.from(m[2], 'base64');
            if (buf.length > 4 * 1024 * 1024) return json(res, 400, { error: 'الصورة كبيرة (الحد 4MB)' });
            (G.lines ??= {})[key] = { mime: 'image/' + (m[1] === 'jpg' ? 'jpeg' : m[1]), data: m[2], at: Date.now() };
            panel.audit(G, actor, 'تحديث الخط الفاصل من اللوحة', [{ path: `lines.${key}`, from: null, to: buf.length }]);
            db.save(); db.flush();
            return json(res, 200, { ok: true, key, id: `div-${(G.lines[key] || {}).at}`, size: buf.length });
          }
          return json(res, 405, { error: 'method' });
        }
        if (kind === 'sync') {
          if (req.method === 'GET') return json(res, 200, { syncRuns: (G.syncRuns || []).slice(0, 10) });
          if (req.method === 'POST') {
            const run = { id: Date.now().toString(36), status: 'running', trigger: 'manual', startedAt: Date.now(), finishedAt: null, commandsPushed: 0, error: null };
            (G.syncRuns ??= []).unshift(run); G.syncRuns = G.syncRuns.slice(0, 20); db.save();
            try {
              const registry = require('./registry');
              const core = require('./core');
              const bodies = [...registry.slash.values()].filter((d) => (G.commandToggles || {})[d.name] !== false).map(core.buildSlash).slice(0, 100);
              await guild.commands.set(bodies);
              run.status = 'success'; run.commandsPushed = bodies.length;
            } catch (e) { run.status = 'failed'; run.error = e.message; }
            run.finishedAt = Date.now();
            panel.audit(G, actor, 'مزامنة أوامر السلاش من اللوحة', [{ path: 'sync', from: null, to: run.status }]);
            db.save(); db.flush();
            return json(res, run.status === 'success' ? 200 : 502, { syncRun: run });
          }
          return json(res, 404, { error: 'إجراء مزامنة غير معروف.' });
        }
        if (kind === 'analytics' && req.method === 'GET') {
          const days = Math.max(1, Math.min(365, parseInt(url.searchParams.get('days') || '30', 10) || 30));
          const a = stats.analytics(guildId, days);
          return json(res, 200, { ...a, cfg: undefined, memberCount: guild.memberCount });
        }
        if (kind === 'features') {
          if (req.method === 'GET') return json(res, 200, { features: panel.featureStatus(guild, G) });
          if (req.method === 'POST' && rawName && rawAction === 'fix') {
            if (rawName === 'identity') {
              try {
                const r = await identity.applyIdentity(client, guild, identity.cfg(G), { reason: `إصلاح هوية من اللوحة بواسطة ${actor.username}` });
                panel.audit(G, actor, 'إصلاح ميزة: identity', panel.diffValues({}, { identity: r }));
                db.flush();
                return json(res, 200, { message: 'تم تطبيق الهوية.' + (r.warning ? ' ' + r.warning : ''), features: panel.featureStatus(guild, G) });
              } catch (e) { return json(res, 400, { error: e.message }); }
            }
            try {
              const before = JSON.parse(JSON.stringify(G));
              const message = panel.fixFeature(guild, G, rawName);
              panel.audit(G, actor, `إصلاح ميزة: ${rawName}`, panel.diffValues(before, G));
              db.save(); db.flush();
              return json(res, 200, { message, features: panel.featureStatus(guild, G) });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          return json(res, 404, { error: 'إجراء مميزات غير معروف.' });
        }
        if (kind === 'audit' && req.method === 'GET') return json(res, 200, { audit: panel.auditLog(G, 100) });
        if (kind === 'audit' && req.method === 'POST' && rawName && rawAction === 'undo') {
          const entry = (G.panelAudit || []).find((a) => a.id === rawName);
          if (!entry) return json(res, 404, { error: 'سجل التغيير غير موجود.' });
          if (entry.undone) return json(res, 409, { error: 'تم التراجع عن هذا التغيير من قبل.' });
          let applied = 0;
          for (const c of [...(entry.changes || [])].reverse()) {
            if (!c.path || /token|secret|password/i.test(c.path)) continue;
            const parts = c.path.split('.'); let obj = G;
            for (const part of parts.slice(0, -1)) { if (!obj[part] || typeof obj[part] !== 'object') obj[part] = {}; obj = obj[part]; }
            if (c.from === null || c.from === undefined) delete obj[parts[parts.length - 1]];
            else obj[parts[parts.length - 1]] = JSON.parse(JSON.stringify(c.from));
            applied++;
          }
          entry.undone = true; entry.undoneAt = Date.now();
          panel.audit(G, actor, `تراجع عن تغيير ${entry.id}`, []);
          db.save(); db.flush();
          return json(res, 200, { undone: entry.id, applied, settings: sanitizeSettings(G) });
        }
        if (kind === 'simulate' && req.method === 'POST') {
          const body = await readJson(req);
          const clean = validateSettings(guild, body);
          if (clean.identityError) return json(res, 400, { error: clean.identityError });
          delete clean.identityError;
          return json(res, 200, panel.simulate(guild, G, clean));
        }
        if (kind === 'clone' && req.method === 'POST') {
          const body = await readJson(req);
          if (body.confirm !== true) return json(res, 400, { error: 'يلزم تأكيد نسخ الإعدادات.' });
          const fromId = String(body.fromGuildId || '');
          const sourceUserGuild = (session.data.guilds || []).find((g) => g.id === fromId);
          if (!sourceUserGuild || !canManageGuild(sourceUserGuild)) return json(res, 403, { error: 'لا تملك صلاحية إدارة السيرفر المصدر.' });
          if (!client.guilds.cache.has(fromId)) return json(res, 404, { error: 'البوت غير موجود في السيرفر المصدر.' });
          if (fromId === guildId) return json(res, 400, { error: 'المصدر والهدف نفس السيرفر.' });
          const before = JSON.parse(JSON.stringify(G));
          const { settings: cloned, notes, sections } = panel.cloneSettings(db.guild(fromId), guild, body.sections);
          for (const [k, v] of Object.entries(cloned)) G[k] = v;
          panel.audit(G, actor, `نسخ إعدادات من سيرفر ${fromId}`, panel.diffValues(before, G));
          db.save(); db.flush();
          return json(res, 200, { sections, notes, settings: sanitizeSettings(G) });
        }
        if (kind === 'identity' && rawName === 'botavatar') {
          if (req.method !== 'POST') return json(res, 405, { error: 'method' });
          const body = await readJson(req);
          const m = String(body.dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
          if (!m) return json(res, 400, { error: 'صورة غير مدعومة (PNG/JPG/WebP)' });
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 8 * 1024 * 1024) return json(res, 400, { error: 'الصورة كبيرة (الحد 8MB)' });
          try {
            await client.user.setAvatar(buf);
            panel.audit(G, actor, 'تغيير صورة البوت من اللوحة', []);
            db.save(); db.flush();
            return json(res, 200, { ok: true, avatar: client.user.displayAvatarURL({ size: 256 }) });
          } catch (e) { return json(res, 400, { error: e.message }); }
        }
        if (kind === 'identity') {
          if (req.method === 'GET') return json(res, 200, { identity: identity.cfg(G), displayName: identity.displayName(guildId) });
          if (req.method === 'POST') {
            const body = await readJson(req);
            const before = JSON.parse(JSON.stringify(identity.cfg(G)));
            try {
              const r = await identity.applyIdentity(client, guild, body, { reason: `هوية سيرفر من اللوحة بواسطة ${actor.username}` });
              panel.audit(G, actor, 'تطبيق هوية السيرفر', panel.diffValues({ identity: before }, { identity: identity.cfg(G) }));
              db.flush();
              return json(res, 200, { identity: r, warning: r.warning || null });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          if (req.method === 'DELETE') {
            const before = JSON.parse(JSON.stringify(identity.cfg(G)));
            try {
              await identity.clearIdentity(client, guild, `مسح هوية من اللوحة بواسطة ${actor.username}`);
              panel.audit(G, actor, 'مسح هوية السيرفر', panel.diffValues({ identity: before }, { identity: identity.cfg(G) }));
              db.flush();
              return json(res, 200, { identity: identity.cfg(G) });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          return json(res, 404, { error: 'إجراء هوية غير معروف.' });
        }
        if (kind === 'backups') {
          const perms = BigInt(userGuild.permissions || '0');
          if (!userGuild.owner && (perms & 0x8n) !== 0x8n) return json(res, 403, { error: 'النسخ الاحتياطية من الموقع لمالك السيرفر أو Administrator فقط.' });
          const extras = require('./modules/extras');
          if (req.method === 'GET' && !rawName) return json(res, 200, { backups: extras.backupInfo(guildId) });
          if (req.method === 'POST' && !rawName) {
            const body = await readJson(req).catch(() => ({}));
            const { name, snap } = extras.saveBackup(guild, body.label || null);
            panel.audit(G, actor, 'إنشاء نسخة احتياطية من اللوحة', [{ path: 'backup', from: null, to: name }]);
            db.flush();
            return json(res, 200, { file: name, roles: snap.roles.length, channels: snap.channels.length, backups: extras.backupInfo(guildId) });
          }
          const file = decodeURIComponent(rawName || '');
          if (req.method === 'POST' && rawAction === 'preview') {
            try {
              const { snap } = extras.readBackup(guildId, file);
              return json(res, 200, extras.previewSnapshot(guild, snap));
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          if (req.method === 'POST' && rawAction === 'restore') {
            const body = await readJson(req).catch(() => ({}));
            if (body.confirm !== true) return json(res, 400, { error: 'يلزم تأكيد الاستعادة.' });
            try {
              const { snap } = extras.readBackup(guildId, file);
              const auto = extras.saveBackup(guild, 'قبل الاستعادة من اللوحة');
              const before = JSON.parse(JSON.stringify(db.guild(guildId)));
              const r = await extras.restoreSnapshot({ guild, user: actor }, snap, {
                updateExisting: !!body.updateExisting,
                restoreSettings: body.restoreSettings !== false,
                restoreEmojis: !!body.restoreEmojis,
              });
              panel.audit(db.guild(guildId), actor, `استعادة نسخة ${file} من اللوحة`, panel.diffValues(before, db.guild(guildId)));
              db.flush();
              return json(res, 200, { ...r, autoBackup: auto.name, backups: extras.backupInfo(guildId) });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          if (req.method === 'DELETE' && rawName && !rawAction) {
            try {
              const { safe } = extras.readBackup(guildId, file);
              require('fs').unlinkSync(require('path').join(db.DIR, 'guild-backups', guildId, safe));
              panel.audit(G, actor, 'حذف نسخة احتياطية من اللوحة', [{ path: 'backup', from: safe, to: null }]);
              db.flush();
              return json(res, 200, { backups: extras.backupInfo(guildId) });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          return json(res, 404, { error: 'إجراء نسخ احتياطي غير معروف.' });
        }
        if (kind === 'settings' && req.method === 'GET') return json(res, 200, sanitizeSettings(G));
        if (kind === 'settings' && req.method === 'PUT') {
          const body = await readJson(req);
          const clean = validateSettings(guild, body);
          if (clean.identityError) return json(res, 400, { error: clean.identityError });
          const beforeSettings = JSON.parse(JSON.stringify(G));
          // دمج آمن يحافظ على roleRewards/قيم غير مرسلة من الواجهة البسيطة
          if (clean.welcome) {
            G.welcome = { ...(G.welcome || {}), ...clean.welcome };
            if (!body.welcome.image && G.welcome.image === undefined) delete G.welcome.image;
            if (!body.welcome.role && G.welcome.role === undefined) delete G.welcome.role;
          }
          if (clean.xpCfg) G.xpCfg = { ...(G.xpCfg || {}), ...clean.xpCfg, announceChannel: body.xpCfg.announceChannel ? clean.xpCfg.announceChannel : (G.xpCfg?.announceChannel || null), roleRewards: body.xpCfg.roleRewards ? clean.xpCfg.roleRewards : (G.xpCfg?.roleRewards || {}) };
          if (clean.automod) {
            const prev = G.automod || {};
            G.automod = { ...prev, ...clean.automod };
            if (!body.automod.logChannel) G.automod.logChannel = prev.logChannel || null;
            if (!body.automod.whitelistRoles) G.automod.whitelistRoles = prev.whitelistRoles || [];
            if (!body.automod.whitelistChannels) G.automod.whitelistChannels = prev.whitelistChannels || [];
            if (!body.automod.allowedDomains) G.automod.allowedDomains = prev.allowedDomains || [];
            if (body.automod.maxMentions === undefined) G.automod.maxMentions = prev.maxMentions ?? clean.automod.maxMentions;
            if (body.automod.spamCount === undefined) G.automod.spamCount = prev.spamCount ?? clean.automod.spamCount;
          }
          if (clean.statsCfg) G.statsCfg = { ...(G.statsCfg || {}), ...clean.statsCfg };
          if (clean.games) G.games = { ...(G.games || { logos: [] }), ...clean.games, logos: G.games?.logos || [], hostRole: G.games?.hostRole || null };
          if (clean.greetings) {
            const prev = G.greetings || {};
            G.greetings = { ...prev, ...clean.greetings, disabled: clean.greetings.disabled ?? prev.disabled ?? [], custom: clean.greetings.custom ?? prev.custom ?? [] };
          }
          if (clean.giveawayCfg) {
            const prev = G.giveawayCfg || {};
            G.giveawayCfg = { ...prev, ...clean.giveawayCfg };
            if (!body.giveawayCfg.managerRoles) G.giveawayCfg.managerRoles = prev.managerRoles || [];
            if (!clean.giveawayCfg.congratsMessages.length) G.giveawayCfg.congratsMessages = prev.congratsMessages || [];
          }
          if (clean.identity) G.identity = { ...identity.cfg(G), ...clean.identity };
          if (clean.panelSettings) G.panelSettings = { ...(G.panelSettings || {}), ...clean.panelSettings };
          panel.audit(G, actor, 'حفظ إعدادات اللوحة', panel.diffValues(beforeSettings, G));
          db.save(); db.flush();
          return json(res, 200, sanitizeSettings(G));
        }
        if (kind === 'giveaways') {
          const gw = require('./modules/giveaways');
          if (req.method === 'GET' && !rawName) return json(res, 200, sanitizeSettings(G).giveaways);
          if (req.method === 'POST' && !rawName) {
            const body = await readJson(req);
            try {
              const created = await gw.createGiveaway(client, guild, {
                prize: body.prize, duration: body.duration, winners: Math.max(1, Math.min(50, Math.floor(+body.winners) || 1)),
                channelId: isId(body.channelId) ? body.channelId : null,
                emoji: body.emoji, description: body.description, image: body.image,
                mentionRole: isId(body.mentionRole) ? body.mentionRole : null,
                dmWinners: body.dmWinners, hostId: session.data.user.id,
              });
              panel.audit(G, actor, 'إنشاء جيف أواي من اللوحة', [{ path: 'giveaway', from: null, to: created.id }]); db.flush();
              return json(res, 200, { id: created.id, giveaways: sanitizeSettings(db.guild(guildId)).giveaways });
            } catch (e) { return json(res, 400, { error: e.message }); }
          }
          if (req.method === 'POST' && rawName && ['end', 'cancel', 'reroll'].includes(rawAction)) {
            const body = await readJson(req).catch(() => ({}));
            let ok;
            if (rawAction === 'end') ok = await gw.endGiveaway(client, guildId, rawName, { early: true });
            else if (rawAction === 'cancel') ok = await gw.cancelGiveaway(client, guildId, rawName);
            else ok = !!(await gw.rerollGiveaway(client, guildId, rawName, body.winners));
            if (!ok) return json(res, 404, { error: 'السحب غير موجود أو حالته لا تسمح بهذا الإجراء.' });
            panel.audit(G, actor, `جيف أواي من اللوحة: ${rawAction}`, [{ path: 'giveaway', from: rawName, to: rawAction }]); db.flush();
            return json(res, 200, sanitizeSettings(db.guild(guildId)).giveaways);
          }
          return json(res, 404, { error: 'إجراء جيف أواي غير معروف.' });
        }
        if (kind === 'keywords') {
          const list = (G.keywords ??= []);
          if (req.method === 'GET') return json(res, 200, { keywords: list });
          if (req.method === 'POST') {
            const body = await readJson(req);
            const keyword = String(body.keyword || '').trim().toLowerCase().slice(0, 100);
            const reply = String(body.reply || '').trim().slice(0, 1500);
            if (!keyword || !reply) return json(res, 400, { error: 'اكتب الكلمة والرد.' });
            if (list.length >= 200 && !list.some((k) => k.k === keyword)) return json(res, 400, { error: 'وصلت الحد الأقصى 200 رد مخصص.' });
            const prevKw = list.find((k) => k.k === keyword) || null;
            const item = { k: keyword, r: reply, exact: !!body.exact };
            const at = list.findIndex((k) => k.k === keyword);
            if (at >= 0) list[at] = item; else list.push(item);
            panel.audit(G, actor, 'حفظ رد تلقائي من اللوحة', panel.diffValues({ keyword: prevKw }, { keyword: item }));
            db.save(); db.flush();
            return json(res, 200, { keywords: list });
          }
          const keyword = decodeURIComponent(rawName || '').toLowerCase();
          const at = list.findIndex((k) => k.k === keyword);
          if (at < 0) return json(res, 404, { error: 'الرد غير موجود.' });
          if (req.method === 'DELETE') {
            list.splice(at, 1); db.save(); db.flush();
            return json(res, 200, { keywords: list });
          }
          if (req.method === 'PATCH') {
            const body = await readJson(req);
            if (body.reply !== undefined) list[at].r = String(body.reply).slice(0, 1500);
            if (body.exact !== undefined) list[at].exact = !!body.exact;
            db.save(); db.flush();
            return json(res, 200, { keywords: list });
          }
        }
        if (kind === 'commands') {
          const store = (G.customCommands ??= {});
          if (req.method === 'GET') return json(res, 200, { customCommands: store });
          if (req.method === 'POST') {
            const body = await readJson(req);
            const name = String(body.name || '').trim().toLowerCase().replace(/^\$/, '');
            const response = String(body.response || '').trim().slice(0, 1900);
            const { validCustomName } = require('./modules/extras');
            if (!validCustomName(name)) return json(res, 400, { error: 'اسم أمر غير صالح أو محجوز. استخدم كلمة واحدة بدون مسافات.' });
            if (!response) return json(res, 400, { error: 'اكتب رد الأمر.' });
            const prevCmd = store[name] || null;
            store[name] = { response, enabled: true, cooldownSec: Math.max(0, Math.min(3600, Math.floor(+body.cooldownSec) || 5)), uses: store[name]?.uses || 0, createdBy: session.data.user.id, updatedAt: Date.now() };
            panel.audit(G, actor, 'حفظ أمر مخصص من اللوحة', panel.diffValues({ command: prevCmd }, { command: store[name] }));
            db.save(); db.flush();
            return json(res, 200, { customCommands: store });
          }
          const name = decodeURIComponent(rawName || '').toLowerCase();
          if (!store[name]) return json(res, 404, { error: 'الأمر غير موجود.' });
          if (req.method === 'PATCH') {
            const body = await readJson(req);
            if (body.enabled !== undefined) store[name].enabled = !!body.enabled;
            if (body.response !== undefined) store[name].response = String(body.response).slice(0, 1900);
            if (body.cooldownSec !== undefined) store[name].cooldownSec = Math.max(0, Math.min(3600, Math.floor(+body.cooldownSec) || 0));
            db.save(); db.flush();
            return json(res, 200, { customCommands: store });
          }
          if (req.method === 'DELETE') {
            delete store[name]; db.save(); db.flush();
            return json(res, 200, { customCommands: store });
          }
        }
      }
      return send(res, 404, layout('غير موجود', '<div class="card"><h1>الصفحة غير موجودة</h1><a class="btn" href="/">الرئيسية</a></div>'));
    } catch (e) {
      logger.error('dashboard', e);
      if (!res.headersSent) return json(res, 500, { error: 'حدث خطأ في الخادم.' });
      res.end();
    }
  });
  return server;
}
function startDashboard(client) {
  if (process.env.DASHBOARD_ENABLED === 'false') return null;
  const port = parseInt(process.env.DASHBOARD_PORT || process.env.PORT || '3000', 10);
  const host = process.env.DASHBOARD_HOST || '0.0.0.0';
  const server = createServer(client);
  server.on('error', (e) => logger.error('dashboard-listen', e));
  server.listen(port, host, () => logger.info('dashboard', `الموقع يعمل على http://${host}:${port} — OAuth ${oauthConfigured() ? 'مضبوط' : 'غير مضبوط بعد'}`));
  return server;
}
module.exports = { startDashboard, createServer, inviteUrl, permissionBits, PERMISSIONS, oauthConfigured, canManageGuild, sanitizeSettings, validateSettings, builtinCommands, WEB_DIST };
