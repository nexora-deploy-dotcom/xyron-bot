const db = require('./db');
const settings = require('./settings');
const logger = require('./logger');

// هوية مخصصة لكل سيرفر: لقب + صورة + بانر + bio عبر PATCH /guilds/{id}/members/@me
// (متاح للبوتات منذ سبتمبر 2025). discord.js لا يعرض avatar/banner في GuildMemberEdit، لذا REST مباشرة.
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
function cfg(G) {
  return (G.identity ??= { nick: null, bio: null, avatarUrl: null, bannerUrl: null, accentColor: null, appliedAt: null });
}
function displayName(guildId) {
  const idn = guildId ? db.guild(guildId).identity : null;
  return idn?.nick || settings.botName || 'Xyron Bot';
}
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
  const m = h.match(/^172\.(\d+)\./);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  return false;
}
function validateImageUrl(url) {
  if (!url) return null;
  let u;
  try { u = new URL(url); } catch { return 'رابط صورة غير صالح.'; }
  if (u.protocol !== 'https:') return 'رابط الصورة لازم يكون https.';
  if (isPrivateHost(u.hostname)) return 'رابط صورة غير مسموح.';
  return null;
}
async function imageDataUri(url, fetchImpl = fetch) {
  const err = validateImageUrl(url);
  if (err) throw new Error(err);
  const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`تعذر جلب الصورة (${res.status}).`);
  const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)) throw new Error('الصورة لازم تكون PNG أو JPG أو GIF أو WebP.');
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_IMAGE_BYTES) throw new Error('الصورة أكبر من 8MB.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('الصورة أكبر من 8MB.');
  if (!buf.length) throw new Error('الصورة فارغة.');
  return `data:${type};base64,${buf.toString('base64')}`;
}
function validateIdentity(input = {}) {
  const out = {};
  if (input.nick !== undefined) {
    const nick = input.nick ? String(input.nick).trim().slice(0, 32) : null;
    out.nick = nick || null;
  }
  if (input.bio !== undefined) out.bio = input.bio ? String(input.bio).slice(0, 320) : null;
  for (const k of ['avatarUrl', 'bannerUrl']) {
    if (input[k] !== undefined) {
      const v = input[k] ? String(input[k]).trim().slice(0, 1000) : null;
      const err = validateImageUrl(v);
      if (err) return { error: err };
      out[k] = v;
    }
  }
  if (input.accentColor !== undefined) {
    const v = input.accentColor ? String(input.accentColor).trim() : null;
    if (v && !/^#?[0-9a-f]{6}$/i.test(v)) return { error: 'لون الهوية لازم يكون hex مثل #10b981.' };
    out.accentColor = v ? (v.startsWith('#') ? v : `#${v}`) : null;
  }
  return { value: out };
}
// يطبق الهوية على عضوية البوت في هذا السيرفر فقط. fields: أي الحقول تُرسل (افتراضي الكل).
async function applyIdentity(client, guild, input, opts = {}) {
  const { value, error } = validateIdentity(input);
  if (error) throw new Error(error);
  const G = db.guild(guild.id);
  const c = cfg(G);
  const merged = { ...c, ...value };
  const body = {};
  const fields = opts.fields || ['nick', 'bio', 'avatarUrl', 'bannerUrl'];
  if (fields.includes('nick')) body.nick = merged.nick || null;
  if (fields.includes('bio')) body.bio = merged.bio || null;
  if (fields.includes('avatarUrl')) body.avatar = merged.avatarUrl ? await imageDataUri(merged.avatarUrl, opts.fetchImpl) : null;
  if (fields.includes('bannerUrl')) body.banner = merged.bannerUrl ? await imageDataUri(merged.bannerUrl, opts.fetchImpl) : null;
  const reason = opts.reason || 'هوية مخصصة للسيرفر';
  try {
    await client.rest.patch(`/guilds/${guild.id}/members/@me`, { body, reason });
  } catch (e) {
    // بعض البيئات/الصلاحيات قد ترفض avatar/banner: جرّب اللقب والـbio فقط ووضّح الحد
    if ((body.avatar || body.banner) && fields.length > 1) {
      logger.warn('identity', 'رفض Discord صورة/بانر السيرفر، محاولة لقب/bio فقط', e.message);
      await client.rest.patch(`/guilds/${guild.id}/members/@me`, { body: { nick: body.nick ?? null, bio: body.bio ?? null }, reason });
      Object.assign(c, value, { appliedAt: Date.now(), avatarBannerApplied: false });
      db.save(); db.flush();
      return { ...c, avatarBannerApplied: false, warning: 'Discord رفض صورة/بانر هذا السيرفر؛ تم تطبيق اللقب والـbio فقط، وحفظت روابط الصور للترحيب/الموقع.' };
    }
    throw e;
  }
  Object.assign(c, value, { appliedAt: Date.now(), avatarBannerApplied: !!(merged.avatarUrl || merged.bannerUrl) });
  db.save(); db.flush();
  return { ...c, avatarBannerApplied: c.avatarBannerApplied };
}
async function clearIdentity(client, guild, reason) {
  return applyIdentity(client, guild, { nick: null, bio: null, avatarUrl: null, bannerUrl: null }, { reason: reason || 'مسح الهوية المخصصة' });
}
module.exports = { cfg, displayName, validateIdentity, validateImageUrl, imageDataUri, applyIdentity, clearIdentity, MAX_IMAGE_BYTES };
