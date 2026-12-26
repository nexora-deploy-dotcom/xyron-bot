const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, RoleSelectMenuBuilder, MessageFlags, REST, Routes, ChannelType,
} = require('discord.js');
const db = require('../db');
const { emb, isOwner, sleep, confirm, fill } = require('../util');
const vault = require('../crypto');
const logger = require('../logger');

const B = (G) => (G.broadcast ??= { tokens: [], lastRunAt: 0 });
const EPH = MessageFlags.Ephemeral;
const ownerOnly = (ctx) => (isOwner(ctx.member) ? null : 'هذا الأمر لمالك السيرفر أو ملاك البوت فقط.');
const MAX_RECIPIENTS = Math.max(1, Math.min(5000, parseInt(process.env.BROADCAST_MAX_RECIPIENTS || '1000', 10) || 1000));
const DELAY_MS = Math.max(1200, parseInt(process.env.BROADCAST_DELAY_MS || '1800', 10) || 1800);
const COOLDOWN_MS = Math.max(60000, parseInt(process.env.BROADCAST_COOLDOWN_MS || '300000', 10) || 300000);
const running = new Set();
const pending = new Map(); // userId -> {guildId,target,text,at}

function migratePlaintextTokens() {
  let changed = false;
  for (const [gid, G] of Object.entries(db.all())) {
    const b = G && G.broadcast;
    if (!b || !Array.isArray(b.tokens)) continue;
    const kept = [];
    for (const t of b.tokens) {
      if (t.tokenEnc && vault.isEncrypted(t.tokenEnc)) { kept.push(t); continue; }
      if (t.token && vault.hasKey()) {
        kept.push({ id: t.id, name: t.name, tokenEnc: vault.encrypt(t.token) });
        changed = true;
        logger.warn('broadcast', `تم تشفير توكن برودكاست قديم في سيرفر ${gid}`);
      } else if (t.token) {
        changed = true;
        logger.error('broadcast', `تم حذف توكن برودكاست صريح في سيرفر ${gid} لأن BROADCAST_ENCRYPTION_KEY غير مضبوط`);
      }
    }
    if (kept.length !== b.tokens.length) changed = true;
    b.tokens = kept;
  }
  if (changed) { db.save(); db.flush(); }
}
function init() { migratePlaintextTokens(); }

function panel() {
  return {
    embeds: [emb('تحكم في البرودكاست من الأزرار:\n➕ إضافة بوت إضافي (توكن مشفر)\n📋 عرض البوتات\n📢 إرسال لكل الأعضاء\n🎯 إرسال لأعضاء رتبة\n\nاستخدم `{user}` لمنشن العضو و`{server}` لاسم السيرفر.\n⚠️ للمالك فقط، مع تأكيد قبل الإرسال وحد معدل وتقرير. لا تستخدمه للسبام؛ الإرسال الجماعي غير المرغوب قد يخالف سياسة ديسكورد.', '📢 لوحة البرودكاست')],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bc:add').setLabel('إضافة توكن').setEmoji('➕').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('bc:list').setLabel('البوتات').setEmoji('📋').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('bc:all').setLabel('للكل').setEmoji('📢').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('bc:role').setLabel('لرتبة').setEmoji('🎯').setStyle(ButtonStyle.Primary),
    )],
  };
}
function textModal(target) {
  return new ModalBuilder().setCustomId(`bc:msg:${target}`).setTitle('نص البرودكاست').addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('الرسالة').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1900)),
  );
}
async function runBroadcast(client, recipients, text, tokens) {
  const rests = [];
  if (tokens.length) {
    for (const t of tokens) {
      try { rests.push(new REST({ version: '10' }).setToken(vault.decrypt(t.tokenEnc))); }
      catch (e) { logger.error('broadcast-token', `تعذر فك تشفير توكن ${t.name || t.id}`, e.message); }
    }
  }
  if (!rests.length) rests.push(client.rest);
  // عامل واحد لكل بوت، لكن بحد معدل محافظ لكل عامل وبدون تجاوز حدود ديسكورد.
  const queue = [...recipients];
  let sent = 0, failed = 0;
  await Promise.all(rests.map(async (rest) => {
    while (queue.length) {
      const m = queue.shift();
      try {
        const dm = await rest.post(Routes.userChannels(), { body: { recipient_id: m.id } });
        await rest.post(Routes.channelMessages(dm.id), { body: { content: fill(text, m).slice(0, 2000), allowed_mentions: { parse: ['users'] } } });
        sent++;
      } catch (e) {
        failed++;
        if (e.status === 401) { logger.error('broadcast', 'توكن برودكاست غير صالح، إيقاف هذا العامل'); break; }
        if (e.status === 429) await sleep(Math.min(60000, (e.retryAfter || 5) * 1000));
      }
      await sleep(DELAY_MS + Math.random() * 700);
    }
  }));
  failed += queue.length;
  return { sent, failed, workers: rests.length };
}

async function prepareAndConfirm(i, client, target, text) {
  const G = db.guild(i.guild.id);
  const b = B(G);
  if (running.has(i.guild.id)) return i.editReply('⏳ فيه برودكاست شغال حالياً في هذا السيرفر.');
  const left = (b.lastRunAt || 0) + COOLDOWN_MS - Date.now();
  if (left > 0) return i.editReply(`⏳ انتظر ${Math.ceil(left / 1000)} ثانية قبل برودكاست جديد.`);
  await i.guild.members.fetch().catch(logger.catch('broadcast-members'));
  let list = [...i.guild.members.cache.values()].filter((m) => !m.user.bot);
  if (target !== 'all') list = list.filter((m) => m.roles.cache.has(target));
  if (!list.length) return i.editReply('ما فيه أعضاء مطابقين.');
  if (list.length > MAX_RECIPIENTS) return i.editReply(`عدد المستلمين ${list.length} أكبر من الحد المضبوط (${MAX_RECIPIENTS}). قلل النطاق أو ارفع BROADCAST_MAX_RECIPIENTS بوعي.`);
  pending.set(i.user.id, { guildId: i.guild.id, target, text, recipients: list.map((m) => m.id), at: Date.now() });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bc:confirm').setLabel(`تأكيد الإرسال إلى ${list.length}`).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('bc:cancel').setLabel('إلغاء').setStyle(ButtonStyle.Secondary),
  );
  return i.editReply({
    content: `⚠️ تأكيد برودكاست\n**المستلمون:** ${list.length} عضو (بدون بوتات)\n**النطاق:** ${target === 'all' ? 'كل الأعضاء' : `<@&${target}>`}\n**المعاينة:** ${text.slice(0, 500)}`,
    components: [row],
  });
}

async function onComponent(i, client) {
  const G = db.guild(i.guild.id);
  const b = B(G);
  if (!isOwner(i.member)) return i.reply({ content: 'هذي اللوحة لمالك السيرفر أو ملاك البوت فقط.', flags: EPH });
  const [, action, arg] = i.customId.split(':');
  if (i.isButton() && action === 'cancel') {
    pending.delete(i.user.id);
    return i.update({ content: 'تم إلغاء البرودكاست.', components: [] });
  }
  if (i.isButton() && action === 'confirm') {
    const p = pending.get(i.user.id);
    if (!p || p.guildId !== i.guild.id || Date.now() - p.at > 5 * 60 * 1000) return i.update({ content: 'انتهت صلاحية التأكيد، ابدأ من جديد.', components: [] });
    pending.delete(i.user.id);
    if (running.has(i.guild.id)) return i.update({ content: '⏳ فيه برودكاست شغال حالياً.', components: [] });
    running.add(i.guild.id);
    b.lastRunAt = Date.now(); db.save();
    await i.update({ content: `⏳ بدأ الإرسال إلى **${p.recipients.length}** عضو...`, components: [] });
    try {
      const list = p.recipients.map((id) => i.guild.members.cache.get(id)).filter((m) => m && !m.user.bot);
      const { sent, failed, workers } = await runBroadcast(client, list, p.text, b.tokens);
      const report = { embeds: [emb(`✅ تم الإرسال: **${sent}**\n❌ فشل (خاص مقفل أو غيره): **${failed}**\n🤖 عدد البوتات المستخدمة: **${workers}**`, '📢 تقرير البرودكاست')] };
      await i.followUp({ ...report, flags: EPH }).catch(async (e) => {
        logger.warn('broadcast-report', e.message);
        await i.channel.send({ content: `<@${i.user.id}>`, ...report }).catch(logger.catch('broadcast-report-channel'));
      });
    } finally { running.delete(i.guild.id); }
    return;
  }
  if (i.isButton()) {
    if (action === 'add') {
      if (!vault.hasKey()) return i.reply({ content: '❌ اضبط BROADCAST_ENCRYPTION_KEY في البيئة أولاً؛ لن يتم تخزين أي توكن صريح. بدون بوتات إضافية يعمل البرودكاست بالبوت الرئيسي.', flags: EPH });
      return i.showModal(new ModalBuilder().setCustomId('bc:addm').setTitle('إضافة بوت برودكاست').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('token').setLabel('توكن البوت (سيتم تشفيره)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(120)),
      ));
    }
    if (action === 'list') {
      return i.reply({ embeds: [emb(b.tokens.length ? b.tokens.map((t, n) => `**${n + 1}.** ${t.name} \`${t.id}\` 🔐`).join('\n') : 'لا توجد بوتات إضافية. يُستخدم هذا البوت نفسه.', `📋 بوتات البرودكاست (${b.tokens.length})`)], flags: EPH });
    }
    if (action === 'all') return i.showModal(textModal('all'));
    if (action === 'role') {
      return i.reply({ content: 'اختر الرتبة:', components: [new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('bc:rolesel').setPlaceholder('اختر الرتبة'))], flags: EPH });
    }
  }
  if (i.isRoleSelectMenu() && action === 'rolesel') return i.showModal(textModal(i.values[0]));
  if (i.isModalSubmit() && action === 'addm') {
    await i.deferReply({ flags: EPH });
    if (!vault.hasKey()) return i.editReply('❌ BROADCAST_ENCRYPTION_KEY غير مضبوط؛ لم يتم حفظ التوكن.');
    const token = i.fields.getTextInputValue('token').trim();
    try {
      const rest = new REST({ version: '10' }).setToken(token);
      const me = await rest.get(Routes.user('@me'));
      if (!me.bot) return i.editReply('❌ هذا ليس توكن بوت رسمي؛ لن يتم حفظه.');
      await rest.get(Routes.guild(i.guild.id));
      if (b.tokens.some((t) => t.id === me.id)) return i.editReply('هذا البوت مضاف من قبل.');
      b.tokens.push({ id: me.id, name: me.username, tokenEnc: vault.encrypt(token) });
      db.save(); db.flush();
      return i.editReply(`✅ تمت إضافة البوت **${me.username}** وتشفير توكنه.`);
    } catch (e) {
      logger.warn('broadcast-add-token', e.message);
      return i.editReply('❌ التوكن غير صحيح أو البوت مو موجود داخل هذا السيرفر.');
    }
  }
  if (i.isModalSubmit() && action === 'msg') {
    await i.deferReply({ flags: EPH });
    return prepareAndConfirm(i, client, arg, i.fields.getTextInputValue('text'));
  }
}

const commands = [{
  name: 'broadcast', description: 'البرودكاست الآمن: لوحة / إزالة بوتات', perm: 'Administrator', check: ownerOnly,
  prefix: ['broadcast-panel'], prefixPresets: { 'broadcast-panel': { sub: 'panel' } },
  subs: [
    { name: 'panel', description: 'ارسال بانل التحكم في البرودكاست', options: [{ name: 'channel', type: 'channel', description: 'الروم (الافتراضي الحالي)', channelTypes: [ChannelType.GuildText] }] },
    { name: 'remove-token', description: 'إزالة توكن برودكاست', options: [{ name: 'bot', type: 'string', description: 'البوت', required: true, autocomplete: true }] },
    { name: 'remove-all-tokens', description: 'إزالة جميع بوتات البرودكاست', options: [] },
  ],
  async autocomplete(i, n, v) {
    return B(db.guild(i.guild.id)).tokens.filter((t) => t.name.toLowerCase().includes(v.toLowerCase()) || t.id.includes(v)).map((t) => ({ name: `${t.name} (${t.id})`.slice(0, 100), value: t.id }));
  },
  async run(ctx) {
    const b = B(db.guild(ctx.guild.id));
    if (ctx.sub === 'panel') {
      await (ctx.args.channel || ctx.channel).send(panel());
      return ctx.ok('تم إرسال اللوحة.');
    }
    if (ctx.sub === 'remove-token') {
      const n = b.tokens.findIndex((t) => t.id === ctx.args.bot || t.name === ctx.args.bot);
      if (n < 0) return ctx.err('ما لقيت هذا البوت.');
      const [t] = b.tokens.splice(n, 1);
      db.save();
      return ctx.ok(`تمت إزالة **${t.name}**`);
    }
    if (!(await confirm(ctx, 'متأكد تبي تحذف كل توكنات البرودكاست؟'))) return;
    b.tokens = [];
    db.save();
    return ctx.ok('تمت إزالة كل البوتات.');
  },
}];

module.exports = { ns: 'bc', commands, onComponent, init, migratePlaintextTokens, runBroadcast };
