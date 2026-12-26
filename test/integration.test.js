// اختبارات تكامل محاكاة (34): سيرفر تجريبي وهمي، بدون توكن وبدون إرسال لديسكورد.
process.env.DATA_DIR = process.env.DATA_DIR || require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'xyron-int-'));
process.env.CLIENT_ID = process.env.CLIENT_ID || '123456789012345678';
process.env.DASHBOARD_URL = 'https://bot.example.com';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../src/db');
const stats = require('../src/stats');
const xp = require('../src/xp');
const identity = require('../src/identity');
const panel = require('../src/panel');
const extras = require('../src/modules/extras');
const dashboard = require('../src/dashboard');
const util = require('../src/util');

class FakeCollection extends Map {
  find(fn) { for (const v of this.values()) if (fn(v)) return v; return undefined; }
  some(fn) { for (const v of this.values()) if (fn(v)) return true; return false; }
  filter(fn) { const out = new FakeCollection(); for (const [k, v] of this) if (fn(v)) out.set(k, v); return out; }
}
function fakeGuild(id = '900000000000000001') {
  const roles = new FakeCollection();
  const channels = new FakeCollection();
  const guild = {
    id, name: 'سيرفر تجريبي', memberCount: 120, maximumBitrate: 96000, afkChannelId: 'afk1',
    roles: { cache: roles, create: async (opts) => { const r = { id: 'r' + Math.random().toString(36).slice(2, 10), managed: false, position: roles.size, permissions: { bitfield: BigInt(opts.permissions || 0) }, ...opts }; roles.set(r.id, r); return r; } },
    channels: { cache: channels, create: async (opts) => { const c = { id: 'c' + Math.random().toString(36).slice(2, 10), rawPosition: channels.size, permissionOverwrites: { cache: new FakeCollection() }, isThread: () => false, ...opts }; channels.set(c.id, c); return c; } },
    members: { cache: new FakeCollection(), fetch: async (uid) => guild._member || null },
    emojis: { cache: new FakeCollection(), create: async (opts) => ({ id: 'e1', ...opts }) },
    voiceStates: { cache: new FakeCollection() },
  };
  roles.set(id, { id, name: '@everyone', managed: false, position: 0, permissions: { bitfield: 0n } });
  return guild;
}

test('analytics: voice, growth series, top channels/users', () => {
  const gid = '910000000000000001';
  const d1 = new Date('2026-12-25T12:00:00Z');
  const d2 = new Date('2026-12-26T12:00:00Z');
  stats.recordMessage(gid, 'u1', 'c1', d1, 100);
  stats.recordMessage(gid, 'u1', 'c1', d2, 105);
  stats.recordMessage(gid, 'u2', 'c2', d2, 105);
  stats.recordVoice(gid, 'u1', 'v1', 3600, d2, 105);
  stats.recordMember(gid, 'join', d2, 106);
  stats.recordMember(gid, 'leave', d2, 105);
  const a = stats.analytics(gid, 7, d2);
  assert.equal(a.series.length, 7);
  assert.equal(a.totals.messages, 3);
  assert.equal(a.totals.voiceMinutes, 60);
  assert.equal(a.totals.net, 0);
  assert.equal(a.topUsers[0].id, 'u1');
  assert.equal(a.topChannels[0].id, 'c1');
  assert.equal(a.topVoiceUsers[0].count, 3600);
  assert.equal(a.series[a.series.length - 1].memberCount, 105);
  const s = stats.summary(gid, d2);
  assert.equal(s.today.voiceSeconds, 3600);
  assert.equal(s.topVoiceToday[0].id, 'u1');
});

test('voice XP eligibility: alone/muted/AFK excluded, together awarded with role reward replace mode', async () => {
  const gid = '910000000000000002';
  const G = db.guild(gid);
  const c = xp.cfg(G);
  c.voiceXpPerMinute = 10;
  c.roleRewards = { 2: 'role-lvl2', 3: 'role-lvl3' };
  c.roleRewardsMode = 'replace';
  const guild = fakeGuild(gid);
  guild.roles.cache.set('role-lvl2', { id: 'role-lvl2', name: 'L2' });
  guild.roles.cache.set('role-lvl3', { id: 'role-lvl3', name: 'L3' });
  const memberRoles = new Set(['role-lvl2']);
  guild._member = { id: 'u9', roles: { cache: { has: (id) => memberRoles.has(id) }, add: async (id) => memberRoles.add(id), remove: async (id) => memberRoles.delete(id) } };
  const mkState = (over) => ({ channelId: 'v1', guild, member: { user: { bot: false } }, channel: { members: { filter: () => ({ size: 2 }) } }, ...over });
  assert.equal(extras.voiceEligible(mkState({}), c), true);
  assert.equal(extras.voiceEligible(mkState({ selfMute: true }), c), false);
  assert.equal(extras.voiceEligible(mkState({ channelId: 'afk1' }), c), false);
  assert.equal(extras.voiceEligible(mkState({ channel: { members: { filter: () => ({ size: 1 }) } } }), c), false);
  // 40 دقيقة × 10 = 400 XP => مستوى 3، رتبة L3 وتُزال L2 (replace)
  const r = await xp.awardXpInGuild(guild, 'u9', 400, 'voice', null, { voiceMinutes: 40 });
  assert.equal(r.level, 3);
  assert.equal(xp.userRec(G, 'u9').voiceMinutes, 40);
  assert.ok(memberRoles.has('role-lvl3'));
  assert.ok(!memberRoles.has('role-lvl2'));
  assert.deepEqual(xp.dueRewards(c, 3).add.map((x) => x.level), [3]);
  c.roleRewardsMode = 'stack';
  assert.deepEqual(xp.dueRewards(c, 3).add.map((x) => x.level), [2, 3]);
});

test('backup v2: validate, preview, restore creates missing only and remaps settings', async () => {
  const guild = fakeGuild('910000000000000003');
  guild.roles.cache.set('role-a', { id: 'role-a', name: 'مشرف', managed: false, position: 5, color: 1, hoist: true, mentionable: false, permissions: { bitfield: 8n } });
  guild.channels.cache.set('chan-a', { id: 'chan-a', name: 'عام', type: 0, parentId: null, rawPosition: 1, topic: 't', permissionOverwrites: { cache: new FakeCollection([['role-a', { id: 'role-a', type: 0, allow: { bitfield: 1024n }, deny: { bitfield: 0n } }]]) }, isThread: () => false });
  db.guild(guild.id).welcome = { channel: 'chan-a', message: 'أهلاً {user}' };
  db.guild(guild.id).broadcast = { tokens: ['secret'] };
  const snap = extras.makeSnapshot(guild, 'تجربة');
  assert.equal(snap.version, 2);
  assert.equal(snap.settings.broadcast.tokens, undefined);
  assert.equal(extras.validateSnapshot(snap), null);
  assert.match(extras.validateSnapshot({ version: 9, roles: [], channels: [] }), /غير مدعوم/);
  // سيرفر هدف فارغ
  const target = fakeGuild('910000000000000004');
  const prev = extras.previewSnapshot(target, snap);
  assert.equal(prev.roles.missing, 1);
  assert.equal(prev.channels.missing, 1);
  assert.deepEqual(prev.adminRoles, ['مشرف']);
  const r = await extras.restoreSnapshot({ guild: target, user: { username: 'tester' } }, snap, {});
  assert.equal(r.rolesCreated, 1);
  assert.equal(r.channelsCreated, 1);
  const restoredWelcome = db.guild(target.id).welcome;
  assert.ok(restoredWelcome.channel && restoredWelcome.channel !== 'chan-a');
  assert.ok(target.channels.cache.has(restoredWelcome.channel));
  // استعادة ثانية: لا إنشاء جديد ولا حذف
  const r2 = await extras.restoreSnapshot({ guild: target, user: { username: 'tester' } }, snap, {});
  assert.equal(r2.rolesCreated, 0);
  assert.equal(r2.channelsCreated, 0);
});

test('identity: validation, apply via REST @me, fallback when avatar rejected', async () => {
  assert.match(identity.validateIdentity({ avatarUrl: 'http://x/y.png' }).error, /https/);
  assert.match(identity.validateIdentity({ avatarUrl: 'https://127.0.0.1/y.png' }).error, /غير مسموح/);
  const guild = fakeGuild('910000000000000005');
  const calls = [];
  const client = { rest: { patch: async (route, opts) => { calls.push([route, opts.body]); return {}; } } };
  const fakeFetch = async () => ({ ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer });
  const r = await identity.applyIdentity(client, guild, { nick: 'زيرون', bio: 'بوت السيرفر', avatarUrl: 'https://cdn.example.com/a.png' }, { fetchImpl: fakeFetch });
  assert.equal(r.nick, 'زيرون');
  assert.equal(calls[0][0], `/guilds/${guild.id}/members/@me`);
  assert.match(calls[0][1].avatar, /^data:image\/png;base64,/);
  assert.equal(identity.displayName(guild.id), 'زيرون');
  // رفض الصورة => لقب/bio فقط مع تحذير
  let n = 0;
  const client2 = { rest: { patch: async () => { n++; if (n === 1) throw new Error('Missing Permissions'); return {}; } } };
  const r2 = await identity.applyIdentity(client2, guild, { nick: 'زيرون ٢', avatarUrl: 'https://cdn.example.com/a.png' }, { fetchImpl: fakeFetch });
  assert.equal(r2.avatarBannerApplied, false);
  assert.match(r2.warning, /رفض/);
});

test('panel: simulate does not save, feature fix, audit diff, clone sanitizes ids', () => {
  const guild = fakeGuild('910000000000000006');
  guild.channels.cache.set('chan-ok', { id: 'chan-ok', name: 'عام', type: 0 });
  const G = db.guild(guild.id);
  G.xpCfg = { enabled: true, messageXpMin: 15, messageXpMax: 25, roleRewards: { 5: 'gone-role' } };
  const sim = panel.simulate(guild, G, { xpCfg: { ...G.xpCfg, enabled: false, voiceXpPerMinute: 7 }, welcome: { channel: null, message: 'أهلاً {user} في {server}' } });
  assert.equal(sim.willSave, false);
  assert.ok(sim.changes.some((c) => c.path === 'xpCfg.enabled' && c.to === false));
  assert.ok(sim.warnings.length >= 2);
  assert.equal(G.xpCfg.enabled, true); // لم يُحفظ
  const features = panel.featureStatus(guild, G);
  assert.equal(features.find((f) => f.key === 'role-rewards').status, 'missing');
  const msg = panel.fixFeature(guild, G, 'role-rewards');
  assert.match(msg, /حذف 1/);
  assert.deepEqual(G.xpCfg.roleRewards, {});
  const entry = panel.audit(G, { id: 'admin1', username: 'أدمن' }, 'اختبار', panel.diffValues({ a: 1, token: 'x' }, { a: 2, token: 'y' }));
  assert.equal(entry.changes.find((c) => c.path === 'a').to, 2);
  assert.equal(entry.changes.find((c) => c.path === 'token').to, '[محجوب]');
  assert.equal(panel.auditLog(G)[0].username, 'أدمن');
  const source = { welcome: { channel: 'missing-chan', message: 'هلا', role: 'missing-role' }, xpCfg: { enabled: true, roleRewards: { 2: 'gone' } }, customCommands: { قوانين: { response: 'x', enabled: true } } };
  const cloned = panel.cloneSettings(source, guild);
  assert.equal(cloned.settings.welcome.channel, null);
  assert.deepEqual(cloned.settings.xpCfg.roleRewards, {});
  assert.ok(cloned.settings.customCommands['قوانين']);
  assert.ok(cloned.notes.length >= 2);
});

test('dashboard buttons link to feature section; validate voice/counters/identity settings', () => {
  assert.equal(util.dashboardUrl('123', 'analytics'), 'https://bot.example.com/dashboard?guild=123#analytics');
  const row = util.dashboardButton('123', 'backups');
  assert.ok(row);
  const guild = fakeGuild('910000000000000007');
  guild.channels.cache.set('123456789012345678', { id: '123456789012345678', name: 'عام', type: 0 });
  guild.roles.cache.set('123456789012345679', { id: '123456789012345679', name: 'R' });
  const clean = dashboard.validateSettings(guild, {
    xpCfg: { voiceEnabled: true, voiceXpPerMinute: 9, voiceRequireOthers: false, roleRewardsMode: 'replace', roleRewards: { 5: '123456789012345679', 6: 'bad' } },
    statsCfg: { enabled: true, channel: '123456789012345678', counters: { enabled: true, membersChannel: '123456789012345678', messagesChannel: 'bad', intervalMin: 1 } },
    identity: { nick: 'زيرون', avatarUrl: 'https://cdn.example.com/a.png', accentColor: '10b981' },
  });
  assert.equal(clean.xpCfg.voiceXpPerMinute, 9);
  assert.equal(clean.xpCfg.roleRewardsMode, 'replace');
  assert.deepEqual(clean.xpCfg.roleRewards, { 5: '123456789012345679' });
  assert.equal(clean.statsCfg.counters.membersChannel, '123456789012345678');
  assert.equal(clean.statsCfg.counters.messagesChannel, null);
  assert.equal(clean.statsCfg.counters.intervalMin, 5);
  assert.equal(clean.identity.accentColor, '#10b981');
});
