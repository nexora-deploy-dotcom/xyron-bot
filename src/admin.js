// لوحة تحكم السيرفر (صفحة واحدة) — أوامر + تصميم + إرسال، بنفس هوية الموقع.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
:root{--paper:#faf6ee;--paper-2:#f4ecdc;--card:#fffdf8;--ink:#16232b;--ink-2:#4b5c66;--line:#e8dcc6;--accent:#0e6b5c;--accent-2:#0a5346;--gold:#b9852c;--gold-soft:#fbf1dd;--shadow:3px 3px 0 rgba(22,35,43,.92)}
*{box-sizing:border-box}body{margin:0;font-family:Cairo,system-ui,sans-serif;color:var(--ink);background:var(--paper);background-image:radial-gradient(circle at 1px 1px,#ded1b7 1px,transparent 0);background-size:22px 22px}
a{color:inherit;text-decoration:none}
.shell{display:grid;grid-template-columns:250px 1fr;min-height:100vh}
aside{background:var(--card);border-inline-end:2.5px solid var(--ink);padding:20px 16px;position:sticky;top:0;height:100vh}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:19px;margin-bottom:6px}
.gname{font-size:13px;color:var(--ink-2);margin-bottom:18px}
.nav a{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;font-weight:700;color:var(--ink-2);border:2px solid transparent;margin-bottom:6px;cursor:pointer}
.nav a:hover{background:var(--paper-2)}
.nav a.on{background:var(--gold-soft);border-color:var(--ink);color:var(--ink);box-shadow:var(--shadow)}
main{padding:26px 26px 60px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:22px 0 10px}
.sub{color:var(--ink-2);margin:0 0 20px}
.card{background:var(--card);border:2.5px solid var(--ink);border-radius:20px;box-shadow:var(--shadow);padding:20px;margin-bottom:18px}
.row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
input,select,textarea{font:inherit;color:var(--ink);background:#fff;border:2px solid var(--ink);border-radius:12px;padding:10px 13px;box-shadow:2px 2px 0 rgba(22,35,43,.18)}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:3px 3px 0 rgba(14,107,92,.45)}
.btn{display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:12px;border:2.5px solid var(--ink);background:var(--gold);color:var(--ink);font-weight:800;cursor:pointer;box-shadow:var(--shadow)}
.btn:hover{background:#e6a937}
.btn.go{background:var(--accent);color:#fff}
.btn.sm{padding:6px 11px;font-size:13px;border-radius:10px}
table{width:100%;border-collapse:separate;border-spacing:0}
th{background:var(--paper-2);text-align:right;padding:11px;border-bottom:2px solid var(--ink);font-size:13px}
td{padding:11px;border-bottom:1px solid var(--line);font-size:14px}
tr:last-child td{border-bottom:0}
.pill{display:inline-flex;padding:4px 10px;border-radius:999px;border:1.5px solid var(--ink);font-size:12px;font-weight:700;background:var(--gold-soft)}
.pill.on{background:#e3f0ec;color:var(--accent-2)}
.pill.off{background:#fdecec;color:#8a2b22}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-bottom:18px}
.stat{background:var(--card);border:2.5px solid var(--ink);border-radius:18px;box-shadow:var(--shadow);padding:16px}
.stat b{display:block;font-size:26px}.stat span{color:var(--ink-2);font-size:13px}
.hide{display:none}
.banner-prev{width:100%;max-height:150px;object-fit:cover;border:2.5px solid var(--ink);border-radius:14px;background:var(--paper-2)}
.cardprev{position:relative;border:2.5px solid var(--ink);border-radius:18px;overflow:hidden;padding:18px;color:#fff;min-height:180px;background:#101418 center/cover no-repeat;text-shadow:0 1px 3px rgba(0,0,0,.85)}
.cardprev:before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.78),rgba(0,0,0,.35));pointer-events:none}
.cardprev>*{position:relative}
.cardprev .av{width:64px;height:64px;border-radius:50%;background:#2a3138;border:2px solid #fff}
.cardprev .bar{height:8px;border-radius:4px;background:#3a4450;margin-top:8px;overflow:hidden}
.cardprev .fill{height:100%;background:#b9852c}
@media(max-width:860px){.shell{grid-template-columns:1fr}aside{position:static;height:auto;border-inline-end:0;border-bottom:2.5px solid var(--ink)}main{padding:18px 14px 48px}}
`;

function page({ session, guild, design, commands, welcome = null, goodbye = null, active = 'commands' }) {
  const wOn = !!(welcome && welcome.enabled !== false);
  const gOn = !!(goodbye && goodbye.enabled !== false);
  const user = session.data.user || {};
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(guild.name)} — Xyron</title>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<div class="shell">
  <aside>
    <div class="brand"><span style="width:34px;height:34px;border-radius:10px;background:#16232b;display:grid;place-items:center;color:#fbf3e4;font-weight:800">X</span> Xyron Bot</div>
    <div class="gname">${esc(guild.name)}</div>
    <nav class="nav">
      <a class="${active === 'commands' ? 'on' : ''}" data-tab="commands">🧩 الأوامر</a>
      <a class="${active === 'design' ? 'on' : ''}" data-tab="design">🎨 التصميم والصور</a>
      <a class="${active === 'send' ? 'on' : ''}" data-tab="send">✉️ إرسال رسالة</a>
      <a href="/dashboard">↩ رجوع للداشبورد</a>
    </nav>
  </aside>
  <main>
    <h1>${esc(guild.name)}</h1>
    <p class="sub">مرحباً ${esc(user.username || '')} — التغييرات بتتحفظ وتطبق فوراً.</p>
    <div class="stats">
      <div class="stat"><b id="stTotal">${commands.length}</b><span>أمر متاح</span></div>
      <div class="stat"><b id="stOn">${commands.filter((c) => c.enabled).length}</b><span>أمر مفعّل</span></div>
      <div class="stat"><b>${guild.memberCount ?? '—'}</b><span>عضو في السيرفر</span></div>
      <div class="stat"><b>${guild.channels?.cache?.size ?? '—'}</b><span>قناة</span></div>
    </div>

    <section id="tab-commands">
      <div class="card">
        <h2 style="margin-top:0">رسائل السيرفر</h2>
        <div class="row" style="gap:22px">
          <label class="row" style="gap:8px"><input type="checkbox" id="welcomeOn" style="width:auto" ${wOn ? 'checked' : ''}> <b>رسالة الترحيب</b> <span class="pill ${wOn ? 'on' : 'off'}" id="welcomeState">${wOn ? 'مفعّلة' : 'معطّلة'}</span></label>
          <label class="row" style="gap:8px"><input type="checkbox" id="goodbyeOn" style="width:auto" ${gOn ? 'checked' : ''}> <b>رسالة الوداع</b> <span class="pill ${gOn ? 'on' : 'off'}" id="goodbyeState">${gOn ? 'مفعّلة' : 'معطّلة'}</span></label>
        </div>
        <p class="sub" style="margin:10px 0 0">ضغطة واحدة تشغّل أو توقف الرسالة، والحالة بتتحفظ في Neon وبتطبق على البوت فوراً.</p>
      </div>
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <input id="q" placeholder="ابحث باسم الأمر أو وصفه…" style="min-width:280px;flex:1">
          <select id="cat"><option value="">كل التصنيفات</option></select>
        </div>
      </div>
      <div class="card" style="padding:0;overflow:hidden">
        <table><thead><tr><th style="width:38%">الأمر</th><th>الوصف</th><th style="width:120px">الحالة</th><th style="width:120px">تعديل</th></tr></thead>
        <tbody id="rows"></tbody></table>
      </div>
    </section>

    <section id="tab-design" class="hide">
      <div class="card">
        <h2 style="margin-top:0">الخط الفاصل — كلمة «خط»</h2>
        <p class="sub" style="margin:0 0 12px">اكتب <b>خط</b> في أي رسالة (ترحيب، وداع، إرسال، تكت) وهيتحول لصورة الفاصل دي تلقائياً. غيّر الصورة من هنا.</p>
        <div class="row"><input type="file" id="dividerFile" accept="image/png,image/jpeg,image/webp">
          <button class="btn go" id="saveDivider">حفظ الخط</button>
          <span id="dividerMsg" class="sub" style="margin:0"></span></div>
        <p class="sub" style="margin:14px 0 6px">المعاينة الحالية (على خلفية داكنة زي ديسكورد):</p>
        <div style="background:#313338;border:2.5px solid var(--ink);border-radius:14px;padding:14px;text-align:center">
          <img id="dividerPrev" src="${esc(design.dividerUrl || '/assets/divider.png')}" alt="" style="max-width:100%;max-height:110px">
        </div>
      </div>
      <div class="card">
        <h2 style="margin-top:0">بانر أعلى الرسالة</h2>
        <div class="row"><input type="file" id="bannerFile" accept="image/*">
          <label>الارتفاع <input id="bannerH" type="number" value="${esc(design.bannerHeight || 120)}" style="width:90px"></label>
          <select id="bannerAlign"><option value="center">وسط</option><option value="right">يمين</option><option value="left">شمال</option></select>
          <button class="btn go" id="saveBanner">حفظ</button></div>
        <p class="sub" style="margin:12px 0 6px">معاينة مباشرة:</p>
        <img id="bannerPrev" class="banner-prev" src="${esc(design.bannerUrl || '')}" alt="">
      </div>
      <div class="card">
        <h2 style="margin-top:0">قالب كارت البروفايل</h2>
        <div class="row">
          <label>الخلفية <input type="color" id="cardBg" value="${esc(design.cardBg || '#101418')}"></label>
          <label>خلفية الكارت <input type="file" id="cardBgFile" accept="image/*"></label>
          <label>لون النص <input type="color" id="cardText" value="${esc(design.cardText || '#ffffff')}"></label>
          <label>لون البارات <input type="color" id="cardBar" value="${esc(design.cardBar || '#b9852c')}"></label>
          <button class="btn go" id="saveCard">حفظ القالب</button>
        </div>
        <p class="sub" style="margin:12px 0 6px">معاينة حية ببيانات تجريبية:</p>
        <div class="cardprev" id="cardPrev" style="background-image:url('${esc(design.cardBgUrl || '/assets/card-bg.jpg')}')">
          <div class="row" style="gap:14px"><div class="av"></div>
            <div><div style="font-size:20px;font-weight:800" id="pvName">اجازة شهر</div>
            <div style="opacity:.7;font-size:13px" id="pvUser">@xyron0072</div></div></div>
          <div style="margin-top:14px;font-size:13px">LVL 45 — 10,811 MSG — RANK #34</div>
          <div class="bar"><div class="fill" style="width:52%"></div></div>
          <div style="margin-top:10px;font-size:13px">VOICE LVL 0 — 1m</div>
          <div class="bar"><div class="fill" style="width:18%"></div></div>
        </div>
      </div>
    </section>

    <section id="tab-send" class="hide">
      <div class="card">
        <h2 style="margin-top:0">إرسال رسالة لقناة</h2>
        <div class="row"><input id="chId" placeholder="ID القناة أو #اسم" style="min-width:260px">
          <button class="btn go" id="sendBtn">إرسال</button></div>
        <textarea id="msg" rows="6" placeholder="اكتب نص الرسالة… (Markdown مدعوم)" style="width:100%;margin-top:12px"></textarea>
        <p class="sub" style="margin:10px 0 6px">معاينة حية:</p>
        <div class="cardprev" style="background:#313338;color:#dbdee1;min-height:auto"><div id="msgPrev" style="white-space:pre-wrap"></div>
          <img id="msgDiv" src="${esc(design.dividerUrl || '/assets/divider.png')}" alt="" style="display:none;max-width:100%;max-height:90px;margin-top:10px"></div>
        <p class="sub" style="margin:8px 0 0">لو كتبت كلمة <b>خط</b> في سطر لوحده، الصورة دي هتنزل كفاصل بعد الرسالة.</p>
        <p id="sendMsg" class="sub" style="margin-top:10px"></p>
      </div>
    </section>
  </main>
</div>
<script>
const GID = '${esc(guild.id)}';
let CMDS = ${JSON.stringify(commands)};
const rows = document.getElementById('rows'), q = document.getElementById('q'), cat = document.getElementById('cat');
const cats = [...new Set(CMDS.map(c => c.category))].filter(Boolean);
cats.forEach(c => { const o = document.createElement('option'); o.value = c; o.textContent = c; cat.appendChild(o); });
function draw(){
  const term = (q.value || '').trim().toLowerCase();
  const c = cat.value;
  const list = CMDS.filter(x => (!term || (x.name + ' ' + (x.description || '')).toLowerCase().includes(term)) && (!c || x.category === c));
  rows.innerHTML = list.map(x => '<tr><td><b>/' + x.name + '</b></td><td class="sub" style="margin:0">' + (x.description || '—') + '</td>' +
    '<td><span class="pill ' + (x.enabled ? 'on' : 'off') + '">' + (x.enabled ? 'مفعّل' : 'معطّل') + '</span></td>' +
    '<td><button class="btn sm" data-t="' + x.name + '">' + (x.enabled ? 'إيقاف' : 'تشغيل') + '</button></td></tr>').join('');
}
rows.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-t]'); if (!b) return;
  const name = b.dataset.t; const cur = CMDS.find(x => x.name === name);
  const r = await fetch('/api/guilds/' + GID + '/builtin/' + encodeURIComponent(name), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: !cur.enabled }) });
  const d = await r.json(); if (d.commands) { CMDS = d.commands; draw(); }
});
q.addEventListener('input', draw); cat.addEventListener('change', draw); draw();
document.querySelectorAll('[data-tab]').forEach(a => a.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(x => x.classList.remove('on')); a.classList.add('on');
  ['commands','design','send'].forEach(t => document.getElementById('tab-' + t).classList.toggle('hide', t !== a.dataset.tab));
}));
// رسائل السيرفر (ترحيب/وداع)
async function toggleMsg(kind, on, pillId) {
  const body = {}; body[kind] = { enabled: on };
  const r = await fetch('/api/guilds/' + GID + '/' + kind, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  const pill = document.getElementById(pillId);
  const ok = !!(d.ok && d[kind] && d[kind].enabled === on);
  pill.textContent = ok ? (on ? 'مفعّلة' : 'معطّلة') : 'فشل الحفظ';
  pill.className = 'pill ' + (ok && on ? 'on' : 'off');
}
document.getElementById('welcomeOn').addEventListener('change', e => toggleMsg('welcome', e.target.checked, 'welcomeState'));
document.getElementById('goodbyeOn').addEventListener('change', e => toggleMsg('goodbye', e.target.checked, 'goodbyeState'));
// تصميم
const dividerFile = document.getElementById('dividerFile'), dividerPrev = document.getElementById('dividerPrev');
dividerFile.addEventListener('change', () => { const f = dividerFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { dividerPrev.src = rd.result; dividerPrev.dataset.b64 = rd.result; document.getElementById('msgDiv').src = rd.result; }; rd.readAsDataURL(f); });
document.getElementById('saveDivider').addEventListener('click', async () => {
  const out = document.getElementById('dividerMsg');
  if (!dividerPrev.dataset.b64) { out.textContent = 'اختر صورة الأول'; return; }
  const r = await fetch('/api/guilds/' + GID + '/lines/divider', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl: dividerPrev.dataset.b64 }) });
  const d = await r.json();
  out.textContent = d.ok ? 'تم الحفظ — الرسائل الجديدة هتستخدم الخط ده فوراً ✅' : 'فشل: ' + (d.error || '');
});
const bannerFile = document.getElementById('bannerFile'), bannerPrev = document.getElementById('bannerPrev');
bannerFile.addEventListener('change', () => { const f = bannerFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { bannerPrev.src = rd.result; bannerPrev.dataset.b64 = rd.result; }; rd.readAsDataURL(f); });
document.getElementById('bannerH').addEventListener('input', e => { bannerPrev.style.maxHeight = e.target.value + 'px'; });
document.getElementById('saveBanner').addEventListener('click', async () => {
  const body = { bannerUrl: bannerPrev.dataset.b64 || bannerPrev.src, bannerHeight: +document.getElementById('bannerH').value, bannerAlign: document.getElementById('bannerAlign').value };
  const r = await fetch('/api/guilds/' + GID + '/design', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  alert((await r.json()).ok ? 'تم الحفظ وطُبّق فوراً ✅' : 'فشل الحفظ');
});
const cardBgFile = document.getElementById('cardBgFile');
let cardBgData = null;
cardBgFile.addEventListener('change', () => { const f = cardBgFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { cardBgData = rd.result; document.getElementById('cardPrev').style.backgroundImage = 'url(' + rd.result + ')'; }; rd.readAsDataURL(f); });
const bg = document.getElementById('cardBg'), tx = document.getElementById('cardText'), bar = document.getElementById('cardBar'), pv = document.getElementById('cardPrev');
function paint(){ pv.style.backgroundColor = bg.value; pv.style.color = tx.value; pv.querySelectorAll('.fill').forEach(f => f.style.background = bar.value); }
[bg, tx, bar].forEach(i => i.addEventListener('input', paint)); paint();
document.getElementById('saveCard').addEventListener('click', async () => {
  const body = { cardBg: bg.value, cardText: tx.value, cardBar: bar.value };
  if (cardBgData) body.cardBgUrl = cardBgData;
  const r = await fetch('/api/guilds/' + GID + '/design', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  alert((await r.json()).ok ? 'تم حفظ القالب ✅' : 'فشل الحفظ');
});
// إرسال
const msg = document.getElementById('msg'), msgPrev = document.getElementById('msgPrev');
msg.addEventListener('input', () => {
  const hasLine = /(^|\n)\s*خط\s*(\n|$)/.test(msg.value) || msg.value.includes('{خط}');
  msgPrev.textContent = msg.value.replace(/\{خط\}/g, '').replace(/(^|\n)[ \t]*خط[ \t]*(?=\n|$)/g, '');
  document.getElementById('msgDiv').style.display = hasLine ? 'block' : 'none';
});
document.getElementById('sendBtn').addEventListener('click', async () => {
  const out = document.getElementById('sendMsg');
  const r = await fetch('/api/guilds/' + GID + '/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel: document.getElementById('chId').value, message: msg.value }) });
  const d = await r.json(); out.textContent = d.ok ? '✅ تم الإرسال' : '❌ ' + (d.error || 'فشل');
});
</script></body></html>`;
}
module.exports = { page };
