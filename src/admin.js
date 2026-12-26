// لوحة تحكم السيرفر (صفحات متعددة) — أوامر + ترحيب + وداع + هوية + تصميم + إرسال، بهوية الموقع.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
:root{--paper:#faf6ee;--paper-2:#f4ecdc;--card:#fffdf8;--ink:#16232b;--ink-2:#4b5c66;--line:#e8dcc6;--accent:#0e6b5c;--accent-2:#0a5346;--gold:#b9852c;--gold-soft:#fbf1dd;--shadow:3px 3px 0 rgba(22,35,43,.92)}
*{box-sizing:border-box}body{margin:0;font-family:Cairo,system-ui,sans-serif;color:var(--ink);background:var(--paper);background-image:radial-gradient(circle at 1px 1px,#ded1b7 1px,transparent 0);background-size:22px 22px}
a{color:inherit;text-decoration:none}
.shell{display:grid;grid-template-columns:250px 1fr;min-height:100vh}
aside{background:var(--card);border-inline-end:2.5px solid var(--ink);padding:20px 16px;position:sticky;top:0;height:100vh;overflow:auto}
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
.dpreview{background:#313338;border:2.5px solid var(--ink);border-radius:14px;padding:14px;color:#dbdee1}
.dpreview .who{font-weight:800;color:#fff;font-size:15px}
.dpreview .body{white-space:pre-wrap;margin-top:6px;line-height:1.7}
.dpreview img.sep{max-width:100%;max-height:90px;display:block;margin-top:10px}
.idchip{font-family:ui-monospace,monospace;background:var(--paper-2);border:1.5px dashed var(--ink);border-radius:8px;padding:2px 8px;font-size:12px;direction:ltr;display:inline-block}
.side{display:grid;grid-template-columns:1fr 1fr;gap:16px}
@media(max-width:1000px){.side{grid-template-columns:1fr}}
@media(max-width:860px){.shell{grid-template-columns:1fr}aside{position:static;height:auto;border-inline-end:0;border-bottom:2.5px solid var(--ink)}main{padding:18px 14px 48px}}
`;

function page({ session, guild, design, commands, welcome = null, goodbye = null, channels = [], roles = [], members = [], active = 'overview' }) {
  const user = session.data.user || {};
  const wOn = !!(welcome && welcome.enabled !== false);
  const gOn = !!(goodbye && goodbye.enabled !== false);
  const NAV = [
    ['overview', '🏠 نظرة عامة'],
    ['systems', '🗂️ الأنظمة'],
    ['commands', '🧩 الأوامر'],
    ['welcome', '👋 الترحيب'],
    ['goodbye', '🚪 الوداع'],
    ['identity', '🪪 الهوية والمظهر'],
    ['roles', '🎭 الرتب'],
    ['design', '🎨 كارت البروفايل'],
    ['broadcast', '📢 البث'],
    ['send', '✉️ إرسال رسالة'],
  ];
  const chOptions = (sel) => channels.map((c) => `<option value="${esc(c.id)}" title="ID: ${esc(c.id)}" ${String(sel) === String(c.id) ? 'selected' : ''}>#${esc(c.name)}</option>`).join('');
  const dividerSrc = design.dividerUrl || '/assets/divider.png';

  const msgPage = (key, title, on, desc, placeholder, extra = '') => `
    <section id="tab-${key}" class="hide">
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <h2 style="margin:0">${title}</h2>
          <label class="row" style="gap:8px"><input type="checkbox" id="${key}On" style="width:auto" ${on ? 'checked' : ''}>
            <b>تشغيل</b> <span class="pill ${on ? 'on' : 'off'}" id="${key}State">${on ? 'مفعّلة' : 'معطّلة'}</span></label>
        </div>
        <p class="sub" style="margin:6px 0 16px">${desc}</p>
        <div class="row" style="margin-bottom:12px">
          <label style="font-weight:700">القناة</label>
          <select id="${key}Channel" style="min-width:320px">${chOptions((key === 'welcome' ? welcome : goodbye)?.channel)}</select>
          <span>ID القناة: <span class="idchip" id="${key}ChannelId">${esc((key === 'welcome' ? welcome : goodbye)?.channel || '—')}</span></span>
          <button class="btn sm" data-copy="${key}ChannelId">نسخ</button>
        </div>
        <label style="font-weight:700;display:block;margin-bottom:6px">نص الرسالة</label>
        <textarea id="${key}Msg" rows="5" style="width:100%" placeholder="${placeholder}">${esc((key === 'welcome' ? welcome : goodbye)?.message || '')}</textarea>
        <p class="sub" style="margin:8px 0 0">متغيرات: <span class="idchip">{user}</span> <span class="idchip">{server}</span> <span class="idchip">{count}</span> — وكلمة <b>خط</b> في سطر لوحدها بتحط صورة الفاصل.</p>
        <div class="row" style="margin-top:14px"><button class="btn go" data-save="${key}">حفظ وتطبيق فوراً</button><span class="sub" style="margin:0" id="${key}Out"></span></div>
      </div>
      ${extra}
      <div class="card">
        <h2 style="margin-top:0">معاينة حية</h2>
        <div class="dpreview">
          <div class="who">Xyron Bot <span style="background:#5865f2;border-radius:4px;padding:0 4px;font-size:11px;margin-inline-start:6px">BOT</span></div>
          <div class="body" id="${key}Prev"></div>
          <img class="sep" id="${key}Sep" src="${esc(dividerSrc)}" style="display:none">
        </div>
      </div>
    </section>`;

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(guild.name)} — Xyron</title>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<div class="shell">
  <aside>
    <div class="brand"><span style="width:34px;height:34px;border-radius:10px;background:#16232b;display:grid;place-items:center;color:#fbf3e4;font-weight:800">X</span> Xyron Bot</div>
    <div class="gname">${esc(guild.name)}<br><span class="idchip" id="guildId">${esc(guild.id)}</span></div>
    <nav class="nav">
      ${NAV.map(([k, label]) => `<a class="${active === k ? 'on' : ''}" data-tab="${k}">${label}</a>`).join('')}
      <a href="/dashboard">↩ رجوع للداشبورد</a>
    </nav>
  </aside>
  <main>
    <h1>${esc(guild.name)}</h1>
    <p class="sub">مرحباً ${esc(user.username || '')} — أي حفظ بيتطبق على البوت فوراً.</p>

    <section id="tab-overview">
      <div class="stats">
        <div class="stat"><b id="stTotal">${commands.length}</b><span>أمر متاح</span></div>
        <div class="stat"><b id="stOn">${commands.filter((c) => c.enabled).length}</b><span>أمر مفعّل</span></div>
        <div class="stat"><b>${guild.memberCount ?? '—'}</b><span>عضو في السيرفر</span></div>
        <div class="stat"><b>${channels.length}</b><span>قناة نصية</span></div>
      </div>
      <div class="card">
        <h2 style="margin-top:0">الحالة السريعة</h2>
        <div class="row" style="gap:14px">
          <span class="pill ${wOn ? 'on' : 'off'}">الترحيب: ${wOn ? 'مفعّل' : 'معطّل'}</span>
          <span class="pill ${gOn ? 'on' : 'off'}">الوداع: ${gOn ? 'مفعّل' : 'معطّل'}</span>
          <span class="pill on">الخط الفاصل: جاهز</span>
        </div>
        <p class="sub" style="margin:14px 0 0">ID السيرفر: <span class="idchip">${esc(guild.id)}</span> <button class="btn sm" data-copy="guildId">نسخ</button></p>
      </div>
    </section>

    <section id="tab-systems" class="hide">
      <div class="card">
        <h2 style="margin-top:0">خريطة الأنظمة</h2>
        <p class="sub" style="margin:0 0 14px">كل نظام: عدد أوامره وحالة صفحته في الداشبورد. اللي مكتوب «جاهزة» بيتحكم فيه من هنا، واللي «قيد التنفيذ» أوامره شغالة في الشات بس لسه من غير شاشة.</p>
        <div class="stats" id="sysGrid"></div>
      </div>
      <div class="card" style="padding:0;overflow:hidden">
        <table><thead><tr><th>النظام</th><th style="width:110px">الأوامر</th><th style="width:150px">صفحة الداشبورد</th><th style="width:120px">الأوامر</th></tr></thead>
        <tbody id="sysRows"></tbody></table>
      </div>
    </section>

    <section id="tab-commands" class="hide">
      <div class="card">
        <h2 style="margin-top:0">رسائل السيرفر</h2>
        <div class="row" style="gap:22px">
          <label class="row" style="gap:8px"><input type="checkbox" id="welcomeQuick" style="width:auto" ${wOn ? 'checked' : ''}> <b>رسالة الترحيب</b> <span class="pill ${wOn ? 'on' : 'off'}" id="welcomeQuickState">${wOn ? 'مفعّلة' : 'معطّلة'}</span></label>
          <label class="row" style="gap:8px"><input type="checkbox" id="goodbyeQuick" style="width:auto" ${gOn ? 'checked' : ''}> <b>رسالة الوداع</b> <span class="pill ${gOn ? 'on' : 'off'}" id="goodbyeQuickState">${gOn ? 'مفعّلة' : 'معطّلة'}</span></label>
        </div>
        <p class="sub" style="margin:10px 0 0">ضغطة واحدة تشغّل أو توقف، والحالة بتتحفظ في Neon وبتطبق فوراً.</p>
      </div>
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <input id="q" placeholder="ابحث باسم الأمر أو وصفه…" style="min-width:280px;flex:1">
          <select id="cat"><option value="">كل التصنيفات</option></select>
        </div>
      </div>
      <div class="card" style="padding:0;overflow:hidden">
        <table><thead><tr><th style="width:22%">الأمر</th><th style="width:20%">اكتبه كده</th><th>الوصف</th><th style="width:100px">مين ينفذه</th><th style="width:100px">الحالة</th><th style="width:100px">تعديل</th></tr></thead>
        <tbody id="rows"></tbody></table>
      </div>
    </section>

    ${msgPage('welcome', 'رسالة الترحيب', wOn, 'تتبعت في القناة المختارة أول ما عضو جديد يدخل السيرفر.', 'أهلاً بك {user} في {server}، أنت العضو رقم {count}\nخط\nنورت السيرفر ✨', `
    <div class="card">
      <h2 style="margin-top:0">صورة كارت الترحيب</h2>
      <p class="sub" style="margin:0 0 12px">ارفع صورة من جهازك، وظبّط مكانها ومقاسها، وهي اللي هتظهر في كارت الترحيب اللي البوت بيبعته.</p>
      <div class="row"><input type="file" id="wImgFile" accept="image/png,image/jpeg,image/webp">
        <button class="btn sm" id="wImgClear">إزالة الصورة</button>
        <span class="sub" style="margin:0" id="wImgOut"></span></div>
      <div class="row" style="margin-top:12px;gap:16px">
        <label>أفقي <input type="range" id="wImgX" min="-400" max="400" value="${esc(((welcome || {}).imageLayout || {}).x || 0)}" style="width:150px"></label>
        <label>رأسي <input type="range" id="wImgY" min="-200" max="200" value="${esc(((welcome || {}).imageLayout || {}).y || 0)}" style="width:150px"></label>
        <label>المقاس <input type="range" id="wImgS" min="20" max="300" value="${Math.round((((welcome || {}).imageLayout || {}).scale || 1) * 100)}" style="width:150px"></label>
        <button class="btn go" id="wImgSave">حفظ الصورة</button>
      </div>
      <p class="sub" style="margin:14px 0 6px">الكارت الحقيقي كما سيظهر في ديسكورد:</p>
      <img id="wCardPrev" src="/api/guilds/${esc(guild.id)}/welcome/card.png" style="width:100%;max-width:900px;border:2.5px solid var(--ink);border-radius:16px" alt="">
    </div>
`)}
    ${msgPage('goodbye', 'رسالة الوداع', gOn, 'تتبعت في القناة المختارة لما عضو يسيب السيرفر.', 'وداعاً {user} 👋\nخط')}

    <section id="tab-identity" class="hide">
      <div class="card">
        <h2 style="margin-top:0">صورة البوت (الأفاتار)</h2>
        <div class="row"><input type="file" id="avatarFile" accept="image/png,image/jpeg">
          <button class="btn go" id="saveAvatar">تغيير صورة البوت</button>
          <span class="sub" style="margin:0" id="avatarOut"></span></div>
        <p class="sub" style="margin:10px 0 0">⚠️ تنبيه: صورة البوت عامة — بتتغير في كل السيرفرات اللي فيها البوت، مش للسيرفر ده بس (حد أقصى 8MB، PNG/JPG).</p>
      </div>
      <div class="card">
        <h2 style="margin-top:0">الخط الفاصل — كلمة «خط»</h2>
        <div class="row"><input type="file" id="dividerFile" accept="image/png,image/jpeg,image/webp">
          <button class="btn go" id="saveDivider">حفظ الخط</button>
          <span class="sub" style="margin:0" id="dividerMsg"></span></div>
        <p class="sub" style="margin:14px 0 6px">المعاينة الحالية (الخط الثابت اللي البوت بيستخدمه):</p>
        <div class="dpreview" style="text-align:center"><img id="dividerPrev" src="${esc(dividerSrc)}" alt="" style="max-width:100%;max-height:110px"></div>
        <p class="sub" style="margin:10px 0 0">ID الخط: <span class="idchip" id="dividerId">${esc((design.dividerId || 'default'))}</span> <button class="btn sm" data-copy="dividerId">نسخ</button></p>
        <p class="sub" style="margin:6px 0 0">لما ترفع صورة جديدة، دي بتحل محل القديمة (البوت بيقرأ آخر واحدة مرفوعة).</p>
      </div>
      <div class="card">
        <h2 style="margin-top:0">بانر الرسائل وألوان الهوية</h2>
        <div class="row"><input type="file" id="bannerFile" accept="image/*">
          <label>الارتفاع <input id="bannerH" type="number" value="${esc(design.bannerHeight || 120)}" style="width:90px"></label>
          <button class="btn go" id="saveBanner">حفظ البانر</button></div>
        <p class="sub" style="margin:12px 0 6px">معاينة:</p>
        <img id="bannerPrev" class="banner-prev" src="${esc(design.bannerUrl || '')}" alt="">
      </div>
    </section>

    <section id="tab-roles" class="hide">
      <div class="card">
        <h2 style="margin-top:0">إعطاء / إزالة رتبة</h2>
        <div class="row">
          <select id="roleSel" style="min-width:260px">${roles.map((r) => `<option value="${esc(r.id)}" title="ID: ${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select>
          <select id="memSel" style="min-width:220px">${members.map((m) => `<option value="${esc(m.id)}" title="ID: ${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select>
          <button class="btn go" id="roleGive">إعطاء</button>
          <button class="btn" id="roleTake">إزالة</button>
          <span class="sub" style="margin:0" id="roleOut"></span>
        </div>
      </div>
      <div class="card">
        <h2 style="margin-top:0">إنشاء رتبة</h2>
        <div class="row"><input id="newRoleName" placeholder="اسم الرتبة" style="min-width:220px">
          <label>اللون <input type="color" id="newRoleColor" value="#0e6b5c"></label>
          <button class="btn go" id="roleCreate">إنشاء</button>
          <span class="sub" style="margin:0" id="roleCreateOut"></span></div>
      </div>
      <div class="card" style="padding:0;overflow:hidden">
        <table><thead><tr><th>الرتبة</th><th style="width:200px">ID</th><th style="width:120px">أعضاء</th><th style="width:90px">لون</th></tr></thead>
        <tbody>${roles.map((r) => `<tr><td><b>${esc(r.name)}</b></td><td><span class="idchip">${esc(r.id)}</span></td><td>${r.members ?? ''}</td><td><span style="display:inline-block;width:22px;height:22px;border-radius:6px;border:2px solid var(--ink);background:${esc(r.color || '#99aab5')}"></span></td></tr>`).join('')}</tbody></table>
      </div>
    </section>

    <section id="tab-design" class="hide">
      <div class="card">
        <h2 style="margin-top:0">قالب كارت البروفايل</h2>
        <div class="row">
          <label>الخلفية <input type="color" id="cardBg" value="${esc(design.cardBg || '#101418')}"></label>
          <label>خلفية صورة <input type="file" id="cardBgFile" accept="image/*"></label>
          <label>لون النص <input type="color" id="cardText" value="${esc(design.cardText || '#ffffff')}"></label>
          <label>لون البارات <input type="color" id="cardBar" value="${esc(design.cardBar || '#b9852c')}"></label>
          <button class="btn go" id="saveCard">حفظ القالب</button>
        </div>
        <h2 style="margin-top:22px">ترتيب العناصر والخط</h2>
        <div class="row" style="gap:16px">
          <label>الخط <select id="cardFont">
            <option value="cairo">Cairo</option><option value="kufi">Kufi</option><option value="sans">Sans</option><option value="naskh">Naskh</option><option value="serif">Serif</option>
          </select></label>
          <label>حجم الاسم <input id="lyNameSize" type="range" min="28" max="96" value="64" style="width:130px"></label>
          <label>أفقي الصورة <input id="lyAvX" type="range" min="0" max="1400" value="1210" style="width:130px"></label>
          <label>رأسي الصورة <input id="lyAvY" type="range" min="0" max="560" value="185" style="width:130px"></label>
          <label>أفقي الاسم <input id="lyNameX" type="range" min="0" max="1400" value="1055" style="width:130px"></label>
          <label>رأسي الاسم <input id="lyNameY" type="range" min="0" max="560" value="150" style="width:130px"></label>
          <label>شريط الرسائل <input id="lyBar1" type="range" min="0" max="560" value="345" style="width:130px"></label>
          <label>شريط الصوت <input id="lyBar2" type="range" min="0" max="560" value="465" style="width:130px"></label>
          <button class="btn go" id="saveLayout">حفظ الترتيب</button>
          <span class="sub" style="margin:0" id="lyOut"></span>
        </div>
        <p class="sub" style="margin:12px 0 6px">معاينة حقيقية (البوت بيرسمها بنفس الكود اللي بيبعت بيه الكارت):</p>
        <img id="cardReal" src="/api/guilds/${esc(guild.id)}/card/preview.png" style="width:100%;border:2.5px solid var(--ink);border-radius:16px" alt="">
        <p class="sub" style="margin:12px 0 6px">معاينة الألوان:</p>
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

    <section id="tab-broadcast" class="hide">
      <div class="card">
        <h2 style="margin-top:0">بث رسالة لعدة قنوات</h2>
        <div class="row" style="margin-bottom:10px">
          <button class="btn sm" id="pickAll">تحديد كل القنوات</button>
          <button class="btn sm" id="pickNone">إلغاء التحديد</button>
          <span class="sub" style="margin:0" id="pickCount">0 قناة محددة</span>
        </div>
        <div style="max-height:260px;overflow:auto;border:2px solid var(--ink);border-radius:14px;padding:10px;background:#fff">
          ${channels.map((c) => `<label class="row" style="gap:8px;padding:4px 0"><input type="checkbox" class="bch" value="${esc(c.id)}" style="width:auto"> #${esc(c.name)} <span class="idchip">${esc(c.id)}</span></label>`).join('')}
        </div>
        <textarea id="bmsg" rows="5" placeholder="نص الرسالة… ولو كتبت «خط» في سطر لوحده هينزل الفاصل" style="width:100%;margin-top:12px"></textarea>
        <div class="dpreview" style="margin-top:10px"><div class="body" id="bprev"></div><img class="sep" id="bdiv" src="${esc(dividerSrc)}" style="display:none"></div>
        <div class="row" style="margin-top:12px"><button class="btn go" id="bSend">بث الرسالة</button><span class="sub" style="margin:0" id="bOut"></span></div>
      </div>
    </section>

    <section id="tab-send" class="hide">
      <div class="card">
        <h2 style="margin-top:0">إرسال رسالة لقناة</h2>
        <div class="row"><select id="chSel" style="min-width:320px">${chOptions('')}</select>
          <button class="btn go" id="sendBtn">إرسال</button></div>
        <textarea id="msg" rows="6" placeholder="اكتب نص الرسالة… ولو كتبت «خط» في سطر لوحده هينزل الفاصل" style="width:100%;margin-top:12px"></textarea>
        <p class="sub" style="margin:10px 0 6px">معاينة حية:</p>
        <div class="dpreview"><div class="body" id="msgPrev"></div><img class="sep" id="msgDiv" src="${esc(dividerSrc)}" style="display:none"></div>
        <p id="sendMsg" class="sub" style="margin-top:10px"></p>
      </div>
    </section>
  </main>
</div>
<script>
const GID = '${esc(guild.id)}';
const GUILD = { name: ${JSON.stringify(guild.name)}, count: ${Number(guild.memberCount) || 0} };
const USERNAME = ${JSON.stringify(user.username || 'عضو')};
const DIVIDER = ${JSON.stringify(dividerSrc)};
let CMDS = ${JSON.stringify(commands)};

// خريطة الأنظمة
const SYSTEMS = [
  { key: 'الأوامر', label: 'الأوامر والاختصارات', page: 'جاهزة' },
  { key: 'ترحيب', label: 'الترحيب والوداع', page: 'جاهزة' },
  { key: 'إدارة', label: 'الإدارة والرتب', page: 'جاهزة' },
  { key: 'تكت', label: 'التكت', page: 'قيد التنفيذ' },
  { key: 'جيف أواي', label: 'الجيف أواي', page: 'قيد التنفيذ' },
  { key: 'اقتصاد وXP', label: 'الاقتصاد والمستويات', page: 'قيد التنفيذ' },
  { key: 'ألعاب', label: 'الألعاب', page: 'قيد التنفيذ' },
  { key: 'عام', label: 'الأنظمة العامة (لوق/حماية/ضريبة/اقتراحات/تقديمات)', page: 'قيد التنفيذ' },
];
(function drawSystems(){
  const grid = document.getElementById('sysGrid'), rows = document.getElementById('sysRows');
  if (!grid || !rows) return;
  const counts = {};
  CMDS.forEach(c => { counts[c.category || 'عام'] = (counts[c.category || 'عام'] || 0) + 1; });
  grid.innerHTML = SYSTEMS.map(s => '<div class="stat"><b>' + (counts[s.key] || 0) + '</b><span>' + s.label + '</span></div>').join('');
  rows.innerHTML = SYSTEMS.map(s => '<tr><td><b>' + s.label + '</b></td><td>' + (counts[s.key] || 0) + '</td>' +
    '<td><span class="pill ' + (s.page === 'جاهزة' ? 'on' : '') + '">' + s.page + '</span></td>' +
    '<td><button class="btn sm" data-cat="' + s.key + '">اعرض</button></td></tr>').join('');
  rows.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    document.querySelector('[data-tab="commands"]').click();
    const c = document.getElementById('cat'); c.value = b.dataset.cat; draw();
  });
})();
// تنقل
document.querySelectorAll('[data-tab]').forEach(a => a.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(x => x.classList.remove('on')); a.classList.add('on');
  ${JSON.stringify(NAV.map((n) => n[0]))}.forEach(t => { const el = document.getElementById('tab-' + t); if (el) el.classList.toggle('hide', t !== a.dataset.tab); });
}));
// نسخ
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  const el = document.getElementById(b.dataset.copy); if (!el) return;
  const t = el.textContent.trim();
  try { await navigator.clipboard.writeText(t); b.textContent = 'تم النسخ'; setTimeout(() => { b.textContent = 'نسخ'; }, 1500); } catch { b.textContent = 'حدد وانسخ يدوي'; }
});

// الأوامر
const rows = document.getElementById('rows'), q = document.getElementById('q'), cat = document.getElementById('cat');
[...new Set(CMDS.map(c => c.category))].filter(Boolean).forEach(c => { const o = document.createElement('option'); o.value = c; o.textContent = c; cat.appendChild(o); });
function draw(){
  const term = (q.value || '').trim().toLowerCase(), c = cat.value;
  const list = CMDS.filter(x => (!term || (x.name + ' ' + (x.description || '')).toLowerCase().includes(term)) && (!c || x.category === c));
  rows.innerHTML = list.map(x => {
    const word = x.word ? ('<b>' + x.word + '</b>') : ('<span class="idchip">/' + x.name + '</span>');
    const ex = x.word ? ('<span class="sub" style="margin:0">مثال: ' + x.word + ' @عضو' + (x.perm ? ' السبب' : '') + '</span>') : '';
    return '<tr><td><b>' + x.name + '</b></td><td>' + word + '<br>' + ex + '</td>' +
      '<td class="sub" style="margin:0">' + (x.description || '—') + '</td>' +
      '<td><span class="pill">' + (x.permLabel || 'الكل') + '</span></td>' +
      '<td><span class="pill ' + (x.enabled ? 'on' : 'off') + '">' + (x.enabled ? 'مفعّل' : 'معطّل') + '</span></td>' +
      '<td><button class="btn sm" data-t="' + x.name + '">' + (x.enabled ? 'إيقاف' : 'تشغيل') + '</button></td></tr>';
  }).join('');
}
rows.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-t]'); if (!b) return;
  const name = b.dataset.t, cur = CMDS.find(x => x.name === name);
  const r = await fetch('/api/guilds/' + GID + '/builtin/' + encodeURIComponent(name), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: !cur.enabled }) });
  const d = await r.json(); if (d.commands) { CMDS = d.commands; draw(); }
});
q.addEventListener('input', draw); cat.addEventListener('change', draw); draw();

// صورة كارت الترحيب
const wImgFile = document.getElementById('wImgFile');
let wImgData = null;
function refreshWCard(){ document.getElementById('wCardPrev').src = '/api/guilds/' + GID + '/welcome/card.png?v=' + Date.now(); }
if (wImgFile) {
  wImgFile.addEventListener('change', () => { const f = wImgFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { wImgData = rd.result; }; rd.readAsDataURL(f); });
  document.getElementById('wImgClear').addEventListener('click', async () => {
    const out = document.getElementById('wImgOut');
    const r = await fetch('/api/guilds/' + GID + '/welcome', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ welcome: { imageData: '' } }) });
    const d = await r.json(); out.textContent = d.ok ? 'تم إزالة الصورة ✅' : ('فشل: ' + (d.error || '')); refreshWCard();
  });
  document.getElementById('wImgSave').addEventListener('click', async () => {
    const out = document.getElementById('wImgOut');
    const body = { welcome: { imageLayout: { x: +document.getElementById('wImgX').value, y: +document.getElementById('wImgY').value, scale: (+document.getElementById('wImgS').value) / 100 } } };
    if (wImgData) body.welcome.imageData = wImgData;
    out.textContent = 'جاري الحفظ…';
    const r = await fetch('/api/guilds/' + GID + '/welcome', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json();
    out.textContent = d.ok ? 'تم حفظ الصورة والترتيب ✅' : ('فشل: ' + (d.error || ''));
    refreshWCard();
  });
  ['wImgX','wImgY','wImgS'].forEach(id => document.getElementById(id).addEventListener('change', refreshWCard));
}
// رسائل الترحيب/الوداع
async function toggleMsg(kind, on, pillId) {
  const body = {}; body[kind] = { enabled: on };
  const r = await fetch('/api/guilds/' + GID + '/' + kind, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  const pill = document.getElementById(pillId); if (!pill) return;
  const ok = !!(d.ok && d[kind] && d[kind].enabled === on);
  pill.textContent = ok ? (on ? 'مفعّلة' : 'معطّلة') : 'فشل الحفظ';
  pill.className = 'pill ' + (ok && on ? 'on' : 'off');
}
['welcome','goodbye'].forEach(kind => {
  const quick = document.getElementById(kind + 'Quick'), on = document.getElementById(kind + 'On');
  if (quick) quick.addEventListener('change', e => toggleMsg(kind, e.target.checked, kind + 'QuickState'));
  if (on) on.addEventListener('change', e => toggleMsg(kind, e.target.checked, kind + 'State'));
  const sel = document.getElementById(kind + 'Channel');
  if (sel) { sel.addEventListener('change', () => { document.getElementById(kind + 'ChannelId').textContent = sel.value; });
    if (sel.value && document.getElementById(kind + 'ChannelId').textContent.trim() === '—') document.getElementById(kind + 'ChannelId').textContent = sel.value; }
  const ta = document.getElementById(kind + 'Msg');
  const prev = document.getElementById(kind + 'Prev'), sep = document.getElementById(kind + 'Sep');
  function paintMsg(){
    const raw = ta.value || '';
    const hasLine = raw.split('\\n').some(l => l.trim() === 'خط') || raw.includes('{خط}');
    const clean = raw.split('{خط}').join('').split('\\n').filter(l => l.trim() !== 'خط').join('\\n');
    prev.textContent = clean.split('{user}').join('@' + USERNAME).split('{server}').join(GUILD.name).split('{count}').join(String(GUILD.count));
    sep.style.display = hasLine ? 'block' : 'none';
  }
  if (ta) { ta.addEventListener('input', paintMsg); paintMsg(); }
  const save = document.querySelector('[data-save="' + kind + '"]');
  if (save) save.addEventListener('click', async () => {
    const out = document.getElementById(kind + 'Out');
    const body = {}; body[kind] = { enabled: document.getElementById(kind + 'On').checked, channel: sel.value, message: ta.value };
    const r = await fetch('/api/guilds/' + GID + '/' + kind, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json();
    out.textContent = d.ok ? 'تم الحفظ وطُبّق على البوت ✅' : 'فشل: ' + (d.error || '');
    const pill = document.getElementById(kind + 'State'); if (d.ok) { pill.textContent = body[kind].enabled ? 'مفعّلة' : 'معطّلة'; pill.className = 'pill ' + (body[kind].enabled ? 'on' : 'off'); }
  });
});

// الهوية: أفاتار البوت
const avatarFile = document.getElementById('avatarFile');
avatarFile.addEventListener('change', () => { const f = avatarFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { avatarFile.dataset.b64 = rd.result; }; rd.readAsDataURL(f); });
document.getElementById('saveAvatar').addEventListener('click', async () => {
  const out = document.getElementById('avatarOut');
  if (!avatarFile.dataset.b64) { out.textContent = 'اختر صورة الأول'; return; }
  out.textContent = 'جاري الرفع…';
  const r = await fetch('/api/guilds/' + GID + '/identity/botavatar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl: avatarFile.dataset.b64 }) });
  const d = await r.json();
  out.textContent = d.ok ? 'تم تغيير صورة البوت ✅' : 'فشل: ' + (d.error || '');
});
// الخط الفاصل
const dividerFile = document.getElementById('dividerFile'), dividerPrev = document.getElementById('dividerPrev');
dividerFile.addEventListener('change', () => { const f = dividerFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { dividerPrev.src = rd.result; dividerPrev.dataset.b64 = rd.result; }; rd.readAsDataURL(f); });
document.getElementById('saveDivider').addEventListener('click', async () => {
  const out = document.getElementById('dividerMsg');
  if (!dividerPrev.dataset.b64) { out.textContent = 'اختر صورة الأول'; return; }
  const r = await fetch('/api/guilds/' + GID + '/lines/divider', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl: dividerPrev.dataset.b64 }) });
  const d = await r.json();
  out.textContent = d.ok ? 'تم الحفظ — الرسائل الجديدة هتستخدم الخط ده فوراً ✅' : 'فشل: ' + (d.error || '');
  if (d.ok && d.id) { const chip = document.getElementById('dividerId'); if (chip) chip.textContent = d.id; }
});
// البانر
const bannerFile = document.getElementById('bannerFile'), bannerPrev = document.getElementById('bannerPrev');
bannerFile.addEventListener('change', () => { const f = bannerFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { bannerPrev.src = rd.result; bannerPrev.dataset.b64 = rd.result; }; rd.readAsDataURL(f); });
document.getElementById('saveBanner').addEventListener('click', async () => {
  const body = { bannerUrl: bannerPrev.dataset.b64 || bannerPrev.src, bannerHeight: +document.getElementById('bannerH').value };
  const r = await fetch('/api/guilds/' + GID + '/design', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  alert((await r.json()).ok ? 'تم الحفظ ✅' : 'فشل الحفظ');
});
// كارت البروفايل
const cardBgFile = document.getElementById('cardBgFile');
let cardBgData = null;
cardBgFile.addEventListener('change', () => { const f = cardBgFile.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { cardBgData = rd.result; document.getElementById('cardPrev').style.backgroundImage = 'url(' + rd.result + ')'; }; rd.readAsDataURL(f); });
const bg = document.getElementById('cardBg'), tx = document.getElementById('cardText'), bar = document.getElementById('cardBar'), pv = document.getElementById('cardPrev');
function paint(){ pv.style.backgroundColor = bg.value; pv.style.color = tx.value; pv.querySelectorAll('.fill').forEach(f => f.style.background = bar.value); }
[bg, tx, bar].forEach(i => i.addEventListener('input', paint)); paint();
// الرتب
const roleSel = document.getElementById('roleSel'), memSel = document.getElementById('memSel');
async function roleAction(action) {
  const out = document.getElementById('roleOut');
  out.textContent = 'جاري التنفيذ…';
  const r = await fetch('/api/guilds/' + GID + '/roles2/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roleId: roleSel.value, userId: memSel.value, action }) });
  const d = await r.json();
  out.textContent = d.ok ? ('تم ' + (action === 'remove' ? 'إزالة' : 'إعطاء') + ' ' + d.role + ' لـ ' + d.member + ' ✅') : ('فشل: ' + (d.error || ''));
}
document.getElementById('roleGive').addEventListener('click', () => roleAction('add'));
document.getElementById('roleTake').addEventListener('click', () => roleAction('remove'));
document.getElementById('roleCreate').addEventListener('click', async () => {
  const out = document.getElementById('roleCreateOut');
  const r = await fetch('/api/guilds/' + GID + '/roles2/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: document.getElementById('newRoleName').value, color: document.getElementById('newRoleColor').value }) });
  const d = await r.json();
  out.textContent = d.ok ? ('تم إنشاء ' + d.role.name + ' ✅') : ('فشل: ' + (d.error || ''));
});
// ترتيب الكارت
const LY = ${JSON.stringify(design.cardLayout || {})};
const lyIds = ['lyAvX', 'lyAvY', 'lyNameX', 'lyNameY', 'lyBar1', 'lyBar2', 'lyNameSize'];
const lyMap = { lyAvX: 'avatarX', lyAvY: 'avatarY', lyNameX: 'nameX', lyNameY: 'nameY', lyBar1: 'bar1Y', lyBar2: 'bar2Y', lyNameSize: 'nameSize' };
lyIds.forEach(id => { const el = document.getElementById(id); const k = lyMap[id]; if (el && LY[k] !== undefined) el.value = LY[k]; });
const cardFont = document.getElementById('cardFont'); if (LY.font) cardFont.value = LY.font;
function refreshCard(){
  const t = Date.now();
  document.getElementById('cardReal').src = '/api/guilds/' + GID + '/card/preview.png?v=' + t;
}
lyIds.concat(['cardFont']).forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('change', refreshCard); });
document.getElementById('saveLayout').addEventListener('click', async () => {
  const layout = {}; lyIds.forEach(id => { layout[lyMap[id]] = +document.getElementById(id).value; }); layout.font = cardFont.value;
  const out = document.getElementById('lyOut');
  const r = await fetch('/api/guilds/' + GID + '/design', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cardLayout: layout }) });
  const d = await r.json();
  out.textContent = d.ok ? 'تم حفظ الترتيب ✅' : 'فشل: ' + (d.error || '');
  refreshCard();
});
document.getElementById('saveCard').addEventListener('click', async () => {
  const body = { cardBg: bg.value, cardText: tx.value, cardBar: bar.value };
  if (cardBgData) body.cardBgUrl = cardBgData;
  const r = await fetch('/api/guilds/' + GID + '/design', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  alert((await r.json()).ok ? 'تم حفظ القالب ✅' : 'فشل الحفظ');
});
// البث
const bchs = [...document.querySelectorAll('.bch')];
const pickCount = document.getElementById('pickCount');
function countPick(){ pickCount.textContent = bchs.filter(b => b.checked).length + ' قناة محددة'; }
bchs.forEach(b => b.addEventListener('change', countPick));
document.getElementById('pickAll').addEventListener('click', () => { bchs.forEach(b => b.checked = true); countPick(); });
document.getElementById('pickNone').addEventListener('click', () => { bchs.forEach(b => b.checked = false); countPick(); });
const bmsg = document.getElementById('bmsg');
bmsg.addEventListener('input', () => {
  const raw = bmsg.value || '';
  const hasLine = raw.split('\\n').some(l => l.trim() === 'خط') || raw.includes('{خط}');
  document.getElementById('bprev').textContent = raw.split('{خط}').join('').split('\\n').filter(l => l.trim() !== 'خط').join('\\n');
  document.getElementById('bdiv').style.display = hasLine ? 'block' : 'none';
});
document.getElementById('bSend').addEventListener('click', async () => {
  const out = document.getElementById('bOut');
  const chans = bchs.filter(b => b.checked).map(b => b.value);
  if (!chans.length) { out.textContent = 'اختار قناة واحدة على الأقل'; return; }
  if (!confirm('هتبعت الرسالة لـ ' + chans.length + ' قناة. تأكد؟')) return;
  out.textContent = 'جاري البث…';
  const r = await fetch('/api/guilds/' + GID + '/broadcast', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channels: chans, message: bmsg.value }) });
  const d = await r.json();
  out.textContent = d.ok ? ('تم الإرسال لـ ' + d.sent + ' من ' + d.total + ' قناة' + (d.failed && d.failed.length ? ' — فشل ' + d.failed.length : '')) : ('فشل: ' + (d.error || ''));
});
// إرسال
const msg = document.getElementById('msg'), msgPrev = document.getElementById('msgPrev');
msg.addEventListener('input', () => {
  const raw = msg.value || '';
  const hasLine = raw.split('\\n').some(l => l.trim() === 'خط') || raw.includes('{خط}');
  msgPrev.textContent = raw.split('{خط}').join('').split('\\n').filter(l => l.trim() !== 'خط').join('\\n');
  document.getElementById('msgDiv').style.display = hasLine ? 'block' : 'none';
});
document.getElementById('sendBtn').addEventListener('click', async () => {
  const out = document.getElementById('sendMsg');
  const r = await fetch('/api/guilds/' + GID + '/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel: document.getElementById('chSel').value, message: msg.value }) });
  const d = await r.json(); out.textContent = d.ok ? '✅ تم الإرسال' + (d.divider ? ' مع الخط الفاصل' : '') : '❌ ' + (d.error || 'فشل');
});
</script></body></html>`;
}
module.exports = { page };
