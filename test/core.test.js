process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'server-bot-test-'));
process.env.BROADCAST_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.CLIENT_ID = '123456789012345678';
const test = require('node:test');
const assert = require('node:assert/strict');

const vault = require('../src/crypto');
const xp = require('../src/xp');
const stats = require('../src/stats');
const bank = require('../src/modules/bank');
const { makeWelcomeCard } = require('../src/welcomeCard');
const dashboard = require('../src/dashboard');
const extras = require('../src/modules/extras');

test('broadcast token encryption roundtrip and no plaintext', () => {
  const enc = vault.encrypt('secret-token-value');
  assert.ok(enc.startsWith('v1:'));
  assert.ok(!enc.includes('secret-token-value'));
  assert.equal(vault.decrypt(enc), 'secret-token-value');
});

test('XP levels, game participation/win sources, and bank reward amount', () => {
  assert.equal(xp.levelFromXp(0), 1);
  assert.equal(xp.levelFromXp(100), 2);
  assert.equal(xp.levelFromXp(400), 3);
  const gid = '111111111111111111';
  let r = xp.awardXp(gid, '222222222222222222', 20, 'game-participation');
  assert.equal(r.level, 1);
  r = xp.awardXp(gid, '222222222222222222', 75, 'game-win');
  assert.equal(r.xp, 95);
  r = xp.awardXp(gid, '222222222222222222', 15, 'speed-round-win');
  assert.equal(r.level, 2);
  assert.equal(r.levelsGained, 1);
  assert.equal(r.coins, 100);
  const rec = xp.userRec(require('../src/db').guild(gid), '222222222222222222');
  assert.equal(rec.gamePlays, 1);
  assert.equal(rec.gameWins, 2);
});

test('server stats daily/weekly activity and top users', () => {
  const gid = '333333333333333333';
  const d = new Date('2026-12-26T12:00:00Z');
  stats.recordMessage(gid, 'u1', 'c1', d);
  stats.recordMessage(gid, 'u1', 'c1', d);
  stats.recordMessage(gid, 'u2', 'c2', d);
  stats.recordMember(gid, 'join', d);
  stats.recordMember(gid, 'leave', d);
  const s = stats.summary(gid, d);
  assert.equal(s.today.messages, 3);
  assert.equal(s.week.messages, 3);
  assert.equal(s.today.joins, 1);
  assert.equal(s.today.leaves, 1);
  assert.deepEqual(s.topToday[0], { id: 'u1', count: 2 });
  assert.match(stats.weekKey(d), /^\d{4}-W\d{2}$/);
});

test('bank transfer is atomic and rejects invalid amounts', () => {
  const gid = '444444444444444444';
  assert.equal(bank.add(gid, 'a', 100), true);
  assert.equal(bank.transfer(gid, 'a', 'b', 40), true);
  assert.equal(bank.bal(gid, 'a'), 60);
  assert.equal(bank.bal(gid, 'b'), 40);
  assert.equal(bank.transfer(gid, 'a', 'b', 1000), false);
  assert.equal(bank.bal(gid, 'a'), 60);
  assert.equal(bank.add(gid, 'a', -5), false);
});

test('welcome card is a PNG', () => {
  const png = makeWelcomeCard({ username: 'Test', server: 'Server', count: 10 });
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(png.length > 1000);
});

test('dashboard invite URL uses bot scopes and non-admin permissions', () => {
  const url = new URL(dashboard.inviteUrl('555555555555555555'));
  assert.equal(url.origin + url.pathname, 'https://discord.com/oauth2/authorize');
  assert.equal(url.searchParams.get('client_id'), '123456789012345678');
  assert.equal(url.searchParams.get('scope'), 'bot applications.commands');
  assert.equal(url.searchParams.get('guild_id'), '555555555555555555');
  const bits = BigInt(url.searchParams.get('permissions'));
  assert.equal(bits & 0x8n, 0n); // not Administrator
  assert.ok(bits > 0n);
  assert.equal(dashboard.canManageGuild({ owner: false, permissions: '32' }), true); // ManageGuild
  assert.equal(dashboard.canManageGuild({ owner: false, permissions: '0' }), false);
});

test('custom command names reject reserved commands', () => {
  assert.equal(extras.validCustomName('قوانين'), true);
  assert.equal(extras.validCustomName('ban'), false);
  assert.equal(extras.validCustomName('اسم فيه مسافة'), false);
});

test('slash command count stays within Discord limit', () => {
  const registry = require('../src/registry');
  registry.load({ on() {} });
  assert.ok(registry.slash.size <= 100, `slash=${registry.slash.size}`);
  const core = require('../src/core');
  const bodies = [...registry.slash.values()].map(core.buildSlash);
  assert.equal(bodies.length, registry.slash.size);
});

test('Xyron Bot name is configurable with Xyron Bot default', () => {
  delete require.cache[require.resolve('../src/settings')];
  const settings = require('../src/settings');
  assert.equal(settings.botName, process.env.BOT_NAME || 'Xyron Bot');
});

test('greetings match salam, back, morning and respect cooldown/custom override', () => {
  const greetings = require('../src/greetings');
  const G = {};
  assert.equal(greetings.matchGreeting('السلام عليكم', G).rule.id, 'salam-full');
  assert.equal(greetings.matchGreeting('باك', G).rule.id, 'back');
  assert.match(greetings.renderReply(greetings.matchGreeting('باك', G).rule, { id: '42', user: { username: 'u' }, guild: { name: 'G' } }, G, () => 0), /ولكم باك نورت <@42>/);
  assert.equal(greetings.matchGreeting('صباح الخير يا شباب', G).rule.id, 'morning');
  assert.equal(greetings.matchGreeting('هذا كلام طويل عن السلام عليكم في سياق نقاش لا يحتاج رد تلقائي ابدا', G), null);
  assert.equal(greetings.shouldReply('g1', 'c1', 'u1', 'back', G, 100000), true);
  assert.equal(greetings.shouldReply('g1', 'c1', 'u1', 'back', G, 101000), false);
  const custom = { greetings: { enabled: true, custom: [{ trigger: 'باك', reply: 'نورتنا {user}', exact: true }] } };
  assert.equal(greetings.matchGreeting('باك', custom).rule.replies[0], 'نورتنا {user}');
});

test('new game logic: quiz, rps, xo, guess, tournament standings', () => {
  const logic = require('../src/gameLogic');
  const q = logic.quizRound(() => 0);
  assert.equal(q.choices.length, 4);
  assert.equal(q.choices[q.answerIndex].correct, true);
  assert.equal(logic.rpsWinner('rock', 'scissors'), 'a');
  assert.equal(logic.rpsWinner('paper', 'scissors'), 'b');
  assert.equal(logic.rpsWinner('paper', 'paper'), 'draw');
  assert.equal(logic.xoWinner(['X','X','X',null,'O',null,'O',null,null]).winner, 'X');
  assert.equal(logic.xoWinner(['X','O','X','X','O','O','O','X','X']).winner, 'draw');
  assert.deepEqual(logic.xoMove(Array(9).fill(null), 4, 'O')[4], 'O');
  assert.equal(logic.guessHint(50, 40), 'higher');
  assert.equal(logic.guessHint(50, 60), 'lower');
  const G = {};
  logic.recordTournament(G, { title: 'T', winnerId: 'a', standings: [{ id: 'a', points: 5 }, { id: 'b', points: 3 }] });
  assert.equal(G.tournaments.leaderboard.a.wins, 1);
  assert.equal(G.tournaments.leaderboard.b.points, 3);
});

test('mafia role assignment and win check still work', () => {
  const mafia = require('../src/modules/mafia');
  const players = Array.from({ length: 8 }, (_, i) => String(i + 1));
  const { roles, m } = mafia.assign(players);
  assert.equal(m, 2);
  assert.equal(Object.values(roles).filter((r) => r === 'mafia').length, 2);
  assert.equal(Object.values(roles).filter((r) => r === 'doctor').length, 1);
  assert.equal(Object.values(roles).filter((r) => r === 'detective').length, 1);
  const aliveCitizens = new Set(players.filter((id) => roles[id] !== 'mafia'));
  assert.equal(mafia.checkWin({ alive: aliveCitizens, roles }), 'citizens');
});

test('level card is a PNG and dashboard validates games/greetings/customization', () => {
  const { makeLevelCard } = require('../src/welcomeCard');
  const png = makeLevelCard({ username: 'Xyron', server: 'Guild', level: 7, xp: 3600, intoLevel: 0, needed: 1300, percent: 55, rank: 1, color: '#ff5500', gameWins: 9 });
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const guild = { channels: { cache: new Map([['123456789012345678', {}]]) }, roles: { cache: new Map() } };
  const clean = dashboard.validateSettings(guild, {
    xpCfg: { cardEnabled: true, cardColor: 'ff5500', colorRolesEnabled: true },
    games: { channel: '123456789012345678', reward: 50, participationXp: 20, winXp: 75, quizRoundXp: 25, tournamentWinXp: 500, tournamentPrizeCoins: 1000 },
    greetings: { enabled: true, mention: true, cooldownSec: 45, channelCooldownSec: 10 },
  });
  assert.equal(clean.xpCfg.cardColor, '#ff5500');
  assert.equal(clean.games.tournamentWinXp, 500);
  assert.equal(clean.greetings.cooldownSec, 45);
  const sanitized = dashboard.sanitizeSettings({ games: clean.games, greetings: clean.greetings, keywords: [{ k: 'باك', r: 'ولكم باك نورت {user}' }] });
  assert.equal(sanitized.keywords[0].k, 'باك');
});

test('giveaway: no entry requirements, duplicate/bot blocked, multi winners, reroll excludes previous', () => {
  const gw = require('../src/modules/giveaways');
  const g = gw.normalizeGiveaway({ prize: 'Nitro', winners: 2, entries: [], hostId: 'h' });
  // أي عضو يدخل بدون رتبة/مستوى/رسائل/دعوات
  assert.equal(gw.enter(g, { id: 'u1', bot: false }).ok, true);
  assert.equal(gw.enter(g, { id: 'u2', bot: false }).ok, true);
  assert.equal(gw.enter(g, { id: 'u3', bot: false }).ok, true);
  assert.equal(gw.enter(g, { id: 'u1', bot: false }).already, true);
  assert.equal(gw.enter(g, { id: 'bot1', bot: true }).ok, false);
  assert.deepEqual(g.entries, ['u1', 'u2', 'u3']);
  assert.equal(gw.leave(g, 'u3'), true);
  assert.equal(gw.leave(g, 'u3'), false);
  const winners = gw.pickWinners(['a', 'b', 'c', 'd'], 2, [], () => 0);
  assert.equal(winners.length, 2);
  assert.equal(new Set(winners).size, 2);
  const rerolled = gw.pickWinners(['a', 'b', 'c'], 1, ['a', 'b'], () => 0);
  assert.deepEqual(rerolled, ['c']);
  // لا توجد خيارات شروط دخول في أمر البدء
  const def = gw.commands.find((c) => c.name === 'giveaway');
  const startOpts = def.subs.find((x) => x.name === 'start').options.map((o) => o.name);
  for (const banned of ['role', 'min-level', 'min-messages', 'min-invites', 'level', 'messages', 'invites']) {
    assert.ok(!startOpts.includes(banned), `unexpected requirement option ${banned}`);
  }
  assert.deepEqual(def.subs.map((x) => x.name), ['create', 'start', 'end', 'cancel', 'reroll', 'extend', 'list', 'info', 'history', 'settings']);
});

test('giveaway: congrats messages, manager roles, dashboard settings validation', () => {
  const gw = require('../src/modules/giveaways');
  const c = gw.cfg({});
  assert.equal(c.entryEmoji, '🎉');
  const text = gw.congratsText(c, { prize: 'Nitro', winnersList: ['1', '2'], hostId: '9' }, () => 0);
  assert.match(text, /<@1> <@2>/);
  assert.match(text, /Nitro/);
  const member = { id: 'm', guild: { ownerId: 'owner' }, permissions: { has: () => false }, roles: { cache: new Map([['r1', { id: 'r1' }]]) } };
  // roles.cache.some غير موجودة في Map، نختبر عبر كائن يشبه Collection
  member.roles.cache = [{ id: 'r1' }];
  member.roles.cache.some = Array.prototype.some;
  assert.equal(gw.canManage(member, { giveawayCfg: { managerRoles: ['r1'] } }), true);
  assert.equal(gw.canManage(member, { giveawayCfg: { managerRoles: ['other'] } }), false);
  const guild = { channels: { cache: new Map([['123456789012345678', {}]]) }, roles: { cache: new Map([['123456789012345679', {}]]) } };
  const clean = dashboard.validateSettings(guild, {
    giveawayCfg: { enabled: true, defaultChannel: '123456789012345678', logChannel: 'bad', entryEmoji: '🔥', buttonLabel: 'ادخل', dmWinners: true, managerRoles: ['123456789012345679', 'bad'], congratsMessages: ['مبروك {winners} {prize}'] },
  });
  assert.equal(clean.giveawayCfg.defaultChannel, '123456789012345678');
  assert.equal(clean.giveawayCfg.logChannel, null);
  assert.deepEqual(clean.giveawayCfg.managerRoles, ['123456789012345679']);
  const sanitized = dashboard.sanitizeSettings({
    giveawayCfg: clean.giveawayCfg,
    giveaways: { a: { prize: 'P', entries: ['1'], winners: 1, endsAt: 1, ended: false }, b: { prize: 'Q', entries: [], winners: 1, ended: true } },
    giveawayHistory: [{ id: 'b', prize: 'Q', winners: ['1'], entries: 3, endedAt: 2 }],
  });
  assert.equal(sanitized.giveaways.active.length, 1);
  assert.equal(sanitized.giveaways.history[0].prize, 'Q');
});
