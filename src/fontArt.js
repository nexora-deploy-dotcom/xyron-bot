// أمر خط (بدون #) و#خط و/خط — نص كصورة بخط serif رفيع أنيق، 5 ستايلات، عربي وإنجليزي.
const path = require('path');

const STYLES = {
  royal:    { id: 'royal',    num: 1, name: 'رفيع فضي',   bg1: '#050505', bg2: '#101613', c1: '#f4f7f5', c2: '#9fb3a8', accent: '#10d98a', crown: true,  skew: 0,     spacing: 6,  glow: 8 },
  emerald:  { id: 'emerald',  num: 2, name: 'زمردي حاد',   bg1: '#02120b', bg2: '#06301f', c1: '#eafff3', c2: '#10d98a', accent: '#10d98a', crown: true,  skew: -0.06, spacing: 2,  glow: 10 },
  gold:     { id: 'gold',     num: 3, name: 'ذهبي فاخر',   bg1: '#0d0902', bg2: '#2b1f07', c1: '#fff3cf', c2: '#d9a441', accent: '#f5c542', crown: true,  skew: 0,     spacing: 5,  glow: 8 },
  violet:   { id: 'violet',   num: 4, name: 'بنفسجي نيون', bg1: '#0b0418', bg2: '#24104d', c1: '#ffffff', c2: '#a855f7', accent: '#c084fc', crown: false, skew: -0.04, spacing: 3,  glow: 10 },
  chrome:   { id: 'chrome',   num: 5, name: 'كروم أزرق',   bg1: '#020a14', bg2: '#0a2a4d', c1: '#ffffff', c2: '#7cc7ff', accent: '#2ea6ff', crown: false, skew: -0.05, spacing: 4,  glow: 9 },
};
const STYLE_LIST = Object.values(STYLES);
function resolveStyle(v) {
  if (!v) return STYLES.royal;
  const s = String(v).trim().toLowerCase();
  return STYLES[s] || STYLE_LIST.find((t) => String(t.num) === s || t.name === s) || STYLES.royal;
}
const WEIGHTS = {
  xthin: { id: 'xthin', name: 'رفيع جدًا (نفس سمك المرجع)', latin: 'XyronSerifXThin, XyronSerifThin, serif', arabic: 'XyronSansLight, XyronNaskh, serif' },
  thin: { id: 'thin', name: 'رفيع', latin: 'XyronSerifThin, serif', arabic: 'XyronNaskh, XyronSansLight, serif' },
  regular: { id: 'regular', name: 'عادي', latin: 'XyronSerifThin, serif', arabic: 'XyronNaskh, serif' },
};
const WEIGHT_LIST = Object.values(WEIGHTS);
function resolveWeight(v) { return WEIGHTS[String(v || '').trim().toLowerCase()] || WEIGHTS.xthin; }
const MAX_LEN = 80;
function cleanFontText(v) {
  return String(v || '').replace(/<@[!&]?\d+>/g, '').replace(/@everyone|@here/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
}

let canvasLib = null; let fontReady = false;
function loadCanvas() {
  if (!canvasLib) canvasLib = require('@napi-rs/canvas');
  if (!fontReady) {
    // خطوط رفيعة أنيقة فقط (لا Bold): serif خفيف للاتيني ونسخ/سانس خفيف للعربي
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoSerifDisplay-Light.ttf'), 'XyronSerifThin'); } catch {}
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoSerifDisplay-ExtraLight.ttf'), 'XyronSerifXThin'); } catch {}
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoNaskhArabic-Regular.ttf'), 'XyronNaskh'); } catch {}
    try { canvasLib.GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'fonts', 'NotoSansArabic-Light.ttf'), 'XyronSansLight'); } catch {}
    fontReady = true;
  }
  return canvasLib;
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawCrown(ctx, cx, cy, s, color) {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.shadowColor = color; ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.moveTo(cx - 52 * s, cy + 22 * s); ctx.lineTo(cx - 62 * s, cy - 26 * s); ctx.lineTo(cx - 24 * s, cy + 2 * s);
  ctx.lineTo(cx, cy - 42 * s); ctx.lineTo(cx + 24 * s, cy + 2 * s); ctx.lineTo(cx + 62 * s, cy - 26 * s);
  ctx.lineTo(cx + 52 * s, cy + 22 * s); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - 52 * s, cy + 32 * s); ctx.lineTo(cx + 52 * s, cy + 32 * s); ctx.stroke();
  ctx.restore();
}
function wrap(ctx, text, maxW) {
  const words = text.split(' '); const lines = []; let line = '';
  for (const w of words) {
    const trial = line ? `${line} ${w}` : w;
    if (ctx.measureText(trial).width <= maxW || !line) line = trial;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

async function makeFontArt({ text, style, weight, serverName }) {
  const clean = cleanFontText(text);
  if (!clean) throw new Error('اكتب نصًا بعد الأمر، مثال: خط FARYAL');
  const { createCanvas } = loadCanvas();
  const t = resolveStyle(style);
  const W = 1600, H = 640;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, t.bg2); bg.addColorStop(0.55, t.bg1); bg.addColorStop(1, t.bg2);
  rr(ctx, 4, 4, W - 8, H - 8, 44); ctx.fillStyle = bg; ctx.fill();
  ctx.save(); rr(ctx, 4, 4, W - 8, H - 8, 44); ctx.clip();
  // توهج خلفي وخطوط قطرية خفيفة
  const glow = ctx.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, 720);
  glow.addColorStop(0, t.accent + '33'); glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.10; ctx.strokeStyle = t.accent; ctx.lineWidth = 2;
  for (let x = -H; x < W; x += 110) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + H, 0); ctx.stroke(); }
  ctx.globalAlpha = 1; ctx.restore();
  rr(ctx, 4, 4, W - 8, H - 8, 44); ctx.strokeStyle = t.accent; ctx.lineWidth = 1.4; ctx.stroke();
  rr(ctx, 26, 26, W - 52, H - 52, 32); ctx.strokeStyle = t.c2 + '66'; ctx.lineWidth = 1.5; ctx.stroke();

  if (t.crown) drawCrown(ctx, W / 2, 118, 0.9, t.accent);

  // حجم خط متكيف مع طول النص
  const isArabic = /[\u0600-\u06FF]/.test(clean);
  let size = clean.length <= 8 ? 230 : clean.length <= 16 ? 180 : clean.length <= 30 ? 140 : clean.length <= 50 ? 105 : 82;
  const w = resolveWeight(weight);
  const setFont = (s) => { ctx.font = `${s}px ${isArabic ? w.arabic : w.latin}`; };
  setFont(size);
  let lines = wrap(ctx, clean, W - 220);
  while ((lines.some((l) => ctx.measureText(l).width > W - 220) || lines.length > 2) && size > 54) {
    size -= 10; setFont(size); lines = wrap(ctx, clean, W - 220);
  }
  const lineH = size * 1.28;
  const totalH = lines.length * lineH;
  const startY = H / 2 - totalH / 2 + size * 0.82 + (t.crown ? 34 : 0);

  ctx.save();
  ctx.translate(W / 2, 0); ctx.transform(1, 0, t.skew, 1, 0, 0); ctx.translate(-W / 2, 0);
  ctx.textAlign = 'center'; ctx.direction = isArabic ? 'rtl' : 'ltr';
  try { ctx.letterSpacing = `${t.spacing}px`; } catch {}
  lines.forEach((line, i) => {
    const y = startY + i * lineH;
    const grad = ctx.createLinearGradient(0, y - size, 0, y + size * 0.25);
    grad.addColorStop(0, t.c1); grad.addColorStop(0.52, t.c1); grad.addColorStop(0.78, t.c2); grad.addColorStop(1, t.c1);
    ctx.shadowColor = t.accent; ctx.shadowBlur = t.glow;
    // بدون stroke أو رسم مزدوج حتى يبقى السمك رفيعًا كما في المرجع
    ctx.fillStyle = grad; ctx.fillText(line, W / 2, y);
    ctx.shadowBlur = 0;
  });
  ctx.restore();

  // خط زخرفي سفلي وتوقيع
  const ly = H - 92;
  const lg = ctx.createLinearGradient(W / 2 - 320, 0, W / 2 + 320, 0);
  lg.addColorStop(0, 'transparent'); lg.addColorStop(0.5, t.accent); lg.addColorStop(1, 'transparent');
  ctx.fillStyle = lg; ctx.fillRect(W / 2 - 320, ly, 640, 3);
  ctx.beginPath(); ctx.arc(W / 2, ly + 1, 7, 0, Math.PI * 2); ctx.fillStyle = t.accent; ctx.fill();
  ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.fillStyle = t.c2;
  ctx.font = '28px XyronSerifThin, serif'; try { ctx.letterSpacing = '6px'; } catch {}
  ctx.fillText(serverName ? String(serverName).slice(0, 36).toUpperCase() : 'XYRON BOT', W / 2, H - 42);
  return canvas.toBuffer('image/png');
}
module.exports = { STYLES, STYLE_LIST, resolveStyle, WEIGHTS, WEIGHT_LIST, resolveWeight, cleanFontText, makeFontArt, MAX_LEN };
