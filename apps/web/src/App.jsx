import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const api = async (path, opts = {}) => {
  const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `خطأ ${r.status}`);
  return d;
};
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) });
const put = (path, body) => api(path, { method: 'PUT', body: JSON.stringify(body || {}) });
const patch = (path, body) => api(path, { method: 'PATCH', body: JSON.stringify(body || {}) });
const del = (path) => api(path, { method: 'DELETE' });

function Logo({ size = 44 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="Xyron Bot" role="img">
      <rect x="2" y="2" width="60" height="60" rx="15" fill="#8E2B2B" stroke="#1F1A17" strokeWidth="2.4" />
      <rect x="7" y="7" width="50" height="50" rx="11" fill="none" stroke="#FFFDF7" strokeOpacity="0.35" strokeWidth="1.3" />
      <g stroke="#FFFDF7" strokeWidth="2.2" strokeLinecap="round">
        <line x1="19.5" y1="13.6" x2="19.5" y2="18.4" />
        <line x1="44.5" y1="13.6" x2="44.5" y2="18.4" />
      </g>
      <circle cx="19.5" cy="11" r="2.45" fill="#E9C46A" stroke="#FFFDF7" strokeWidth="0.9" />
      <circle cx="44.5" cy="11" r="2.45" fill="#E9C46A" stroke="#FFFDF7" strokeWidth="0.9" />
      <g fill="none" stroke="#FFFDF7" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="21.5,21.5 33,33 21.5,44.5" />
        <polyline points="42.5,21.5 31,33 42.5,44.5" />
      </g>
      <path d="M32 29.9 L35.1 33 L32 36.1 L28.9 33 Z" fill="#E9C46A" stroke="#1F1A17" strokeWidth="0.7" />
    </svg>
  );
}
const Check = ({ label, checked, onChange }) => (
  <label className="check"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
);
const Field = ({ label, children }) => (<div><label>{label}</label>{children}</div>);
function ChannelSelect({ meta, value, onChange, types = [0, 5] }) {
  const chans = (meta?.channels || []).filter((c) => types.includes(c.type));
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">— بدون / أي روم —</option>
      {chans.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
      {value && !chans.some((c) => c.id === value) && <option value={value}>{value}</option>}
    </select>
  );
}
function RoleSelect({ meta, value, onChange }) {
  const roles = (meta?.roles || []).filter((r) => r.name !== '@everyone');
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">— بدون رتبة —</option>
      {roles.map((r) => <option key={r.id} value={r.id}>@{r.name}</option>)}
      {value && !roles.some((r) => r.id === value) && <option value={value}>{value}</option>}
    </select>
  );
}

const SCREENS = [
  ['overview', '🏠', 'نظرة عامة'],
  ['commands', '⌨️', 'الأوامر'],
  ['custom', '🧩', 'الأوامر المخصصة'],
  ['aliases', '🔀', 'الاختصارات'],
  ['roles', '🎖️', 'الرتب والصلاحيات'],
  ['welcome', '👋', 'الترحيب والوداع'],
  ['giveaways', '🎁', 'الجيف أواي'],
  ['analytics', '📈', 'التحليلات'],
  ['audit', '🧾', 'سجل التغييرات'],
  ['settings', '⚙️', 'الإعدادات'],
];

export default function App() {
  const [me, setMe] = useState(undefined); // undefined=loading, null=guest
  const [offline, setOffline] = useState(false); // true = مفيش سيرفر بوت خلف الموقع
  const [guilds, setGuilds] = useState([]);
  const [guildId, setGuildId] = useState(() => new URLSearchParams(location.search).get('guild'));
  const [screen, setScreen] = useState(() => (location.hash || '#overview').slice(1));
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const show = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4200);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const d = await api('/api/me');
        // لو الرد مش جاي من سيرفر البوت (مثلاً استضافة ستاتيك) نعتبرها نسخة بدون سيرفر
        if (!d || typeof d !== 'object' || !('user' in d)) throw new Error('offline');
        setMe(d.user);
        const g = await api('/api/guilds');
        setGuilds(g.guilds || []);
      } catch { setMe(null); setOffline(true); }
    })();
  }, []);
  useEffect(() => { location.hash = screen; }, [screen]);

  if (me === undefined) return <Center><Logo size={64} /><p className="muted">جارٍ التحقق من الجلسة...</p></Center>;
  if (!me) return <Landing toast={toast} offline={offline} />;
  const guild = guilds.find((g) => g.id === guildId && g.botPresent);
  if (!guild) return <Servers me={me} guilds={guilds} onPick={(id) => { setGuildId(id); setScreen('overview'); }} toast={toast} />;
  return (
    <GuildPanel
      key={guild.id} me={me} guild={guild} guilds={guilds} screen={screen} setScreen={setScreen}
      onBack={() => setGuildId(null)} show={show} toast={toast}
    />
  );
}
const Center = ({ children }) => (
  <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20 }}>
    <div style={{ textAlign: 'center', display: 'grid', gap: 14, justifyItems: 'center' }}>{children}</div>
  </div>
);
const Toast = ({ toast }) => (toast ? <div className="toast" role="status">{toast}</div> : null);

function Landing({ toast, offline }) {
  const features = [
    ['⌨️', 'أوامرك، على طريقتك', 'فعّل وعطّل كل أمر، واصنع أوامر مخصصة واختصارات من واجهة واحدة.'],
    ['🎖️', 'رتب وصلاحيات', 'اربط الأوامر برتب سيرفرك وحدد مين يقدر يستخدم إيه.'],
    ['👋', 'ترحيب ووداع', 'رسائل وبطاقات ترحيب بصورة وخلفية تختارها، تشغيل وإيقاف بضغطة.'],
    ['🎁', 'جيف أواي احترافي', 'سحوبات بفائزين متعددين وعد تنازلي وإعادة سحب وسجل فائزين.'],
    ['⭐', 'مستويات وXP', 'XP رسائل وصوت وألعاب، بطاقة هوية، وأمر خط بخط رفيع أنيق.'],
    ['🧾', 'مزامنة وسجل وتراجع', 'كل تغيير مسجل بمين عمله، وتقدر تتراجع عنه، والمزامنة آمنة.'],
  ];
  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', padding: '26px 18px 60px' }}>
      <nav style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Logo /><b style={{ fontSize: 24 }}>Xyron Bot</b></div>
        <div style={{ display: 'flex', gap: 10 }}>
          <a className="btn alt sm" href="#features">المميزات</a>
          {offline
            ? <span className="btn alt sm locked" aria-disabled="true">🔒 الدخول مقفول مؤقتاً</span>
            : <a className="btn discord sm" href="/login">تسجيل الدخول عبر Discord</a>}
        </div>
      </nav>
      <header style={{ textAlign: 'center', padding: '70px 0 36px' }}>
        <span className="pill warn">لوحة إدارة البوت</span>
        <h1 style={{ fontSize: 'clamp(34px,6vw,64px)', margin: '18px 0 12px', lineHeight: 1.45 }}>أوامرك، على طريقتك.</h1>
        <p className="muted" style={{ fontSize: 18, maxWidth: 720, margin: '0 auto 28px' }}>
          واجهة واحدة لضبط أوامر بوتك واختصاراته ورتبه، مع مزامنة آمنة إلى سيرفر Discord.
        </p>
        {offline ? (
          <div className="locked-card" style={{ maxWidth: 580, margin: '0 auto', textAlign: 'right' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              <span style={{ fontSize: 26, lineHeight: 1 }}>🔒</span>
              <b style={{ fontSize: 20 }}>الدخول مقفول مؤقتاً</b>
            </div>
            <p className="muted" style={{ margin: '0 0 16px' }}>الموقع شغّال وجاهز، ولوحة التحكم بتفتح أول ما البوت يشتغل على السيرفر. مش محتاج تعمل أي حاجة: أول ما البوت يشتغل، زرار الدخول بيتفعّل لوحده.</p>
            <span className="btn locked" aria-disabled="true" style={{ width: '100%' }}>الدخول هيتفعّل أول ما البوت يشتغل</span>
            <p className="muted" style={{ fontSize: 14, margin: '12px 0 0' }}>الدخول بيكون بحساب ديسكورد، من غير كلمة مرور ولا بريد.</p>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              <a className="btn discord" href="/login">🛡️ تسجيل الدخول عبر Discord ←</a>
              <a className="btn alt" href="/invite">➕ إضافة البوت إلى سيرفرك</a>
            </div>
            <p className="muted" style={{ fontSize: 13, marginTop: 16 }}>🔒 سجّل الدخول بحساب Discord؛ صلاحيات السيرفرات تُحدّد تلقائيًا. لا كلمة مرور ولا بريد.</p>
          </>
        )}
      </header>
      <section id="features" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(250px,1fr))', gap: 18 }}>
        {features.map(([icon, t, d]) => (
          <div className="card" key={t}><div style={{ fontSize: 30 }}>{icon}</div><h3 style={{ margin: '8px 0' }}>{t}</h3><p className="muted" style={{ margin: 0 }}>{d}</p></div>
        ))}
      </section>
      <footer className="muted" style={{ textAlign: 'center', marginTop: 44 }}>Xyron Bot • لوحة تحكم عربية لبوت Discord</footer>
      <Toast toast={toast} />
    </div>
  );
}

function Servers({ me, guilds, onPick, toast }) {
  const [q, setQ] = useState('');
  const list = guilds.filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', padding: '26px 18px 60px' }}>
      <nav style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Logo /><b style={{ fontSize: 22 }}>Xyron Bot</b></div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <span className="pill">مرحباً {me.username}</span>
          <a className="btn alt sm" href="/logout">تسجيل الخروج</a>
        </div>
      </nav>
      <h1 style={{ marginBottom: 6 }}>اختر سيرفرًا</h1>
      <p className="muted">دي السيرفرات اللي عندك فيها صلاحية Manage Server أو Administrator.</p>
      <input placeholder="🔎 ابحث باسم السيرفر..." value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 420 }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 18, marginTop: 10 }}>
        {list.map((g) => (
          <div className="card" key={g.id}>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              {g.icon
                ? <img src={g.icon} alt="" width="56" height="56" style={{ borderRadius: 16, border: '2px solid #1F1A17' }} />
                : <div style={{ width: 56, height: 56, borderRadius: 16, border: '2px solid #1F1A17', background: '#E9C46A', display: 'grid', placeItems: 'center', fontWeight: 900, fontSize: 22 }}>{g.name.slice(0, 1)}</div>}
              <div><h3 style={{ margin: '0 0 6px' }}>{g.name}</h3>
                <span className={`pill ${g.botPresent ? 'ok' : 'warn'}`}>{g.botPresent ? 'البوت موجود' : 'البوت غير موجود'}</span></div>
            </div>
            <p className="muted">{g.owner ? 'أنت مالك السيرفر' : 'لديك صلاحية إدارة'}</p>
            {g.botPresent
              ? <button className="btn sm" onClick={() => onPick(g.id)}>فتح اللوحة ←</button>
              : <a className="btn alt sm" href={g.inviteUrl}>➕ إضافة البوت</a>}
          </div>
        ))}
        {!list.length && <div className="card">لا توجد سيرفرات مطابقة. تأكد أن حسابك عنده صلاحية إدارة في سيرفر، أو أضف البوت أولاً.</div>}
      </div>
      <Toast toast={toast} />
    </div>
  );
}

function GuildPanel({ me, guild, guilds, screen, setScreen, onBack, show, toast }) {
  const gid = guild.id;
  const [meta, setMeta] = useState(null);
  const [s, setS] = useState(null); // settings
  const [builtin, setBuiltin] = useState([]);
  const [features, setFeatures] = useState([]);
  const [audit, setAudit] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [days, setDays] = useState(30);
  const [backups, setBackups] = useState([]);
  const [busy, setBusy] = useState(false);
  const [sim, setSim] = useState(null);

  const loadAll = useCallback(async () => {
    const [m, st, b, f, a] = await Promise.all([
      api(`/api/guilds/${gid}/meta`), api(`/api/guilds/${gid}/settings`),
      api(`/api/guilds/${gid}/builtin`), api(`/api/guilds/${gid}/features`),
      api(`/api/guilds/${gid}/audit`),
    ]);
    setMeta(m); setS(st); setBuiltin(b.commands); setFeatures(f.features); setAudit(a.audit);
  }, [gid]);
  useEffect(() => { loadAll().catch((e) => show('❌ ' + e.message)); }, [loadAll, show]);
  useEffect(() => {
    if (screen === 'analytics') api(`/api/guilds/${gid}/analytics?days=${days}`).then(setAnalytics).catch((e) => show(e.message));
    if (screen === 'settings') api(`/api/guilds/${gid}/backups`).then((d) => setBackups(d.backups)).catch(() => setBackups([]));
  }, [screen, days, gid, show]);

  const upd = (section, key, value) => setS((prev) => ({ ...prev, [section]: { ...(prev[section] || {}), [key]: value } }));
  const save = async (sections) => {
    setBusy(true);
    try {
      const body = {};
      for (const k of sections) body[k] = s[k];
      const d = await put(`/api/guilds/${gid}/settings`, body);
      setS(d); show('✅ تم الحفظ وسيُطبق فورًا.');
      loadAll().catch(() => {});
    } catch (e) { show('❌ ' + e.message); } finally { setBusy(false); }
  };
  const simulate = async (sections) => {
    try {
      const body = {}; for (const k of sections) body[k] = s[k];
      setSim(await post(`/api/guilds/${gid}/simulate`, body));
    } catch (e) { show('❌ ' + e.message); }
  };
  const sync = async () => {
    setBusy(true);
    try { const d = await post(`/api/guilds/${gid}/sync`); show(`✅ تمت المزامنة: ${d.syncRun.commandsPushed} أمر سلاش.`); loadAll().catch(() => {}); }
    catch (e) { show('❌ المزامنة: ' + e.message); } finally { setBusy(false); }
  };

  if (!s || !meta) return <Center><Logo size={56} /><p className="muted">جارٍ تحميل إعدادات {guild.name}...</p></Center>;
  const ctx = { gid, guild, guilds, meta, s, setS, upd, save, simulate, show, busy, builtin, setBuiltin, features, audit, analytics, days, setDays, backups, setBackups, loadAll, sync, sim };
  const title = (SCREENS.find(([k]) => k === screen) || SCREENS[0])[2];

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(210px,260px) 1fr', minHeight: '100vh' }} className="layout">
      <aside style={{ borderInlineEnd: '2px solid #1F1A17', background: '#FFFDF7', padding: 18, position: 'sticky', top: 0, height: '100vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 }}><Logo size={40} /><b>Xyron Bot</b></div>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>{guild.name}</p>
        <nav style={{ display: 'grid', gap: 6 }}>
          {SCREENS.map(([k, icon, label]) => (
            <button key={k} className={`navlink ${screen === k ? 'active' : ''}`} onClick={() => setScreen(k)}>{icon} {label}</button>
          ))}
        </nav>
        <hr className="sep" />
        <button className="btn alt sm" style={{ width: '100%', marginBottom: 8 }} onClick={onBack}>⇄ تغيير السيرفر</button>
        <a className="btn alt sm" style={{ width: '100%' }} href="/logout">تسجيل الخروج ({me.username})</a>
      </aside>
      <main style={{ padding: '26px 22px 70px', maxWidth: 1080, width: '100%', margin: '0 auto' }}>
        <h1 style={{ marginTop: 0 }}>{title}</h1>
        {screen === 'overview' && <Overview {...ctx} setScreen={setScreen} />}
        {screen === 'commands' && <Commands {...ctx} />}
        {screen === 'custom' && <Custom {...ctx} />}
        {screen === 'aliases' && <Aliases {...ctx} />}
        {screen === 'roles' && <Roles {...ctx} />}
        {screen === 'welcome' && <Welcome {...ctx} />}
        {screen === 'giveaways' && <Giveaways {...ctx} />}
        {screen === 'analytics' && <Analytics {...ctx} />}
        {screen === 'audit' && <Audit {...ctx} />}
        {screen === 'settings' && <Settings {...ctx} />}
        {sim && screen !== 'settings' && <SimBox sim={sim} />}
      </main>
      <Toast toast={toast} />
      <style>{`@media (max-width: 820px){ .layout{grid-template-columns:1fr !important} .layout aside{position:static !important;height:auto !important} }`}</style>
    </div>
  );
}

const Grid = ({ children, min = 260 }) => (
  <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit,minmax(${min}px,1fr))`, gap: 18 }}>{children}</div>
);
function SimBox({ sim }) {
  return (
    <div className="card" style={{ marginTop: 18 }}>
      <h3 style={{ marginTop: 0 }}>🧪 نتيجة المحاكاة (لم يُحفظ شيء)</h3>
      <p className="muted">تغييرات: {sim.changes.length}</p>
      {sim.changes.length > 0 && (
        <table><tbody>{sim.changes.slice(0, 40).map((c, i) => (
          <tr key={i}><td className="ltr">{c.path}</td><td className="ltr">{JSON.stringify(c.from)}</td><td>←</td><td className="ltr">{JSON.stringify(c.to)}</td></tr>
        ))}</tbody></table>
      )}
      {sim.effects.length > 0 && <><h4>الأثر المتوقع</h4><ul>{sim.effects.map((e, i) => <li key={i}>{e}</li>)}</ul></>}
      {sim.warnings.length > 0 && <><h4>⚠️ تحذيرات</h4><ul>{sim.warnings.map((e, i) => <li key={i}>{e}</li>)}</ul></>}
    </div>
  );
}
const SaveBar = ({ onSave, onSim, busy }) => (
  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 18 }}>
    <button className="btn" disabled={busy} onClick={onSave}>حفظ</button>
    {onSim && <button className="btn alt" disabled={busy} onClick={onSim}>🧪 محاكاة قبل التطبيق</button>}
  </div>
);

function Overview({ guild, meta, s, features, audit, setScreen, sync, busy, gid, show, loadAll }) {
  const fix = async (key) => {
    try { const d = await post(`/api/guilds/${gid}/features/${key}/fix`); show('✅ ' + d.message); loadAll(); }
    catch (e) { show('❌ ' + e.message); }
  };
  return (
    <>
      <Grid min={200}>
        <div className="card"><h3 style={{ marginTop: 0 }}>👥 الأعضاء</h3><b style={{ fontSize: 30 }}>{meta.guild.memberCount ?? '—'}</b></div>
        <div className="card"><h3 style={{ marginTop: 0 }}>🧩 أوامر مخصصة</h3><b style={{ fontSize: 30 }}>{Object.keys(s.customCommands || {}).length}</b></div>
        <div className="card"><h3 style={{ marginTop: 0 }}>🎁 سحوبات شغالة</h3><b style={{ fontSize: 30 }}>{s.giveaways?.active?.length || 0}</b></div>
        <div className="card"><h3 style={{ marginTop: 0 }}>🔄 آخر مزامنة</h3>
          <p className="muted" style={{ margin: 0 }}>{s.syncRuns?.[0] ? `${s.syncRuns[0].status === 'success' ? '✅ ناجحة' : '❌ ' + (s.syncRuns[0].error || 'فشلت')} — ${new Date(s.syncRuns[0].startedAt).toLocaleString('ar-EG')}` : 'لم تتم مزامنة بعد'}</p>
          <button className="btn sm" style={{ marginTop: 10 }} disabled={busy} onClick={sync}>مزامنة الآن</button></div>
      </Grid>
      <h2>🧭 حالة المميزات</h2>
      <Grid>
        {features.map((f) => (
          <div className="card" key={f.key}>
            <h3 style={{ marginTop: 0 }}>{f.icon} {f.name} {' '}
              <span className={`pill ${f.status === 'ok' ? 'ok' : f.status === 'missing' ? 'warn' : 'off'}`}>
                {f.status === 'ok' ? 'شغالة' : f.status === 'missing' ? 'ناقص' : 'معطلة'}
              </span></h3>
            <p className="muted">{f.detail}</p>
            {f.fix && <button className="btn alt sm" onClick={() => fix(f.key)}>{f.fix}</button>}
          </div>
        ))}
      </Grid>
      <h2>🧾 آخر العمليات</h2>
      <div className="card">
        {audit.length ? <table><tbody>{audit.slice(0, 10).map((a) => (
          <tr key={a.id}><td>{new Date(a.at).toLocaleString('ar-EG')}</td><td>{a.username}</td><td>{a.action}</td></tr>
        ))}</tbody></table> : <p className="muted">لا عمليات مسجلة بعد.</p>}
        <button className="btn alt sm" style={{ marginTop: 12 }} onClick={() => setScreen('audit')}>السجل كاملاً والتراجع</button>
      </div>
    </>
  );
}

function Commands({ builtin, setBuiltin, gid, show, sync, busy }) {
  const [q, setQ] = useState('');
  const list = builtin.filter((c) => c.name.includes(q.trim()) || c.description.includes(q.trim()));
  const toggle = async (c) => {
    try {
      const d = await patch(`/api/guilds/${gid}/builtin/${encodeURIComponent(c.name)}`, { enabled: !c.enabled });
      setBuiltin(d.commands); show(c.enabled ? `⏸️ عُطّل ${c.name} في هذا السيرفر` : `✅ فُعّل ${c.name}`);
    } catch (e) { show('❌ ' + e.message); }
  };
  return (
    <>
      <p className="muted">تفعيل/تعطيل الأوامر الأساسية في هذا السيرفر فقط. بعد التعطيل اضغط مزامنة لإخفائه من قائمة السلاش أيضًا.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <input placeholder="🔎 ابحث عن أمر..." value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360 }} />
        <button className="btn green" disabled={busy} onClick={sync} style={{ height: 46 }}>🔄 مزامنة أوامر السلاش</button>
      </div>
      <Grid min={300}>
        {list.map((c) => (
          <div className="card" key={c.name}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'start' }}>
              <b className="ltr">/{c.name}</b>
              <span className={`pill ${c.enabled ? 'ok' : 'off'}`}>{c.enabled ? 'مفعل' : 'معطل'}</span>
            </div>
            <p className="muted">{c.description || '—'}</p>
            {c.subs.length > 0 && <p className="muted" style={{ fontSize: 13 }}>فرعية: {c.subs.join('، ')}</p>}
            {c.prefixes.length > 0 && <p className="muted ltr" style={{ fontSize: 13, textAlign: 'right' }}>{c.prefixes.slice(0, 4).join('  ')}</p>}
            <button className={`btn sm ${c.enabled ? 'alt' : ''}`} onClick={() => toggle(c)}>{c.enabled ? 'تعطيل' : 'تفعيل'}</button>
          </div>
        ))}
      </Grid>
      {!list.length && <div className="card">لا أوامر مطابقة لبحثك.</div>}
    </>
  );
}

function Custom({ s, setS, gid, show }) {
  const [name, setName] = useState(''); const [response, setResponse] = useState(''); const [cd, setCd] = useState(5);
  const [kw, setKw] = useState(''); const [kwReply, setKwReply] = useState(''); const [kwExact, setKwExact] = useState(false);
  const cmds = Object.entries(s.customCommands || {});
  const add = async () => {
    try {
      const d = await post(`/api/guilds/${gid}/commands`, { name, response, cooldownSec: +cd });
      setS((p) => ({ ...p, customCommands: d.customCommands })); setName(''); setResponse(''); show('✅ حُفظ الأمر ويعمل فورًا بـ $' + name.replace(/^\$/, ''));
    } catch (e) { show('❌ ' + e.message); }
  };
  const toggle = async (n, enabled) => {
    const d = await patch(`/api/guilds/${gid}/commands/${encodeURIComponent(n)}`, { enabled });
    setS((p) => ({ ...p, customCommands: d.customCommands }));
  };
  const remove = async (n) => {
    if (!confirm(`حذف الأمر $${n}؟`)) return;
    const d = await del(`/api/guilds/${gid}/commands/${encodeURIComponent(n)}`);
    setS((p) => ({ ...p, customCommands: d.customCommands })); show('🗑️ حُذف الأمر');
  };
  const addKw = async () => {
    try {
      const d = await post(`/api/guilds/${gid}/keywords`, { keyword: kw, reply: kwReply, exact: kwExact });
      setS((p) => ({ ...p, keywords: d.keywords })); setKw(''); setKwReply(''); show('✅ حُفظ الرد التلقائي');
    } catch (e) { show('❌ ' + e.message); }
  };
  const removeKw = async (k) => {
    if (!confirm(`حذف الرد على «${k}»؟`)) return;
    const d = await del(`/api/guilds/${gid}/keywords/${encodeURIComponent(k)}`);
    setS((p) => ({ ...p, keywords: d.keywords }));
  };
  return (
    <>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>إضافة أمر مخصص</h3>
        <Grid>
          <Field label="اسم الأمر بدون $"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="قوانين" /></Field>
          <Field label="الرد ({user} {server} {channel} {count})"><textarea rows="3" value={response} onChange={(e) => setResponse(e.target.value)} placeholder="أهلاً {user}، قوانين السيرفر..." /></Field>
          <Field label="ثواني التهدئة"><input type="number" value={cd} onChange={(e) => setCd(e.target.value)} /></Field>
        </Grid>
        <button className="btn" onClick={add}>إضافة / تحديث الأمر</button>
      </div>
      <div style={{ display: 'grid', gap: 14, marginTop: 18 }}>
        {cmds.map(([n, c]) => (
          <div className="card" key={n}>
            <b className="ltr">${n}</b> <span className={`pill ${c.enabled ? 'ok' : 'off'}`}>{c.enabled ? 'مفعل' : 'معطل'}</span>
            <span className="muted"> — استُخدم {c.uses || 0} مرة</span>
            <p className="muted">{c.response}</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn alt sm" onClick={() => toggle(n, !c.enabled)}>{c.enabled ? 'تعطيل' : 'تفعيل'}</button>
              <button className="btn sm" onClick={() => remove(n)}>حذف</button>
            </div>
          </div>
        ))}
        {!cmds.length && <div className="card muted">لا أوامر مخصصة بعد.</div>}
      </div>
      <hr className="sep" />
      <div className="card">
        <h3 style={{ marginTop: 0 }}>💬 ردود تلقائية على كلمات</h3>
        <p className="muted">مثال: كلمة «باك» وردها «ولكم باك نورت {'{user}'} ✨».</p>
        <Grid>
          <Field label="الكلمة"><input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="باك" /></Field>
          <Field label="الرد"><textarea rows="2" value={kwReply} onChange={(e) => setKwReply(e.target.value)} /></Field>
          <div><Check label="تطابق كامل للرسالة" checked={kwExact} onChange={setKwExact} />
            <button className="btn" onClick={addKw}>إضافة / تحديث الرد</button></div>
        </Grid>
        <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
          {(s.keywords || []).map((k) => (
            <div className="card-flat" key={k.k}><b>{k.k}</b>{k.exact && <span className="pill" style={{ marginInlineStart: 8 }}>مطابق</span>}
              <p className="muted" style={{ margin: '6px 0' }}>{k.r}</p>
              <button className="btn sm" onClick={() => removeKw(k.k)}>حذف</button></div>
          ))}
        </div>
      </div>
    </>
  );
}

function Aliases({ s, setS, gid, show }) {
  const [alias, setAlias] = useState(''); const [target, setTarget] = useState('');
  const entries = Object.entries(s.aliases || {});
  const add = async () => {
    try {
      const d = await post(`/api/guilds/${gid}/aliases`, { alias, target });
      setS((p) => ({ ...p, aliases: d.aliases })); setAlias(''); setTarget(''); show('✅ حُفظ الاختصار');
    } catch (e) { show('❌ ' + e.message); }
  };
  const remove = async (a) => {
    if (!confirm(`حذف الاختصار ${a}؟`)) return;
    const d = await del(`/api/guilds/${gid}/aliases/${encodeURIComponent(a)}`);
    setS((p) => ({ ...p, aliases: d.aliases }));
  };
  return (
    <>
      <p className="muted">الاختصار كلمة قصيرة تنفذ أمرًا أطول. مثال: الاختصار <b className="ltr">ق</b> والهدف <b className="ltr">$قوانين</b>، فيكتب العضو <b className="ltr">$ق</b>.</p>
      <div className="card">
        <Grid>
          <Field label="الاختصار (كلمة واحدة)"><input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="ق" /></Field>
          <Field label="الأمر الهدف"><input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="$قوانين" /></Field>
        </Grid>
        <button className="btn" onClick={add}>إضافة اختصار</button>
      </div>
      <div style={{ display: 'grid', gap: 12, marginTop: 18 }}>
        {entries.map(([a, t]) => (
          <div className="card" key={a} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <span><b className="ltr">${a}</b> ← <span className="ltr">{t}</span></span>
            <button className="btn sm" onClick={() => remove(a)}>حذف</button>
          </div>
        ))}
        {!entries.length && <div className="card muted">لا اختصارات بعد.</div>}
      </div>
    </>
  );
}

function Roles({ s, setS, meta, gid, show, builtin }) {
  const [items, setItems] = useState(() => s.rolePermissions || []);
  const [roleId, setRoleId] = useState(''); const [command, setCommand] = useState(''); const [level, setLevel] = useState('use');
  const roleName = (id) => (meta.roles.find((r) => r.id === id) || {}).name || id;
  const add = () => {
    if (!roleId || !command) return show('اختر رتبة وأمرًا أولاً');
    setItems((p) => [...p.filter((x) => !(x.roleId === roleId && x.command === command)), { roleId, command, level }]);
  };
  const save = async () => {
    try {
      const d = await put(`/api/guilds/${gid}/roles`, { items });
      setItems(d.rolePermissions); setS((p) => ({ ...p, rolePermissions: d.rolePermissions })); show('✅ حُفظت صلاحيات الرتب');
    } catch (e) { show('❌ ' + e.message); }
  };
  return (
    <>
      <p className="muted">اربط رتبة بأمر ومستوى صلاحية: عرض، استخدام، أو إدارة. تُحفظ في إعدادات السيرفر وتظهر في سجل التغييرات.</p>
      <div className="card">
        <Grid>
          <Field label="الرتبة"><RoleSelect meta={meta} value={roleId} onChange={(v) => setRoleId(v || '')} /></Field>
          <Field label="الأمر">
            <select value={command} onChange={(e) => setCommand(e.target.value)}>
              <option value="">— اختر أمرًا —</option>
              {builtin.map((c) => <option key={c.name} value={c.name}>/{c.name}</option>)}
              {Object.keys(s.customCommands || {}).map((n) => <option key={n} value={n}>${n} (مخصص)</option>)}
            </select>
          </Field>
          <Field label="المستوى">
            <select value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="view">عرض</option><option value="use">استخدام</option><option value="manage">إدارة</option>
            </select>
          </Field>
        </Grid>
        <div style={{ display: 'flex', gap: 10 }}><button className="btn alt" onClick={add}>إضافة للقائمة</button>
          <button className="btn" onClick={save}>حفظ الصلاحيات</button></div>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        {items.length ? <table><thead><tr><th>الرتبة</th><th>الأمر</th><th>المستوى</th><th /></tr></thead>
          <tbody>{items.map((x, i) => (
            <tr key={i}><td>@{roleName(x.roleId)}</td><td className="ltr">{x.command}</td>
              <td>{x.level === 'view' ? 'عرض' : x.level === 'use' ? 'استخدام' : 'إدارة'}</td>
              <td><button className="btn sm" onClick={() => setItems((p) => p.filter((_, j) => j !== i))}>حذف</button></td></tr>
          ))}</tbody></table> : <p className="muted">لا صلاحيات رتب مضبوطة بعد.</p>}
      </div>
      <h2>رتب السيرفر</h2>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {meta.roles.filter((r) => r.name !== '@everyone').map((r) => <span className="pill" key={r.id}>@{r.name}{r.managed ? ' 🤖' : ''}</span>)}
      </div>
    </>
  );
}

function Welcome({ s, upd, meta, save, simulate, busy, gid, show, sim }) {
  const w = s.welcome || {};
  const [preview, setPreview] = useState('');
  const doPreview = async () => {
    try { const d = await post(`/api/guilds/${gid}/welcome/preview`, { message: w.message }); setPreview(d.rendered); }
    catch (e) { show('❌ ' + e.message); }
  };
  const uploadBg = (file) => {
    if (!file) return;
    if (file.size > 650 * 1024) return show('الصورة أكبر من 650KB، اختر أصغر أو استخدم رابطًا.');
    const r = new FileReader();
    r.onload = () => { upd('xpCfg', 'idCardBackground', 'custom'); upd('xpCfg', 'idCardBackgroundUrl', r.result); show('✅ جُهزت الصورة، اضغط حفظ لتطبيقها'); };
    r.readAsDataURL(file);
  };
  const x = s.xpCfg || {};
  return (
    <>
      <Grid>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>👋 رسالة الترحيب</h3>
          <Check label="تشغيل رسالة الترحيب" checked={w.enabled !== false} onChange={(v) => upd('welcome', 'enabled', v)} />
          <Field label="روم الترحيب"><ChannelSelect meta={meta} value={w.channel} onChange={(v) => upd('welcome', 'channel', v)} /></Field>
          <Field label="الرسالة ({user} {server} {count})">
            <textarea rows="3" value={w.message || ''} onChange={(e) => upd('welcome', 'message', e.target.value)} placeholder="أهلاً بك {user} في {server}، أنت العضو رقم {count}" />
          </Field>
          <Check label="بطاقة PNG مولدة" checked={w.card !== false} onChange={(v) => upd('welcome', 'card', v)} />
          <Field label="رتبة تلقائية عند الدخول"><RoleSelect meta={meta} value={w.role} onChange={(v) => upd('welcome', 'role', v)} /></Field>
          <button className="btn alt sm" onClick={doPreview}>معاينة الرسالة</button>
          {preview && <div className="card-flat" style={{ marginTop: 12 }}>{preview}</div>}
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🚪 رسالة الوداع</h3>
          <Check label="تشغيل رسالة الوداع" checked={!!w.leaveEnabled} onChange={(v) => upd('welcome', 'leaveEnabled', v)} />
          <Field label="روم الوداع"><ChannelSelect meta={meta} value={w.leaveChannel} onChange={(v) => upd('welcome', 'leaveChannel', v)} /></Field>
          <Field label="الرسالة ({user} {server} {count})">
            <textarea rows="3" value={w.leaveMessage || ''} onChange={(e) => upd('welcome', 'leaveMessage', e.target.value)} placeholder="غادرنا {user}، نتمنى له التوفيق" />
          </Field>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🪪 بطاقة الهوية والخط</h3>
          <Check label="تفعيل بطاقة الهوية (#id @عضو)" checked={x.idCardEnabled !== false} onChange={(v) => upd('xpCfg', 'idCardEnabled', v)} />
          <Field label="ثيم البطاقة">
            <select value={x.idCardTheme || 'signature'} onChange={(e) => upd('xpCfg', 'idCardTheme', e.target.value)}>
              <option value="signature">6 - الاحترافي (افتراضي)</option><option value="emerald">1 - زمردي</option>
              <option value="silver">2 - فضي داكن</option><option value="violet">3 - بنفسجي</option>
              <option value="gold">4 - ذهبي</option><option value="blue">5 - أزرق</option>
            </select>
          </Field>
          <Field label="خلفية البطاقة">
            <select value={x.idCardBackground || 'signature'} onChange={(e) => upd('xpCfg', 'idCardBackground', e.target.value)}>
              <option value="signature">الخلفية الاحترافية الافتراضية</option><option value="none">بدون خلفية</option><option value="custom">صورة مخصصة</option>
            </select>
          </Field>
          <Field label="رابط صورة خلفية مخصصة">
            <input value={x.idCardBackgroundUrl && !String(x.idCardBackgroundUrl).startsWith('data:') ? x.idCardBackgroundUrl : ''}
              onChange={(e) => upd('xpCfg', 'idCardBackgroundUrl', e.target.value || null)} placeholder="https://..." />
          </Field>
          <Field label="أو ارفع صورة (حتى 650KB)"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => uploadBg(e.target.files[0])} /></Field>
          <Check label="تفعيل أمر الخط (خط بدون #)" checked={x.fontEnabled !== false} onChange={(v) => upd('xpCfg', 'fontEnabled', v)} />
          <Field label="ستايل الخط">
            <select value={x.fontStyle || 'royal'} onChange={(e) => upd('xpCfg', 'fontStyle', e.target.value)}>
              <option value="royal">1 - رفيع فضي</option><option value="emerald">2 - زمردي حاد</option>
              <option value="gold">3 - ذهبي فاخر</option><option value="violet">4 - بنفسجي نيون</option><option value="chrome">5 - كروم أزرق</option>
            </select>
          </Field>
          <Field label="سمك الخط">
            <select value={x.fontWeight || 'xthin'} onChange={(e) => upd('xpCfg', 'fontWeight', e.target.value)}>
              <option value="xthin">رفيع جدًا</option><option value="thin">رفيع</option><option value="regular">عادي</option>
            </select>
          </Field>
        </div>
      </Grid>
      <SaveBar busy={busy} onSave={() => save(['welcome', 'xpCfg'])} onSim={() => simulate(['welcome', 'xpCfg'])} />
      {sim && <SimBox sim={sim} />}
    </>
  );
}

function Giveaways({ s, upd, meta, save, busy, gid, show, setS }) {
  const gw = s.giveawayCfg || {};
  const [prize, setPrize] = useState(''); const [duration, setDuration] = useState('2h');
  const [winners, setWinners] = useState(1); const [channelId, setChannelId] = useState(null);
  const refresh = async () => {
    const d = await api(`/api/guilds/${gid}/giveaways`);
    setS((p) => ({ ...p, giveaways: d }));
  };
  const create = async () => {
    try {
      const d = await post(`/api/guilds/${gid}/giveaways`, { prize, duration, winners: +winners, channelId });
      show('🎉 نُشر السحب، آيدي ' + d.id); setPrize(''); refresh();
    } catch (e) { show('❌ ' + e.message); }
  };
  const act = async (id, action) => {
    if (action === 'cancel' && !confirm('إلغاء هذا السحب؟')) return;
    try { await post(`/api/guilds/${gid}/giveaways/${id}/${action}`); show('✅ تم'); refresh(); }
    catch (e) { show('❌ ' + e.message); }
  };
  return (
    <>
      <Grid>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>إعدادات الجيف أواي</h3>
          <Check label="تفعيل النظام" checked={gw.enabled !== false} onChange={(v) => upd('giveawayCfg', 'enabled', v)} />
          <Field label="الروم الافتراضي"><ChannelSelect meta={meta} value={gw.defaultChannel} onChange={(v) => upd('giveawayCfg', 'defaultChannel', v)} /></Field>
          <Field label="روم سجل السحوبات"><ChannelSelect meta={meta} value={gw.logChannel} onChange={(v) => upd('giveawayCfg', 'logChannel', v)} /></Field>
          <Field label="إيموجي الدخول"><input value={gw.entryEmoji || '🎉'} onChange={(e) => upd('giveawayCfg', 'entryEmoji', e.target.value)} /></Field>
          <Field label="نص زر الدخول"><input value={gw.buttonLabel || 'دخول السحب'} onChange={(e) => upd('giveawayCfg', 'buttonLabel', e.target.value)} /></Field>
          <Check label="إشعار الفائزين في الخاص" checked={!!gw.dmWinners} onChange={(v) => upd('giveawayCfg', 'dmWinners', v)} />
          <Check label="السماح بالانسحاب" checked={gw.allowWithdraw !== false} onChange={(v) => upd('giveawayCfg', 'allowWithdraw', v)} />
          <Field label="رسائل التهنئة (سطر لكل رسالة)">
            <textarea rows="3" value={(gw.congratsMessages || []).join('\n')}
              onChange={(e) => upd('giveawayCfg', 'congratsMessages', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} />
          </Field>
          <SaveBar busy={busy} onSave={() => save(['giveawayCfg'])} />
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🎉 إنشاء سحب من الموقع</h3>
          <p className="muted">بدون شروط دخول: أي عضو يقدر يدخل.</p>
          <Field label="الجائزة"><input value={prize} onChange={(e) => setPrize(e.target.value)} placeholder="نيترو شهر" /></Field>
          <Field label="المدة (30m / 2h / 1d)"><input value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
          <Field label="عدد الفائزين"><input type="number" min="1" max="50" value={winners} onChange={(e) => setWinners(e.target.value)} /></Field>
          <Field label="روم السحب"><ChannelSelect meta={meta} value={channelId} onChange={setChannelId} /></Field>
          <button className="btn" onClick={create}>نشر السحب</button>
        </div>
      </Grid>
      <h2>السحوبات الشغالة</h2>
      <div style={{ display: 'grid', gap: 12 }}>
        {(s.giveaways?.active || []).map((g) => (
          <div className="card" key={g.id}><b>🎉 {g.prize}</b> <span className="pill ok">شغال</span>
            <p className="muted">المشاركون {g.entries} — الفائزون {g.winners} — ينتهي {new Date(g.endsAt).toLocaleString('ar-EG')}</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn alt sm" onClick={() => act(g.id, 'end')}>إنهاء الآن</button>
              <button className="btn sm" onClick={() => act(g.id, 'cancel')}>إلغاء</button>
            </div></div>
        ))}
        {!(s.giveaways?.active || []).length && <div className="card muted">لا سحوبات شغالة.</div>}
      </div>
      <h2>سجل الفائزين</h2>
      <div style={{ display: 'grid', gap: 12 }}>
        {(s.giveaways?.history || []).map((h) => (
          <div className="card" key={h.id}><b>🏆 {h.prize}</b>
            <p className="muted">الفائزون: {h.winners.length ? h.winners.map((w) => `<@${w}>`).join(' ') : 'بدون فائزين'} — المشاركون {h.entries} — {new Date(h.endedAt).toLocaleString('ar-EG')}</p>
            <button className="btn alt sm" onClick={() => act(h.id, 'reroll')}>🔄 إعادة سحب</button></div>
        ))}
        {!(s.giveaways?.history || []).length && <div className="card muted">لا سجل بعد.</div>}
      </div>
    </>
  );
}

function Analytics({ analytics, days, setDays, s, upd, meta, save, busy }) {
  const st = s.statsCfg || {}; const ctr = st.counters || {};
  const updCtr = (k, v) => upd('statsCfg', 'counters', { ...ctr, [k]: v });
  const bars = (key, cls) => {
    if (!analytics) return null;
    const max = Math.max(1, ...analytics.series.map((d) => d[key] || 0));
    return <div className="bars">{analytics.series.map((d) => (
      <div key={d.day} className={`bar ${cls}`} title={`${d.day}: ${d[key] ?? '—'}`} style={{ height: `${Math.max(2, Math.round((d[key] || 0) / max * 100))}%` }} />
    ))}</div>;
  };
  return (
    <>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <label>الفترة</label>
        <select value={days} onChange={(e) => setDays(+e.target.value)} style={{ width: 'auto' }}>
          <option value="7">7 أيام</option><option value="30">30 يوم</option><option value="90">90 يوم</option><option value="365">سنة</option>
        </select>
      </div>
      {analytics ? (
        <>
          <p className="muted">💬 رسائل {analytics.totals.messages} — 🔊 صوت {analytics.totals.voiceMinutes} دقيقة —
            📥 {analytics.totals.joins} / 📤 {analytics.totals.leaves} — 👤 نشطون {analytics.totals.activeUsers}</p>
          <div className="card"><h3 style={{ marginTop: 0 }}>💬 الرسائل</h3>{bars('messages', '')}</div>
          <div className="card" style={{ marginTop: 16 }}><h3 style={{ marginTop: 0 }}>🔊 دقائق الصوت</h3>{bars('voiceMinutes', 'voice')}</div>
          <div className="card" style={{ marginTop: 16 }}><h3 style={{ marginTop: 0 }}>👥 نمو الأعضاء</h3>{bars('memberCount', 'growth')}</div>
          <Grid>
            <div className="card"><h3 style={{ marginTop: 0 }}>🏆 توب الأعضاء</h3>
              <p className="muted">{analytics.topUsers.map((x, i) => <span key={x.id}>{i + 1}. &lt;@{x.id}&gt; — {x.count}<br /></span>)}</p></div>
            <div className="card"><h3 style={{ marginTop: 0 }}>#️⃣ توب القنوات</h3>
              <p className="muted">{analytics.topChannels.map((x, i) => <span key={x.id}>{i + 1}. &lt;#{x.id}&gt; — {x.count}<br /></span>)}</p></div>
          </Grid>
        </>
      ) : <p className="muted">جارٍ تحميل التحليلات...</p>}
      <hr className="sep" />
      <div className="card">
        <h3 style={{ marginTop: 0 }}>عدادات القنوات</h3>
        <Check label="تفعيل العدادات" checked={!!ctr.enabled} onChange={(v) => updCtr('enabled', v)} />
        <Grid>
          <Field label="قناة عداد الأعضاء"><ChannelSelect meta={meta} value={ctr.membersChannel} onChange={(v) => updCtr('membersChannel', v)} types={[0, 2, 5]} /></Field>
          <Field label="قناة عداد البوتات"><ChannelSelect meta={meta} value={ctr.botsChannel} onChange={(v) => updCtr('botsChannel', v)} types={[0, 2, 5]} /></Field>
          <Field label="قناة عداد رسائل اليوم"><ChannelSelect meta={meta} value={ctr.messagesChannel} onChange={(v) => updCtr('messagesChannel', v)} types={[0, 2, 5]} /></Field>
          <Field label="قناة عداد في الصوت"><ChannelSelect meta={meta} value={ctr.voiceChannel} onChange={(v) => updCtr('voiceChannel', v)} types={[0, 2, 5]} /></Field>
          <Field label="دقائق بين التحديث (5-120)"><input type="number" min="5" max="120" value={ctr.intervalMin ?? 10} onChange={(e) => updCtr('intervalMin', +e.target.value)} /></Field>
          <Field label="روم الإحصائيات التلقائية"><ChannelSelect meta={meta} value={st.channel} onChange={(v) => upd('statsCfg', 'channel', v)} /></Field>
        </Grid>
        <SaveBar busy={busy} onSave={() => save(['statsCfg'])} />
      </div>
    </>
  );
}

function Audit({ audit, gid, show, loadAll }) {
  const undo = async (a) => {
    if (!confirm('التراجع عن هذا التغيير وإرجاع القيم السابقة؟')) return;
    try { const d = await post(`/api/guilds/${gid}/audit/${a.id}/undo`); show(`↩️ تم التراجع (${d.applied} قيمة)`); loadAll(); }
    catch (e) { show('❌ ' + e.message); }
  };
  return (
    <>
      <p className="muted">كل تغيير من اللوحة مسجل: مين، إمتى، وإيه اتغير من كذا لكذا. الأسرار محجوبة دائمًا.</p>
      <div className="card">
        {audit.length ? (
          <table><thead><tr><th>الوقت</th><th>مين</th><th>الإجراء</th><th>التغييرات</th><th /></tr></thead>
            <tbody>{audit.map((a) => (
              <tr key={a.id}>
                <td>{new Date(a.at).toLocaleString('ar-EG')}</td><td>{a.username}</td><td>{a.action}{a.undone ? ' (تم التراجع)' : ''}</td>
                <td>{(a.changes || []).slice(0, 8).map((c, i) => (
                  <div key={i} className="ltr" style={{ textAlign: 'right', fontSize: 13 }}>{c.path}: {JSON.stringify(c.from)} ← {JSON.stringify(c.to)}</div>
                ))}</td>
                <td>{!a.undone && (a.changes || []).length > 0 && <button className="btn alt sm" onClick={() => undo(a)}>↩️ تراجع</button>}</td>
              </tr>
            ))}</tbody></table>
        ) : <p className="muted">لا تغييرات مسجلة بعد.</p>}
      </div>
    </>
  );
}

function Settings({ s, upd, meta, save, simulate, busy, gid, show, sim, guilds, guild, backups, setBackups, loadAll }) {
  const ps = s.panelSettings || {}; const x = s.xpCfg || {}; const am = s.automod || {};
  const gm = s.games || {}; const gr = s.greetings || {}; const idn = s.identity || {};
  const [cloneFrom, setCloneFrom] = useState(''); const [backupLabel, setBackupLabel] = useState('');
  const [preview, setPreview] = useState({});
  const rewardsText = Object.entries(x.roleRewards || {}).sort((a, b) => a[0] - b[0]).map(([l, r]) => `${l}=${r}`).join('\n');
  const setRewards = (text) => {
    const out = {};
    text.split('\n').forEach((line) => { const m = line.trim().match(/^(\d{1,4})\s*=\s*(\d{17,20})$/); if (m) out[m[1]] = m[2]; });
    upd('xpCfg', 'roleRewards', out);
  };
  const applyIdentity = async () => {
    try {
      const d = await post(`/api/guilds/${gid}/identity`, idn);
      show('✅ طُبقت الهوية.' + (d.warning ? ' ⚠️ ' + d.warning : '')); loadAll();
    } catch (e) { show('❌ ' + e.message); }
  };
  const clearIdentity = async () => {
    if (!confirm('مسح هوية البوت في هذا السيرفر؟')) return;
    try { await del(`/api/guilds/${gid}/identity`); show('✅ مُسحت الهوية'); loadAll(); }
    catch (e) { show('❌ ' + e.message); }
  };
  const clone = async () => {
    if (!cloneFrom) return show('اختر سيرفر مصدر');
    if (!confirm('نسخ إعدادات السيرفر المختار إلى هنا؟ ستُستبدل الإعدادات الحالية بدون بيانات أعضاء/أرصدة.')) return;
    try {
      const d = await post(`/api/guilds/${gid}/clone`, { fromGuildId: cloneFrom, confirm: true });
      show('✅ نُسخت: ' + d.sections.join('، ')); loadAll();
    } catch (e) { show('❌ ' + e.message); }
  };
  const backupAct = async (fn, msg) => { try { await fn(); if (msg) show(msg); const d = await api(`/api/guilds/${gid}/backups`); setBackups(d.backups); loadAll(); } catch (e) { show('❌ ' + e.message); } };
  return (
    <>
      <Grid>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>⚙️ عام</h3>
          <Check label="تشغيل البوت في هذا السيرفر" checked={ps.botEnabled !== false} onChange={(v) => upd('panelSettings', 'botEnabled', v)} />
          <Field label="البادئة (Prefix)"><input value={ps.prefix || '$'} maxLength="5" onChange={(e) => upd('panelSettings', 'prefix', e.target.value)} /></Field>
          <Field label="اللغة">
            <select value={ps.language || 'ar'} onChange={(e) => upd('panelSettings', 'language', e.target.value)}>
              <option value="ar">العربية</option><option value="en">English</option>
            </select>
          </Field>
          <Field label="المنطقة الزمنية"><input value={ps.timezone || 'Africa/Cairo'} onChange={(e) => upd('panelSettings', 'timezone', e.target.value)} /></Field>
          <Field label="روم اللوج"><ChannelSelect meta={meta} value={ps.logChannel} onChange={(v) => upd('panelSettings', 'logChannel', v)} /></Field>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>⭐ XP والمستويات</h3>
          <Check label="تفعيل XP" checked={x.enabled !== false} onChange={(v) => upd('xpCfg', 'enabled', v)} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Field label="XP رسالة أدنى"><input type="number" value={x.messageXpMin ?? 15} onChange={(e) => upd('xpCfg', 'messageXpMin', +e.target.value)} /></Field>
            <Field label="XP رسالة أعلى"><input type="number" value={x.messageXpMax ?? 25} onChange={(e) => upd('xpCfg', 'messageXpMax', +e.target.value)} /></Field>
          </div>
          <Field label="عملات كل مستوى"><input type="number" value={x.coinsPerLevel ?? 100} onChange={(e) => upd('xpCfg', 'coinsPerLevel', +e.target.value)} /></Field>
          <Check label="XP صوتي" checked={x.voiceEnabled !== false} onChange={(v) => upd('xpCfg', 'voiceEnabled', v)} />
          <Field label="XP لكل دقيقة صوت"><input type="number" value={x.voiceXpPerMinute ?? 5} onChange={(e) => upd('xpCfg', 'voiceXpPerMinute', +e.target.value)} /></Field>
          <Check label="فقط لو مش وحده في الروم" checked={x.voiceRequireOthers !== false} onChange={(v) => upd('xpCfg', 'voiceRequireOthers', v)} />
          <Check label="استبعاد الكاتم/الأصم" checked={x.voiceExcludeMuted !== false} onChange={(v) => upd('xpCfg', 'voiceExcludeMuted', v)} />
          <Field label="مكافآت رتب المستويات (المستوى=آيدي الرتبة)"><textarea rows="3" value={rewardsText} onChange={(e) => setRewards(e.target.value)} placeholder="5=123456789012345678" /></Field>
          <Field label="وضع المكافآت">
            <select value={x.roleRewardsMode || 'stack'} onChange={(e) => upd('xpCfg', 'roleRewardsMode', e.target.value)}>
              <option value="stack">تجميع كل الرتب</option><option value="replace">الأعلى فقط</option>
            </select>
          </Field>
          <Check label="بطاقة مستوى PNG" checked={x.cardEnabled !== false} onChange={(v) => upd('xpCfg', 'cardEnabled', v)} />
          <Field label="لون بطاقة المستوى"><input type="color" value={x.cardColor || '#5865f2'} onChange={(e) => upd('xpCfg', 'cardColor', e.target.value)} /></Field>
          <Check label="ألوان رتب شخصية" checked={x.colorRolesEnabled !== false} onChange={(v) => upd('xpCfg', 'colorRolesEnabled', v)} />
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🛡️ Automod</h3>
          <Check label="تفعيل Automod" checked={!!am.enabled} onChange={(v) => upd('automod', 'enabled', v)} />
          <Check label="منع الروابط" checked={am.links !== false} onChange={(v) => upd('automod', 'links', v)} />
          <Check label="منع السبام" checked={am.spam !== false} onChange={(v) => upd('automod', 'spam', v)} />
          <Check label="منع المنشن الجماعي" checked={am.mentions !== false} onChange={(v) => upd('automod', 'mentions', v)} />
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🎮 الألعاب والبطولات</h3>
          <Field label="روم الألعاب"><ChannelSelect meta={meta} value={gm.channel} onChange={(v) => upd('games', 'channel', v)} /></Field>
          <Field label="جائزة بنك للفوز"><input type="number" value={gm.reward ?? 0} onChange={(e) => upd('games', 'reward', +e.target.value)} /></Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Field label="XP مشاركة"><input type="number" value={gm.participationXp ?? 20} onChange={(e) => upd('games', 'participationXp', +e.target.value)} /></Field>
            <Field label="XP فوز"><input type="number" value={gm.winXp ?? 75} onChange={(e) => upd('games', 'winXp', +e.target.value)} /></Field>
            <Field label="XP جولة ثقافية"><input type="number" value={gm.quizRoundXp ?? 20} onChange={(e) => upd('games', 'quizRoundXp', +e.target.value)} /></Field>
            <Field label="XP بطولة"><input type="number" value={gm.tournamentWinXp ?? 300} onChange={(e) => upd('games', 'tournamentWinXp', +e.target.value)} /></Field>
          </div>
          <Field label="عملات جائزة البطولة"><input type="number" value={gm.tournamentPrizeCoins ?? 0} onChange={(e) => upd('games', 'tournamentPrizeCoins', +e.target.value)} /></Field>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>👋 التحيات التلقائية</h3>
          <Check label="تفعيل الرد على التحيات" checked={gr.enabled !== false} onChange={(v) => upd('greetings', 'enabled', v)} />
          <Check label="منشن العضو في الرد" checked={gr.mention !== false} onChange={(v) => upd('greetings', 'mention', v)} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Field label="تهدئة العضو (ثواني)"><input type="number" value={gr.cooldownSec ?? 30} onChange={(e) => upd('greetings', 'cooldownSec', +e.target.value)} /></Field>
            <Field label="تهدئة الروم (ثواني)"><input type="number" value={gr.channelCooldownSec ?? 8} onChange={(e) => upd('greetings', 'channelCooldownSec', +e.target.value)} /></Field>
          </div>
          <p className="muted">السلام عليكم ← وعليكم السلام ورحمة الله وبركاته<br />باك ← ولكم باك نورت</p>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🪪 هوية البوت في هذا السيرفر</h3>
          <Field label="اللقب"><input maxLength="32" value={idn.nick || ''} onChange={(e) => upd('identity', 'nick', e.target.value || null)} placeholder="Xyron Bot" /></Field>
          <Field label="Bio"><textarea rows="2" maxLength="320" value={idn.bio || ''} onChange={(e) => upd('identity', 'bio', e.target.value || null)} /></Field>
          <Field label="رابط الصورة 512×512"><input value={idn.avatarUrl || ''} onChange={(e) => upd('identity', 'avatarUrl', e.target.value || null)} placeholder="https://..." /></Field>
          <Field label="رابط البانر 680×240"><input value={idn.bannerUrl || ''} onChange={(e) => upd('identity', 'bannerUrl', e.target.value || null)} placeholder="https://..." /></Field>
          <Field label="لون الهوية"><input type="color" value={idn.accentColor || '#10b981'} onChange={(e) => upd('identity', 'accentColor', e.target.value)} /></Field>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={applyIdentity}>تطبيق الهوية</button>
            <button className="btn alt sm" onClick={clearIdentity}>مسح الهوية</button>
          </div>
        </div>
      </Grid>
      <SaveBar busy={busy}
        onSave={() => save(['panelSettings', 'xpCfg', 'automod', 'games', 'greetings', 'identity'])}
        onSim={() => simulate(['panelSettings', 'xpCfg', 'automod', 'games', 'greetings', 'identity'])} />
      {sim && <SimBox sim={sim} />}
      <hr className="sep" />
      <Grid>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>📋 نسخ الإعدادات من سيرفر آخر</h3>
          <Field label="السيرفر المصدر">
            <select value={cloneFrom} onChange={(e) => setCloneFrom(e.target.value)}>
              <option value="">— اختر سيرفرًا —</option>
              {guilds.filter((g) => g.botPresent && g.id !== guild.id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          <button className="btn alt" onClick={clone}>نسخ إلى هذا السيرفر</button>
          <p className="muted">آيديات القنوات/الرتب غير الموجودة هنا تُنقّى تلقائيًا، ولا تُنسخ بيانات أعضاء أو أرصدة.</p>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>💾 النسخ الاحتياطية</h3>
          <div style={{ display: 'flex', gap: 8 }}>
            <input placeholder="اسم النسخة (اختياري)" value={backupLabel} onChange={(e) => setBackupLabel(e.target.value)} />
            <button className="btn" style={{ height: 46, whiteSpace: 'nowrap' }}
              onClick={() => backupAct(() => post(`/api/guilds/${gid}/backups`, { label: backupLabel || null }), '✅ أُنشئت النسخة')}>إنشاء نسخة</button>
          </div>
          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            {backups.map((b) => (
              <div className="card-flat" key={b.file}>
                <b className="ltr">{b.file}</b>{b.label ? ` — ${b.label}` : ''}
                <p className="muted" style={{ margin: '6px 0' }}>رتب {b.roles ?? '?'} / قنوات {b.channels ?? '?'} — {Math.round((b.size || 0) / 1024)}KB{b.corrupt ? ' ⚠️ تالفة' : ''}</p>
                {preview[b.file] && <p className="muted">{preview[b.file]}</p>}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn alt sm" onClick={async () => {
                    try {
                      const d = await post(`/api/guilds/${gid}/backups/${encodeURIComponent(b.file)}/preview`);
                      setPreview((p) => ({ ...p, [b.file]: `رتب: موجود ${d.roles.existing} / ناقص ${d.roles.missing} — قنوات: موجود ${d.channels.existing} / ناقص ${d.channels.missing}${d.warnings.length ? ' ⚠️ ' + d.warnings.join(' ⚠️ ') : ''}` }));
                    } catch (e) { show('❌ ' + e.message); }
                  }}>معاينة</button>
                  <button className="btn sm" onClick={() => {
                    if (!confirm(`استعادة ${b.file}؟ تُنشأ العناصر الناقصة وتُحدّث الموجودة، بدون حذف أي شيء.`)) return;
                    backupAct(() => post(`/api/guilds/${gid}/backups/${encodeURIComponent(b.file)}/restore`, { confirm: true, updateExisting: true, restoreSettings: true }), '✅ تمت الاستعادة');
                  }}>استعادة</button>
                  <button className="btn alt sm" onClick={() => {
                    if (!confirm(`حذف ${b.file}؟`)) return;
                    backupAct(() => del(`/api/guilds/${gid}/backups/${encodeURIComponent(b.file)}`), '🗑️ حُذفت النسخة');
                  }}>حذف</button>
                </div>
              </div>
            ))}
            {!backups.length && <p className="muted">لا نسخ بعد (أو ليست لديك صلاحية Administrator لعرضها).</p>}
          </div>
        </div>
      </Grid>
    </>
  );
}
