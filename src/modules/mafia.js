const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, MessageFlags } = require('discord.js');
const { emb, sleep } = require('../util');
const logger = require('../logger');

const EPH = MessageFlags.Ephemeral;
const NIGHT = 40000, DISCUSS = 45000, VOTE = 40000;
const RN = { mafia: '🔪 مافيا', doctor: '💉 طبيب', detective: '🕵️ محقق', citizen: '🧑 مواطن' };

function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function assign(players) {
  const p = shuffle([...players]);
  const m = p.length >= 12 ? 3 : p.length >= 8 ? 2 : 1;
  const roles = {};
  p.forEach((u, i) => { roles[u] = i < m ? 'mafia' : i === m ? 'doctor' : i === m + 1 ? 'detective' : 'citizen'; });
  return { roles, m };
}
const nameOf = (g, id) => g.channel.guild.members.cache.get(id)?.displayName || id;
const aliveList = (g) => [...g.alive].map((u) => `<@${u}>`).join(' ');
const btn = (id, label, emoji, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style);

function selectRow(g, customId, ids, placeholder) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(
      ids.slice(0, 25).map((id) => new StringSelectMenuOptionBuilder().setLabel(String(nameOf(g, id)).slice(0, 100)).setValue(id)),
    ),
  );
}

function checkWin(g) {
  const mafia = [...g.alive].filter((u) => g.roles[u] === 'mafia').length;
  const others = g.alive.size - mafia;
  if (mafia === 0) return 'citizens';
  if (mafia >= others) return 'mafia';
  return null;
}

async function end(g, w, finish) {
  const winners = g.players.filter((u) => (w === 'mafia' ? g.roles[u] === 'mafia' : g.roles[u] !== 'mafia'));
  const reveal = g.players.map((u) => `<@${u}> — ${RN[g.roles[u]]}`).join('\n');
  await g.channel.send({ embeds: [emb(`**الأدوار:**\n${reveal}`, w === 'mafia' ? '🔪 فازت المافيا!' : '🏘️ فازت القرية!')] }).catch(logger.catch('mafia'));
  await finish(g, winners, w === 'mafia' ? '🔪 فريق المافيا فاز' : '🏘️ فريق القرية فاز');
}

async function run(g, { finish }) {
  const { roles, m } = assign(g.players);
  g.roles = roles;
  g.alive = new Set(g.players);
  g.phase = 'reveal';
  await g.channel.send({
    embeds: [emb(`تم توزيع الأدوار على **${g.players.length}** لاعبين:\n🔪 مافيا: **${m}** • 💉 طبيب • 🕵️ محقق • والباقي مواطنين\n\nاضغط الزر لتعرف دورك (يظهر لك أنت فقط).`, '🕵️ مافيا')],
    components: [new ActionRowBuilder().addComponents(btn(`gm:mfr:${g.id}`, 'اعرف دورك', '🎭', ButtonStyle.Primary))],
  });
  await sleep(15000);
  let round = 0;
  while (!g.stopped) {
    round++;
    g.phase = 'night'; g.mafiaPicks = {}; g.docPick = null; g.detPick = null;
    await g.channel.send({
      embeds: [emb(`🌙 **الليل ${round}**\nالمافيا تختار ضحية، الطبيب ينقذ، والمحقق يتحقق. اضغط على زر دورك خلال ${NIGHT / 1000} ثانية، والباقي نايمين 😴\n**الأحياء:** ${aliveList(g)}`, '🌙 الليل')],
      components: [new ActionRowBuilder().addComponents(
        btn(`gm:mfa:${g.id}:mafia`, 'مافيا', '🔪', ButtonStyle.Danger),
        btn(`gm:mfa:${g.id}:doctor`, 'طبيب', '💉', ButtonStyle.Success),
        btn(`gm:mfa:${g.id}:detective`, 'محقق', '🕵️', ButtonStyle.Primary),
      )],
    });
    await sleep(NIGHT);
    if (g.stopped) return;
    g.phase = 'resolve';
    const picks = Object.values(g.mafiaPicks).filter((id) => g.alive.has(id));
    let target = null;
    if (picks.length) {
      const cnt = {};
      picks.forEach((p) => { cnt[p] = (cnt[p] || 0) + 1; });
      const max = Math.max(...Object.values(cnt));
      const top = Object.keys(cnt).filter((k) => cnt[k] === max);
      target = top[Math.floor(Math.random() * top.length)];
    }
    let text;
    if (!target) text = 'مرّت الليلة بدون ضحية.';
    else if (target === g.docPick) text = 'حاولت المافيا قتل أحد لكن الطبيب أنقذه! لا أحد مات.';
    else { g.alive.delete(target); text = `وُجد <@${target}> مقتولاً! كان **${RN[g.roles[target]]}**.`; }
    await g.channel.send({ embeds: [emb(`☀️ ${text}`, '☀️ الصباح')] });
    let w = checkWin(g);
    if (w) return end(g, w, finish);

    g.phase = 'discuss';
    await g.channel.send({ embeds: [emb(`💬 نقاش مفتوح لمدة ${DISCUSS / 1000} ثانية، اكتشفوا من المافيا!\n**الأحياء:** ${aliveList(g)}`, '🗣️ النقاش')] });
    await sleep(DISCUSS);
    if (g.stopped) return;

    g.phase = 'vote'; g.votes = {};
    await g.channel.send({
      embeds: [emb(`🗳️ وقت التصويت (${VOTE / 1000} ثانية). اضغط الزر واختر من تبي تطرده.`, '🗳️ التصويت')],
      components: [new ActionRowBuilder().addComponents(btn(`gm:mfv:${g.id}`, 'صوّت', '🗳️', ButtonStyle.Primary))],
    });
    await sleep(VOTE);
    if (g.stopped) return;
    g.phase = 'resolve';
    const cnt = {};
    Object.values(g.votes).filter((id) => g.alive.has(id)).forEach((id) => { cnt[id] = (cnt[id] || 0) + 1; });
    const entries = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
    if (!entries.length || (entries[1] && entries[1][1] === entries[0][1])) {
      await g.channel.send({ embeds: [emb('تعادل في الأصوات أو ما أحد صوّت — ما انطرد أحد.', '🗳️ النتيجة')] });
    } else {
      const out = entries[0][0];
      g.alive.delete(out);
      await g.channel.send({ embeds: [emb(`تم طرد <@${out}> بـ **${entries[0][1]}** صوت. كان **${RN[g.roles[out]]}**.`, '🗳️ النتيجة')] });
    }
    w = checkWin(g);
    if (w) return end(g, w, finish);
  }
  return null;
}

async function onComponent(i, g, action, x) {
  const uid = i.user.id;
  if (!g.roles || !g.players.includes(uid)) return i.reply({ content: 'انت مو لاعب في هذي اللعبة.', flags: EPH });
  if (action === 'mfr') {
    const r = g.roles[uid];
    const mates = r === 'mafia' ? `\nزملاؤك: ${g.players.filter((u) => g.roles[u] === 'mafia' && u !== uid).map((u) => `<@${u}>`).join(' ') || 'لا أحد'}` : '';
    return i.reply({ content: `دورك: **${RN[r]}**${mates}\n(لا تقوله لأحد 🤫)`, flags: EPH });
  }
  const isAlive = g.alive.has(uid);
  if (action === 'mfa') {
    if (g.phase !== 'night') return i.reply({ content: 'مو وقت الليل.', flags: EPH });
    if (!isAlive || g.roles[uid] !== x) return i.reply({ content: 'هذا الزر مو لدورك (أو انت خارج اللعبة).', flags: EPH });
    let ids = [...g.alive];
    if (x === 'mafia') ids = ids.filter((u) => g.roles[u] !== 'mafia');
    if (x === 'detective') ids = ids.filter((u) => u !== uid);
    return i.reply({ content: 'اختر هدفك:', components: [selectRow(g, `gm:mfs:${g.id}:${x}`, ids, 'اختر اللاعب')], flags: EPH });
  }
  if (action === 'mfs') {
    if (g.phase !== 'night' || !isAlive || g.roles[uid] !== x) return i.update({ content: 'انتهى الوقت أو ما تقدر.', components: [] });
    const t = i.values[0];
    if (!g.alive.has(t)) return i.update({ content: 'هذا اللاعب مو في اللعبة.', components: [] });
    if (x === 'mafia') g.mafiaPicks[uid] = t;
    if (x === 'doctor') g.docPick = t;
    let txt = `تم اختيارك: <@${t}>`;
    if (x === 'detective') txt = `🕵️ نتيجة التحقيق: <@${t}> ${g.roles[t] === 'mafia' ? '**مافيا** 🔪' : '**بريء** ✅'}`;
    return i.update({ content: txt, components: [] });
  }
  if (action === 'mfv') {
    if (g.phase !== 'vote') return i.reply({ content: 'مو وقت التصويت.', flags: EPH });
    if (!isAlive) return i.reply({ content: 'الأموات ما يصوتون.', flags: EPH });
    return i.reply({ content: 'اختر من تطرده:', components: [selectRow(g, `gm:mfvs:${g.id}`, [...g.alive].filter((u) => u !== uid), 'اختر اللاعب')], flags: EPH });
  }
  if (action === 'mfvs') {
    if (g.phase !== 'vote' || !isAlive) return i.update({ content: 'انتهى وقت التصويت.', components: [] });
    g.votes[uid] = i.values[0];
    return i.update({ content: `✅ تم تصويتك ضد <@${i.values[0]}>`, components: [] });
  }
  return null;
}

module.exports = { run, onComponent, assign, checkWin, RN };
