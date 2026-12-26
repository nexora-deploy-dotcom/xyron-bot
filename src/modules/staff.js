const db = require('../db');
const { emb } = require('../util');
const logs = require('./logs');

const S = (G) => (G.staff ??= { ladder: [], fire: [] });

function parseRoles(guild, text) {
  const ids = [];
  for (const m of String(text || '').matchAll(/<@&(\d{17,20})>|\b(\d{17,20})\b/g)) {
    const id = m[1] || m[2];
    if (!ids.includes(id)) ids.push(id);
  }
  const roles = ids.map((id) => guild.roles.cache.get(id)).filter(Boolean);
  return roles;
}
function checkBotRoles(guild, roles) {
  const top = guild.members.me.roles.highest.position;
  const bad = roles.find((r) => r.managed || r.id === guild.id || r.position >= top);
  return bad ? `الرتبة ${bad.name} ما أقدر أتحكم فيها (رتبتي أقل منها أو هي رتبة بوت). ارفع رتبة البوت فوق رتب الإدارة.` : null;
}
const list = (ids) => ids.map((r) => `<@&${r}>`).join(' ← ');

async function rankMove(ctx, dir) {
  const G = db.guild(ctx.guild.id);
  const ladder = S(G).ladder.filter((id) => ctx.guild.roles.cache.has(id));
  if (ladder.length < 2) return ctx.err('حدد سلم رتب الإدارة أولاً بالأمر /اعداد-ترقية (رتبتين على الأقل).');
  const t = await ctx.getMember('member');
  if (!t) return ctx.err('العضو غير موجود في السيرفر.');
  if (t.user.bot) return ctx.err('ما ينفع مع البوتات.');
  if (t.id === ctx.member.id) return ctx.err('ما تقدر تطبق هذا على نفسك.');
  const isOwner = ctx.member.id === ctx.guild.ownerId;
  if (!isOwner && t.roles.highest.position >= ctx.member.roles.highest.position) return ctx.err('رتبة العضو أعلى منك أو تساوي رتبتك.');

  const held = ladder.map((id, i) => (t.roles.cache.has(id) ? i : -1)).filter((i) => i >= 0);
  const cur = held.length ? Math.max(...held) : -1;
  let next;
  if (dir > 0) {
    next = cur + 1;
    if (next >= ladder.length) return ctx.err(`هذي أعلى رتبة في السلم (<@&${ladder[cur]}>).`);
  } else {
    if (cur < 0) return ctx.err('العضو ما عنده أي رتبة من سلم الإدارة.');
    if (cur === 0) return ctx.err(`هذي أقل رتبة (<@&${ladder[0]}>)، تقدر تستخدم أمر /فصل لإزالة رتب الإدارة بالكامل.`);
    next = cur - 1;
  }
  const newRole = ctx.guild.roles.cache.get(ladder[next]);
  const toRemove = ladder.filter((id, i) => i !== next && t.roles.cache.has(id)).map((id) => ctx.guild.roles.cache.get(id));
  const err = checkBotRoles(ctx.guild, [newRole, ...toRemove]);
  if (err) return ctx.err(err);
  if (!isOwner && newRole.position >= ctx.member.roles.highest.position) return ctx.err(`الرتبة ${newRole.name} أعلى منك أو تساوي رتبتك، ما تقدر تعطيها.`);

  const userReason = ctx.args.reason || 'بدون سبب';
  const reason = `${dir > 0 ? 'ترقية' : 'تخفيض'} بواسطة ${ctx.user.username}: ${userReason}`;
  await ctx.defer();
  await t.roles.add(newRole, reason);
  if (toRemove.length) await t.roles.remove(toRemove, reason);
  const oldTxt = cur >= 0 ? `<@&${ladder[cur]}>` : 'بدون رتبة';
  logs.sendLog(ctx.guild, 'roles', emb(`${dir > 0 ? '⬆️ ترقية' : '⬇️ تخفيض'} ${t} من ${oldTxt} إلى ${newRole}\n**المنفذ:** ${ctx.user}\n**السبب:** ${userReason}`));
  return ctx.reply({ embeds: [emb(`${dir > 0 ? '⬆️ تمت ترقية' : '⬇️ تم تخفيض'} ${t}\n**من:** ${oldTxt}\n**إلى:** ${newRole}\n**السبب:** ${userReason}`, dir > 0 ? '🎉 ترقية' : '📉 تخفيض')] });
}

const memberOpt = [{ name: 'member', type: 'user', description: 'العضو', required: true }, { name: 'reason', type: 'string', description: 'السبب', rest: true, maxLength: 500 }];

const commands = [
  {
    name: 'اعداد-ترقية', description: 'إعداد سلم الترقية والتخفيض: منشن رتب الإدارة بالترتيب', perm: 'Administrator',
    options: [
      { name: 'roles', type: 'string', description: 'منشن رتب الإدارة بالترتيب (رتبتين أو أكثر)', required: true },
      { name: 'order', type: 'string', description: 'اتجاه الترتيب (الافتراضي: من الأقل للأعلى)', choices: [['من الأقل للأعلى', 'asc'], ['من الأعلى للأقل', 'desc']] },
    ],
    async run(ctx) {
      let roles = parseRoles(ctx.guild, ctx.args.roles);
      if (roles.length < 2) return ctx.err('لازم تمنشن رتبتين على الأقل (مثل: @مبتدئ @مشرف @أدمن).');
      if (ctx.args.order === 'desc') roles = roles.reverse();
      const err = checkBotRoles(ctx.guild, roles);
      if (err) return ctx.err(err);
      S(db.guild(ctx.guild.id)).ladder = roles.map((r) => r.id);
      db.save();
      return ctx.reply({ embeds: [emb(`✅ تم حفظ السلم (من الأقل إلى الأعلى):\n${list(roles.map((r) => r.id))}\n\nالترقية تنقل العضو للرتبة اللي بعدها (وتسحب رتبته الحالية من السلم)، والتخفيض ينزله رتبة.`)], ephemeral: true });
    },
  },
  {
    name: 'اعداد-فصل', description: 'إعداد أمر الفصل: منشن رتب الإدارة اللي تنشال من العضو', perm: 'Administrator',
    options: [{ name: 'roles', type: 'string', description: 'منشن رتب الإدارة اللي تنشال (واحدة أو أكثر)', required: true }],
    async run(ctx) {
      const roles = parseRoles(ctx.guild, ctx.args.roles);
      if (!roles.length) return ctx.err('منشن رتبة واحدة على الأقل.');
      const err = checkBotRoles(ctx.guild, roles);
      if (err) return ctx.err(err);
      S(db.guild(ctx.guild.id)).fire = roles.map((r) => r.id);
      db.save();
      return ctx.reply({ embeds: [emb(`✅ أمر /فصل راح يسحب هذي الرتب:\n${roles.join(' ')}`)], ephemeral: true });
    },
  },
  {
    name: 'ترقية', description: 'ترقية عضو للرتبة اللي بعدها في سلم الإدارة', perm: 'ManageRoles', prefix: ['ترقية'],
    options: memberOpt, run: (ctx) => rankMove(ctx, 1),
  },
  {
    name: 'تخفيض', description: 'تخفيض عضو رتبة واحدة في سلم الإدارة', perm: 'ManageRoles', prefix: ['تخفيض'],
    options: memberOpt, run: (ctx) => rankMove(ctx, -1),
  },
  {
    name: 'فصل', description: 'فصل عضو: سحب كل رتب الإدارة منه', perm: 'ManageRoles', prefix: ['فصل'],
    options: memberOpt,
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const ids = S(G).fire.length ? S(G).fire : S(G).ladder;
      const roles = ids.map((id) => ctx.guild.roles.cache.get(id)).filter(Boolean);
      if (!roles.length) return ctx.err('حدد رتب الفصل أولاً بالأمر /اعداد-فصل.');
      const t = await ctx.getMember('member');
      if (!t) return ctx.err('العضو غير موجود في السيرفر.');
      if (t.id === ctx.member.id) return ctx.err('ما تقدر تفصل نفسك.');
      if (t.id === ctx.guild.ownerId) return ctx.err('ما تقدر على مالك السيرفر.');
      const isOwner = ctx.member.id === ctx.guild.ownerId;
      if (!isOwner && t.roles.highest.position >= ctx.member.roles.highest.position) return ctx.err('رتبة العضو أعلى منك أو تساوي رتبتك.');
      const has = roles.filter((r) => t.roles.cache.has(r.id));
      if (!has.length) return ctx.err('هذا العضو ما عنده أي رتبة إدارة.');
      const err = checkBotRoles(ctx.guild, has);
      if (err) return ctx.err(err);
      const reason = ctx.args.reason || 'بدون سبب';
      await ctx.defer();
      await t.roles.remove(has, `فصل بواسطة ${ctx.user.username}: ${reason}`);
      logs.sendLog(ctx.guild, 'roles', emb(`🚫 فصل ${t}\n**المنفذ:** ${ctx.user}\n**السبب:** ${reason}\n**الرتب المسحوبة:** ${has.join(' ')}`));
      return ctx.reply({ embeds: [emb(`🚫 تم فصل ${t}\n**الرتب المسحوبة:** ${has.join(' ')}\n**السبب:** ${reason}`, 'فصل')] });
    },
  },
];

module.exports = { commands };
