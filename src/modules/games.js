const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags, Events } = require('discord.js');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { emb, sleep, isStaff } = require('../util');
const bank = require('./bank');
const xp = require('../xp');
const logger = require('../logger');
const mafia = require('./mafia');
const play = require('./play');
const st = require('../gamestate');

const EPH = MessageFlags.Ephemeral;
const GS = (G) => { const g=(G.games ??= { reward: 0, logos: [], participationXp: 20, winXp: 75, speedRoundWinXp: 15 }); g.quizRoundXp ??= 20; g.tournamentWinXp ??= 300; g.tournamentPrizeCoins ??= 0; return g; };
const LOGO_DIR = path.join(__dirname, '..', '..', 'data', 'logos');
const NAMES = { roulette: '🔫 روليت', chairs: '🪑 كراسي', mafia: '🕵️ مافيا' };
const LIM = { roulette: { min: 3, max: 25 }, chairs: { min: 3, max: 25 }, mafia: { min: 5, max: 15 } };
const LOBBY_MS = 60000;

const WORDS = ['سيارة', 'مدرسة', 'حديقة', 'كمبيوتر', 'طيارة', 'مكتبة', 'نخلة', 'صحراء', 'قهوة', 'مطعم', 'سفينة', 'هاتف', 'نجمة', 'سحابة', 'مفتاح', 'برمجة', 'ديسكورد', 'بطولة', 'شاشة', 'نافذة', 'مستشفى', 'جامعة', 'مدينة', 'عصفور', 'شلالات',
  'السلام عليكم', 'صباح الخير', 'ما شاء الله', 'سبحان الله', 'بسم الله', 'الحمد لله', 'لا إله إلا الله'];
const CUT = ['مدرسة', 'سيارة', 'حديقة', 'مكتبة', 'طائرة', 'كمبيوتر', 'برمجة', 'قهوة', 'صحراء', 'نجمة', 'مطعم', 'ديسكورد', 'بطولة', 'سفينة', 'مفتاح', 'شاشة', 'نافذة', 'حاسوب', 'مستشفى', 'جامعة', 'مدينة', 'عصفور', 'مهندس', 'طبيبة', 'ملعب'];

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = (s) => String(s || '').toLowerCase().replace(/[\s\u200d\u200b]/g, '');
const nameOf = (g, id) => g.channel.guild.members.cache.get(id)?.displayName || id;

function cleanup(g) {
  clearTimeout(g.timer);
  if (st.active.get(g.channel.id) === g) st.active.delete(g.channel.id);
  st.games.delete(g.id);
}

function payout(g, winners) {
  const G = GS(db.guild(g.guildId));
  const each = g.bet ? Math.floor((g.bet * g.players.length) / winners.length) : G.reward || 0;
  if (each > 0) for (const w of winners) bank.add(g.guildId, w, each);
  return each;
}
async function finish(g, winners, title = '🏆 انتهت اللعبة') {
  const each = payout(g, winners);
  const G = GS(db.guild(g.guildId));
  const guild = g.channel.guild;
  const players = [...new Set(g.players || winners)];
  for (const id of players) {
    await xp.awardXpInGuild(guild, id, G.participationXp ?? 20, 'game-participation', g.channel).catch(logger.catch('game-xp-participation'));
  }
  for (const id of winners) {
    await xp.awardXpInGuild(guild, id, G.winXp ?? 75, 'game-win', g.channel).catch(logger.catch('game-xp-win'));
  }
  const xpText = `\n⭐ XP الألعاب: مشاركة +${G.participationXp ?? 20}، فوز +${G.winXp ?? 75}`;
  await g.channel.send({ embeds: [emb(`🎉 **الفائز:** ${winners.map((w) => `<@${w}>`).join(' ')}${each ? `\n💰 الجائزة: ${bank.money(g.guildId, each)}` : ''}${xpText}`, title)] }).catch(logger.catch('game-finish'));
}

// ---------------- اللوبي ----------------
function lobbyPayload(g) {
  const { min, max } = LIM[g.type];
  const e = emb(`**المنظم:** <@${g.host}>\n**اللاعبين (${g.players.length}/${max}):** ${g.players.map((p) => `<@${p}>`).join(' ') || '—'}${g.bet ? `\n**الرهان:** ${bank.money(g.guildId, g.bet)} — الجائزة للفائز` : ''}\n\nيبدأ تلقائياً <t:${Math.floor(g.startAt / 1000)}:R> (الحد الأدنى ${min} لاعبين)`, NAMES[g.type]);
  return {
    embeds: [e],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gm:join:${g.id}`).setLabel('دخول').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`gm:leave:${g.id}`).setLabel('خروج').setEmoji('🚪').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`gm:start:${g.id}`).setLabel('ابدأ').setEmoji('▶️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`gm:cancel:${g.id}`).setLabel('إلغاء').setEmoji('✖️').setStyle(ButtonStyle.Danger),
    )],
  };
}
function refund(g) { if (g.bet) for (const p of g.players) bank.add(g.guildId, p, g.bet); }
async function cancelLobby(g, reason) {
  refund(g);
  cleanup(g);
  await g.msg.edit({ embeds: [emb(`❌ تم إلغاء اللعبة: ${reason}${g.bet ? '\n💸 تم إرجاع الرهان للجميع.' : ''}`, NAMES[g.type])], components: [] }).catch(logger.catch('games'));
}

function precheck(ctx) {
  const G = GS(db.guild(ctx.guild.id));
  if (G.channel && G.channel !== ctx.channel.id) return `الألعاب تشتغل في <#${G.channel}> فقط.`;
  if (G.hostRole && !ctx.member.roles.cache.has(G.hostRole) && !isStaff(ctx.member)) return `تنظيم الألعاب لرتبة <@&${G.hostRole}> فقط.`;
  if (st.active.has(ctx.channel.id)) return 'فيه لعبة شغالة في هذا الروم حالياً. (/العاب ايقاف)';
  return null;
}
const newGame = (ctx, type, extra = {}) => ({ id: 'g' + ++st.counter, type, guildId: ctx.guild.id, channel: ctx.channel, host: ctx.user.id, players: [], bet: 0, started: false, ...extra });

async function createLobby(ctx, type, bet) {
  const e = precheck(ctx);
  if (e) return ctx.err(e);
  if (bet && !bank.take(ctx.guild.id, ctx.user.id, bet)) return ctx.err(`رصيدك ما يكفي للرهان. رصيدك: ${bank.bal(ctx.guild.id, ctx.user.id)}`);
  const g = newGame(ctx, type, { players: [ctx.user.id], bet: bet || 0, startAt: Date.now() + LOBBY_MS });
  st.active.set(ctx.channel.id, g);
  st.games.set(g.id, g);
  try { g.msg = await ctx.channel.send(lobbyPayload(g)); } catch (err) { refund(g); cleanup(g); return ctx.err('تعذر فتح اللعبة: ' + err.message); }
  g.timer = setTimeout(() => {
    if (g.started) return;
    if (g.players.length < LIM[type].min) cancelLobby(g, 'ما اكتمل العدد المطلوب.');
    else startGame(g);
  }, LOBBY_MS);
  return ctx.ok('تم فتح اللعبة، ينتظر اللاعبين.');
}

async function startGame(g) {
  g.started = true;
  clearTimeout(g.timer);
  await g.msg.edit({ embeds: [emb(`بدأت اللعبة بـ **${g.players.length}** لاعب!\n${g.players.map((p) => `<@${p}>`).join(' ')}`, NAMES[g.type])], components: [] }).catch(logger.catch('games'));
  try {
    if (g.type === 'roulette') await runRoulette(g);
    else if (g.type === 'chairs') await runChairs(g);
    else if (g.type === 'mafia') await mafia.run(g, { finish });
  } catch (e) {
    logger.error('game', e);
    g.channel.send('❌ صار خطأ وتوقفت اللعبة.').catch(logger.catch('games'));
  } finally { cleanup(g); }
}

// ---------------- روليت ----------------
async function runRoulette(g) {
  let alive = [...g.players];
  const view = (gone) => emb(`${gone ? `🔫 الروليت وقفت على <@${gone}> وخرج!\n\n` : '🔫 الروليت تدور...\n\n'}**المتبقين (${alive.length}):** ${alive.map((p) => `<@${p}>`).join(' ')}`, NAMES.roulette);
  const msg = await g.channel.send({ embeds: [view(null)] });
  while (alive.length > 1 && !g.stopped) {
    await sleep(4000);
    const gone = alive.splice(Math.floor(Math.random() * alive.length), 1)[0];
    await msg.edit({ embeds: [view(gone)] }).catch(logger.catch('games'));
  }
  if (!g.stopped) await finish(g, [alive[0]], '🔫 الفائز بالروليت');
}

// ---------------- كراسي ----------------
function chairRows(g, disabled = false) {
  const r = g.round;
  const rows = [];
  for (let i = 1; i <= r.chairs; i += 5) {
    const row = new ActionRowBuilder();
    for (let n = i; n < i + 5 && n <= r.chairs; n++) {
      const taken = r.taken[n];
      row.addComponents(new ButtonBuilder().setCustomId(`gm:chair:${g.id}:${n}`)
        .setLabel(taken ? String(nameOf(g, taken)).slice(0, 12) : String(n)).setEmoji(taken ? '🧍' : '🪑')
        .setStyle(taken ? ButtonStyle.Secondary : ButtonStyle.Primary).setDisabled(!!taken || disabled));
    }
    rows.push(row);
  }
  return rows;
}
async function runChairs(g) {
  let alive = [...g.players];
  let empty = 0;
  while (alive.length > 1 && !g.stopped) {
    const round = (g.round = { chairs: Math.min(24, alive.length - 1), taken: {}, alive: new Set(alive), open: true });
    const msg = await g.channel.send({
      embeds: [emb(`🎵 الموسيقى توقفت! اجلس على كرسي بسرعة!\n**الكراسي:** ${round.chairs} — **اللاعبين:** ${alive.length}\n${alive.map((p) => `<@${p}>`).join(' ')}`, NAMES.chairs)],
      components: chairRows(g),
    });
    await sleep(8000);
    round.open = false;
    const seated = new Set(Object.values(round.taken));
    await msg.edit({ components: chairRows(g, true) }).catch(logger.catch('games'));
    if (g.stopped) return;
    if (!seated.size) {
      if (++empty >= 2) { await g.channel.send('😴 ما أحد جلس، انتهت اللعبة بدون فائز.'); return; }
      await g.channel.send('ما أحد جلس! نعيد الجولة...');
      continue;
    }
    const outs = alive.filter((u) => !seated.has(u));
    alive = alive.filter((u) => seated.has(u));
    await g.channel.send({ embeds: [emb(`❌ خرج: ${outs.map((u) => `<@${u}>`).join(' ')}\n**باقي:** ${alive.length}`, NAMES.chairs)] });
    await sleep(2000);
  }
  if (!g.stopped && alive.length === 1) await finish(g, [alive[0]], '🪑 الفائز بالكراسي');
}

// ---------------- أسرع / قطع / شعار ----------------
function buildItems(mode, rounds, guildId) {
  if (mode === 'fast') return shuffle([...WORDS]).slice(0, rounds).map((w) => ({ show: `**${[...w].join('\u200d')}**`, answers: [w], exact: true }));
  if (mode === 'cut') return shuffle([...CUT]).slice(0, rounds).map((w) => ({ show: `**${[...w].join(' ')}**`, answers: [w], exact: true }));
  const logos = shuffle([...GS(db.guild(guildId)).logos]).slice(0, rounds);
  return logos.map((l) => ({ show: 'ما اسم هذا الشعار؟', answers: l.answers, file: l.file }));
}
const SPEED_TITLES = { fast: '⚡ أسرع', cut: '🧩 قطع', logo: '🖼️ شعار' };

async function runSpeed(g) {
  const G = GS(db.guild(g.guildId));
  const scores = {};
  for (let i = 0; i < g.items.length && !g.stopped; i++) {
    const it = g.items[i];
    g.cur = { answers: it.answers, exact: it.exact };
    const e = emb(`${it.show}\n\n${g.mode === 'cut' ? 'اكتب الكلمة كاملة (بدون مسافات بين الحروف)!' : g.mode === 'logo' ? 'اكتب الاسم بسرعة!' : 'اكتب الكلمة بسرعة!'}`, `${SPEED_TITLES[g.mode]} — جولة ${i + 1}/${g.items.length}`);
    const payload = { embeds: [e] };
    if (it.file) {
      const ext = path.extname(it.file) || '.png';
      e.setImage(`attachment://logo${ext}`);
      payload.files = [new AttachmentBuilder(path.join(LOGO_DIR, it.file), { name: `logo${ext}` })];
    }
    await g.channel.send(payload).catch(logger.catch('games'));
    const started = Date.now();
    const winner = await new Promise((res) => { g.resolve = res; g.timer = setTimeout(() => res(null), g.mode === 'logo' ? 30000 : 20000); });
    clearTimeout(g.timer);
    g.cur = null;
    if (g.stopped) return;
    if (winner) {
      scores[winner] = (scores[winner] || 0) + 1;
      if (G.reward > 0) bank.add(g.guildId, winner, G.reward);
      await xp.awardXpInGuild(g.channel.guild, winner, G.speedRoundWinXp ?? 15, 'speed-round-win', g.channel).catch(logger.catch('speed-xp'));
      await g.channel.send(`✅ <@${winner}> أجاب أولاً خلال **${((Date.now() - started) / 1000).toFixed(2)}** ثانية!${G.reward > 0 ? ` (+${bank.money(g.guildId, G.reward)})` : ''}`).catch(logger.catch('games'));
    } else {
      await g.channel.send(`⌛ انتهى الوقت! الإجابة: **${it.answers[0]}**`).catch(logger.catch('games'));
    }
    await sleep(2500);
  }
  if (g.stopped) return;
  const rows = Object.entries(scores).sort((a, b) => b[1] - a[1]).map(([id, n], i) => `**${i + 1}.** <@${id}> — ${n} نقطة`);
  for (const id of (g.participants || [])) {
    await xp.awardXpInGuild(g.channel.guild, id, G.participationXp ?? 20, 'game-participation', g.channel).catch(logger.catch('speed-xp-participation'));
  }
  const topScore = Math.max(0, ...Object.values(scores));
  if (topScore > 0) {
    for (const [id, n] of Object.entries(scores)) if (n === topScore) {
      await xp.awardXpInGuild(g.channel.guild, id, G.winXp ?? 75, 'game-win', g.channel).catch(logger.catch('speed-xp-win'));
    }
  }
  await g.channel.send({ embeds: [emb((rows.join('\n') || 'ما أحد جاوب.') + `\n⭐ XP الألعاب: مشاركة +${G.participationXp ?? 20}، فوز جولة +${G.speedRoundWinXp ?? 15}، فوز اللعبة +${G.winXp ?? 75}`, `🏁 نتائج ${SPEED_TITLES[g.mode]}`)] }).catch(logger.catch('speed-results'));
}

async function startSpeed(ctx, mode) {
  const e = precheck(ctx);
  if (e) return ctx.err(e);
  const items = buildItems(mode, ctx.args.rounds || 5, ctx.guild.id);
  if (!items.length) return ctx.err('ما فيه شعارات محفوظة. أضف شعارات بالأمر /العاب شعار-اضافة');
  const g = newGame(ctx, 'speed', { mode, items, started: true, players: [] });
  st.active.set(ctx.channel.id, g);
  st.games.set(g.id, g);
  await ctx.ok('بدأت اللعبة!');
  await ctx.channel.send({ embeds: [emb(`تبدأ اللعبة بعد 3 ثواني... جهزوا أصابعكم! (${items.length} جولات)`, SPEED_TITLES[mode])] }).catch(logger.catch('games'));
  await sleep(3000);
  try { await runSpeed(g); } catch (err) { logger.error('speed', err); } finally { cleanup(g); }
  return null;
}

function onMessage(m) {
  if (m.author.bot || !m.guild) return;
  const g = st.active.get(m.channelId);
  if (!g || g.type !== 'speed' || !g.cur || !g.resolve) return;
  (g.participants ??= new Set()).add(m.author.id);
  const text = m.content.trim();
  const ok = g.cur.exact ? g.cur.answers.includes(text) : g.cur.answers.map(norm).includes(norm(text));
  if (ok) { const r = g.resolve; g.resolve = null; r(m.author.id); }
}

// ---------------- المكوّنات ----------------
async function onComponent(i) {
  const [, action, gid, n] = i.customId.split(':');
  const g = st.games.get(gid);
  if (!g) return i.reply({ content: 'هذي اللعبة انتهت.', flags: EPH });
  if (action.startsWith('mf')) return mafia.onComponent(i, g, action, n);
  const uid = i.user.id;
  const canManage = uid === g.host || isStaff(i.member);
  if (action === 'chair') {
    const r = g.round;
    if (!r || !r.open) return i.reply({ content: 'انتهت الجولة.', flags: EPH });
    if (!r.alive.has(uid)) return i.reply({ content: 'انت مو في هذي الجولة.', flags: EPH });
    if (Object.values(r.taken).includes(uid)) return i.reply({ content: 'انت جالس بالفعل!', flags: EPH });
    if (r.taken[n]) return i.reply({ content: 'سبقك أحد لهذا الكرسي!', flags: EPH });
    r.taken[n] = uid;
    return i.update({ components: chairRows(g) });
  }
  if (g.started) return i.reply({ content: 'اللعبة بدأت.', flags: EPH });
  const { min, max } = LIM[g.type];
  if (action === 'join') {
    if (g.players.includes(uid)) return i.reply({ content: 'انت داخل بالفعل.', flags: EPH });
    if (g.players.length >= max) return i.reply({ content: 'اللعبة مكتملة.', flags: EPH });
    if (g.bet && !bank.take(g.guildId, uid, g.bet)) return i.reply({ content: 'رصيدك ما يكفي للرهان.', flags: EPH });
    g.players.push(uid);
    return i.update(lobbyPayload(g));
  }
  if (action === 'leave') {
    const k = g.players.indexOf(uid);
    if (k < 0) return i.reply({ content: 'انت مو داخل.', flags: EPH });
    if (uid === g.host) return i.reply({ content: 'المنظم ما يقدر يطلع (استخدم إلغاء).', flags: EPH });
    g.players.splice(k, 1);
    if (g.bet) bank.add(g.guildId, uid, g.bet);
    return i.update(lobbyPayload(g));
  }
  if (!canManage) return i.reply({ content: 'هذا الزر للمنظم أو الإدارة فقط.', flags: EPH });
  if (action === 'start') {
    if (g.players.length < min) return i.reply({ content: `لازم ${min} لاعبين على الأقل.`, flags: EPH });
    await i.deferUpdate().catch(logger.catch('games'));
    return startGame(g);
  }
  if (action === 'cancel') {
    await i.deferUpdate().catch(logger.catch('games'));
    return cancelLobby(g, `ألغاها ${i.user.username}`);
  }
  return null;
}

// ---------------- الأوامر ----------------
const betOpt = [{ name: 'bet', type: 'integer', description: 'رهان الدخول من رصيدك (اختياري، الفائز ياخذ الكل)', min: 1, max: 1000000 }];
const roundsOpt = [{ name: 'rounds', type: 'integer', description: 'عدد الجولات (الافتراضي 5)', min: 1, max: 15 }];
const adminOnly = (ctx) => (ctx.member.permissions.has('Administrator') ? null : 'هذا الأمر للأدمن فقط.');

const commands = [
  {
    name: 'العاب', description: 'الألعاب: روليت / مافيا / ثقافية / XO / حجر ورقة مقص / تخمين / بطولات',
    subs: [
      { name: 'روليت', description: 'روليت الإقصاء: كل جولة يطلع واحد حتى يبقى فائز', options: betOpt },
      { name: 'كراسي', description: 'كراسي موسيقية: اللي ما يلحق كرسي يطلع', options: betOpt },
      { name: 'مافيا', description: 'مافيا (5 لاعبين أو أكثر)', options: [] },
      { name: 'اسرع', description: 'أسرع واحد يكتب الكلمة يفوز', options: roundsOpt },
      { name: 'قطع', description: 'كلمة مقطعة الحروف: اكتبها كاملة بسرعة', options: roundsOpt },
      { name: 'شعار', description: 'خمّن اسم الشعار من الصورة', options: roundsOpt },
      { name: 'ثقافية', description: 'أسئلة ثقافية بأزرار اختيار من متعدد', options: roundsOpt },
      { name: 'xo', description: 'تحدي XO ضد عضو', options: [{ name: 'opponent', type: 'user', description: 'الخصم', required: true }] },
      { name: 'حجر', description: 'حجر ورقة مقص ضد عضو أو البوت', options: [{ name: 'opponent', type: 'user', description: 'الخصم (بدونه ضد البوت)' }] },
      { name: 'تخمين', description: 'خمّن الرقم من تلميحات أكبر/أصغر', options: [{ name: 'max', type: 'integer', description: 'أكبر رقم (الافتراضي 100)', min: 10, max: 10000 }] },
      { name: 'بطولة', description: 'بطولة أسئلة ثقافية بجوائز XP وبنك', options: [
        { name: 'rounds', type: 'integer', description: 'عدد الجولات (الافتراضي 10)', min: 3, max: 25 },
        { name: 'prize-xp', type: 'integer', description: 'جائزة XP للبطل', min: 0, max: 100000 },
        { name: 'prize-coins', type: 'integer', description: 'جائزة عملات بنك للبطل', min: 0, max: 10000000 },
        { name: 'title', type: 'string', description: 'عنوان البطولة', maxLength: 100 },
      ] },
      { name: 'بطولة-توب', description: 'توب أبطال البطولات ونقاطهم', options: [] },
      { name: 'ايقاف', description: 'إيقاف اللعبة الشغالة في هذا الروم', options: [] },
      {
        name: 'شعار-اضافة', description: 'للأدمن: إضافة شعار للعبة (صورة + الإجابات)',
        options: [
          { name: 'image', type: 'attachment', description: 'صورة الشعار', required: true },
          { name: 'answers', type: 'string', description: 'الإجابات المقبولة مفصولة بفاصلة، مثل: نايكي, nike', required: true, maxLength: 200 },
        ],
      },
      { name: 'شعار-حذف', description: 'للأدمن: حذف شعار', options: [{ name: 'logo', type: 'string', description: 'الشعار', required: true, autocomplete: true }] },
      {
        name: 'اعداد', description: 'للأدمن: إعداد الألعاب (الروم، الجائزة، رتبة المنظمين)',
        options: [
          { name: 'channel', type: 'channel', description: 'روم الألعاب (تحديد الألعاب فيه فقط)', channelTypes: [0] },
          { name: 'reward', type: 'integer', description: 'جائزة الفوز بالألعاب المجانية (من البنك)', min: 0, max: 1000000 },
          { name: 'host-role', type: 'role', description: 'رتبة مسموح لها تنظم الألعاب' },
          { name: 'participation-xp', type: 'integer', description: 'XP مشاركة الألعاب', min: 0, max: 1000 },
          { name: 'win-xp', type: 'integer', description: 'XP فوز الألعاب', min: 0, max: 5000 },
          { name: 'speed-round-xp', type: 'integer', description: 'XP فوز جولة أسرع/قطع/شعار', min: 0, max: 1000 },
          { name: 'quiz-round-xp', type: 'integer', description: 'XP فوز جولة ثقافية', min: 0, max: 1000 },
          { name: 'tournament-win-xp', type: 'integer', description: 'جائزة XP الافتراضية لبطل البطولة', min: 0, max: 100000 },
          { name: 'tournament-prize-coins', type: 'integer', description: 'جائزة بنك افتراضية لبطل البطولة', min: 0, max: 10000000 },
          { name: 'reset', type: 'boolean', description: 'إلغاء تحديد الروم والرتبة' },
        ],
      },
    ],
    async autocomplete(i, n, v) {
      return GS(db.guild(i.guild.id)).logos.filter((l) => l.answers.join(' ').toLowerCase().includes(v.toLowerCase())).map((l) => ({ name: l.answers.join(' / ').slice(0, 100), value: l.id }));
    },
    async run(ctx) {
      const G = GS(db.guild(ctx.guild.id));
      switch (ctx.sub) {
        case 'روليت': return createLobby(ctx, 'roulette', ctx.args.bet);
        case 'كراسي': return createLobby(ctx, 'chairs', ctx.args.bet);
        case 'مافيا': return createLobby(ctx, 'mafia', 0);
        case 'اسرع': return startSpeed(ctx, 'fast');
        case 'قطع': return startSpeed(ctx, 'cut');
        case 'شعار': return startSpeed(ctx, 'logo');
        case 'ثقافية': return play.startQuiz(ctx);
        case 'xo': return play.startXo(ctx);
        case 'حجر': return play.startRps(ctx);
        case 'تخمين': return play.startGuess(ctx);
        case 'بطولة': return play.startTournament(ctx);
        case 'بطولة-توب': return play.tournamentTop(ctx);
        case 'ايقاف': {
          const g = st.active.get(ctx.channel.id);
          if (!g) return ctx.err('ما فيه لعبة شغالة هنا.');
          if (ctx.user.id !== g.host && !isStaff(ctx.member)) return ctx.err('الإيقاف للمنظم أو الإدارة.');
          g.stopped = true;
          if (g.resolve) g.resolve(null);
          clearTimeout(g.timer); clearTimeout(g.lobbyTimer);
          if (!g.started && ['roulette', 'chairs', 'mafia'].includes(g.type)) await cancelLobby(g, `أوقفها ${ctx.user.username}`);
          else {
            if (g.bet && ['roulette', 'chairs'].includes(g.type)) refund(g);
            cleanup(g);
          }
          return ctx.ok('تم إيقاف اللعبة.');
        }
        default: break;
      }
      const e = adminOnly(ctx);
      if (e) return ctx.err(e);
      if (ctx.sub === 'شعار-اضافة') {
        const a = ctx.args.image;
        if (!a.contentType?.startsWith('image/')) return ctx.err('لازم ترفع صورة.');
        if (G.logos.length >= 100) return ctx.err('وصلت الحد الأقصى (100 شعار).');
        await ctx.defer(true);
        try {
          const res = await fetch(a.url);
          if (!res.ok) throw new Error('تعذر تحميل الصورة');
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 8 * 1024 * 1024) throw new Error('الصورة كبيرة (الحد 8MB)');
          fs.mkdirSync(LOGO_DIR, { recursive: true });
          const ext = (path.extname(a.name || '') || '.png').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.png';
          const id = Date.now().toString(36);
          const file = `${ctx.guild.id}_${id}${ext}`;
          fs.writeFileSync(path.join(LOGO_DIR, file), buf);
          G.logos.push({ id, file, answers: ctx.args.answers.split(/[,،]/).map((x) => x.trim()).filter(Boolean) });
          db.save();
        } catch (err) { return ctx.err(err.message); }
        return ctx.ok(`تمت إضافة الشعار (${G.logos.length} شعار محفوظ).`);
      }
      if (ctx.sub === 'شعار-حذف') {
        const k = G.logos.findIndex((l) => l.id === ctx.args.logo);
        if (k < 0) return ctx.err('الشعار غير موجود.');
        const [l] = G.logos.splice(k, 1);
        fs.unlink(path.join(LOGO_DIR, l.file), () => {});
        db.save();
        return ctx.ok('تم حذف الشعار.');
      }
      // اعداد
      if (ctx.args.reset) { delete G.channel; delete G.hostRole; }
      if (ctx.args.channel) G.channel = ctx.args.channel.id;
      if (ctx.args.reward !== undefined) G.reward = ctx.args.reward;
      if (ctx.args['host-role']) G.hostRole = ctx.args['host-role'].id;
      if (ctx.args['participation-xp'] !== undefined) G.participationXp = ctx.args['participation-xp'];
      if (ctx.args['win-xp'] !== undefined) G.winXp = ctx.args['win-xp'];
      if (ctx.args['speed-round-xp'] !== undefined) G.speedRoundWinXp = ctx.args['speed-round-xp'];
      if (ctx.args['quiz-round-xp'] !== undefined) G.quizRoundXp = ctx.args['quiz-round-xp'];
      if (ctx.args['tournament-win-xp'] !== undefined) G.tournamentWinXp = ctx.args['tournament-win-xp'];
      if (ctx.args['tournament-prize-coins'] !== undefined) G.tournamentPrizeCoins = ctx.args['tournament-prize-coins'];
      db.save();
      return ctx.reply({ embeds: [emb(`**روم الألعاب:** ${G.channel ? `<#${G.channel}>` : 'أي روم'}\n**جائزة الألعاب المجانية:** ${G.reward ? bank.money(ctx.guild.id, G.reward) : 'بدون'}\n**رتبة المنظمين:** ${G.hostRole ? `<@&${G.hostRole}>` : 'الجميع'}\n**الشعارات المحفوظة:** ${G.logos.length}\n**XP الألعاب:** مشاركة +${G.participationXp ?? 20} / فوز +${G.winXp ?? 75} / جولة سرعة +${G.speedRoundWinXp ?? 15} / جولة ثقافية +${G.quizRoundXp ?? 20}\n**🏆 البطولة:** جائزة XP +${G.tournamentWinXp ?? 300} / بنك ${G.tournamentPrizeCoins ?? 0}`, '⚙️ إعدادات الألعاب')], ephemeral: true });
    },
  },
];

function init(client) { client.on(Events.MessageCreate, onMessage); }

module.exports = { ns: 'gm', commands, onComponent, init };
