const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelSelectMenuBuilder, RoleSelectMenuBuilder, Events,
} = require('discord.js');
const db = require('../db');
const { emb, parseDuration, ts, fmtDuration, fmt } = require('../util');
const logger = require('../logger');

// جيف أواي احترافي بنمط ProBot: معالج إنشاء، دخول بزر/إيموجي، تحقق مشاركة،
// فائزين متعددين، عد تنازلي، إنهاء/إلغاء/تمديد/reroll، سجل فائزين، لوحة تحكم.
// بدون أي شروط دخول: أي عضو (غير البوتات) يقدر يدخل.

const DEFAULTS = {
  enabled: true,
  defaultChannel: null,
  logChannel: null,
  managerRoles: [],
  entryEmoji: '🎉',
  buttonLabel: 'دخول السحب',
  dmWinners: false,
  announceWinners: true,
  allowWithdraw: true,
  color: null,
  congratsMessages: [
    '🎉 مبروك {winners}! فزتم بـ **{prize}**',
    '🏆 ألف مبروك {winners}! الجائزة **{prize}** من نصيبكم',
    '✨ يا حظكم {winners}! كسبتم **{prize}**',
  ],
};
function cfg(G) {
  const c = (G.giveawayCfg ??= { ...DEFAULTS, managerRoles: [], congratsMessages: [...DEFAULTS.congratsMessages] });
  for (const [k, v] of Object.entries(DEFAULTS)) if (c[k] === undefined) c[k] = Array.isArray(v) ? [...v] : v;
  return c;
}
const GW = (G) => (G.giveaways ??= {});
const history = (G) => (G.giveawayHistory ??= []);
const lastEdit = new Map();
const wizards = new Map(); // userId -> draft

function normalizeGiveaway(g) {
  g.entries = [...new Set(g.entries || [])];
  g.winners = Math.max(1, Math.min(50, Math.floor(g.winners) || 1));
  g.winnersList = g.winnersList || [];
  g.rerolls = g.rerolls || [];
  return g;
}
function pickWinners(entries, count, exclude = [], rng = Math.random) {
  const pool = [...new Set(entries)].filter((id) => !exclude.includes(id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(0, count));
}
function congratsText(c, g, rng = Math.random) {
  const list = (c.congratsMessages || []).filter(Boolean);
  const tpl = list.length ? list[Math.floor(rng() * list.length)] : DEFAULTS.congratsMessages[0];
  return tpl
    .replace(/\{winners\}/gi, g.winnersList.map((w) => `<@${w}>`).join(' '))
    .replace(/\{prize\}/gi, g.prize)
    .replace(/\{host\}/gi, `<@${g.hostId}>`);
}
function canManage(member, G) {
  if (!member) return false;
  if (member.id === member.guild.ownerId) return true;
  if (member.permissions?.has('ManageGuild') || member.permissions?.has('Administrator')) return true;
  const roles = cfg(G).managerRoles || [];
  return member.roles?.cache?.some((r) => roles.includes(r.id)) || false;
}

function gwEmbed(g, c) {
  const e = emb(null, `🎉 ${g.prize}`);
  if (c?.color) { try { e.setColor(c.color); } catch { /* ignore */ } }
  if (g.image) e.setImage(g.image);
  if (g.cancelled) {
    e.setDescription(`❌ **تم إلغاء السحب**\n**المنظم:** <@${g.hostId}>\n**المشاركين:** ${fmt(g.entries.length)}`);
  } else if (g.ended) {
    e.setDescription(`🏁 **انتهى السحب!**\n**الفائزون:** ${g.winnersList.length ? g.winnersList.map((w) => `<@${w}>`).join(' ') : 'لا يوجد مشاركين كفاية'}\n**المشاركين:** ${fmt(g.entries.length)}\n**المنظم:** <@${g.hostId}>`);
  } else {
    e.setDescription(
      `${g.description ? `${g.description}\n\n` : ''}اضغط زر **${c?.buttonLabel || 'دخول السحب'}** أو تفاعل بـ ${g.emoji || c?.entryEmoji || '🎉'} للدخول!\n` +
      `⏳ **ينتهي:** ${ts(g.endsAt)} (${ts(g.endsAt, 'F')})\n` +
      `🏆 **عدد الفائزين:** ${g.winners}\n` +
      `👥 **المشاركين:** ${fmt(g.entries.length)}\n` +
      `👤 **المنظم:** <@${g.hostId}>`,
    );
  }
  e.setFooter({ text: g.ended || g.cancelled ? 'Xyron Bot • انتهى السحب' : 'Xyron Bot • بالتوفيق للجميع' });
  return e;
}
function gwButtons(g, c) {
  const done = g.ended || g.cancelled;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('gw:join').setLabel(c?.buttonLabel || 'دخول السحب').setEmoji(g.emoji || c?.entryEmoji || '🎉').setStyle(ButtonStyle.Success).setDisabled(done),
    new ButtonBuilder().setCustomId('gw:check').setLabel('تحقق من مشاركتي').setEmoji('🔍').setStyle(ButtonStyle.Secondary).setDisabled(done),
  );
  if (c?.allowWithdraw !== false && !done) {
    row.addComponents(new ButtonBuilder().setCustomId('gw:leave').setLabel('انسحاب').setEmoji('🚪').setStyle(ButtonStyle.Danger));
  }
  return [row];
}

async function refreshMessage(guild, mid, g, force = false) {
  const now = Date.now();
  if (!force && now - (lastEdit.get(mid) || 0) < 5000) return;
  lastEdit.set(mid, now);
  const ch = await guild.channels.fetch(g.channelId).catch(() => null);
  const msg = ch && await ch.messages.fetch(mid).catch(() => null);
  if (msg) await msg.edit({ embeds: [gwEmbed(g, cfg(db.guild(guild.id)))], components: gwButtons(g, cfg(db.guild(guild.id))) }).catch(logger.catch('giveaways-edit'));
  return msg;
}

async function logEvent(guild, text) {
  const c = cfg(db.guild(guild.id));
  if (!c.logChannel) return;
  const ch = await guild.channels.fetch(c.logChannel).catch(() => null);
  if (ch?.isTextBased?.()) await ch.send({ embeds: [emb(text, '🎁 سجل الجيف أواي')] }).catch(logger.catch('giveaways-log'));
}

async function createGiveaway(client, guild, opts) {
  const G = db.guild(guild.id);
  const c = cfg(G);
  if (!c.enabled) throw new Error('نظام الجيف أواي معطل من الإعدادات.');
  const ms = typeof opts.durationMs === 'number' ? opts.durationMs : parseDuration(opts.duration);
  if (!ms || ms < 10000 || ms > 90 * 864e5) throw new Error('المدة غير صحيحة (من 10s إلى 90d). أمثلة: 30m / 2h / 1d');
  const channelId = opts.channelId || c.defaultChannel;
  const ch = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
  if (!ch?.isTextBased?.()) throw new Error('اختر روم نصي صالح للسحب أو اضبط روم افتراضي.');
  const g = normalizeGiveaway({
    channelId: ch.id,
    prize: String(opts.prize || '').trim().slice(0, 200),
    description: String(opts.description || '').trim().slice(0, 1000) || null,
    image: /^https?:\/\//.test(opts.image || '') ? String(opts.image).slice(0, 500) : null,
    winners: opts.winners,
    endsAt: Date.now() + ms,
    createdAt: Date.now(),
    hostId: opts.hostId,
    entries: [],
    ended: false,
    cancelled: false,
    emoji: String(opts.emoji || c.entryEmoji || '🎉').slice(0, 64),
    mentionRole: opts.mentionRole || null,
    dmWinners: opts.dmWinners !== undefined ? !!opts.dmWinners : !!c.dmWinners,
    winnersList: [],
    rerolls: [],
  });
  if (!g.prize) throw new Error('اكتب الجائزة.');
  const content = g.mentionRole ? `<@&${g.mentionRole}> 🎉 سحب جديد!` : '🎉 سحب جديد!';
  const msg = await ch.send({ content, embeds: [gwEmbed(g, c)], components: gwButtons(g, c), allowedMentions: { roles: g.mentionRole ? [g.mentionRole] : [] } });
  GW(G)[msg.id] = g;
  db.save(); db.flush();
  await msg.react(g.emoji).catch(logger.catch('giveaways-react'));
  await logEvent(guild, `بدأ سحب **${g.prize}** في <#${ch.id}> بواسطة <@${g.hostId}> — ينتهي ${ts(g.endsAt)} — آيدي \`${msg.id}\``);
  return { id: msg.id, giveaway: g, channel: ch, message: msg };
}

async function announceWinners(client, guild, mid, g, rerolled = false) {
  const G = db.guild(guild.id);
  const c = cfg(G);
  const ch = await guild.channels.fetch(g.channelId).catch(() => null);
  if (c.announceWinners && ch?.isTextBased?.()) {
    await ch.send(g.winnersList.length
      ? { content: `${rerolled ? '🔄 إعادة سحب! ' : ''}${congratsText(c, g)}`, reply: { messageReference: mid, failIfNotExists: false }, allowedMentions: { users: g.winnersList } }
      : { content: `😢 ما كان فيه مشاركين كفاية في سحب **${g.prize}**` }).catch(logger.catch('giveaways-announce'));
  }
  if (g.dmWinners) {
    for (const id of g.winnersList) {
      const user = await client.users.fetch(id).catch(() => null);
      if (user) await user.send(`🎉 مبروك! فزت بـ **${g.prize}** في سيرفر **${guild.name}**. تواصل مع المنظم <@${g.hostId}> لاستلام جائزتك.`).catch(logger.catch('giveaways-dm'));
    }
  }
}

async function endGiveaway(client, gid, mid, opts = {}) {
  const guild = client.guilds.cache.get(gid);
  const G = db.guild(gid);
  const g = GW(G)[mid];
  if (!guild || !g || g.ended || g.cancelled) return false;
  normalizeGiveaway(g);
  // استبعاد من خرج من السيرفر إن أمكن التحقق من الكاش
  const present = g.entries.filter((id) => !guild.members.cache.size || guild.members.cache.has(id));
  g.ended = true;
  g.endedAt = Date.now();
  g.endedEarly = !!opts.early;
  g.winnersList = pickWinners(present, g.winners);
  history(G).unshift({ id: mid, prize: g.prize, winners: [...g.winnersList], entries: g.entries.length, hostId: g.hostId, channelId: g.channelId, endedAt: g.endedAt, rerolls: [] });
  history(G).splice(100);
  db.save(); db.flush();
  await refreshMessage(guild, mid, g, true);
  await announceWinners(client, guild, mid, g);
  await logEvent(guild, `انتهى سحب **${g.prize}** — الفائزون: ${g.winnersList.map((w) => `<@${w}>`).join(' ') || 'لا يوجد'} — آيدي \`${mid}\``);
  return true;
}

async function rerollGiveaway(client, gid, mid, count) {
  const guild = client.guilds.cache.get(gid);
  const G = db.guild(gid);
  const g = GW(G)[mid];
  if (!guild || !g || !g.ended || g.cancelled) return null;
  normalizeGiveaway(g);
  const present = g.entries.filter((id) => !guild.members.cache.size || guild.members.cache.has(id));
  const previous = [...g.winnersList];
  let w = pickWinners(present, count || g.winners, previous);
  if (!w.length) w = pickWinners(present, count || g.winners); // لو كل المشاركين فازوا قبل كده
  if (!w.length) return null;
  g.winnersList = w;
  g.rerolls.push({ at: Date.now(), previous, winners: [...w] });
  const rec = history(G).find((h) => h.id === mid);
  if (rec) { rec.winners = [...w]; (rec.rerolls ??= []).push({ at: Date.now(), previous, winners: [...w] }); }
  db.save(); db.flush();
  await refreshMessage(guild, mid, g, true);
  await announceWinners(client, guild, mid, g, true);
  await logEvent(guild, `إعادة سحب **${g.prize}** — الفائزون الجدد: ${w.map((x) => `<@${x}>`).join(' ')} — آيدي \`${mid}\``);
  return w;
}

async function cancelGiveaway(client, gid, mid) {
  const guild = client.guilds.cache.get(gid);
  const G = db.guild(gid);
  const g = GW(G)[mid];
  if (!guild || !g || g.ended || g.cancelled) return false;
  g.cancelled = true;
  g.endedAt = Date.now();
  db.save(); db.flush();
  await refreshMessage(guild, mid, g, true);
  await logEvent(guild, `أُلغي سحب **${g.prize}** — آيدي \`${mid}\``);
  return true;
}

function enter(g, user) {
  if (user.bot) return { ok: false, reason: 'البوتات لا تستطيع دخول السحب.' };
  if (g.ended || g.cancelled) return { ok: false, reason: 'هذا السحب انتهى.' };
  if (g.entries.includes(user.id)) return { ok: false, already: true, reason: 'أنت مشارك بالفعل في هذا السحب ✅' };
  g.entries.push(user.id);
  return { ok: true };
}
function leave(g, userId) {
  const idx = g.entries.indexOf(userId);
  if (idx < 0) return false;
  g.entries.splice(idx, 1);
  return true;
}

async function onComponent(i, client) {
  const G = db.guild(i.guild.id);
  const c = cfg(G);
  // معالج الإنشاء
  if (i.customId.startsWith('gw:wiz')) return wizardComponent(i, client);
  const g = GW(G)[i.message.id];
  if (!g) return i.reply({ content: 'هذا السحب غير موجود أو انتهى.', flags: MessageFlags.Ephemeral });
  normalizeGiveaway(g);
  if (i.customId === 'gw:check') {
    const inside = g.entries.includes(i.user.id);
    return i.reply({ content: inside ? `✅ أنت مشارك في سحب **${g.prize}**. المشاركين: ${g.entries.length} — ينتهي ${ts(g.endsAt)}` : `❌ أنت غير مشارك بعد في سحب **${g.prize}**. اضغط زر الدخول للمشاركة.`, flags: MessageFlags.Ephemeral });
  }
  if (i.customId === 'gw:leave') {
    if (!c.allowWithdraw) return i.reply({ content: 'الانسحاب معطل في هذا السيرفر.', flags: MessageFlags.Ephemeral });
    const left = leave(g, i.user.id);
    db.save();
    await i.reply({ content: left ? '🚪 تم انسحابك من السحب.' : 'أنت غير مشارك أصلاً.', flags: MessageFlags.Ephemeral });
    if (left) refreshMessage(i.guild, i.message.id, g);
    return;
  }
  if (i.customId === 'gw:join') {
    const r = enter(g, i.user);
    if (r.ok) db.save();
    await i.reply({ content: r.ok ? `✅ تم دخولك سحب **${g.prize}**، بالتوفيق! المشاركين الآن: ${g.entries.length}` : r.reason, flags: MessageFlags.Ephemeral });
    if (r.ok) refreshMessage(i.guild, i.message.id, g);
  }
}

async function wizardComponent(i, client) {
  const draft = wizards.get(i.user.id);
  if (i.isModalSubmit() && i.customId === 'gw:wiz-modal') {
    const prize = i.fields.getTextInputValue('prize').trim();
    const duration = i.fields.getTextInputValue('duration').trim();
    const winners = parseInt(i.fields.getTextInputValue('winners'), 10);
    const emoji = i.fields.getTextInputValue('emoji').trim() || cfg(db.guild(i.guild.id)).entryEmoji;
    const image = i.fields.getTextInputValue('image').trim();
    if (!parseDuration(duration) || !(winners >= 1 && winners <= 50) || !prize) {
      return i.reply({ content: '❌ تأكد من المدة (مثل 2h) وعدد الفائزين (1-50) والجائزة.', flags: MessageFlags.Ephemeral });
    }
    wizards.set(i.user.id, { prize, duration, winners, emoji, image, channelId: null, mentionRole: null });
    const row1 = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder().setCustomId('gw:wiz-channel').setPlaceholder('اختر روم السحب').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
    );
    const row2 = new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder().setCustomId('gw:wiz-role').setPlaceholder('رتبة للمنشن (اختياري)'),
    );
    const row3 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('gw:wiz-publish').setLabel('نشر السحب').setEmoji('🎉').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('gw:wiz-cancel').setLabel('إلغاء').setStyle(ButtonStyle.Danger),
    );
    return i.reply({ content: `🎁 **معالج إنشاء السحب**\nالجائزة: **${prize}** — المدة: ${duration} — الفائزون: ${winners} — إيموجي الدخول: ${emoji}\nاختر الروم (ورتبة منشن اختيارية) ثم اضغط نشر.`, components: [row1, row2, row3], flags: MessageFlags.Ephemeral });
  }
  if (!draft) return i.reply({ content: 'انتهت جلسة المعالج، ابدأ من جديد بـ /giveaway create', flags: MessageFlags.Ephemeral });
  if (i.isChannelSelectMenu() && i.customId === 'gw:wiz-channel') {
    draft.channelId = i.values[0];
    return i.reply({ content: `✅ الروم: <#${draft.channelId}> — اضغط «نشر السحب» للإطلاق.`, flags: MessageFlags.Ephemeral });
  }
  if (i.isRoleSelectMenu() && i.customId === 'gw:wiz-role') {
    draft.mentionRole = i.values[0];
    return i.reply({ content: `✅ سيتم منشن <@&${draft.mentionRole}> عند النشر.`, flags: MessageFlags.Ephemeral });
  }
  if (i.customId === 'gw:wiz-cancel') {
    wizards.delete(i.user.id);
    return i.update({ content: '❌ تم إلغاء إنشاء السحب.', components: [] }).catch(() => i.reply({ content: '❌ تم الإلغاء.', flags: MessageFlags.Ephemeral }));
  }
  if (i.customId === 'gw:wiz-publish') {
    if (!draft.channelId) return i.reply({ content: 'اختر روم السحب أولاً من القائمة.', flags: MessageFlags.Ephemeral });
    try {
      const { id, channel } = await createGiveaway(client, i.guild, { ...draft, hostId: i.user.id });
      wizards.delete(i.user.id);
      return i.update({ content: `🎉 تم نشر السحب في ${channel} — آيدي الرسالة: \`${id}\``, components: [] }).catch(() => i.reply({ content: `🎉 تم نشر السحب في ${channel} — آيدي \`${id}\``, flags: MessageFlags.Ephemeral }));
    } catch (e) {
      return i.reply({ content: `❌ ${e.message}`, flags: MessageFlags.Ephemeral });
    }
  }
}

function init(client) {
  client.on(Events.MessageReactionAdd, async (reaction, user) => {
    try {
      if (user.bot || !reaction.message.guild) return;
      if (reaction.partial) await reaction.fetch().catch(() => null);
      const G = db.guild(reaction.message.guild.id);
      const g = GW(G)[reaction.message.id];
      if (!g || g.ended || g.cancelled) return;
      const emoji = reaction.emoji.id ? `<${reaction.emoji.animated ? 'a' : ''}:${reaction.emoji.name}:${reaction.emoji.id}>` : reaction.emoji.name;
      if (emoji !== (g.emoji || cfg(G).entryEmoji)) return;
      const r = enter(normalizeGiveaway(g), user);
      if (r.ok) { db.save(); refreshMessage(reaction.message.guild, reaction.message.id, g); }
    } catch (e) { logger.warn('giveaways-reaction', e.message); }
  });
  client.on(Events.MessageReactionRemove, async (reaction, user) => {
    try {
      if (user.bot || !reaction.message.guild) return;
      const G = db.guild(reaction.message.guild.id);
      const g = GW(G)[reaction.message.id];
      if (!g || g.ended || g.cancelled || cfg(G).allowWithdraw === false) return;
      const emoji = reaction.emoji.id ? `<${reaction.emoji.animated ? 'a' : ''}:${reaction.emoji.name}:${reaction.emoji.id}>` : reaction.emoji.name;
      if (emoji !== (g.emoji || cfg(G).entryEmoji)) return;
      if (leave(g, user.id)) { db.save(); refreshMessage(reaction.message.guild, reaction.message.id, g); }
    } catch (e) { logger.warn('giveaways-reaction-remove', e.message); }
  });
}

const idOpt = { name: 'message-id', type: 'string', description: 'آيدي رسالة السحب', required: true };
const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

const commands = [
  {
    name: 'giveaway', description: 'نظام الجيف أواي الاحترافي: إنشاء وإدارة السحوبات',
    prefix: ['giveaway', 'جيف', 'قيف', 'gstart', 'gend', 'greroll'], defaultSub: 'list',
    prefixPresets: { gstart: { sub: 'start' }, gend: { sub: 'end' }, greroll: { sub: 'reroll' } },
    subs: [
      { name: 'create', description: 'معالج إنشاء سحب خطوة بخطوة', prefixAliases: ['انشاء', 'إنشاء', 'معالج'] },
      {
        name: 'start', description: 'بدء سحب مباشرة', prefixAliases: ['بدء', 'ابدأ'],
        options: [
          { name: 'duration', type: 'string', description: 'المدة مثل 30m أو 2h أو 1d', required: true },
          { name: 'winners', type: 'integer', description: 'عدد الفائزين', required: true, min: 1, max: 50 },
          { name: 'prize', type: 'string', description: 'الجائزة', required: true, maxLength: 200 },
          { name: 'channel', type: 'channel', description: 'روم السحب (الافتراضي: روم الإعدادات أو الحالي)', channelTypes: textTypes },
          { name: 'mention-role', type: 'role', description: 'رتبة يتم منشنها عند النشر' },
          { name: 'emoji', type: 'string', description: 'إيموجي الدخول (الافتراضي 🎉)', maxLength: 64 },
          { name: 'description', type: 'string', description: 'وصف إضافي للسحب', maxLength: 1000 },
          { name: 'image', type: 'string', description: 'رابط صورة للسحب', maxLength: 500 },
          { name: 'dm-winners', type: 'boolean', description: 'إشعار الفائزين في الخاص' },
        ],
      },
      { name: 'end', description: 'إنهاء سحب مبكراً وسحب الفائزين', prefixAliases: ['انهاء', 'إنهاء'], options: [idOpt] },
      { name: 'cancel', description: 'إلغاء سحب بدون فائزين', prefixAliases: ['الغاء', 'إلغاء'], options: [idOpt] },
      {
        name: 'reroll', description: 'إعادة سحب فائزين جدد', prefixAliases: ['اعادة', 'إعادة'],
        options: [idOpt, { name: 'winners', type: 'integer', description: 'عدد الفائزين الجدد', min: 1, max: 50 }],
      },
      {
        name: 'extend', description: 'تمديد مدة سحب شغال', prefixAliases: ['تمديد'],
        options: [idOpt, { name: 'duration', type: 'string', description: 'مدة إضافية مثل 30m', required: true }],
      },
      { name: 'list', description: 'السحوبات الشغالة', prefixAliases: ['قائمة'] },
      { name: 'info', description: 'معلومات سحب بآيدي الرسالة', prefixAliases: ['معلومات'], options: [idOpt] },
      { name: 'history', description: 'سجل الفائزين والسحوبات المنتهية', prefixAliases: ['سجل', 'فائزين'] },
      {
        name: 'settings', description: 'إعدادات الجيف أواي', prefixAliases: ['اعدادات', 'إعدادات'],
        options: [
          { name: 'enabled', type: 'boolean', description: 'تفعيل/تعطيل النظام' },
          { name: 'default-channel', type: 'channel', description: 'الروم الافتراضي للسحوبات', channelTypes: textTypes },
          { name: 'log-channel', type: 'channel', description: 'روم سجل السحوبات', channelTypes: textTypes },
          { name: 'manager-role', type: 'role', description: 'رتبة إدارة سحوبات (تضاف/تحذف بالتبديل)' },
          { name: 'entry-emoji', type: 'string', description: 'إيموجي الدخول الافتراضي', maxLength: 64 },
          { name: 'button-label', type: 'string', description: 'نص زر الدخول', maxLength: 40 },
          { name: 'dm-winners', type: 'boolean', description: 'إشعار الفائزين في الخاص افتراضياً' },
          { name: 'allow-withdraw', type: 'boolean', description: 'السماح بالانسحاب' },
        ],
      },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const c = cfg(G);
      const a = ctx.args;
      const sub = ctx.sub || 'list';
      const manageSubs = ['create', 'start', 'end', 'cancel', 'reroll', 'extend', 'settings'];
      if (manageSubs.includes(sub) && !canManage(ctx.member, G)) {
        return ctx.err('تحتاج صلاحية Manage Server أو رتبة إدارة سحوبات لاستخدام هذا الأمر.');
      }
      if (sub === 'create') {
        if (!ctx.interaction) return ctx.err('المعالج يعمل من السلاش: /giveaway create — أو استخدم /giveaway start مباشرة.');
        const modal = new ModalBuilder().setCustomId('gw:wiz-modal').setTitle('🎁 إنشاء سحب جديد').addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('prize').setLabel('الجائزة').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200).setPlaceholder('مثال: نيترو شهر')),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('duration').setLabel('المدة (مثال 30m أو 2h أو 1d)').setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder('2h')),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('winners').setLabel('عدد الفائزين (1-50)').setStyle(TextInputStyle.Short).setRequired(true).setValue('1')),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('emoji').setLabel('إيموجي الدخول').setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder(c.entryEmoji)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('image').setLabel('رابط صورة (اختياري)').setStyle(TextInputStyle.Short).setRequired(false)),
        );
        return ctx.interaction.showModal(modal);
      }
      if (sub === 'start') {
        try {
          const { id, channel, giveaway } = await createGiveaway(ctx.client, ctx.guild, {
            duration: a.duration, winners: a.winners, prize: a.prize,
            channelId: a.channel?.id || c.defaultChannel || ctx.channel.id,
            mentionRole: a['mention-role']?.id || null,
            emoji: a.emoji, description: a.description, image: a.image,
            dmWinners: a['dm-winners'], hostId: ctx.user.id,
          });
          return ctx.ok(`تم بدء السحب **${giveaway.prize}** في ${channel} (ينتهي ${ts(giveaway.endsAt)}).\nآيدي الرسالة: \`${id}\``);
        } catch (e) { return ctx.err(e.message); }
      }
      if (sub === 'end') {
        const ok = await endGiveaway(ctx.client, ctx.guild.id, a['message-id'], { early: true });
        return ok ? ctx.ok('تم إنهاء السحب وسحب الفائزين.') : ctx.err('ما لقيت سحب شغال بهذا الآيدي.');
      }
      if (sub === 'cancel') {
        const ok = await cancelGiveaway(ctx.client, ctx.guild.id, a['message-id']);
        return ok ? ctx.ok('تم إلغاء السحب.') : ctx.err('ما لقيت سحب شغال بهذا الآيدي.');
      }
      if (sub === 'reroll') {
        const w = await rerollGiveaway(ctx.client, ctx.guild.id, a['message-id'], a.winners);
        return w ? ctx.ok(`تم إعادة السحب. الفائزون الجدد: ${w.map((x) => `<@${x}>`).join(' ')}`) : ctx.err('السحب لازم يكون منتهي وفيه مشاركين.');
      }
      if (sub === 'extend') {
        const g = GW(G)[a['message-id']];
        const ms = parseDuration(a.duration);
        if (!g || g.ended || g.cancelled) return ctx.err('ما لقيت سحب شغال بهذا الآيدي.');
        if (!ms) return ctx.err('المدة غير صحيحة. أمثلة: 30m / 2h');
        g.endsAt += ms;
        db.save(); db.flush();
        await refreshMessage(ctx.guild, a['message-id'], g, true);
        return ctx.ok(`تم تمديد السحب ${fmtDuration(ms)} — ينتهي الآن ${ts(g.endsAt)}.`);
      }
      if (sub === 'list') {
        const active = Object.entries(GW(G)).filter(([, g]) => !g.ended && !g.cancelled);
        if (!active.length) return ctx.reply({ embeds: [emb('لا توجد سحوبات شغالة حالياً. ابدأ واحد بـ /giveaway create', '🎁 السحوبات الشغالة')], ephemeral: true });
        const lines = active.slice(0, 20).map(([id, g]) => `🎉 **${g.prize}** — <#${g.channelId}> — 👥 ${g.entries.length} — 🏆 ${g.winners} — ينتهي ${ts(g.endsAt)}\nآيدي: \`${id}\``);
        return ctx.reply({ embeds: [emb(lines.join('\n\n'), `🎁 السحوبات الشغالة (${active.length})`)], ephemeral: true });
      }
      if (sub === 'info') {
        const g = GW(G)[a['message-id']];
        if (!g) return ctx.err('ما لقيت سحب بهذا الآيدي.');
        normalizeGiveaway(g);
        const status = g.cancelled ? 'ملغي' : g.ended ? 'منتهي' : 'شغال';
        return ctx.reply({
          embeds: [emb(`**الجائزة:** ${g.prize}\n**الحالة:** ${status}\n**الروم:** <#${g.channelId}>\n**المشاركين:** ${g.entries.length}\n**عدد الفائزين:** ${g.winners}\n**الفائزون:** ${g.winnersList.map((w) => `<@${w}>`).join(' ') || '—'}\n**المنظم:** <@${g.hostId}>\n**ينتهي:** ${ts(g.endsAt, 'F')}\n**إعادة سحب:** ${g.rerolls.length} مرة`, '🎁 معلومات السحب')],
          ephemeral: true,
        });
      }
      if (sub === 'history') {
        const list = history(G).slice(0, 15);
        if (!list.length) return ctx.reply({ embeds: [emb('لا يوجد سجل فائزين بعد.', '🏆 سجل الفائزين')], ephemeral: true });
        const lines = list.map((h, i) => `**${i + 1}. ${h.prize}** — ${h.winners.map((w) => `<@${w}>`).join(' ') || 'بدون فائزين'} — 👥 ${h.entries} — ${ts(h.endedAt, 'D')}${h.rerolls?.length ? ` — 🔄 ${h.rerolls.length}` : ''}`);
        return ctx.reply({ embeds: [emb(lines.join('\n'), '🏆 سجل الفائزين')], ephemeral: true });
      }
      if (sub === 'settings') {
        if (a.enabled !== undefined) c.enabled = a.enabled;
        if (a['default-channel']) c.defaultChannel = a['default-channel'].id;
        if (a['log-channel']) c.logChannel = a['log-channel'].id;
        if (a['manager-role']) {
          const id = a['manager-role'].id;
          c.managerRoles = c.managerRoles.includes(id) ? c.managerRoles.filter((r) => r !== id) : [...c.managerRoles, id];
        }
        if (a['entry-emoji']) c.entryEmoji = a['entry-emoji'];
        if (a['button-label']) c.buttonLabel = a['button-label'];
        if (a['dm-winners'] !== undefined) c.dmWinners = a['dm-winners'];
        if (a['allow-withdraw'] !== undefined) c.allowWithdraw = a['allow-withdraw'];
        db.save(); db.flush();
        return ctx.ok(`**إعدادات الجيف أواي**\nمفعل: ${c.enabled ? '✅' : '❌'}\nالروم الافتراضي: ${c.defaultChannel ? `<#${c.defaultChannel}>` : '—'}\nروم السجل: ${c.logChannel ? `<#${c.logChannel}>` : '—'}\nرتب الإدارة: ${c.managerRoles.map((r) => `<@&${r}>`).join(' ') || '—'}\nإيموجي الدخول: ${c.entryEmoji} — زر: ${c.buttonLabel}\nإشعار DM: ${c.dmWinners ? '✅' : '❌'} — انسحاب: ${c.allowWithdraw ? '✅' : '❌'}`);
      }
      return ctx.err('أمر غير معروف.');
    },
  },
];

function onReady(client) {
  setInterval(async () => {
    const now = Date.now();
    for (const [gid, G] of Object.entries(db.all())) {
      for (const [mid, g] of Object.entries(G.giveaways || {})) {
        if (g.ended || g.cancelled) continue;
        if (g.endsAt <= now) {
          await endGiveaway(client, gid, mid).catch((e) => logger.error('giveaway-end', e));
        } else if (g.endsAt - now < 3600000 && now - (lastEdit.get(mid) || 0) > 60000) {
          // تحديث العد التنازلي وعدد المشاركين دورياً في الساعة الأخيرة
          const guild = client.guilds.cache.get(gid);
          if (guild) refreshMessage(guild, mid, g).catch(logger.catch('giveaways-tick'));
        }
      }
    }
  }, 10000);
}

module.exports = {
  ns: 'gw', commands, onComponent, onReady, init,
  DEFAULTS, cfg, createGiveaway, endGiveaway, rerollGiveaway, cancelGiveaway,
  pickWinners, congratsText, canManage, enter, leave, normalizeGiveaway, gwEmbed,
};
