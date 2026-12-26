// بطاقة ترحيب PNG مولدة بدون مكتبات خارجية (zlib + رسم بكسلات بسيط).
const zlib = require('zlib');

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
// خط 5x7 مبسط للحروف والأرقام اللاتينية فقط؛ الاسم العربي يظهر في نص الرسالة/الإمبد.
const FONT = {
  A:'01110 10001 10001 11111 10001 10001 10001',B:'11110 10001 10001 11110 10001 10001 11110',C:'01110 10001 10000 10000 10000 10001 01110',
  D:'11100 10010 10001 10001 10001 10010 11100',E:'11111 10000 10000 11110 10000 10000 11111',F:'11111 10000 10000 11110 10000 10000 10000',
  G:'01110 10001 10000 10111 10001 10001 01111',H:'10001 10001 10001 11111 10001 10001 10001',I:'01110 00100 00100 00100 00100 00100 01110',
  J:'00111 00010 00010 00010 00010 10010 01100',K:'10001 10010 10100 11000 10100 10010 10001',L:'10000 10000 10000 10000 10000 10000 11111',
  M:'10001 11011 10101 10101 10001 10001 10001',N:'10001 11001 10101 10011 10001 10001 10001',O:'01110 10001 10001 10001 10001 10001 01110',
  P:'11110 10001 10001 11110 10000 10000 10000',Q:'01110 10001 10001 10001 10101 10010 01101',R:'11110 10001 10001 11110 10100 10010 10001',
  S:'01111 10000 10000 01110 00001 00001 11110',T:'11111 00100 00100 00100 00100 00100 00100',U:'10001 10001 10001 10001 10001 10001 01110',
  V:'10001 10001 10001 10001 10001 01010 00100',W:'10001 10001 10001 10101 10101 10101 01010',X:'10001 01010 00100 00100 00100 01010 10001',
  Y:'10001 01010 00100 00100 00100 00100 00100',Z:'11111 00001 00010 00100 01000 10000 11111',
  '0':'01110 10001 10011 10101 11001 10001 01110','1':'00100 01100 00100 00100 00100 00100 01110','2':'01110 10001 00001 00010 00100 01000 11111',
  '3':'11110 00001 00001 01110 00001 00001 11110','4':'00010 00110 01010 10010 11111 00010 00010','5':'11111 10000 11110 00001 00001 10001 01110',
  '6':'01110 10000 10000 11110 10001 10001 01110','7':'11111 00001 00010 00100 01000 01000 01000','8':'01110 10001 10001 01110 10001 10001 01110',
  '9':'01110 10001 10001 01111 00001 00001 01110',' ':'00000 00000 00000 00000 00000 00000 00000','-':'00000 00000 00000 11111 00000 00000 00000',
  '_':'00000 00000 00000 00000 00000 00000 11111','.':'00000 00000 00000 00000 00000 01100 01100','#':'01010 01010 11111 01010 11111 01010 01010',
};
function asciiText(s, fallback) {
  const t = String(s || '').toUpperCase().replace(/[^A-Z0-9 _.\-#]/g, '').trim().slice(0, 24);
  return t || fallback;
}
function makeWelcomeCard({ username, server, count } = {}) {
  const W = 900, H = 360;
  const px = Buffer.alloc(W * H * 4);
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = (x + y) / (W + H);
    set(x, y, Math.round(28 + 70 * t), Math.round(18 + 25 * t), Math.round(54 + 90 * (1 - t)));
  }
  // دوائر زخرفية
  for (const [cx, cy, rad, col] of [[790, 60, 130, [139, 0, 0]], [90, 320, 110, [88, 101, 242]], [820, 300, 70, [255, 190, 60]]]) {
    for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad) set(x, y, col[0], col[1], col[2]);
    }
  }
  const drawText = (text, x0, y0, scale, col) => {
    let x = x0;
    for (const ch of text) {
      const glyph = (FONT[ch] || FONT[' ']).split(' ');
      for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) set(x + gx * scale + dx, y0 + gy * scale + dy, col[0], col[1], col[2]);
      }
      x += 6 * scale;
    }
    return x;
  };
  drawText('WELCOME', 70, 60, 9, [255, 215, 120]);
  drawText(asciiText(username, 'NEW MEMBER'), 70, 155, 6, [255, 255, 255]);
  drawText(asciiText(server, 'SERVER'), 70, 225, 4, [210, 215, 255]);
  if (count) drawText(`MEMBER #${count}`, 70, 285, 4, [180, 255, 205]);
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0;
    px.copy(raw, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function hexToRgb(hex, fallback=[88,101,242]) {
  const m=String(hex||'').trim().match(/^#?([0-9a-f]{6})$/i);
  if(!m) return fallback;
  const n=parseInt(m[1],16); return [(n>>16)&255,(n>>8)&255,n&255];
}
function encodePng(W,H,px){
  const raw=Buffer.alloc(H*(1+W*4));
  for(let y=0;y<H;y++){raw[y*(1+W*4)]=0;px.copy(raw,y*(1+W*4)+1,y*W*4,(y+1)*W*4);}
  const ihdr=Buffer.alloc(13); ihdr.writeUInt32BE(W,0); ihdr.writeUInt32BE(H,4); ihdr[8]=8; ihdr[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw,{level:6})),chunk('IEND',Buffer.alloc(0))]);
}
function makeLevelCard({username,server,level=1,xp=0,intoLevel=0,needed=100,percent=0,rank=null,color='#5865f2',gameWins=0}={}){
  const W=1000,H=380,px=Buffer.alloc(W*H*4),accent=hexToRgb(color);
  const set=(x,y,r,g,b,a=255)=>{if(x<0||y<0||x>=W||y>=H)return;const i=(y*W+x)*4;px[i]=r;px[i+1]=g;px[i+2]=b;px[i+3]=a;};
  const rect=(x0,y0,w,h,col)=>{for(let y=y0;y<y0+h;y++)for(let x=x0;x<x0+w;x++)set(x,y,col[0],col[1],col[2]);};
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const t=(x+y)/(W+H);set(x,y,Math.round(10+accent[0]*.28*t),Math.round(13+accent[1]*.22*t),Math.round(28+accent[2]*.38*(1-t)));}
  for(const [cx,cy,rad] of [[890,45,145],[70,345,105],[905,330,72]]){
    for(let y=cy-rad;y<=cy+rad;y++)for(let x=cx-rad;x<=cx+rad;x++)if((x-cx)**2+(y-cy)**2<=rad*rad)set(x,y,accent[0],accent[1],accent[2]);
  }
  rect(48,42,W-96,H-84,[12,16,32]);
  rect(48,42,W-96,8,accent);
  const drawText=(text,x0,y0,scale,col)=>{let x=x0;for(const ch of String(text).toUpperCase()){const glyph=(FONT[ch]||FONT[' ']).split(' ');for(let gy=0;gy<7;gy++)for(let gx=0;gx<5;gx++){if(glyph[gy][gx]!=='1')continue;for(let dy=0;dy<scale;dy++)for(let dx=0;dx<scale;dx++)set(x+gx*scale+dx,y0+gy*scale+dy,col[0],col[1],col[2]);}x+=6*scale;}return x;};
  drawText('LEVEL CARD',78,72,7,[255,215,120]);
  drawText(asciiText(username,'MEMBER'),78,140,7,[255,255,255]);
  drawText(asciiText(server,'SERVER'),78,205,4,[190,200,235]);
  drawText(`LEVEL ${level}`,650,78,7,accent.map(v=>Math.min(255,v+70)));
  if(rank) drawText(`RANK #${rank}`,650,140,5,[180,255,205]);
  drawText(`XP ${xp}`,650,190,4,[255,255,255]);
  drawText(`WINS ${gameWins}`,650,228,4,[255,215,120]);
  // شريط تقدم
  rect(78,282,844,34,[35,42,70]);
  const pct=Math.max(0,Math.min(100,Number(percent)||0));
  rect(78,282,Math.round(844*pct/100),34,accent);
  drawText(`${intoLevel} / ${needed} XP  ${pct}%`,78,326,3,[220,228,255]);
  return encodePng(W,H,px);
}

// ===== كارت الترحيب بصورة مرفوعة من اللوحة (canvas) =====
let _canvasLib = null;
function loadCanvasLib() {
  if (_canvasLib) return _canvasLib;
  _canvasLib = require('@napi-rs/canvas');
  const path = require('path');
  const dir = path.join(__dirname, '..', 'assets', 'fonts');
  try { _canvasLib.GlobalFonts.registerFromPath(path.join(dir, 'Cairo.ttf'), 'XyronCairo'); } catch {}
  try { _canvasLib.GlobalFonts.registerFromPath(path.join(dir, 'NotoKufiArabic-Bold.ttf'), 'XyronKufi'); } catch {}
  return _canvasLib;
}

async function makeWelcomeCardImage({ username, server, count, imageBuffer, layout } = {}) {
  const { createCanvas, loadImage } = loadCanvasLib();
  const L = layout || {};
  const W = 900, H = 360;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const scale = Math.max(0.2, Math.min(3, +L.scale || 1));
  const ox = Math.round(+L.x || 0), oy = Math.round(+L.y || 0);
  let drew = false;
  if (imageBuffer) {
    try {
      const img = await loadImage(imageBuffer);
      const base = Math.max(W / img.width, H / img.height);
      const dw = img.width * base * scale, dh = img.height * base * scale;
      ctx.drawImage(img, (W - dw) / 2 + ox, (H - dh) / 2 + oy, dw, dh);
      drew = true;
    } catch { drew = false; }
  }
  if (!drew) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#1c1236'); g.addColorStop(1, '#3b2a6b');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  // طبقة تعتيم عشان النص يبان
  const sh = ctx.createLinearGradient(0, 0, W, 0);
  sh.addColorStop(0, 'rgba(0,0,0,0.72)'); sh.addColorStop(0.65, 'rgba(0,0,0,0.35)'); sh.addColorStop(1, 'rgba(0,0,0,0.15)');
  ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
  // إطار
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 3; ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
  ctx.textAlign = 'right'; ctx.direction = 'rtl'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff'; ctx.font = '52px XyronCairo, XyronKufi, sans-serif';
  let name = String(username || 'عضو').slice(0, 28);
  ctx.fillText(name, W - 48, 150);
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = '30px XyronCairo, sans-serif';
  ctx.fillText(`أهلاً بك في ${String(server || '').slice(0, 32)}`, W - 48, 205);
  ctx.fillStyle = '#ffd479'; ctx.font = '28px XyronCairo, sans-serif';
  ctx.fillText(`أنت العضو رقم ${count ?? ''}`, W - 48, 258);
  ctx.textAlign = 'left'; ctx.direction = 'ltr'; ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = '24px XyronCairo, sans-serif';
  ctx.fillText('XYRON BOT', 40, H - 32);
  return canvas.toBuffer('image/png');
}

module.exports = { makeWelcomeCard, makeWelcomeCardImage, makeLevelCard, asciiText, hexToRgb };

