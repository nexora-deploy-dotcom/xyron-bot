// موقع لوحة التحكم: React مبني، عام تمامًا، وAPI الشاشات الجديدة.
process.env.DATA_DIR = process.env.DATA_DIR || require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'xyron-web-'));
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const dashboard = require('../src/dashboard');
const neon = require('../src/neon');

const ROOT = path.join(__dirname, '..');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

test('web: built React app exists and contains no server-specific brand word', () => {
  const dist = path.join(ROOT, 'apps', 'web', 'dist');
  assert.ok(fs.existsSync(path.join(dist, 'index.html')), 'apps/web/dist/index.html — شغّل npm run build:web');
  const files = [...walk(dist), ...walk(path.join(ROOT, 'apps', 'web', 'src')), path.join(ROOT, 'apps', 'web', 'index.html')];
  for (const f of files) {
    assert.ok(!/faryal/i.test(fs.readFileSync(f, 'utf8')), `كلمة ممنوعة في ملف الموقع: ${f}`);
  }
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.match(html, /dir="rtl"/);
  assert.match(html, /Xyron Bot/);
});

test('web: settings sanitize/validate map signature theme and panel settings', () => {
  const guild = { channels: { cache: new Map() }, roles: { cache: new Map() } };
  const clean = dashboard.validateSettings(guild, {
    xpCfg: { idCardTheme: 'signature', idCardBackground: 'signature' },
    panelSettings: { prefix: '!', language: 'en', timezone: 'Africa/Cairo', botEnabled: false, logChannel: '123' },
    welcome: { enabled: true, channel: null, message: 'hi {user}', leaveEnabled: true, leaveMessage: 'bye {user}' },
  });
  assert.equal(clean.panelSettings.prefix, '!');
  assert.equal(clean.panelSettings.botEnabled, false);
  assert.equal(clean.panelSettings.logChannel, null);
  assert.equal(clean.welcome.leaveEnabled, true);
  const out = dashboard.sanitizeSettings({ xpCfg: clean.xpCfg, panelSettings: clean.panelSettings });
  assert.equal(out.xpCfg.idCardTheme, 'signature');
  assert.equal(out.xpCfg.idCardBackground, 'signature');
  assert.ok(!JSON.stringify(out).toLowerCase().includes('faryal'));
});

test('web: server serves SPA, health reports json fallback, api requires auth', async () => {
  const client = { user: { tag: 'Xyron#0001' }, guilds: { cache: new Map() } };
  const server = dashboard.createServer(client);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<div id="root">/);
    const health = await (await fetch(base + '/health')).json();
    assert.equal(health.ok, true);
    assert.equal(health.webBuilt, true);
    assert.ok(['json-fallback', 'neon-configured'].includes(health.database));
    assert.equal((await fetch(base + '/api/me')).status, 401);
    assert.equal((await fetch(base + '/api/guilds/123456789012345678/meta')).status, 401);
  } finally { server.close(); }
});

test('neon: fallback without DATABASE_URL', async () => {
  const h = await neon.health();
  if (!process.env.DATABASE_URL) {
    assert.equal(h.configured, false);
    assert.equal(h.fallback, 'json');
  }
});
