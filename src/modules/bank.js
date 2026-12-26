const db = require('../db');
const { emb, fmt } = require('../util');

const B = (G) => (G.bank ??= { name: 'كوين', emoji: '🪙', balances: {} });
const bal = (gid, uid) => B(db.guild(gid)).balances[uid] || 0;
const validAmount = (n) => Number.isSafeInteger(n) && n > 0;
function add(gid, uid, n) {
  if (!validAmount(n)) return false;
  return db.transaction(() => {
    const b = B(db.guild(gid));
    const next = (b.balances[uid] || 0) + n;
    if (!Number.isSafeInteger(next)) return false;
    b.balances[uid] = next;
    return true;
  });
}
function take(gid, uid, n) {
  if (!validAmount(n)) return false;
  return db.transaction(() => {
    const b = B(db.guild(gid));
    if ((b.balances[uid] || 0) < n) return false;
    b.balances[uid] -= n;
    return true;
  });
}
function transfer(gid, from, to, n) {
  if (!validAmount(n) || from === to) return false;
  return db.transaction(() => {
    const b = B(db.guild(gid));
    if ((b.balances[from] || 0) < n) return false;
    const next = (b.balances[to] || 0) + n;
    if (!Number.isSafeInteger(next)) return false;
    b.balances[from] -= n;
    b.balances[to] = next;
    return true;
  });
}
function money(gid, n) {
  const b = B(db.guild(gid));
  return `**${fmt(n)}** ${b.emoji} ${b.name}`;
}

const isStreamer = (ctx) => {
  const r = B(db.guild(ctx.guild.id)).streamerRole;
  return !!r && ctx.member.roles.cache.has(r);
};

const commands = [
  {
    name: 'بنك', cooldown: 3, description: 'بنك العملة الخاصة: رصيد / تحويل / توب / إعداد',
    subs: [
      { name: 'رصيد', description: 'شوف رصيدك أو رصيد عضو', options: [{ name: 'member', type: 'user', description: 'العضو (اختياري)' }] },
      {
        name: 'تحويل', description: 'حوّل من رصيدك لعضو',
        options: [
          { name: 'member', type: 'user', description: 'العضو', required: true },
          { name: 'amount', type: 'integer', description: 'المبلغ', required: true, min: 1, max: 1000000000 },
        ],
      },
      { name: 'اعطاء', description: 'للستريتر فقط: أعطِ نفسك مبلغ', options: [{ name: 'amount', type: 'integer', description: 'المبلغ', required: true, min: 1, max: 1000000000 }] },
      { name: 'توب', description: 'أغنى 10 أعضاء', options: [] },
      {
        name: 'اعداد', description: 'للأدمن: إعداد اسم العملة وشعارها ورتبة الستريتر',
        options: [
          { name: 'name', type: 'string', description: 'اسم العملة', maxLength: 20 },
          { name: 'emoji', type: 'string', description: 'إيموجي العملة' },
          { name: 'streamer-role', type: 'role', description: 'رتبة الستريتر (اللي يقدر يعطي نفسه)' },
        ],
      },
    ],
    async run(ctx) {
      const gid = ctx.guild.id;
      const b = B(db.guild(gid));
      if (ctx.sub === 'رصيد') {
        const u = ctx.args.member || ctx.user;
        return ctx.reply({ embeds: [emb(`💰 رصيد **${u.username}**: ${money(gid, bal(gid, u.id))}`, '🏦 البنك')] });
      }
      if (ctx.sub === 'تحويل') {
        const u = ctx.args.member;
        if (u.id === ctx.user.id) return ctx.err('ما تقدر تحول لنفسك.');
        if (u.bot) return ctx.err('ما تقدر تحول لبوت.');
        if (!transfer(gid, ctx.user.id, u.id, ctx.args.amount)) return ctx.err(`رصيدك ما يكفي. رصيدك: ${fmt(bal(gid, ctx.user.id))}`);
        return ctx.reply({ embeds: [emb(`✅ ${ctx.user} حوّل ${money(gid, ctx.args.amount)} إلى ${u}\n💰 رصيدك الآن: ${money(gid, bal(gid, ctx.user.id))}`, '🏦 تحويل')] });
      }
      if (ctx.sub === 'اعطاء') {
        if (!isStreamer(ctx)) return ctx.err(b.streamerRole ? 'هذا الأمر للستريتر فقط.' : 'ما انحددت رتبة الستريتر بعد (/بنك اعداد).');
        add(gid, ctx.user.id, ctx.args.amount);
        return ctx.reply({ embeds: [emb(`✅ تمت إضافة ${money(gid, ctx.args.amount)} لرصيدك.\n💰 رصيدك الآن: ${money(gid, bal(gid, ctx.user.id))}`, '🏦 البنك')], ephemeral: true });
      }
      if (ctx.sub === 'توب') {
        const rows = Object.entries(b.balances).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1]).slice(0, 10)
          .map(([id, n], i) => `**${i + 1}.** <@${id}> — ${money(gid, n)}`);
        return ctx.reply({ embeds: [emb(rows.join('\n') || 'ما أحد عنده رصيد بعد.', `🏆 أغنى الأعضاء`)] });
      }
      // اعداد
      if (!ctx.member.permissions.has('Administrator')) return ctx.err('الإعداد للأدمن فقط.');
      if (ctx.args.name) b.name = ctx.args.name;
      if (ctx.args.emoji) b.emoji = ctx.args.emoji;
      if (ctx.args['streamer-role']) b.streamerRole = ctx.args['streamer-role'].id;
      db.save();
      return ctx.reply({ embeds: [emb(`**العملة:** ${b.emoji} ${b.name}\n**رتبة الستريتر:** ${b.streamerRole ? `<@&${b.streamerRole}>` : 'غير محددة'}`, '⚙️ إعدادات البنك')], ephemeral: true });
    },
  },
];

module.exports = { commands, bal, add, take, transfer, money, validAmount };
