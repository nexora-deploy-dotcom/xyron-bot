// ألعاب إضافية: ثقافية، XO، حجر ورقة مقص، تخمين أرقام، وبطولات XP.
// لا تضيف أوامر slash جديدة؛ تُستدعى من subcommands داخل /العاب.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, Events } = require('discord.js');
const db = require('../db');
const { emb, sleep, isStaff } = require('../util');
const bank = require('./bank');
const xp = require('../xp');
const logger = require('../logger');
const st = require('../gamestate');
const logic = require('../gameLogic');

const EPH = MessageFlags.Ephemeral;
const GS = (G) => (G.games ??= { reward: 0, logos: [], participationXp: 20, winXp: 75, speedRoundWinXp: 15, quizRoundXp: 20, tournamentWinXp: 300, tournamentPrizeCoins: 0 });

function precheck(ctx) {
  const G = GS(db.guild(ctx.guild.id));
  if (G.channel && G.channel !== ctx.channel.id) return `الألعاب تشتغل في <#${G.channel}> فقط.`;
  if (G.hostRole && !ctx.member.roles.cache.has(G.hostRole) && !isStaff(ctx.member)) return `تنظيم الألعاب لرتبة <@&${G.hostRole}> فقط.`;
  if (st.active.has(ctx.channel.id)) return 'فيه لعبة شغالة في هذا الروم حالياً. (/العاب ايقاف)';
  return null;
}
function newGame(ctx, type, extra = {}) {
  const g = { id: 'p' + ++st.counter, type, guildId: ctx.guild.id, channel: ctx.channel, host: ctx.user.id, players: [ctx.user.id], started: true, ...extra };
  st.active.set(ctx.channel.id, g);
  st.games.set(g.id, g);
  return g;
}
function cleanup(g) {
  clearTimeout(g.timer);
  clearTimeout(g.lobbyTimer);
  if (st.active.get(g.channel.id) === g) st.active.delete(g.channel.id);
  st.games.delete(g.id);
}
async function award(g, winners, players, opts = {}) {
  const G = GS(db.guild(g.guildId));
  const uniquePlayers = [...new Set(players || winners || [])].filter(Boolean);
  const uniqueWinners = [...new Set(winners || [])].filter(Boolean);
  for (const id of uniquePlayers) {
    await xp.awardXpInGuild(g.channel.guild, id, opts.participationXp ?? G.participationXp ?? 20, 'game-participation', g.channel).catch(logger.catch('play-xp-participation'));
  }
  for (const id of uniqueWinners) {
    await xp.awardXpInGuild(g.channel.guild, id, opts.winXp ?? G.winXp ?? 75, opts.source || 'game-win', g.channel).catch(logger.catch('play-xp-win'));
    const coins = opts.coins ?? G.reward ?? 0;
    if (coins > 0) bank.add(g.guildId, id, coins);
  }
  return { participationXp: opts.participationXp ?? G.participationXp ?? 20, winXp: opts.winXp ?? G.winXp ?? 75, coins: opts.coins ?? G.reward ?? 0 };
}
function scoresText(scores) {
  const rows = Object.entries(scores || {}).sort((a, b) => b[1] - a[1]);
  return rows.length ? rows.map(([id, n], i) => `${['🥇', '🥈', '🥉'][i] || `**${i + 1}.**`} <@${id}> — **${n}** نقطة`).join('\n') : 'لا توجد نقاط بعد.';
}

// ---------------- أسئلة ثقافية وبطولة ----------------
async function runQuizLike(g, { tournament = false } = {}) {
  const G = GS(db.guild(g.guildId));
  const scores = {};
  const participants = new Set(g.players || []);
  for (let round = 1; round <= g.rounds && !g.stopped; round++) {
    const item = logic.quizRound();
    g.current = { ...item, answeredBy: new Set(), locked: false };
    const letters = ['أ', 'ب', 'ج', 'د'];
    const row = new ActionRowBuilder().addComponents(item.choices.map((c, i) => new ButtonBuilder()
      .setCustomId(`play:quiz:${g.id}:${i}`)
      .setLabel(`${letters[i]}. ${c.text}`.slice(0, 80))
      .setStyle(ButtonStyle.Primary)));
    const msg = await g.channel.send({
      embeds: [emb(`**${item.q}**\n\n${item.choices.map((c, i) => `**${letters[i]}.** ${c.text}`).join('\n')}\n\nأول إجابة صحيحة تكسب نقطة. عندك 25 ثانية.`, `${tournament ? '🏆 بطولة ثقافية' : '🧠 أسئلة ثقافية'} — جولة ${round}/${g.rounds}`)],
      components: [row],
    }).catch(logger.catch('quiz-send'));
    g.current.message = msg;
    const winner = await new Promise((resolve) => {
      g.resolve = resolve;
      g.timer = setTimeout(() => resolve(null), 25000);
    });
    clearTimeout(g.timer);
    g.resolve = null;
    if (msg) await msg.edit({ components: [] }).catch(logger.catch('quiz-disable'));
    if (g.stopped) return null;
    for (const id of g.current.answeredBy) participants.add(id);
    if (winner) {
      scores[winner] = (scores[winner] || 0) + 1;
      await xp.awardXpInGuild(g.channel.guild, winner, G.quizRoundXp ?? G.speedRoundWinXp ?? 20, 'quiz-round-win', g.channel).catch(logger.catch('quiz-xp'));
      await g.channel.send(`✅ <@${winner}> جاوب صح وكسب نقطة! الإجابة: **${item.choices[item.answerIndex].text}**`).catch(logger.catch('quiz-result'));
    } else {
      await g.channel.send(`⌛ انتهى الوقت. الإجابة الصحيحة: **${item.choices[item.answerIndex].text}**`).catch(logger.catch('quiz-timeout'));
    }
    g.current = null;
    if (round < g.rounds) await sleep(1800);
  }
  if (g.stopped) return null;
  const standings = logic.tournamentStandings(Object.fromEntries(Object.entries(scores).map(([id, points]) => [id, { points, wins: 0 }])));
  const top = standings[0]?.points || 0;
  const winners = top ? standings.filter((x) => x.points === top).map((x) => x.id) : [];
  if (tournament) {
    const prizeXp = g.prizeXp ?? G.tournamentWinXp ?? 300;
    const prizeCoins = g.prizeCoins ?? G.tournamentPrizeCoins ?? 0;
    const eachCoins = winners.length && prizeCoins ? Math.floor(prizeCoins / winners.length) : 0;
    await award(g, winners, [...participants], { winXp: prizeXp, coins: eachCoins, source: 'tournament-win' });
    logic.recordTournament(db.guild(g.guildId), {
      title: g.title || 'بطولة ثقافية', winnerId: winners[0] || null, winners,
      standings: standings.map((x) => ({ id: x.id, points: x.points })), prizeXp, prizeCoins,
    });
    db.save();
    await g.channel.send({ embeds: [emb(`${scoresText(scores)}\n\n🏆 **بطل البطولة:** ${winners.length ? winners.map((id) => `<@${id}>`).join(' ') : 'لا يوجد فائز'}\n⭐ جائزة XP: +${prizeXp}${eachCoins ? `\n💰 جائزة البنك: ${bank.money(g.guildId, eachCoins)}` : ''}`, '🏆 نتائج البطولة')] }).catch(logger.catch('tournament-result'));
  } else {
    const got = await award(g, winners, [...participants], { source: 'game-win' });
    await g.channel.send({ embeds: [emb(`${scoresText(scores)}\n\n🎉 **الفائز:** ${winners.length ? winners.map((id) => `<@${id}>`).join(' ') : 'لا يوجد'}\n⭐ XP: مشاركة +${got.participationXp} / فوز +${got.winXp}${got.coins ? ` / ${bank.money(g.guildId, got.coins)}` : ''}`, '🧠 نتائج الأسئلة الثقافية')] }).catch(logger.catch('quiz-final'));
  }
  return { scores, winners, participants: [...participants] };
}

async function startQuiz(ctx) {
  const e = precheck(ctx); if (e) return ctx.err(e);
  const g = newGame(ctx, 'quiz', { rounds: ctx.args.rounds || 5, players: [] });
  await ctx.ok('بدأت الأسئلة الثقافية! جاوب من الأزرار.');
  try { await runQuizLike(g); } catch (err) { logger.error('quiz', err); } finally { cleanup(g); }
  return null;
}

function tournamentLobbyPayload(g) {
  return {
    embeds: [emb(`**المنظم:** <@${g.host}>\n**اللاعبين (${g.players.length}/25):** ${g.players.map((p) => `<@${p}>`).join(' ')}\n**الجولات:** ${g.rounds}\n**جائزة XP للبطل:** +${g.prizeXp}${g.prizeCoins ? `\n**جائزة البنك:** ${bank.money(g.guildId, g.prizeCoins)}` : ''}\n\nاضغط دخول، والمنظم يبدأ وقت ما يجهز. تبدأ تلقائياً بعد دقيقتين لو اكتمل لاعبان على الأقل.`, '🏆 بطولة أسئلة ثقافية')],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`play:tjoin:${g.id}`).setLabel('دخول البطولة').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`play:tleave:${g.id}`).setLabel('خروج').setEmoji('🚪').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`play:tstart:${g.id}`).setLabel('ابدأ').setEmoji('▶️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`play:tcancel:${g.id}`).setLabel('إلغاء').setEmoji('✖️').setStyle(ButtonStyle.Danger),
    )],
  };
}
async function startTournamentGame(g) {
  if (g.startedTournament) return;
  g.startedTournament = true;
  clearTimeout(g.lobbyTimer);
  if (g.msg) await g.msg.edit({ components: [] }).catch(logger.catch('tournament-lobby-disable'));
  await g.channel.send({ embeds: [emb(`بدأت البطولة بـ **${g.players.length}** لاعب. ركزوا، أول إجابة صحيحة في كل جولة تكسب نقطة!`, '🏆 البطولة بدأت')] }).catch(logger.catch('tournament-start'));
  try { await runQuizLike(g, { tournament: true }); } catch (err) { logger.error('tournament', err); } finally { cleanup(g); }
}
async function startTournament(ctx) {
  const e = precheck(ctx); if (e) return ctx.err(e);
  const G = GS(db.guild(ctx.guild.id));
  const g = newGame(ctx, 'tournament', {
    rounds: ctx.args.rounds || 10,
    prizeXp: ctx.args['prize-xp'] ?? G.tournamentWinXp ?? 300,
    prizeCoins: ctx.args['prize-coins'] ?? G.tournamentPrizeCoins ?? 0,
    title: ctx.args.title || 'بطولة أسئلة ثقافية',
    started: false,
  });
  try { g.msg = await ctx.channel.send(tournamentLobbyPayload(g)); } catch (err) { cleanup(g); return ctx.err('تعذر فتح البطولة: ' + err.message); }
  g.lobbyTimer = setTimeout(() => {
    if (g.stopped || g.startedTournament) return;
    if (g.players.length >= 2) startTournamentGame(g);
    else { g.channel.send('🏆 اتلغت البطولة لعدم اكتمال لاعبين على الأقل.').catch(logger.catch('tournament-cancel')); cleanup(g); }
  }, 120000);
  return ctx.ok('تم فتح لوبي البطولة. اضغط دخول، والمنظم يقدر يبدأ من الزر.');
}
function tournamentTop(ctx) {
  const store = db.guild(ctx.guild.id).tournaments || { leaderboard: {}, history: [] };
  const rows = Object.entries(store.leaderboard || {})
    .map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => (b.wins - a.wins) || (b.points - a.points))
    .slice(0, 10)
    .map((r, i) => `${['🥇', '🥈', '🥉'][i] || `**${i + 1}.**`} <@${r.id}> — 🏆 ${r.wins || 0} بطولة — ${r.points || 0} نقطة — مشاركات ${r.plays || 0}`);
  const last = store.history?.[0];
  return ctx.reply({ embeds: [emb(`${rows.join('\n') || 'لا توجد بطولات مسجلة بعد.'}${last ? `\n\n**آخر بطولة:** ${last.title || 'بطولة'} — الفائز ${last.winnerId ? `<@${last.winnerId}>` : 'لا يوجد'}` : ''}`, '🏆 توب البطولات')] });
}

// ---------------- XO ----------------
function xoPayload(g, note) {
  const symbols = { X: '❌', O: '⭕' };
  const rows = [];
  for (let r = 0; r < 3; r++) {
    rows.push(new ActionRowBuilder().addComponents([0, 1, 2].map((c) => {
      const i = r * 3 + c;
      const v = g.board[i];
      return new ButtonBuilder()
        .setCustomId(`play:xo:${g.id}:${i}`)
        .setLabel(v ? symbols[v] : '⬜')
        .setStyle(v === 'X' ? ButtonStyle.Danger : v === 'O' ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(!!v || !!g.finished);
    })));
  }
  const turnId = g.turn === 'X' ? g.players[0] : g.players[1];
  return {
    embeds: [emb(`❌ <@${g.players[0]}> ضد ⭕ <@${g.players[1]}>\n${note || (g.finished ? 'انتهت اللعبة.' : `الدور على <@${turnId}> (${symbols[g.turn]})`)}`, '❌⭕ XO')],
    components: rows,
  };
}
async function finishXo(g, result) {
  g.finished = true;
  const winnerId = result.winner === 'X' ? g.players[0] : result.winner === 'O' ? g.players[1] : null;
  const got = await award(g, winnerId ? [winnerId] : [], g.players);
  const note = winnerId ? `🎉 فاز <@${winnerId}>! ⭐ XP فوز +${got.winXp}${got.coins ? ` و${bank.money(g.guildId, got.coins)}` : ''}` : '🤝 تعادل! XP مشاركة للاثنين.';
  if (g.msg) await g.msg.edit(xoPayload(g, note)).catch(logger.catch('xo-finish'));
  cleanup(g);
}
async function startXo(ctx) {
  const e = precheck(ctx); if (e) return ctx.err(e);
  const opponent = ctx.args.opponent;
  if (!opponent || opponent.id === ctx.user.id) return ctx.err('اختار خصم غيرك للعب XO.');
  if (opponent.bot) return ctx.err('ما تقدر تلعب XO ضد بوت من هذا الأمر، اختار عضو.');
  const g = newGame(ctx, 'xo', { players: [ctx.user.id, opponent.id], board: Array(9).fill(null), turn: 'X', accepted: false, started: false });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`play:xoaccept:${g.id}`).setLabel('قبول التحدي').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`play:xodecline:${g.id}`).setLabel('رفض').setEmoji('✖️').setStyle(ButtonStyle.Danger),
  );
  g.msg = await ctx.channel.send({ content: `<@${opponent.id}>`, embeds: [emb(`<@${ctx.user.id}> يتحداك في XO ❌⭕\nعندك دقيقة تقبل أو ترفض.`, 'تحدي XO')], components: [row], allowedMentions: { users: [opponent.id] } }).catch(logger.catch('xo-challenge'));
  g.timer = setTimeout(() => {
    if (!g.accepted && !g.stopped) {
      if (g.msg) g.msg.edit({ embeds: [emb('⌛ انتهى وقت قبول تحدي XO.', '❌⭕ XO')], components: [] }).catch(logger.catch('xo-timeout'));
      cleanup(g);
    }
  }, 60000);
  return ctx.ok('تم إرسال تحدي XO.');
}

// ---------------- حجر ورقة مقص ----------------
function rpsRow(g) {
  return new ActionRowBuilder().addComponents(Object.entries(logic.RPS).map(([key, v]) => new ButtonBuilder()
    .setCustomId(`play:rps:${g.id}:${key}`).setLabel(v.label).setEmoji(v.emoji).setStyle(ButtonStyle.Primary)));
}
async function resolveRps(g) {
  const [aId, bId] = g.players;
  const a = g.choices[aId];
  const b = g.vsBot ? g.botChoice : g.choices[bId];
  if (!a || !b) return;
  const result = logic.rpsWinner(a, b);
  const aText = `${logic.RPS[a].emoji} ${logic.RPS[a].label}`;
  const bText = `${logic.RPS[b].emoji} ${logic.RPS[b].label}`;
  if (result === 'draw') {
    g.choices = {};
    g.botChoice = null;
    if (g.msg) await g.msg.edit({ components: [] }).catch(logger.catch('rps-draw-disable'));
    g.msg = await g.channel.send({ embeds: [emb(`<@${aId}> اختار ${aText}\n${g.vsBot ? 'البوت' : `<@${bId}>`} اختار ${bText}\n\n🤝 تعادل! اختاروا مرة ثانية.`, '🪨📄✂️ حجر ورقة مقص')], components: [rpsRow(g)] }).catch(logger.catch('rps-draw'));
    clearTimeout(g.timer);
    g.timer = setTimeout(() => { if (!g.stopped) { g.channel.send('⌛ انتهت لعبة حجر ورقة مقص لعدم اكتمال الاختيارات.').catch(logger.catch('rps-timeout')); cleanup(g); } }, 120000);
    return;
  }
  const winnerId = result === 'a' ? aId : (g.vsBot ? null : bId);
  const got = await award(g, winnerId ? [winnerId] : [], g.vsBot ? [aId] : g.players);
  if (g.msg) await g.msg.edit({ components: [] }).catch(logger.catch('rps-disable'));
  await g.channel.send({ embeds: [emb(`<@${aId}> اختار ${aText}\n${g.vsBot ? '🤖 البوت' : `<@${bId}>`} اختار ${bText}\n\n${winnerId ? `🎉 فاز <@${winnerId}>! ⭐ XP فوز +${got.winXp}${got.coins ? ` و${bank.money(g.guildId, got.coins)}` : ''}` : '🤖 فاز البوت! حظ أوفر المرة الجاية.'}`, '🪨📄✂️ حجر ورقة مقص')] }).catch(logger.catch('rps-result'));
  cleanup(g);
}
async function startRps(ctx) {
  const e = precheck(ctx); if (e) return ctx.err(e);
  const opponent = ctx.args.opponent;
  if (opponent?.id === ctx.user.id) return ctx.err('اختار خصم غيرك أو العب ضد البوت بدون خصم.');
  const vsBot = !opponent || opponent.bot;
  const g = newGame(ctx, 'rps', { players: vsBot ? [ctx.user.id] : [ctx.user.id, opponent.id], choices: {}, vsBot, botChoice: null });
  g.msg = await ctx.channel.send({
    content: vsBot ? undefined : `<@${opponent.id}>`,
    embeds: [emb(vsBot ? `<@${ctx.user.id}> ضد البوت 🤖\nاختار حجر أو ورقة أو مقص.` : `<@${ctx.user.id}> ضد <@${opponent.id}>\nكل واحد يختار من الأزرار، والاختيار سري لحد ما الاثنين يختاروا.`, '🪨📄✂️ حجر ورقة مقص')],
    components: [rpsRow(g)],
    allowedMentions: vsBot ? { parse: [] } : { users: [opponent.id] },
  }).catch(logger.catch('rps-start'));
  g.timer = setTimeout(() => { if (!g.stopped) { g.channel.send('⌛ انتهت لعبة حجر ورقة مقص لعدم اكتمال الاختيارات.').catch(logger.catch('rps-timeout')); cleanup(g); } }, 120000);
  return ctx.ok('بدأت حجر ورقة مقص.');
}

// ---------------- تخمين أرقام ----------------
async function startGuess(ctx) {
  const e = precheck(ctx); if (e) return ctx.err(e);
  const max = Math.max(10, Math.min(10000, ctx.args.max || 100));
  const g = newGame(ctx, 'guess', { players: [], secret: 1 + Math.floor(Math.random() * max), max, attempts: 0, participants: new Set() });
  await ctx.ok('بدأ تخمين الأرقام!');
  await g.channel.send({ embeds: [emb(`خمّن الرقم من **1** إلى **${max}** بكتابة الرقم في الشات.\nهقولك أكبر أو أصغر، وأول واحد يجيبه يكسب XP. عندكم 3 دقائق.`, '🔢 تخمين أرقام')] }).catch(logger.catch('guess-start'));
  g.timer = setTimeout(async () => {
    if (g.stopped) return;
    await g.channel.send(`⌛ انتهى الوقت! الرقم كان **${g.secret}**.`).catch(logger.catch('guess-timeout'));
    const players = [...g.participants];
    if (players.length) await award(g, [], players);
    cleanup(g);
  }, 180000);
  return null;
}
async function onMessage(m) {
  if (m.author.bot || !m.guild) return;
  const g = st.active.get(m.channelId);
  if (!g || g.type !== 'guess' || g.stopped) return;
  const text = m.content.trim();
  if (!/^\d+$/.test(text)) return;
  const guess = Number(text);
  if (guess < 1 || guess > g.max) return;
  g.participants.add(m.author.id);
  g.attempts++;
  const hint = logic.guessHint(g.secret, guess);
  if (hint === 'correct') {
    g.stopped = true;
    clearTimeout(g.timer);
    const got = await award(g, [m.author.id], [...g.participants]);
    await m.reply({ content: `🎉 صح يا <@${m.author.id}>! الرقم هو **${g.secret}** بعد ${g.attempts} محاولة. ⭐ XP فوز +${got.winXp}${got.coins ? ` و${bank.money(g.guildId, got.coins)}` : ''}`, allowedMentions: { users: [m.author.id], repliedUser: false } }).catch(logger.catch('guess-win'));
    cleanup(g);
  } else {
    await m.reply({ content: hint === 'higher' ? '⬆️ أكبر من كده' : '⬇️ أصغر من كده', allowedMentions: { repliedUser: false } }).catch(logger.catch('guess-hint'));
  }
}

// ---------------- مكونات ----------------
async function onComponent(i) {
  const [, action, gid, arg] = i.customId.split(':');
  const g = st.games.get(gid);
  if (!g) return i.reply({ content: 'هذي اللعبة انتهت.', flags: EPH });
  const uid = i.user.id;

  if (action === 'quiz') {
    if (!g.current || g.current.locked) return i.reply({ content: 'انتهت الجولة.', flags: EPH });
    if (g.players?.length && g.type === 'tournament' && !g.players.includes(uid)) return i.reply({ content: 'أنت مو داخل البطولة، اضغط دخول في اللوبي قبل البدء.', flags: EPH });
    g.current.answeredBy.add(uid);
    const idx = Number(arg);
    if (idx === g.current.answerIndex) {
      g.current.locked = true;
      const resolve = g.resolve; g.resolve = null;
      await i.reply({ content: '✅ إجابة صحيحة! أنت أول واحد.', flags: EPH }).catch(logger.catch('quiz-answer'));
      if (resolve) resolve(uid);
      return null;
    }
    return i.reply({ content: '❌ إجابة غلط، استنى الجولة الجاية.', flags: EPH });
  }

  if (action === 'tjoin' || action === 'tleave' || action === 'tstart' || action === 'tcancel') {
    if (g.startedTournament) return i.reply({ content: 'البطولة بدأت.', flags: EPH });
    if (action === 'tjoin') {
      if (g.players.includes(uid)) return i.reply({ content: 'أنت داخل البطولة بالفعل.', flags: EPH });
      if (g.players.length >= 25) return i.reply({ content: 'البطولة مكتملة (25).', flags: EPH });
      g.players.push(uid);
      return i.update(tournamentLobbyPayload(g));
    }
    if (action === 'tleave') {
      if (uid === g.host) return i.reply({ content: 'المنظم ما يقدر يطلع، استخدم إلغاء.', flags: EPH });
      const k = g.players.indexOf(uid);
      if (k < 0) return i.reply({ content: 'أنت مو داخل البطولة.', flags: EPH });
      g.players.splice(k, 1);
      return i.update(tournamentLobbyPayload(g));
    }
    if (uid !== g.host && !isStaff(i.member)) return i.reply({ content: 'هذا الزر للمنظم أو الإدارة فقط.', flags: EPH });
    if (action === 'tcancel') {
      g.stopped = true;
      await i.update({ embeds: [emb('تم إلغاء البطولة.', '🏆 بطولة')], components: [] }).catch(logger.catch('tournament-cancel-ui'));
      cleanup(g);
      return null;
    }
    if (g.players.length < 2) return i.reply({ content: 'لازم لاعبين على الأقل لبدء البطولة.', flags: EPH });
    await i.deferUpdate().catch(logger.catch('tournament-start-ui'));
    return startTournamentGame(g);
  }

  if (action === 'xoaccept' || action === 'xodecline') {
    if (uid !== g.players[1]) return i.reply({ content: 'التحدي مو لك.', flags: EPH });
    clearTimeout(g.timer);
    if (action === 'xodecline') {
      await i.update({ embeds: [emb(`رفض <@${uid}> تحدي XO.`, '❌⭕ XO')], components: [] }).catch(logger.catch('xo-decline'));
      cleanup(g);
      return null;
    }
    g.accepted = true; g.started = true;
    g.msg = i.message;
    return i.update(xoPayload(g));
  }
  if (action === 'xo') {
    if (!g.accepted || g.finished) return i.reply({ content: 'اللعبة مو شغالة.', flags: EPH });
    const expected = g.turn === 'X' ? g.players[0] : g.players[1];
    if (uid !== expected) return i.reply({ content: `مو دورك، الدور على <@${expected}>.`, flags: EPH });
    const next = logic.xoMove(g.board, Number(arg), g.turn);
    if (!next) return i.reply({ content: 'المربع ده مشغول.', flags: EPH });
    g.board = next;
    const result = logic.xoWinner(g.board);
    g.msg = i.message;
    if (result) {
      await i.deferUpdate().catch(logger.catch('xo-move'));
      return finishXo(g, result);
    }
    g.turn = g.turn === 'X' ? 'O' : 'X';
    return i.update(xoPayload(g));
  }

  if (action === 'rps') {
    if (!g.players.includes(uid)) return i.reply({ content: 'أنت مو لاعب في هذي اللعبة.', flags: EPH });
    if (g.choices[uid]) return i.reply({ content: 'أنت اخترت بالفعل، استنى الخصم.', flags: EPH });
    if (!logic.RPS[arg]) return i.reply({ content: 'اختيار غير صالح.', flags: EPH });
    g.choices[uid] = arg;
    if (g.vsBot) g.botChoice = ['rock', 'paper', 'scissors'][Math.floor(Math.random() * 3)];
    await i.reply({ content: `اخترت ${logic.RPS[arg].emoji} ${logic.RPS[arg].label}. ${g.vsBot || Object.keys(g.choices).length >= 2 ? 'بنحسب النتيجة...' : 'استنى اختيار الخصم.'}`, flags: EPH }).catch(logger.catch('rps-choice'));
    if (g.vsBot || Object.keys(g.choices).length >= 2) {
      clearTimeout(g.timer);
      await resolveRps(g);
    }
    return null;
  }
  return null;
}

function init(client) { client.on(Events.MessageCreate, (m) => onMessage(m).catch((e) => logger.error('play-message', e))); }

module.exports = {
  ns: 'play', commands: [], init, onComponent, onMessage,
  startQuiz, startTournament, tournamentTop, startXo, startRps, startGuess,
  _logic: logic,
};
