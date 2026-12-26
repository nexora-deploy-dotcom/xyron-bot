const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, ChannelType,
  PermissionFlagsBits: P, OverwriteType, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const db = require('../db');
const { emb, isStaff, sleep, confirm, withTimeout } = require('../util');
const ratings = require('./ratings');
const logger = require('../logger');

const T = (G) => (G.tickets ??= { panels: {}, open: {}, counter: 0 });
const MEMBER_PERMS = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];

function makeButton(t, id) {
  const b = new ButtonBuilder().setCustomId(id).setLabel(String(t.label).slice(0, 80)).setStyle(ButtonStyle.Primary);
  if (t.emoji) b.setEmoji(t.emoji);
  return b;
}

function panelPayload(panel) {
  const embed = emb(panel.description, panel.title);
  const rows = [];
  if (panel.style === 'select') {
    const menu = new StringSelectMenuBuilder().setCustomId('tk:sel').setPlaceholder('اختر نوع التذكرة');
    panel.types.forEach((t, i) => {
      const o = new StringSelectMenuOptionBuilder().setLabel(String(t.label).slice(0, 100)).setValue(String(i));
      if (t.emoji) o.setEmoji(t.emoji);
      menu.addOptions(o);
    });
    rows.push(new ActionRowBuilder().addComponents(menu));
  } else {
    for (let i = 0; i < panel.types.length; i += 5) {
      rows.push(new ActionRowBuilder().addComponents(panel.types.slice(i, i + 5).map((t, j) => makeButton(t, `tk:open:${i + j}`))));
    }
  }
  return { embeds: [embed], components: rows };
}

const setOw = (ch, id, perms, type = OverwriteType.Member) => ch.permissionOverwrites.edit(id, perms, { type });

async function transcript(channel) {
  const all = [];
  let before;
  for (let n = 0; n < 10; n++) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || !batch.size) break;
    all.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  all.reverse();
  const text = all.map((m) =>
    `[${new Date(m.createdTimestamp).toISOString()}] ${m.author.username}: ${m.content || ''}${m.embeds.length ? ' [embed]' : ''}${m.attachments.size ? ' ' + [...m.attachments.values()].map((a) => a.url).join(' ') : ''}`,
  ).join('\n') || '(فارغ)';
  return new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `transcript-${channel.name}.txt` });
}

async function logTicket(guild, title, channel, t, user, withTranscript) {
  const G = db.guild(guild.id);
  const log = T(G).log && guild.channels.cache.get(T(G).log);
  if (!log) return;
  const payload = { embeds: [emb(`**التذكرة:** ${channel.name}\n**صاحبها:** <@${t.owner}>\n**بواسطة:** ${user ? `<@${user.id}>` : '—'}\n**المستلم:** ${t.claimedBy ? `<@${t.claimedBy}>` : '—'}`, title).setTimestamp()] };
  if (withTranscript) payload.files = [await transcript(channel).catch(() => null)].filter(Boolean);
  await log.send(payload).catch(logger.catch('tickets'));
}

function ticketRows(claimed) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tk:claim').setLabel('استلام').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(!!claimed),
    new ButtonBuilder().setCustomId('tk:close').setLabel('إغلاق').setEmoji('🔒').setStyle(ButtonStyle.Danger),
  )];
}

async function openTicket(i, idx) {
  const G = db.guild(i.guild.id);
  const panel = T(G).panels[i.message.id];
  const type = panel && panel.types[idx];
  if (!type) return i.reply({ content: 'هذي اللوحة غير مسجلة. اطلب من الإدارة إعادة إنشائها.', flags: MessageFlags.Ephemeral });
  const existing = Object.entries(T(G).open).find(([id, t]) => t.owner === i.user.id && !t.closed && i.guild.channels.cache.has(id));
  if (existing) return i.reply({ content: `عندك تذكرة مفتوحة: <#${existing[0]}>`, flags: MessageFlags.Ephemeral });
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const n = (T(G).counter = (T(G).counter || 0) + 1);
    const me = i.guild.members.me;
    const ow = [
      { id: i.guild.id, deny: [P.ViewChannel] },
      { id: i.user.id, type: OverwriteType.Member, allow: MEMBER_PERMS },
      { id: me.id, type: OverwriteType.Member, allow: [...MEMBER_PERMS, P.ManageChannels, P.ManageMessages] },
    ];
    if (type.role) ow.push({ id: type.role, type: OverwriteType.Role, allow: [...MEMBER_PERMS, P.ManageMessages] });
    const ch = await i.guild.channels.create({
      name: `ticket-${String(n).padStart(4, '0')}`,
      type: ChannelType.GuildText,
      parent: type.category,
      topic: `ticket:${i.user.id}`,
      permissionOverwrites: ow,
    });
    T(G).open[ch.id] = { owner: i.user.id, claimedBy: null, closed: false, createdAt: Date.now(), type: type.label };
    db.save();
    await ch.send({
      content: `<@${i.user.id}>${type.role ? ` <@&${type.role}>` : ''}`,
      embeds: [emb(`أهلاً بك ${i.user}، اكتب مشكلتك أو طلبك بالتفصيل وراح يرد عليك فريق الدعم قريباً.\n**النوع:** ${type.label}`, '🎫 تذكرة جديدة')],
      components: ticketRows(false),
    });
    await logTicket(i.guild, '🎫 فتح تذكرة', ch, T(G).open[ch.id], i.user, false);
    await i.editReply({ content: `✅ تم فتح تذكرتك: ${ch}` });
    if (i.isStringSelectMenu()) i.message.edit(panelPayload(panel)).catch(logger.catch('tickets'));
  } catch (e) {
    console.error('[ticket open]', e);
    await i.editReply({ content: `❌ تعذر فتح التذكرة: ${e.message}\n(تأكد أن الكاتجوري موجود وأن البوت عنده صلاحيات)` });
  }
}

async function claim(i) {
  const G = db.guild(i.guild.id);
  const t = T(G).open[i.channelId];
  if (!t) return i.reply({ content: 'هذي ليست تذكرة مسجلة.', flags: MessageFlags.Ephemeral });
  if (!isStaff(i.member)) return i.reply({ content: 'فقط الإدارة تقدر تستلم التذاكر.', flags: MessageFlags.Ephemeral });
  if (t.claimedBy) return i.reply({ content: `التذكرة مستلمة من <@${t.claimedBy}>`, flags: MessageFlags.Ephemeral });
  t.claimedBy = i.user.id;
  db.save();
  await i.update({ components: ticketRows(true) }).catch(logger.catch('tickets'));
  await i.channel.send({ embeds: [emb(`✅ تم استلام التذكرة بواسطة ${i.user}`)] });
}

async function closeCore(guild, channel, closer) {
  const G = db.guild(guild.id);
  const t = T(G).open[channel.id];
  if (!t) return 'هذه ليست تذكرة.';
  if (t.closed) return 'التذكرة مغلقة أصلاً.';
  t.closed = true;
  db.save();
  await setOw(channel, t.owner, { ViewChannel: true, SendMessages: false }).catch(logger.catch('tickets'));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tk:reopen').setLabel('إعادة فتح').setEmoji('🔓').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('tk:delete').setLabel('حذف').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
  );
  await channel.send({ embeds: [emb(`🔒 تم إغلاق التذكرة بواسطة <@${closer.id}>`)], components: [row] });
  await logTicket(guild, '🔒 إغلاق تذكرة', channel, t, closer, true);
  t.logged = true;
  await ratings.askRating(channel, t);
  return null;
}

async function deleteCore(guild, channel, user) {
  const G = db.guild(guild.id);
  const t = T(G).open[channel.id];
  if (!t) return 'هذه ليست تذكرة.';
  await channel.send({ embeds: [emb('🗑️ سيتم حذف التذكرة خلال 5 ثواني...')] }).catch(logger.catch('tickets'));
  await logTicket(guild, '🗑️ حذف تذكرة', channel, t, user, !t.logged);
  await sleep(5000);
  delete T(G).open[channel.id];
  db.save();
  await channel.delete(`ticket deleted by ${user.username}`).catch(logger.catch('tickets'));
  return null;
}

async function onComponent(i) {
  const action = i.customId.split(':')[1];
  const G = db.guild(i.guild.id);
  if (i.isStringSelectMenu() && action === 'sel') return openTicket(i, parseInt(i.values[0], 10));
  if (!i.isButton()) return;
  if (action === 'open') return openTicket(i, parseInt(i.customId.split(':')[2], 10));
  if (action === 'claim') return claim(i);
  const t = T(G).open[i.channelId];
  if (!t) return i.reply({ content: 'هذي ليست تذكرة مسجلة.', flags: MessageFlags.Ephemeral });
  if (action === 'close') {
    if (!isStaff(i.member) && i.user.id !== t.owner) return i.reply({ content: 'ما عندك صلاحية.', flags: MessageFlags.Ephemeral });
    await i.deferUpdate().catch(logger.catch('tickets'));
    const e = await closeCore(i.guild, i.channel, i.user);
    if (e) i.followUp({ content: e, flags: MessageFlags.Ephemeral }).catch(logger.catch('tickets'));
    return;
  }
  if (!isStaff(i.member)) return i.reply({ content: 'هذا الزر للإدارة فقط.', flags: MessageFlags.Ephemeral });
  if (action === 'delete') {
    await i.deferUpdate().catch(logger.catch('tickets'));
    return deleteCore(i.guild, i.channel, i.user);
  }
  if (action === 'reopen') {
    t.closed = false;
    t.rated = false;
    db.save();
    await setOw(i.channel, t.owner, { ViewChannel: true, SendMessages: true }).catch(logger.catch('tickets'));
    await i.update({ components: [] }).catch(logger.catch('tickets'));
    return i.channel.send({ embeds: [emb(`🔓 تمت إعادة فتح التذكرة بواسطة ${i.user}`)] });
  }
}

// ---------- أوامر ----------
const ticketOf = (ctx) => db.guild(ctx.guild.id).tickets?.open?.[ctx.channel.id];
const needTicket = (ctx) => (ticketOf(ctx) ? null : 'هذا الأمر يعمل داخل التذاكر فقط.');
const staffInTicket = (ctx) => needTicket(ctx) || (isStaff(ctx.member) ? null : 'هذا الأمر للإدارة فقط.');

const msgOpt = { name: 'message-id', type: 'string', description: 'آيدي رسالة اللوحة', required: true };
const catOpt = { name: 'category', type: 'channel', description: 'الكاتجوري اللي تُفتح فيه التذاكر', required: true, channelTypes: [ChannelType.GuildCategory] };
const roleOpt = { name: 'role', type: 'role', description: 'رتبة الدعم', required: true };

const commands = [
  {
    name: 'setup-ticket', description: 'تثبيت التذكرة', perm: 'Administrator',
    options: [
      { name: 'channel', type: 'channel', description: 'الروم اللي تنرسل فيه لوحة التذاكر', required: true, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
      catOpt, roleOpt,
      { name: 'title', type: 'string', description: 'عنوان اللوحة' },
      { name: 'description', type: 'string', description: 'وصف اللوحة' },
      { name: 'label', type: 'string', description: 'اسم الزر' },
      { name: 'emoji', type: 'string', description: 'إيموجي الزر' },
    ],
    async run(ctx) {
      const a = ctx.args;
      const panel = {
        channelId: a.channel.id, style: 'button',
        title: a.title || '🎫 فتح تذكرة',
        description: (a.description || 'اضغط على الزر بالأسفل لفتح تذكرة وراح يرد عليك فريق الدعم.').replace(/\\n/g, '\n'),
        types: [{ label: a.label || 'فتح تذكرة', emoji: a.emoji || null, category: a.category.id, role: a.role.id }],
      };
      let msg;
      try { msg = await a.channel.send(panelPayload(panel)); } catch (e) { return ctx.err('تعذر إرسال اللوحة (تأكد من الإيموجي والصلاحيات): ' + e.message); }
      T(db.guild(ctx.guild.id)).panels[msg.id] = panel;
      db.save();
      return ctx.ok(`تم تثبيت لوحة التذاكر في ${a.channel}\nآيدي الرسالة: \`${msg.id}\``);
    },
  },
  {
    name: 'add-ticket-button', description: 'تثبيت التذكرة: إضافة نوع/زر جديد للوحة موجودة', perm: 'Administrator',
    options: [
      msgOpt, catOpt, roleOpt,
      { name: 'label', type: 'string', description: 'اسم الزر', required: true },
      { name: 'emoji', type: 'string', description: 'إيموجي الزر' },
    ],
    async run(ctx) {
      const a = ctx.args;
      const panel = T(db.guild(ctx.guild.id)).panels[a['message-id']];
      if (!panel) return ctx.err('ما لقيت لوحة بهذا الآيدي (لازم تكون من /setup-ticket).');
      if (panel.types.length >= 25) return ctx.err('وصلت للحد الأقصى (25).');
      panel.types.push({ label: a.label, emoji: a.emoji || null, category: a.category.id, role: a.role.id });
      try {
        const ch = await ctx.guild.channels.fetch(panel.channelId);
        const msg = await ch.messages.fetch(a['message-id']);
        await msg.edit(panelPayload(panel));
      } catch (e) {
        panel.types.pop();
        return ctx.err('تعذر تعديل اللوحة: ' + e.message);
      }
      db.save();
      return ctx.ok('تمت إضافة النوع الجديد للوحة.');
    },
  },
  {
    name: 'to-select', description: 'تحويل التكت الى سلكت منيو', perm: 'Administrator',
    options: [msgOpt],
    async run(ctx) {
      const panel = T(db.guild(ctx.guild.id)).panels[ctx.args['message-id']];
      if (!panel) return ctx.err('ما لقيت لوحة بهذا الآيدي.');
      const old = panel.style;
      panel.style = 'select';
      try {
        const ch = await ctx.guild.channels.fetch(panel.channelId);
        const msg = await ch.messages.fetch(ctx.args['message-id']);
        await msg.edit(panelPayload(panel));
      } catch (e) { panel.style = old; return ctx.err('تعذر تعديل اللوحة: ' + e.message); }
      db.save();
      return ctx.ok('تم تحويل اللوحة إلى قائمة منسدلة.');
    },
  },
  {
    name: 'set-ticket-log', description: 'تحديد روم اللوغ', perm: 'Administrator',
    options: [{ name: 'channel', type: 'channel', description: 'روم اللوغ', required: true, channelTypes: [ChannelType.GuildText] }],
    async run(ctx) {
      T(db.guild(ctx.guild.id)).log = ctx.args.channel.id;
      db.save();
      return ctx.ok(`تم تحديد ${ctx.args.channel} لوغ التذاكر.`);
    },
  },
  {
    name: 'close', description: 'يقفل التكت الحالي', prefix: ['close'],
    check(ctx) { return needTicket(ctx) || (isStaff(ctx.member) || ctx.user.id === ticketOf(ctx).owner ? null : 'ما عندك صلاحية.'); },
    async run(ctx) {
      await ctx.defer(true);
      const e = await closeCore(ctx.guild, ctx.channel, ctx.user);
      return e ? ctx.err(e) : ctx.ok('تم إغلاق التذكرة.');
    },
  },
  {
    name: 'delete', description: 'يحذف التكت الحالي', prefix: ['delete'], check: staffInTicket,
    async run(ctx) {
      await ctx.defer(true);
      await ctx.ok('جاري حذف التذكرة...');
      const e = await deleteCore(ctx.guild, ctx.channel, ctx.user);
      if (e) await ctx.err(e);
    },
  },
  {
    name: 'add-user', description: 'يضيف عضواً إلى التكت الحالي', check: staffInTicket,
    options: [{ name: 'member', type: 'user', description: 'العضو', required: true }],
    async run(ctx) {
      await setOw(ctx.channel, ctx.args.member.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
      return ctx.reply({ embeds: [emb(`➕ تمت إضافة <@${ctx.args.member.id}> إلى التذكرة`)] });
    },
  },
  {
    name: 'remove-user', description: 'يزيل عضواً من التكت الحالي', check: staffInTicket,
    options: [{ name: 'member', type: 'user', description: 'العضو', required: true }],
    async run(ctx) {
      if (ctx.args.member.id === ticketOf(ctx).owner) return ctx.err('ما تقدر تزيل صاحب التذكرة.');
      await ctx.channel.permissionOverwrites.delete(ctx.args.member.id);
      return ctx.reply({ embeds: [emb(`➖ تمت إزالة <@${ctx.args.member.id}> من التذكرة`)] });
    },
  },
  {
    name: 'rename', description: 'يغير اسم التكت الحالي', check: staffInTicket,
    options: [{ name: 'name', type: 'string', description: 'الاسم الجديد', required: true, maxLength: 90 }],
    async run(ctx) {
      await ctx.defer();
      try { await withTimeout(ctx.channel.setName(ctx.args.name), 8000); } catch { return ctx.err('ديسكورد يحدد تغيير اسم الروم مرتين كل 10 دقائق، جرب بعد شوي.'); }
      return ctx.reply({ embeds: [emb(`✏️ تم تغيير الاسم إلى **${ctx.args.name}**`)] });
    },
  },
  {
    name: 'delete-category-tickets', description: 'حذف كل التكتات التي يبدأ اسمها بـ ticket داخل كاتجوري محدد', perm: 'Administrator',
    options: [catOpt, { name: 'prefix', type: 'string', description: 'بداية الاسم (الافتراضي ticket)' }],
    async run(ctx) {
      const pre = (ctx.args.prefix || 'ticket').toLowerCase();
      const list = ctx.guild.channels.cache.filter((c) => c.parentId === ctx.args.category.id && c.name.toLowerCase().startsWith(pre));
      if (!list.size) return ctx.err('ما لقيت تذاكر بهذا الاسم داخل الكاتجوري.');
      if (!(await confirm(ctx, `راح يتم حذف ${list.size} روم من الكاتجوري ${ctx.args.category.name}. متأكد؟`))) return;
      const G = db.guild(ctx.guild.id);
      let n = 0;
      for (const c of list.values()) {
        if (await c.delete('delete-category-tickets').then(() => true).catch(() => false)) { n++; delete T(G).open[c.id]; }
      }
      db.save();
      return ctx.ok(`تم حذف ${n} تذكرة.`);
    },
  },
];

module.exports = { ns: 'tk', commands, onComponent, panelPayload };
