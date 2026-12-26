const config = require('../settings');
const db = require('../db');
const { emb, isStaff, parseDuration, extractId, fmtDuration } = require('../util');
const logger = require('../logger');
const logs = require('./logs');

function guard(ctx, t, kind) {
  if (!t) return 'العضو غير موجود في السيرفر.';
  if (t.id === ctx.member.id) return 'ما تقدر تطبق هذا على نفسك.';
  if (t.id === ctx.guild.ownerId) return 'ما تقدر على مالك السيرفر.';
  if (ctx.member.id !== ctx.guild.ownerId && t.roles.highest.position >= ctx.member.roles.highest.position) return 'رتبة العضو أعلى منك أو تساوي رتبتك.';
  if (kind && !t[kind]) return 'رتبة العضو أعلى من رتبة البوت أو ما عندي صلاحية كافية.';
  return null;
}

async function getMutedRole(guild) {
  let r = guild.roles.cache.find((x) => x.name === config.mutedRoleName);
  if (r) return r;
  r = await guild.roles.create({ name: config.mutedRoleName, color: 0x555555, permissions: [], reason: 'Muted role' });
  for (const ch of guild.channels.cache.values()) {
    if (!ch.permissionOverwrites) continue;
    await ch.permissionOverwrites.edit(r, { SendMessages: false, AddReactions: false, Speak: false, SendMessagesInThreads: false, CreatePublicThreads: false }).catch(logger.catch('moderation'));
  }
  return r;
}

// ---- تحذيرات ----
const W = (G) => (G.warns ??= {});

async function addWarn(ctx, user, reason) {
  const m = await ctx.guild.members.fetch(user.id).catch(() => null);
  const e = guard(ctx, m, null);
  if (e) return ctx.err(e);
  const G = db.guild(ctx.guild.id);
  const list = (W(G)[user.id] ??= []);
  list.push({ reason, by: ctx.user.id, at: Date.now() });
  db.save();
  let extra = '';
  if (list.length % 3 === 0 && m.moderatable) {
    await m.timeout(864e5, `3 تحذيرات: ${reason}`).catch(logger.catch('moderation'));
    extra = '\n⏳ وصل 3 تحذيرات → تم إعطاؤه تايم أوت يوم كامل.';
  }
  m.send({ embeds: [emb(`⚠️ تم تحذيرك في **${ctx.guild.name}**\nالسبب: ${reason}\nعدد تحذيراتك: ${list.length}`)] }).catch(logger.catch('moderation'));
  logs.sendLog(ctx.guild, 'moderation', emb(`⚠️ تحذير ${m} بواسطة ${ctx.user}\nالسبب: ${reason}\nالتحذيرات: ${list.length}`));
  return ctx.reply({ embeds: [emb(`⚠️ تم تحذير ${m}\nالسبب: ${reason}\nعدد التحذيرات: **${list.length}**${extra}`)] });
}
async function listWarns(ctx, user) {
  const u = user || ctx.user;
  const list = W(db.guild(ctx.guild.id))[u.id] || [];
  const text = list.length ? list.map((w, i) => `**${i + 1}.** ${w.reason} — <@${w.by}> <t:${Math.floor(w.at / 1000)}:R>`).join('\n').slice(0, 3900) : 'لا توجد تحذيرات.';
  return ctx.reply({ embeds: [emb(text, `⚠️ تحذيرات ${u.username} (${list.length})`)] });
}
async function removeWarn(ctx, user, which) {
  const G = db.guild(ctx.guild.id);
  const list = W(G)[user.id] || [];
  if (!list.length) return ctx.err('ما عنده تحذيرات.');
  if (!which || which === 'last') list.pop();
  else if (which === 'all') list.length = 0;
  else {
    const n = parseInt(which, 10);
    if (!n || n < 1 || n > list.length) return ctx.err('رقم التحذير غير صحيح.');
    list.splice(n - 1, 1);
  }
  db.save();
  return ctx.reply({ embeds: [emb(`✅ تم تحديث تحذيرات <@${user.id}> — المتبقي: **${list.length}**`)] });
}


// ---- سجن / إفراج ----
const J = (G) => (G.jail ??= { roleId: null, users: {} });
async function getJailRole(guild) {
  const G = db.guild(guild.id);
  const j = J(G);
  let role = (j.roleId && guild.roles.cache.get(j.roleId)) || guild.roles.cache.find((r) => ['مسجون', 'Jailed', 'Jail'].includes(r.name));
  if (!role) {
    role = await guild.roles.create({ name: 'مسجون', color: 0x2c2f33, permissions: [], reason: 'Jail role' });
  }
  j.roleId = role.id;
  db.save();
  // منع الكتابة/الكلام في القنوات الحالية قدر الإمكان (لا نغير قناة سجن مخصصة إن وجدت لاحقاً)
  for (const ch of guild.channels.cache.values()) {
    if (!ch.permissionOverwrites) continue;
    const ow = ch.permissionOverwrites.cache.get(role.id);
    if (!ow || ow.allow.has('SendMessages') || !ow.deny.has('SendMessages')) {
      await ch.permissionOverwrites.edit(role, { SendMessages: false, AddReactions: false, Speak: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false })
        .catch((e) => logger.warn('jail-overwrite', ch.name, e.message));
    }
  }
  return role;
}
async function releaseJail(guild, userId, by = 'النظام') {
  const G = db.guild(guild.id);
  const j = J(G);
  const rec = j.users[userId];
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member && !rec) return false;
  if (member) {
    const role = j.roleId && guild.roles.cache.get(j.roleId);
    if (role && member.roles.cache.has(role.id)) await member.roles.remove(role, `إفراج بواسطة ${by}`).catch(logger.catch('jail-release-role'));
    const restore = (rec?.roles || []).map((id) => guild.roles.cache.get(id)).filter((r) => r && !r.managed && r.position < guild.members.me.roles.highest.position);
    if (restore.length) await member.roles.add(restore, `إفراج بواسطة ${by}`).catch(logger.catch('jail-restore-roles'));
  }
  delete j.users[userId];
  db.save();
  return true;
}
let jailTimer = null;
function init(client) {
  if (jailTimer) return;
  jailTimer = setInterval(async () => {
    for (const guild of client.guilds.cache.values()) {
      const users = J(db.guild(guild.id)).users;
      for (const [uid, rec] of Object.entries(users)) {
        if (rec.until && rec.until <= Date.now()) {
          await releaseJail(guild, uid, 'انتهاء مدة السجن').catch(logger.catch('jail-auto-release'));
          logs.sendLog(guild, 'moderation', emb(`🔓 تم الإفراج التلقائي عن <@${uid}> بعد انتهاء مدة السجن.`));
        }
      }
    }
  }, 30000);
  if (jailTimer.unref) jailTimer.unref();
}
async function explicitRole(ctx, add) {
  const t = await ctx.getMember('member');
  const role = ctx.args.role;
  if (!t) return ctx.err('العضو غير موجود.');
  if (!role || role.managed || role.id === ctx.guild.id) return ctx.err('هذي الرتبة ما تنعطى.');
  if (role.position >= ctx.guild.members.me.roles.highest.position) return ctx.err('الرتبة أعلى من رتبة البوت.');
  if (ctx.member.id !== ctx.guild.ownerId && role.position >= ctx.member.roles.highest.position) return ctx.err('الرتبة أعلى منك أو تساوي رتبتك.');
  if (add && t.roles.cache.has(role.id)) return ctx.err(`العضو عنده ${role} بالفعل.`);
  if (!add && !t.roles.cache.has(role.id)) return ctx.err(`العضو ما عنده ${role}.`);
  if (add) await t.roles.add(role, `رتبة-إضافة بواسطة ${ctx.user.username}`);
  else await t.roles.remove(role, `رتبة-إزالة بواسطة ${ctx.user.username}`);
  logs.sendLog(ctx.guild, 'roles', emb(`${add ? '➕ رتبة-إضافة' : '➖ رتبة-إزالة'} ${role} ${add ? 'إلى' : 'من'} ${t} بواسطة ${ctx.user}`));
  return ctx.reply({ embeds: [emb(`${add ? '➕ تم إعطاء' : '➖ تم سحب'} ${role} ${add ? 'لـ' : 'من'} ${t}`)] });
}

const commands = [
  {
    name: 'ban', description: 'حظر عضو، وإذا كان محظور أصلاً يفك عنه الحظر (يقبل الآيدي)', perm: 'BanMembers', prefix: ['ban'],
    options: [
      { name: 'user', type: 'string', description: 'منشن العضو أو الآيدي', required: true },
      { name: 'reason', type: 'string', description: 'السبب', rest: true },
    ],
    async run(ctx) {
      const id = extractId(ctx.args.user);
      if (!id) return ctx.err('منشن العضو أو اكتب الآيدي.');
      const reason = ctx.args.reason || 'لا يوجد سبب';
      const banned = await ctx.guild.bans.fetch(id).catch(() => null);
      if (banned) {
        await ctx.guild.bans.remove(id, `${ctx.user.username}: ${reason}`);
        return ctx.reply({ embeds: [emb(`✅ تم فك الحظر عن <@${id}>`)] });
      }
      const t = await ctx.guild.members.fetch(id).catch(() => null);
      if (t) { const e = guard(ctx, t, 'bannable'); if (e) return ctx.err(e); }
      await ctx.guild.members.ban(id, { reason: `${ctx.user.username}: ${reason}` });
      logs.sendLog(ctx.guild, 'moderation', emb(`🔨 حظر <@${id}> بواسطة ${ctx.user}\nالسبب: ${reason}`));
      return ctx.reply({ embeds: [emb(`🔨 تم حظر <@${id}>\nالسبب: ${reason}`)] });
    },
  },
  {
    name: 'kick', description: 'طرد عضو من السيرفر', perm: 'KickMembers', prefix: ['kick'],
    options: [
      { name: 'member', type: 'user', description: 'العضو', required: true },
      { name: 'reason', type: 'string', description: 'السبب', rest: true },
    ],
    async run(ctx) {
      const t = await ctx.getMember('member');
      const e = guard(ctx, t, 'kickable');
      if (e) return ctx.err(e);
      const reason = ctx.args.reason || 'لا يوجد سبب';
      await t.kick(`${ctx.user.username}: ${reason}`);
      logs.sendLog(ctx.guild, 'moderation', emb(`👢 طرد ${t.user.username} بواسطة ${ctx.user}\nالسبب: ${reason}`));
      return ctx.reply({ embeds: [emb(`👢 تم طرد **${t.user.username}**\nالسبب: ${reason}`)] });
    },
  },
  {
    name: 'mute', description: 'يعطي رتبة Muted، وإذا كانت معه أصلاً يسحبها', perm: 'ManageRoles', prefix: ['mute'],
    options: [{ name: 'member', type: 'user', description: 'العضو', required: true }],
    async run(ctx) {
      const t = await ctx.getMember('member');
      const e = guard(ctx, t, 'manageable');
      if (e) return ctx.err(e);
      await ctx.defer();
      const role = await getMutedRole(ctx.guild);
      if (t.roles.cache.has(role.id)) {
        await t.roles.remove(role, `unmute by ${ctx.user.username}`);
        return ctx.reply({ embeds: [emb(`🔊 تم فك الميوت عن ${t}`)] });
      }
      await t.roles.add(role, `mute by ${ctx.user.username}`);
      logs.sendLog(ctx.guild, 'moderation', emb(`🔇 ميوت ${t} بواسطة ${ctx.user}`));
      return ctx.reply({ embeds: [emb(`🔇 تم إعطاء ${t} ميوت`)] });
    },
  },
  {
    name: 'timeout', description: 'تايم أوت لعضو مع تسجيل السبب (0 يفك التايم)', perm: 'ModerateMembers', prefix: ['timeout', 'تايم'],
    options: [
      { name: 'member', type: 'user', description: 'العضو', required: true },
      { name: 'duration', type: 'string', description: 'المدة: دقائق مثل 30 أو 10m / 2h / 1d — و0 لفك التايم', required: true },
      { name: 'reason', type: 'string', description: 'السبب', rest: true },
    ],
    async run(ctx) {
      const t = await ctx.getMember('member');
      const e = guard(ctx, t, 'moderatable');
      if (e) return ctx.err(e);
      const ms = parseDuration(ctx.args.duration);
      if (ms === null) return ctx.err('المدة غير صحيحة. أمثلة: 30 أو 10m أو 2h أو 1d');
      const reason = ctx.args.reason || 'لا يوجد سبب';
      if (ms === 0) {
        await t.timeout(null, reason);
        return ctx.reply({ embeds: [emb(`🔊 تم فك التايم عن ${t}`)] });
      }
      if (ms > 28 * 864e5) return ctx.err('الحد الأقصى للتايم 28 يوم.');
      await t.timeout(ms, `${ctx.user.username}: ${reason}`);
      const G = db.guild(ctx.guild.id);
      (G.timeLog ??= []).push({ user: t.id, by: ctx.user.id, reason, ms, at: Date.now() });
      if (G.timeLog.length > 500) G.timeLog.shift();
      db.save();
      logs.sendLog(ctx.guild, 'moderation', emb(`⏳ تايم ${t} لمدة ${fmtDuration(ms)} بواسطة ${ctx.user}\nالسبب: ${reason}`));
      return ctx.reply({ embeds: [emb(`⏳ تم إعطاء ${t} تايم أوت لمدة **${fmtDuration(ms)}**\nالسبب: ${reason}`)] });
    },
  },
  {
    name: 'nickname', description: 'يغير اسم العضو المستعار، وبدون اسم يرجعه', perm: 'ManageNicknames', prefix: ['nickname'],
    options: [
      { name: 'member', type: 'user', description: 'العضو', required: true },
      { name: 'name', type: 'string', description: 'الاسم الجديد (فاضي = إرجاع الاسم)', rest: true, maxLength: 32 },
    ],
    async run(ctx) {
      const t = await ctx.getMember('member');
      const e = guard(ctx, t, 'manageable');
      if (e) return ctx.err(e);
      await t.setNickname(ctx.args.name || null, `by ${ctx.user.username}`);
      return ctx.reply({ embeds: [emb(ctx.args.name ? `✏️ تم تغيير اسم ${t} إلى **${ctx.args.name}**` : `✏️ تم إرجاع اسم ${t}`)] });
    },
  },
  {
    name: 'role', description: 'يعطي العضو الرتبة، وإذا كانت معه أصلاً يسحبها', noDefault: true, perm: undefined, prefix: ['role', 'رول'],
    options: [
      { name: 'member', type: 'user', description: 'العضو', required: true },
      { name: 'role', type: 'role', description: 'الرتبة', required: true },
    ],
    check(ctx) {
      if (ctx.member.permissions.has('ManageRoles')) return null;
      const G = db.guild(ctx.guild.id);
      if (isStaff(ctx.member) && (G.allowedRoles || []).includes(ctx.args.role.id)) return null;
      return 'تحتاج صلاحية Manage Roles، أو تكون إداري والرتبة من الرتب المسموحة (/تحديد-رول).';
    },
    async run(ctx) {
      const t = await ctx.getMember('member');
      const role = ctx.args.role;
      if (!t) return ctx.err('العضو غير موجود.');
      if (role.managed || role.id === ctx.guild.id) return ctx.err('هذي الرتبة ما تنعطى.');
      if (role.position >= ctx.guild.members.me.roles.highest.position) return ctx.err('الرتبة أعلى من رتبة البوت.');
      const G = db.guild(ctx.guild.id);
      const viaAllowed = !ctx.member.permissions.has('ManageRoles');
      if (!viaAllowed && ctx.member.id !== ctx.guild.ownerId && role.position >= ctx.member.roles.highest.position) return ctx.err('الرتبة أعلى منك أو تساوي رتبتك.');
      void G;
      if (t.roles.cache.has(role.id)) {
        await t.roles.remove(role, `by ${ctx.user.username}`);
        return ctx.reply({ embeds: [emb(`➖ تم سحب ${role} من ${t}`)] });
      }
      await t.roles.add(role, `by ${ctx.user.username}`);
      return ctx.reply({ embeds: [emb(`➕ تم إعطاء ${role} لـ ${t}`)] });
    },
  },
  {
    name: 'rar', description: 'يشيل كل رتب العضو ما عدا الرتب اللي فوق رتبة البوت', perm: 'ManageRoles', prefix: ['rar'],
    options: [{ name: 'member', type: 'user', description: 'العضو', required: true }],
    async run(ctx) {
      const t = await ctx.getMember('member');
      if (!t) return ctx.err('العضو غير موجود في السيرفر.');
      if (t.id === ctx.guild.ownerId) return ctx.err('ما تقدر على مالك السيرفر.');
      const isOwner = ctx.member.id === ctx.guild.ownerId;
      if (!isOwner && t.id !== ctx.member.id && t.roles.highest.position >= ctx.member.roles.highest.position) return ctx.err('رتبة العضو أعلى منك أو تساوي رتبتك.');
      const botTop = ctx.guild.members.me.roles.highest.position;
      const all = t.roles.cache.filter((r) => r.id !== ctx.guild.id);
      const removable = all.filter((r) => !r.managed && r.position < botTop && (isOwner || r.position < ctx.member.roles.highest.position));
      if (!removable.size) return ctx.err('ما فيه رتب أقدر أشيلها من هذا العضو.');
      await ctx.defer();
      await t.roles.remove([...removable.values()], `rar by ${ctx.user.username}`);
      const skipped = all.filter((r) => !removable.has(r.id));
      logs.sendLog(ctx.guild, 'moderation', emb(`🧹 سحب رتب ${t} بواسطة ${ctx.user} (${removable.size} رتبة)`));
      return ctx.reply({ embeds: [emb(`🧹 تم سحب **${removable.size}** رتبة من ${t}${skipped.size ? `\n⏭️ تم تجاهل (فوق رتبة البوت أو رتبتك، أو رتب بوتات): ${skipped.map((r) => r).join(' ')}` : ''}`)] });
    },
  },
  {
    name: 'تحديد-رول', description: 'تحديد رتبة مسموح للإدارة بإعطائها (مرة ثانية تحذفها)', perm: 'Administrator',
    options: [{ name: 'role', type: 'role', description: 'الرتبة', required: true }],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const list = (G.allowedRoles ??= []);
      const id = ctx.args.role.id;
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1); else list.push(id);
      db.save();
      return ctx.reply({ embeds: [emb(`${i >= 0 ? '➖ تمت إزالة' : '➕ تمت إضافة'} ${ctx.args.role}\n\n**الرتب المسموحة:** ${list.length ? list.map((r) => `<@&${r}>`).join(' ') : 'لا يوجد'}`)] });
    },
  },
  // ---- تحذيرات: سلاش واحد + برفكس منفصل ----
  {
    name: 'warns', description: 'نظام التحذيرات (3 تحذيرات = تايم يوم)', perm: 'ModerateMembers',
    subs: [
      { name: 'add', description: 'تحذير عضو', options: [{ name: 'member', type: 'user', description: 'العضو', required: true }, { name: 'reason', type: 'string', description: 'السبب', required: true }] },
      { name: 'list', description: 'عرض تحذيرات عضو', options: [{ name: 'member', type: 'user', description: 'العضو (اختياري)' }] },
      { name: 'remove', description: 'إزالة تحذير', options: [{ name: 'member', type: 'user', description: 'العضو', required: true }, { name: 'which', type: 'string', description: 'رقم التحذير أو all (الافتراضي: آخر تحذير)' }] },
    ],
    run(ctx) {
      if (ctx.sub === 'add') return addWarn(ctx, ctx.args.member, ctx.args.reason);
      if (ctx.sub === 'list') return listWarns(ctx, ctx.args.member);
      return removeWarn(ctx, ctx.args.member, ctx.args.which);
    },
  },
  {
    name: 'warn', slash: false, description: 'warn', perm: 'ModerateMembers', prefix: ['warn'],
    options: [{ name: 'member', type: 'user', description: 'العضو', required: true }, { name: 'reason', type: 'string', description: 'السبب', required: true, rest: true }],
    run: (ctx) => addWarn(ctx, ctx.args.member, ctx.args.reason),
  },
  {
    name: 'warnlist', slash: false, description: 'warns', perm: 'ModerateMembers', prefix: ['warns'],
    options: [{ name: 'member', type: 'user', description: 'العضو' }],
    run: (ctx) => listWarns(ctx, ctx.args.member),
  },
  {
    name: 'unwarn', slash: false, description: 'unwarn', perm: 'ModerateMembers', prefix: ['unwarn'],
    options: [{ name: 'member', type: 'user', description: 'العضو', required: true }, { name: 'which', type: 'string', description: 'رقم أو all' }],
    run: (ctx) => removeWarn(ctx, ctx.args.member, ctx.args.which),
  },
  {
    name: 'ادارة-رتبة', description: 'إضافة أو إزالة رتبة من عضو بشكل صريح', perm: 'ManageRoles',
    prefix: ['رتبة-إضافة', 'رتبة-إزالة'],
    prefixPresets: { 'رتبة-إضافة': { sub: 'اضافة' }, 'رتبة-إزالة': { sub: 'ازالة' } },
    subs: [
      { name: 'اضافة', description: 'إضافة رتبة لعضو', options: [{ name: 'member', type: 'user', description: 'العضو', required: true }, { name: 'role', type: 'role', description: 'الرتبة', required: true }] },
      { name: 'ازالة', description: 'إزالة رتبة من عضو', options: [{ name: 'member', type: 'user', description: 'العضو', required: true }, { name: 'role', type: 'role', description: 'الرتبة', required: true }] },
    ],
    run(ctx) { return explicitRole(ctx, ctx.sub === 'اضافة'); },
  },
  {
    name: 'سجن', description: 'سجن عضو أو الإفراج عنه مع حفظ رتبه السابقة', perm: 'ManageRoles',
    prefix: ['سجن', 'افراج', 'إفراج'],
    prefixPresets: { 'سجن': { sub: 'تطبيق' }, 'افراج': { sub: 'افراج' }, 'إفراج': { sub: 'افراج' } },
    subs: [
      { name: 'تطبيق', description: 'سجن عضو لمدة وسبب', options: [
        { name: 'member', type: 'user', description: 'العضو', required: true },
        { name: 'duration', type: 'string', description: 'المدة مثل 30m أو 2h أو 1d', required: true },
        { name: 'reason', type: 'string', description: 'السبب', rest: true, maxLength: 500 },
      ] },
      { name: 'افراج', description: 'الإفراج عن عضو مسجون واستعادة رتبه', options: [{ name: 'member', type: 'user', description: 'العضو', required: true }] },
    ],
    async run(ctx) {
      const t = await ctx.getMember('member');
      const e = guard(ctx, t, 'manageable');
      if (e) return ctx.err(e);
      if (ctx.sub === 'افراج') {
        const ok = await releaseJail(ctx.guild, t.id, ctx.user.username);
        if (!ok) return ctx.err('العضو غير مسجون.');
        logs.sendLog(ctx.guild, 'moderation', emb(`🔓 إفراج عن ${t} بواسطة ${ctx.user}`));
        return ctx.reply({ embeds: [emb(`🔓 تم الإفراج عن ${t} واستعادة رتبه المحفوظة.`)] });
      }
      const ms = parseDuration(ctx.args.duration);
      if (!ms || ms < 60000) return ctx.err('المدة غير صحيحة أو أقل من دقيقة. أمثلة: 30m أو 2h أو 1d');
      if (ms > 28 * 864e5) return ctx.err('الحد الأقصى للسجن 28 يوم.');
      await ctx.defer();
      const role = await getJailRole(ctx.guild);
      if (role.position >= ctx.guild.members.me.roles.highest.position) return ctx.err('رتبة مسجون أعلى من رتبة البوت؛ انقل رتبة البوت فوقها.');
      const G = db.guild(ctx.guild.id);
      const j = J(G);
      const botTop = ctx.guild.members.me.roles.highest.position;
      const previous = t.roles.cache.filter((r) => r.id !== ctx.guild.id && r.id !== role.id && !r.managed).map((r) => r.id);
      const removable = t.roles.cache.filter((r) => r.id !== ctx.guild.id && r.id !== role.id && !r.managed && r.position < botTop);
      const reason = ctx.args.reason || 'بدون سبب';
      j.users[t.id] = { roles: previous, by: ctx.user.id, reason, at: Date.now(), until: Date.now() + ms };
      db.save();
      if (removable.size) await t.roles.remove([...removable.values()], `سجن بواسطة ${ctx.user.username}: ${reason}`);
      await t.roles.add(role, `سجن بواسطة ${ctx.user.username}: ${reason}`);
      logs.sendLog(ctx.guild, 'moderation', emb(`⛓️ سجن ${t} لمدة ${fmtDuration(ms)} بواسطة ${ctx.user}\nالسبب: ${reason}`));
      await t.send({ embeds: [emb(`⛓️ تم سجنك في **${ctx.guild.name}** لمدة **${fmtDuration(ms)}**\nالسبب: ${reason}`)] }).catch(logger.catch('jail-dm'));
      return ctx.reply({ embeds: [emb(`⛓️ تم سجن ${t} لمدة **${fmtDuration(ms)}**\nالسبب: ${reason}\nينتهي <t:${Math.floor((Date.now() + ms) / 1000)}:R>`)] });
    },
  },
];

module.exports = { commands, init, releaseJail, getJailRole };
