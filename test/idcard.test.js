process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'xyron-id-test-'));
const test = require('node:test');
const assert = require('node:assert/strict');
const { THEME_LIST, resolveTheme, idData, makeIdCard } = require('../src/idCard');
const db = require('../src/db');
const xp = require('../src/xp');

test('id card has 5 themes resolvable by id, number and Arabic name', () => {
  assert.equal(THEME_LIST.length, 6);
  assert.equal(resolveTheme().id, 'faryal');
  assert.equal(resolveTheme('6').id, 'faryal');
  assert.equal(resolveTheme('emerald').num, 1);
  assert.equal(resolveTheme('3').id, 'violet');
  assert.equal(resolveTheme('ذهبي').id, 'gold');
  assert.equal(resolveTheme('غير موجود').id, 'faryal');
});

test('id data separates message and voice levels and ranks', () => {
  const G = db.guild('999999999999999999');
  const a = xp.userRec(G, 'a'); a.messages = 100; a.voiceMinutes = 60; a.sources = { message: 450, voice: 250 }; a.xp = 700;
  const b = xp.userRec(G, 'b'); b.messages = 200; b.voiceMinutes = 30; b.sources = { message: 900, voice: 100 }; b.xp = 1000;
  const d = idData(G, 'a', 5);
  assert.equal(d.msgLevel, 3); assert.equal(d.voiceLevel, 2);
  assert.equal(d.msgRank, 2); assert.equal(d.voiceRank, 1);
  assert.equal(d.messages, 100); assert.equal(d.voiceMinutes, 60);
});

test('id card renders Arabic PNG for every theme', async () => {
  const data = { messages: 10811, voiceMinutes: 1320, msgLevel: 45, msgInto: 236, msgNeeded: 465, msgPercent: 51, voiceLevel: 12, voiceIntoMin: 18, voiceNeededMin: 45, voicePercent: 40, msgRank: 34, voiceRank: 7 };
  for (const t of THEME_LIST) {
    const png = await makeIdCard({ displayName: 'إجازة شهر', username: 'xyron0072', serverName: 'FARYAL', theme: t.id, data });
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.ok(png.length > 50000, `${t.id} ${png.length}`);
  }
});

test('id card custom/none background and dashboard settings validation', async () => {
  const data = { messages: 10, voiceMinutes: 5, msgLevel: 2, msgInto: 10, msgNeeded: 300, msgPercent: 3, voiceLevel: 1, voiceIntoMin: 5, voiceNeededMin: 20, voicePercent: 25, msgRank: 1, voiceRank: 1 };
  const none = await makeIdCard({ displayName: 'عضو', username: 'u', serverName: 'FARYAL', theme: 'faryal', data, background: 'none' });
  assert.ok(none.length > 30000);
  const { validateSettings } = require('../src/dashboard');
  const guild = { channels: { cache: new Map() }, roles: { cache: new Map() } };
  const clean = validateSettings(guild, {
    welcome: { enabled: false, channel: null, message: 'أهلاً {user}', card: true },
    xpCfg: { fontWeight: 'thin', idCardBackground: 'custom', idCardBackgroundUrl: 'https://example.com/bg.png' },
  });
  assert.equal(clean.welcome.enabled, false);
  assert.equal(clean.xpCfg.fontWeight, 'thin');
  assert.equal(clean.xpCfg.idCardBackground, 'custom');
  assert.equal(clean.xpCfg.idCardBackgroundUrl, 'https://example.com/bg.png');
  const bad = validateSettings(guild, { xpCfg: { fontWeight: 'bold', idCardBackground: 'x', idCardBackgroundUrl: 'javascript:alert(1)' } });
  assert.equal(bad.xpCfg.fontWeight, 'xthin');
  assert.equal(bad.xpCfg.idCardBackground, 'faryal');
  assert.equal(bad.xpCfg.idCardBackgroundUrl, null);
});
