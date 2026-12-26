const { Events, ChannelType } = require('discord.js');
const db = require('../db');
const { emb, isStaff } = require('../util');
const logger = require('../logger');

const PH = (G) => (G.photo ??= { entries: {}, active: false, emoji: '❤️', winners: 1 });

async function onMessage(m) {
  if (m.author.bot || !m.guild) return;
  const p = db.guild(m.guild.id).photo;
  if (!p || !p.active || p.channelId !== m.channelId) return;
  const hasImg = m.attachments.some((a) => a.contentType?.startsWith('image/'));
  if (!hasImg) {
    if (!isStaff(m.member)) m.delete().catch(logger.catch('photo'));
    return;
  }
  if (p.entries[m.author.id]) {
    await m.delete().catch(logger.catch('photo'));
    const w = await m.channel.send(`${m.author} مسموح بصورة واحدة فقط.`).catch(() => null);
    if (w) setTimeout(() => w.delete().catch(logger.catch('photo')), 4000);
    return;
  }
  p.entries[m.author.id] = m.id;
  db.save();
  await m.react(p.emoji || '❤️').catch(logger.catch('photo'));
}

function init(client) { client.on(Events.MessageCreate, (m) => onMessage(m).catch((e) => console.error('[photo]', e))); }

const commands = [
  {
    name: 'setup-photo', description: 'تسطيب اعدادات مسابقة الصور', perm: 'Administrator',
    options: [
      { name: 'channel', type: 'channel', description: 'روم المسابقة', required: true, channelTypes: [ChannelType.GuildText] },
      { name: 'emoji', type: 'string', description: 'إيموجي التصويت (الافتراضي ❤️)' },
      { name: 'winners', type: 'integer', description: 'عدد الفائزين (الافتراضي 1)', min: 1, max: 10 },
    ],
    async run(ctx) {
      const p = PH(db.guild(ctx.guild.id));
      p.channelId = ctx.args.channel.id;
      if (ctx.args.emoji) p.emoji = ctx.args.emoji;
      if (ctx.args.winners) p.winners = ctx.args.winners;
      db.save();
      return ctx.ok(`تم الضبط: ${ctx.args.channel} — تصويت ${p.emoji} — ${p.winners} فائز.`);
    },
  },
  {
    name: 'start-photo', description: 'بدء مسابقة الصور', perm: 'Administrator',
    async run(ctx) {
      const p = PH(db.guild(ctx.guild.id));
      const ch = p.channelId && ctx.guild.channels.cache.get(p.channelId);
      if (!ch) return ctx.err('حدد الروم أولاً بـ /setup-photo');
      if (p.active) return ctx.err('المسابقة شغالة بالفعل.');
      p.active = true; p.entries = {};
      db.save();
      await ch.send({ embeds: [emb(`📸 بدأت مسابقة الصور!\nارسل صورة واحدة فقط وراح يتم التصويت بالإيموجي ${p.emoji}`, 'مسابقة الصور')] });
      return ctx.ok('تم بدء المسابقة.');
    },
  },
  {
    name: 'stop-photo', description: 'ايقاف مسابقة الصور', perm: 'Administrator',
    async run(ctx) {
      const p = PH(db.guild(ctx.guild.id));
      if (!p.active) return ctx.err('ما فيه مسابقة شغالة.');
      await ctx.defer();
      p.active = false;
      db.save();
      const ch = ctx.guild.channels.cache.get(p.channelId);
      const results = [];
      for (const [uid, mid] of Object.entries(p.entries)) {
        const msg = ch && (await ch.messages.fetch(mid).catch(() => null));
        if (!msg) continue;
        const r = msg.reactions.cache.find((x) => x.emoji.toString() === p.emoji || x.emoji.name === p.emoji);
        let n = r ? r.count - (r.me ? 1 : 0) : 0;
        if (r) { const users = await r.users.fetch().catch(() => null); if (users && users.has(uid)) n -= 1; }
        results.push({ uid, mid, n: Math.max(0, n) });
      }
      results.sort((a, b) => b.n - a.n);
      const top = results.slice(0, p.winners);
      const text = top.length ? top.map((r, i) => `**${i + 1}.** <@${r.uid}> — ${r.n} صوت — [الصورة](https://discord.com/channels/${ctx.guild.id}/${p.channelId}/${r.mid})`).join('\n') : 'ما كان فيه مشاركات.';
      const e = emb(text, '🏆 نتائج مسابقة الصور');
      if (ch) await ch.send({ embeds: [e] }).catch(logger.catch('photo'));
      return ctx.reply({ embeds: [e] });
    },
  },
];

module.exports = { commands, init };
