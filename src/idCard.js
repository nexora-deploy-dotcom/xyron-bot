// بطاقة هوية #id بهوية FARYAL افتراضيًا (تخطيط مختلف تمامًا) + 5 ثيمات، عربي RTL.
const path = require('path');
const xp = require('./xp');

const THEMES = {
  faryal: { id: 'faryal', num: 6, name: 'FARYAL', bg1: '#030504', bg2: '#0b1511', accent: '#10d98a', accent2: '#e8efec', text: '#ffffff', muted: '#9fb8ad', track: '#1d2b25', pattern: 'faryal' },
  emerald: { id: 'emerald', num: 1, name: 'زمردي', bg1: '#04120d', bg2: '#0a2e21', accent: '#10d98a', accent2: '#c7d2d9', text: '#ffffff', muted: '#9fb8ad', track: '#1d3a30', pattern: 'diagonal' },
  silver: { id: 'silver', num: 2, name: 'فضي داكن', bg1: '#0a0a0c', bg2: '#23262b', accent: '#e5e9ec', accent2: '#8b949e', text: '#ffffff', muted: '#a7b0b8', track: '#33373d', pattern: 'rings' },
  violet: { id: 'violet', num: 3, name: 'بنفسجي', bg1: '#120722', bg2: '#2c1152', accent: '#a855f7', accent2: '#e9d5ff', text: '#ffffff', muted: '#c4b5e8', track: '#3b2566', pattern: 'grid' },
  gold: { id: 'gold', num: 4, name: 'ذهبي', bg1: '#140e02', bg2: '#33240a', accent: '#f5c542', accent2: '#ffe9a8', text: '#ffffff', muted: '#d8c49a', track: '#4a3814', pattern: 'waves' },
  blue: { id: 'blue', num: 5, name: 'أزرق', bg1: '#02101f', bg2: '#0a2a4d', accent: '#2ea6ff', accent2: '#bfe6ff', text: '#ffffff', muted: '#a8c6de', track: '#173d63', pattern: 'shards' },
};
const THEME_LIST = Object.values(THEMES);
function resolveTheme(v) {
  if (!v) return THEMES.faryal;
  const s = String(v).trim().toLowerCase();
  return THEMES[s] || THEME_LIST.find((t) => String(t.num) === s || t.name === s) || THEMES.faryal;
}
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
function rankOf(users, uid, key) {
  const rows = Object.entries(users || {}).map(([id, u]) => ({ id, v: Number(u[key] || 0) })).sort((a, b) => b.v - a.v);
  const i = rows.findIndex((r) => r.id === uid);
  return i >= 0 ? i + 1 : null;
}
// بيانات البطاقة من سجل XP: مستوى رسائل ومستوى صوت منفصلان.
function idData(G, uid, voiceXpPerMinute = 5) {
  const rec = xp.userRec(G, uid);
  const users = xp.store(G).users;
  const src = rec.sources || {};
  const hasSrc = Object.keys(src).length > 0;
  const msgXp = hasSrc ? (src.message || 0) : (rec.xp || 0);
  const voiceXp = src.voice || 0;
  const mp = xp.progress(msgXp);
  const vp = xp.progress(voiceXp);
  const perMin = Math.max(1, voiceXpPerMinute || 5);
  return {
    messages: rec.messages || 0, voiceMinutes: rec.voiceMinutes || 0,
    msgLevel: mp.level, msgInto: mp.intoLevel, msgNeeded: mp.needed, msgPercent: mp.percent,
    voiceLevel: vp.level, voiceIntoMin: Math.floor(vp.intoLevel / perMin), voiceNeededMin: Math.max(1, Math.ceil(vp.needed / perMin)), voicePercent: vp.percent,
    msgRank: rankOf(users, uid, 'messages'), voiceRank: rankOf(users, uid, 'voiceMinutes'),
  };
}

let canvasLib = null; let fontReady = false;
function loadCanvas() {
  if (!canvasLib) canvasLib = require('@napi-rs/canvas');
  if (!fontReady) {
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoKufiArabic-Bold.ttf'), 'XyronKufi'); } catch {}
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoSansArabic-Bold.ttf'), 'XyronSans'); } catch {}
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoSerifDisplay-ExtraLight.ttf'), 'XyronSerifXThin'); } catch {}
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'Cairo.ttf'), 'XyronCairo'); } catch {}
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoNaskhArabic-Regular.ttf'), 'XyronNaskh'); } catch {}
    fontReady = true;
  }
  return canvasLib;
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function pattern(ctx, t, W, H) {
  ctx.save(); ctx.globalAlpha = 0.16; ctx.strokeStyle = t.accent; ctx.fillStyle = t.accent; ctx.lineWidth = 2;
  if (t.pattern === 'diagonal') { for (let x = -H; x < W; x += 90) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + H, 0); ctx.stroke(); } }
  else if (t.pattern === 'rings') { for (const r of [90, 160, 240, 330]) { ctx.beginPath(); ctx.arc(W - 120, 80, r, 0, Math.PI * 2); ctx.stroke(); } }
  else if (t.pattern === 'grid') { for (let x = 0; x < W; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); } for (let y = 0; y < H; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); } }
  else if (t.pattern === 'waves') { for (let k = 0; k < 5; k++) { ctx.beginPath(); for (let x = 0; x <= W; x += 16) ctx.lineTo(x, H - 60 - k * 42 + Math.sin(x / 130 + k) * 26); ctx.stroke(); } }
  else { for (const [x, y, s] of [[1050, 60, 150], [1180, 260, 110], [90, 430, 130], [1240, 460, 90]]) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + s, y + s * 0.4); ctx.lineTo(x + s * 0.3, y + s); ctx.closePath(); ctx.fill(); } }
  ctx.restore();
}

// ثيم FARYAL: تخطيط مختلف تمامًا — شريط شعار علوي بخط serif رفيع، صورة في إطار معيّن،
// وبطاقتا إحصائيات بحلقات تقدم دائرية بدل الأشرطة الأفقية.
async function makeFaryalCard({ displayName, username, avatarBuffer, serverName, data, background, backgroundBuffer }) {
  const { createCanvas, loadImage } = loadCanvas();
  const t = THEMES.faryal;
  const W = 1400, H = 720;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(W * 0.72, 120, 80, W * 0.72, 120, 980);
  grad.addColorStop(0, '#123528'); grad.addColorStop(0.45, t.bg2); grad.addColorStop(1, t.bg1);
  rr(ctx, 4, 4, W - 8, H - 8, 36); ctx.fillStyle = grad; ctx.fill();
  ctx.save(); rr(ctx, 4, 4, W - 8, H - 8, 36); ctx.clip();
  // الخلفية الاحترافية: دخان داكن وموجات وظل على اليمين (assets/images/faryal-id-bg.webp)
  try {
    if (background === 'none' && !backgroundBuffer) throw new Error('no-bg');
    const bg = backgroundBuffer ? await loadImage(backgroundBuffer) : await loadImage(path.join(__dirname, '..', 'assets', 'images', 'faryal-id-bg.webp'));
    const scale = Math.max(W / bg.width, H / bg.height);
    const bw = bg.width * scale, bh = bg.height * scale;
    // تثبيت يمين حتى يظهر الظل، مع قص من اليسار الداكن
    ctx.drawImage(bg, W - bw, (H - bh) / 2, bw, bh);
  } catch {}
  // تعتيم متناسق لقراءة النص: أغمق يسارًا وأسفل، ولمحة زمردية خفيفة
  const shade = ctx.createLinearGradient(0, 0, W, 0);
  shade.addColorStop(0, 'rgba(2,6,4,0.72)'); shade.addColorStop(0.55, 'rgba(2,6,4,0.45)'); shade.addColorStop(1, 'rgba(2,6,4,0.28)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
  const shadeB = ctx.createLinearGradient(0, H * 0.55, 0, H);
  shadeB.addColorStop(0, 'rgba(0,0,0,0)'); shadeB.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = shadeB; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(16,217,138,0.05)'; ctx.fillRect(0, 0, W, H);
  ctx.restore();
  rr(ctx, 4, 4, W - 8, H - 8, 36); ctx.strokeStyle = t.accent; ctx.lineWidth = 1.6; ctx.stroke();

  // شعار FARYAL رفيع أعلى اليمين مع تاج مرسوم بخط رفيع
  ctx.direction = 'ltr'; ctx.textAlign = 'right'; ctx.fillStyle = t.accent2;
  ctx.font = '64px XyronSerifXThin, serif'; try { ctx.letterSpacing = '14px'; } catch {}
  ctx.fillText('FARYAL', W - 64, 112);
  try { ctx.letterSpacing = '0px'; } catch {}
  ctx.strokeStyle = t.accent; ctx.lineWidth = 2.2;
  const kx = W - 290, ky = 40;
  ctx.beginPath();
  ctx.moveTo(kx - 34, ky + 14); ctx.lineTo(kx - 40, ky - 16); ctx.lineTo(kx - 14, ky + 2);
  ctx.lineTo(kx, ky - 24); ctx.lineTo(kx + 14, ky + 2); ctx.lineTo(kx + 40, ky - 16);
  ctx.lineTo(kx + 34, ky + 14); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(kx - 34, ky + 21); ctx.lineTo(kx + 34, ky + 21); ctx.stroke();
  // خط فاصل تحت الشعار
  const lg = ctx.createLinearGradient(560, 0, W - 64, 0);
  lg.addColorStop(0, 'transparent'); lg.addColorStop(1, t.accent);
  ctx.fillStyle = lg; ctx.fillRect(560, 134, W - 624, 2);

  // صورة في إطار معيّن (diamond) يسار
  const cx = 250, cy = 302, R = 138;
  const diamond = (r) => { ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath(); };
  diamond(R + 14); ctx.strokeStyle = t.accent; ctx.lineWidth = 2.4; ctx.stroke();
  diamond(R + 26); ctx.strokeStyle = t.accent2 + '66'; ctx.lineWidth = 1.2; ctx.stroke();
  let drew = false;
  if (avatarBuffer) {
    try {
      const img = await loadImage(avatarBuffer);
      ctx.save(); diamond(R); ctx.clip();
      ctx.drawImage(img, cx - R, cy - R, R * 2, R * 2); ctx.restore(); drew = true;
    } catch {}
  }
  if (!drew) {
    diamond(R); ctx.fillStyle = t.track; ctx.fill();
    ctx.fillStyle = t.text; ctx.font = '120px XyronSerifXThin, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(displayName || username || 'F').trim().charAt(0).toUpperCase() || 'F', cx, cy + 8);
    ctx.textBaseline = 'alphabetic';
  }

  // الاسم واليوزر يمين الصورة
  const nameX = W - 72;
  ctx.direction = 'rtl'; ctx.textAlign = 'right';
  ctx.fillStyle = t.text; ctx.font = '72px XyronKufi, XyronSans, sans-serif';
  let name = String(displayName || username || 'عضو');
  while (ctx.measureText(name).width > 720 && name.length > 4) name = name.slice(0, -2);
  ctx.fillText(name, nameX, 258);
  ctx.direction = 'ltr'; ctx.fillStyle = t.muted; ctx.font = '40px XyronSans, sans-serif';
  ctx.fillText(`@${username || ''}`, nameX, 318);
  ctx.direction = 'rtl'; ctx.fillStyle = t.accent; ctx.font = '36px XyronNaskh, serif';
  ctx.fillText(serverName ? `عضو في ${String(serverName).slice(0, 32)}` : 'بطاقة عضو FARYAL', nameX, 376);

  // بطاقتا إحصائيات بحلقات دائرية
  const card = (x, title, level, main, sub, percent, rank) => {
    const w = 560, y = 472, h = 208;
    rr(ctx, x, y, w, h, 28); ctx.fillStyle = 'rgba(3,8,6,0.62)'; ctx.fill();
    ctx.strokeStyle = t.accent + '66'; ctx.lineWidth = 1.4; ctx.stroke();
    // حلقة تقدم
    const rx = x + w - 118, ry = y + h / 2, rr2 = 74;
    ctx.lineWidth = 13; ctx.strokeStyle = t.track;
    ctx.beginPath(); ctx.arc(rx, ry, rr2, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = t.accent; ctx.lineCap = 'round';
    const p = Math.min(100, Math.max(0, percent)) / 100;
    ctx.beginPath(); ctx.arc(rx, ry, rr2, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.fillStyle = t.text;
    ctx.font = '44px XyronSerifXThin, serif'; ctx.fillText(String(level), rx, ry + 4);
    ctx.fillStyle = t.muted; ctx.font = '24px XyronSans, sans-serif'; ctx.fillText('LVL', rx, ry + 38);
    // نصوص البطاقة
    ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.fillStyle = t.text;
    ctx.font = '42px XyronKufi, XyronSans, sans-serif'; ctx.fillText(title, x + w - 228, y + 66);
    ctx.direction = 'ltr'; ctx.fillStyle = t.accent2; ctx.font = '36px XyronSans, sans-serif';
    ctx.fillText(main, x + w - 228, y + 122);
    ctx.fillStyle = t.muted; ctx.font = '30px XyronSans, sans-serif';
    ctx.fillText(sub, x + w - 228, y + 168);
    ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.fillStyle = t.muted; ctx.font = '30px XyronSans, sans-serif';
    ctx.fillText(rank ? `RANK #${fmt(rank)}` : 'RANK —', x + 30, y + 52);
  };
  card(72, 'الرسائل', data.msgLevel, `${fmt(data.messages)} MSG`, `${fmt(data.msgInto)} / ${fmt(data.msgNeeded)} XP`, data.msgPercent, data.msgRank);
  card(768, 'الصوت', data.voiceLevel, `${fmt(data.voiceMinutes)}m`, `${fmt(data.voiceIntoMin)}m / ${fmt(data.voiceNeededMin)}m`, data.voicePercent, data.voiceRank);
  return canvas.toBuffer('image/png');
}

async function makeIdCard({ displayName, username, avatarBuffer, serverName, theme, data, background, backgroundBuffer, layout }) {
  const { createCanvas, loadImage } = loadCanvas();
  const t = resolveTheme(theme);
  if (t.id === 'faryal') return makeFaryalCard({ displayName, username, avatarBuffer, serverName, data, background, backgroundBuffer });
  const W = 1400, H = 560;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, t.bg2); grad.addColorStop(1, t.bg1);
  rr(ctx, 4, 4, W - 8, H - 8, 42); ctx.fillStyle = grad; ctx.fill();
  ctx.save(); rr(ctx, 4, 4, W - 8, H - 8, 42); ctx.clip();
  if (backgroundBuffer) {
    try { const bg = await loadImage(backgroundBuffer); const sc = Math.max(W / bg.width, H / bg.height); ctx.drawImage(bg, (W - bg.width * sc) / 2, (H - bg.height * sc) / 2, bg.width * sc, bg.height * sc); ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, W, H); } catch { pattern(ctx, t, W, H); }
  } else pattern(ctx, t, W, H);
  ctx.restore();
  rr(ctx, 4, 4, W - 8, H - 8, 42); ctx.strokeStyle = t.accent; ctx.lineWidth = 3; ctx.stroke();

  const LY = layout || {};
  const FONTS = { cairo: 'XyronCairo', kufi: 'XyronKufi', sans: 'XyronSans', naskh: 'XyronNaskh', serif: 'XyronSerifThin' };
  const FAM = FONTS[String(LY.font || 'cairo').toLowerCase()] || 'XyronCairo';
  const nameSize = Math.max(28, Math.min(96, +LY.nameSize || 64));
  // صورة دائرية يمين (RTL)
  const cx = +LY.avatarX || (W - 190), cy = +LY.avatarY || 185, rad = Math.max(50, Math.min(200, +LY.avatarR || 118));
  ctx.beginPath(); ctx.arc(cx, cy, rad + 8, 0, Math.PI * 2); ctx.fillStyle = t.accent; ctx.fill();
  let drew = false;
  if (avatarBuffer) {
    try {
      const img = await loadImage(avatarBuffer);
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(img, cx - rad, cy - rad, rad * 2, rad * 2); ctx.restore(); drew = true;
    } catch {}
  }
  if (!drew) {
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fillStyle = t.track; ctx.fill();
    ctx.fillStyle = t.text; ctx.font = '110px XyronKufi, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(displayName || username || '?').trim().charAt(0).toUpperCase() || '?', cx, cy + 6);
  }
  ctx.textBaseline = 'alphabetic';
  // الاسم واليوزر (محاذاة يمين قبل الصورة)
  const nameX = +LY.nameX || (W - 345), nameY = +LY.nameY || 150;
  ctx.direction = 'rtl'; ctx.textAlign = 'right';
  ctx.fillStyle = t.text; ctx.font = nameSize + 'px ' + FAM + ', XyronKufi, XyronSans, sans-serif';
  let name = String(displayName || username || 'عضو');
  while (ctx.measureText(name).width > 760 && name.length > 4) name = name.slice(0, -2);
  ctx.fillText(name, nameX, nameY);
  ctx.direction = 'ltr'; ctx.fillStyle = t.muted; ctx.font = '38px XyronSans, sans-serif';
  ctx.fillText(`@${username || ''}`, nameX, nameY + 55);
  ctx.fillStyle = t.accent; ctx.font = '34px XyronKufi, sans-serif'; ctx.direction = 'rtl';
  ctx.fillText(`بطاقة هوية • ${t.name}`, nameX, nameY + 112);

  // شريط تقدم
  const bar = (y, label, level, rightText, percent, rank) => {
    ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.fillStyle = t.text; ctx.font = '40px ' + FAM + ', XyronKufi, XyronSans, sans-serif';
    ctx.fillText(`${label}  LVL ${level}`, W - 70, y);
    ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.fillStyle = t.accent2; ctx.font = '36px XyronSans, sans-serif';
    ctx.fillText(rightText, 70, y);
    const bw = W - 140;
    rr(ctx, 70, y + 18, bw, 26, 13); ctx.fillStyle = t.track; ctx.fill();
    const fw = Math.max(26, Math.round(bw * Math.min(100, Math.max(0, percent)) / 100));
    rr(ctx, W - 70 - fw, y + 18, fw, 26, 13); ctx.fillStyle = t.accent; ctx.fill();
    ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.fillStyle = t.muted; ctx.font = '32px XyronSans, sans-serif';
    ctx.fillText(rank ? `الترتيب: \u200e#${fmt(rank)}` : 'الترتيب: —', W - 70, y + 82);
  };
  bar(+LY.bar1Y || 345, '💬 مستوى الرسائل', data.msgLevel, `${fmt(data.messages)} MSG (${fmt(data.msgInto)}/${fmt(data.msgNeeded)} XP)`, data.msgPercent, data.msgRank);
  bar(+LY.bar2Y || 465, '🎙️ مستوى الصوت', data.voiceLevel, `${fmt(data.voiceMinutes)}m (${fmt(data.voiceIntoMin)}m / ${fmt(data.voiceNeededMin)}m)`, data.voicePercent, data.voiceRank);

  ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.fillStyle = t.muted; ctx.font = '30px XyronKufi, sans-serif';
  ctx.fillText('XYRON BOT', 56, 64);
  if (serverName) { ctx.textAlign = 'right'; ctx.direction = 'rtl'; ctx.fillText(String(serverName).slice(0, 40), W - 56, 64); }
  return canvas.toBuffer('image/png');
}
module.exports = { THEMES, THEME_LIST, resolveTheme, idData, makeIdCard };
