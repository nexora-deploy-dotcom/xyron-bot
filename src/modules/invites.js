const { Events } = require('discord.js');
const db = require('../db');
const { emb, ts, fmt } = require('../util');

const cache = new Map(); // guildId -> Map(code -> {uses, inviter})
const INV = (G) => (G.invited ??= {});

async function cacheGuild(g) {
  const inv = await g.invites.fetch().catch(() => null);
  if (inv) cache.set(g.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId || null }])));
}

function statsFor(G, uid) {
  const mine = Object.entries(INV(G)).filter(([, v]) => v.by === uid);
  const left = mine.filter(([, v]) => v.left);
  return { total: mine.length, left: left.length, remain: mine.length - left.length, mine };
}

function init(client) {
  client.on(Events.InviteCreate, (i) => {
    const m = cache.get(i.guild.id) || new Map();
    m.set(i.code, { uses: i.uses || 0, inviter: i.inviterId || null });
    cache.set(i.guild.id, m);
  });
  client.on(Events.GuildCreate, (g) => cacheGuild(g));
  client.on(Events.GuildMemberAdd, async (m) => {
    if (m.user.bot) return;
    const old = cache.get(m.guild.id) || new Map();
    const inv = await m.guild.invites.fetch().catch(() => null);
    let used = null;
    if (inv) {
      used = inv.find((i) => (i.uses || 0) > (old.get(i.code)?.uses || 0));
      if (!used) {
        const gone = [...old.keys()].filter((c) => !inv.has(c));
        if (gone.length === 1) used = { code: gone[0], inviterId: old.get(gone[0]).inviter };
      }
      cache.set(m.guild.id, new Map(inv.map((i) => [i.code, { uses: i.uses || 0, inviter: i.inviterId || null }])));
    }
    INV(db.guild(m.guild.id))[m.id] = { by: used?.inviterId || null, code: used?.code || null, at: Date.now(), left: false };
    db.save();
  });
  client.on(Events.GuildMemberRemove, (m) => {
    const rec = INV(db.guild(m.guild.id))[m.id];
    if (rec) { rec.left = true; db.save(); }
  });
}

async function onReady(client) { for (const g of client.guilds.cache.values()) await cacheGuild(g); }

const memOpt = { name: 'member', type: 'user', description: 'العضو (اختياري)' };
const list = (arr, n = 10) => (arr.length ? arr.slice(0, n).map(([id]) => `<@${id}>`).join(' ') + (arr.length > n ? ` +${arr.length - n}` : '') : 'لا يوجد');

const commands = [
  {
    name: 'info', description: 'معلومات عضو: من دعاه، كم دعا، ومتى، ومن باقي ومن طلع',
    options: [memOpt],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const u = ctx.args.member || ctx.user;
      const m = await ctx.guild.members.fetch(u.id).catch(() => null);
      const rec = INV(G)[u.id];
      const s = statsFor(G, u.id);
      const e = emb(null, `📨 معلومات ${u.username}`).setThumbnail(u.displayAvatarURL({ size: 256 })).addFields(
        { name: 'دعاه', value: rec?.by ? `<@${rec.by}>` : 'غير معروف', inline: true },
        { name: 'دخل السيرفر', value: m?.joinedTimestamp ? ts(m.joinedTimestamp) : '—', inline: true },
        { name: 'كم دعا', value: `${fmt(s.total)} (باقي ${fmt(s.remain)} • طلع ${fmt(s.left)})`, inline: false },
        { name: '✅ باقي', value: list(s.mine.filter(([, v]) => !v.left)) },
        { name: '❌ طلع', value: list(s.mine.filter(([, v]) => v.left)) },
      );
      return ctx.reply({ embeds: [e] });
    },
  },
  {
    name: 'invites', description: 'يعرض عدد دعواتك أو دعوات عضو: كم باقي وكم طلع ومن دعاه',
    options: [memOpt],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const u = ctx.args.member || ctx.user;
      const s = statsFor(G, u.id);
      const rec = INV(G)[u.id];
      return ctx.reply({ embeds: [emb(`📨 **${u.username}**\nإجمالي الدعوات: **${fmt(s.total)}**\n✅ باقي: **${fmt(s.remain)}**\n❌ طلع: **${fmt(s.left)}**\n👤 دعاه: ${rec?.by ? `<@${rec.by}>` : 'غير معروف'}`)] });
    },
  },
  {
    name: 'top-invites', description: 'يعرض أعلى 10 أعضاء دعوةً للسيرفر',
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const by = {};
      for (const v of Object.values(INV(G))) if (v.by) { by[v.by] ??= { t: 0, l: 0 }; by[v.by].t++; if (v.left) by[v.by].l++; }
      const rows = Object.entries(by).sort((a, b) => b[1].t - a[1].t).slice(0, 10)
        .map(([id, s], i) => `**${i + 1}.** <@${id}> — **${s.t}** (باقي ${s.t - s.l} • طلع ${s.l})`);
      return ctx.reply({ embeds: [emb(rows.join('\n') || 'ما فيه دعوات مسجلة بعد.', '🏆 أعلى الدعوات')] });
    },
  },
];

module.exports = { commands, init, onReady };
