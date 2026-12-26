process.env.DATA_DIR = process.env.DATA_DIR || require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'xyron-font-test-'));
const test = require('node:test');
const assert = require('node:assert/strict');
const { STYLE_LIST, resolveStyle, cleanFontText, makeFontArt } = require('../src/fontArt');

test('font art has 5 styles resolvable by id, number and Arabic name', () => {
  assert.equal(STYLE_LIST.length, 5);
  assert.equal(resolveStyle('royal').num, 1);
  assert.equal(resolveStyle('3').id, 'gold');
  assert.equal(resolveStyle('كروم أزرق').id, 'chrome');
  assert.equal(resolveStyle('غير موجود').id, 'royal');
});

test('font text cleaning strips mentions and caps length', () => {
  assert.equal(cleanFontText('  FARYAL   @everyone <@123456789012345678> '), 'FARYAL');
  assert.equal(cleanFontText('أ'.repeat(200)).length, 80);
  assert.equal(cleanFontText(''), '');
});

test('font art renders Arabic and English PNG for every style', async () => {
  for (const t of STYLE_LIST) {
    const png = await makeFontArt({ text: 'FARYAL', style: t.id, serverName: 'FARYAL' });
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.ok(png.length > 30000, `${t.id} ${png.length}`);
  }
  const ar = await makeFontArt({ text: 'فيريال', style: 'emerald', serverName: 'FARYAL' });
  assert.ok(ar.length > 30000);
  await assert.rejects(() => makeFontArt({ text: '   ', style: 'royal' }));
});

test('font command registered as slash and # prefix within limit', () => {
  const registry = require('../src/registry');
  if (!registry.slash.size) registry.load({ on() {}, once() {} });
  assert.ok(registry.slash.has('خط'));
  assert.ok(registry.prefix.has('#خط'));
  assert.ok(registry.barePrefix.has('خط'), 'bare خط بدون #');
  const def = registry.barePrefix.get('خط');
  assert.equal(def.bareMaxLength, 40); assert.ok(def.cooldown >= 5);
  assert.ok(registry.slash.size <= 100, `slash=${registry.slash.size}`);
  const core = require('../src/core');
  const body = core.buildSlash(registry.slash.get('خط'));
  assert.equal(body.name, 'خط');
  assert.equal(body.options.find((o) => o.name === 'style').choices.length, 5);
});

test('font weights resolvable and render thin PNG', async () => {
  const { WEIGHT_LIST, resolveWeight } = require('../src/fontArt');
  assert.equal(WEIGHT_LIST.length, 3);
  assert.equal(resolveWeight('xthin').id, 'xthin');
  assert.equal(resolveWeight('غير موجود').id, 'xthin');
  const png = await makeFontArt({ text: 'FARYAL', style: 'royal', weight: 'thin', serverName: 'FARYAL' });
  assert.ok(png.length > 30000);
});
