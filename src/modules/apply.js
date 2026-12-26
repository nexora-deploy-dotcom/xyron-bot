const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder, MessageFlags, ChannelType,
} = require('discord.js');
const db = require('../db');
const { emb } = require('../util');
const logger = require('../logger');

const A = (G) => (G.apply ??= { settings: { dm: true }, forms: {}, subs: {}, counter: 0 });

function formPayload(id, form) {
  const e = emb(form.description || 'اضغط على الزر بالأسفل للتقديم.', `📝 ${form.name}`);
  if (!form.open) e.setFooter({ text: 'التقديم مغلق' });
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ap:open:${id}`).setLabel('تقديم').setEmoji('📝').setStyle(ButtonStyle.Primary).setDisabled(!form.open))] };
}

async function onComponent(i) {
  const [, action, id] = i.customId.split(':');
  const G = db.guild(i.guild.id);
  const ap = A(G);
  if (action === 'open') {
    const form = ap.forms[id];
    if (!form || !form.open) return i.reply({ content: 'التقديم مغلق حالياً.', flags: MessageFlags.Ephemeral });
    if (Object.values(ap.subs).some((s) => s.form === id && s.user === i.user.id && s.status === 'pending')) {
      return i.reply({ content: 'عندك طلب قيد المراجعة بالفعل.', flags: MessageFlags.Ephemeral });
    }
    const modal = new ModalBuilder().setCustomId(`ap:sub:${id}`).setTitle(form.name.slice(0, 45));
    form.questions.forEach((q, n) => modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(`q${n}`).setLabel(q.slice(0, 45)).setPlaceholder(q.slice(0, 100)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000),
    )));
    return i.showModal(modal);
  }
  if (action === 'sub') {
    const form = ap.forms[id];
    if (!form || !form.open) return i.reply({ content: 'التقديم مغلق حالياً.', flags: MessageFlags.Ephemeral });
    const review = ap.settings.review && i.guild.channels.cache.get(ap.settings.review);
    if (!review) return i.reply({ content: 'روم المراجعة غير محدد. أبلغ الإدارة (/setup-apply).', flags: MessageFlags.Ephemeral });
    const answers = form.questions.map((q, n) => ({ q, a: i.fields.getTextInputValue(`q${n}`) }));
    const sid = String((ap.counter += 1));
    const e = emb(null, `📝 طلب جديد: ${form.name}`).setAuthor({ name: i.user.username, iconURL: i.user.displayAvatarURL() }).setTimestamp()
      .setDescription(`**المتقدم:** ${i.user} (${i.user.id})`)
      .addFields(answers.map((x) => ({ name: x.q.slice(0, 256), value: x.a.slice(0, 1024) })));
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ap:acc:${sid}`).setLabel('قبول').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`ap:rej:${sid}`).setLabel('رفض').setEmoji('❌').setStyle(ButtonStyle.Danger),
    );
    const m = await review.send({ content: ap.settings.reviewerRole ? `<@&${ap.settings.reviewerRole}>` : undefined, embeds: [e], components: [row] }).catch(() => null);
    if (!m) return i.reply({ content: 'تعذر إرسال الطلب لروم المراجعة.', flags: MessageFlags.Ephemeral });
    ap.subs[sid] = { form: id, user: i.user.id, status: 'pending', msg: m.id, at: Date.now() };
    db.save();
    return i.reply({ content: '✅ تم إرسال طلبك وسيتم مراجعته قريباً.', flags: MessageFlags.Ephemeral });
  }
  if (action === 'acc' || action === 'rej') {
    const s = ap.subs[id];
    if (!s) return i.reply({ content: 'الطلب غير موجود.', flags: MessageFlags.Ephemeral });
    const can = i.member.permissions.has('ManageRoles') || (ap.settings.reviewerRole && i.member.roles.cache.has(ap.settings.reviewerRole));
    if (!can) return i.reply({ content: 'ما عندك صلاحية مراجعة الطلبات.', flags: MessageFlags.Ephemeral });
    if (s.status !== 'pending') return i.reply({ content: 'تمت مراجعة هذا الطلب مسبقاً.', flags: MessageFlags.Ephemeral });
    const accept = action === 'acc';
    s.status = accept ? 'accepted' : 'rejected';
    db.save();
    const form = ap.forms[s.form];
    let note = '';
    const mem = await i.guild.members.fetch(s.user).catch(() => null);
    if (accept && form?.acceptRole && mem) {
      await mem.roles.add(form.acceptRole).catch(() => { note = '\n⚠️ تعذر إعطاؤه الرتبة (تأكد من رتبة البوت).'; });
    }
    if (ap.settings.dm !== false && mem) {
      await mem.send({ embeds: [emb(accept ? `🎉 تم **قبول** طلبك في **${form?.name || 'التقديم'}** — ${i.guild.name}` : `😔 تم **رفض** طلبك في **${form?.name || 'التقديم'}** — ${i.guild.name}`)] }).catch(() => { note += '\n⚠️ خاصه مقفل.'; });
    }
    const e = EmbedBuilder.from(i.message.embeds[0]).setColor(accept ? 0x2ecc71 : 0xe74c3c).setFooter({ text: `${accept ? 'تم القبول' : 'تم الرفض'} بواسطة ${i.user.username}` });
    await i.update({ embeds: [e], components: [] });
    if (note) i.followUp({ content: note, flags: MessageFlags.Ephemeral }).catch(logger.catch('apply'));
  }
}

const commands = [
  {
    name: 'setup-apply', description: 'تسطيب نظام التقديم', perm: 'Administrator',
    options: [
      { name: 'review-channel', type: 'channel', description: 'روم مراجعة الطلبات', required: true, channelTypes: [ChannelType.GuildText] },
      { name: 'reviewer-role', type: 'role', description: 'رتبة المراجعين (اختياري)' },
    ],
    async run(ctx) {
      const s = A(db.guild(ctx.guild.id)).settings;
      s.review = ctx.args['review-channel'].id;
      if (ctx.args['reviewer-role']) s.reviewerRole = ctx.args['reviewer-role'].id;
      db.save();
      return ctx.ok(`تم ضبط نظام التقديم. روم المراجعة: ${ctx.args['review-channel']}`);
    },
  },
  {
    name: 'dm-mode', description: 'ارسال رسالة لخاص المتقدم عند الرفض او القبول', perm: 'Administrator',
    options: [{ name: 'status', type: 'string', description: 'الحالة', required: true, choices: [['تفعيل', 'on'], ['تعطيل', 'off']] }],
    async run(ctx) {
      A(db.guild(ctx.guild.id)).settings.dm = ctx.args.status === 'on';
      db.save();
      return ctx.ok(`إرسال الخاص: ${ctx.args.status === 'on' ? 'مفعل' : 'معطل'}`);
    },
  },
  {
    name: 'new-apply', description: 'انشاء تقديم جديد', perm: 'Administrator',
    options: [
      { name: 'name', type: 'string', description: 'اسم التقديم', required: true, maxLength: 45 },
      { name: 'questions', type: 'string', description: 'الأسئلة مفصولة بـ | (حتى 5 أسئلة)', required: true },
      { name: 'channel', type: 'channel', description: 'الروم اللي ينرسل فيه زر التقديم', required: true, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
      { name: 'accept-role', type: 'role', description: 'رتبة تنعطى عند القبول' },
      { name: 'description', type: 'string', description: 'وصف التقديم' },
    ],
    async run(ctx) {
      const ap = A(db.guild(ctx.guild.id));
      if (!ap.settings.review) return ctx.err('حدد روم المراجعة أولاً بـ /setup-apply');
      const questions = ctx.args.questions.split('|').map((x) => x.trim()).filter(Boolean).slice(0, 5);
      if (!questions.length) return ctx.err('اكتب سؤال واحد على الأقل.');
      const id = String(Date.now());
      const form = { name: ctx.args.name, questions, acceptRole: ctx.args['accept-role']?.id || null, open: true, description: ctx.args.description?.replace(/\\n/g, '\n') || '', channelId: ctx.args.channel.id };
      const msg = await ctx.args.channel.send(formPayload(id, form)).catch(() => null);
      if (!msg) return ctx.err('تعذر إرسال لوحة التقديم للروم.');
      form.messageId = msg.id;
      ap.forms[id] = form;
      db.save();
      return ctx.ok(`تم إنشاء التقديم **${form.name}** في ${ctx.args.channel} (${questions.length} أسئلة).`);
    },
  },
  {
    name: 'close-apply', description: 'انهاء التقديم المفتوح', perm: 'Administrator',
    options: [{ name: 'name', type: 'string', description: 'اسم التقديم (بدونه يقفل كل التقديمات المفتوحة)', autocomplete: true }],
    async autocomplete(i, name, value) {
      const forms = A(db.guild(i.guild.id)).forms;
      return Object.values(forms).filter((f) => f.open && f.name.toLowerCase().includes(value.toLowerCase())).map((f) => ({ name: f.name.slice(0, 100), value: f.name.slice(0, 100) }));
    },
    async run(ctx) {
      const forms = Object.entries(A(db.guild(ctx.guild.id)).forms).filter(([, f]) => f.open && (!ctx.args.name || f.name === ctx.args.name));
      if (!forms.length) return ctx.err('ما فيه تقديم مفتوح بهذا الاسم.');
      for (const [id, f] of forms) {
        f.open = false;
        const ch = await ctx.guild.channels.fetch(f.channelId).catch(() => null);
        const msg = ch && (await ch.messages.fetch(f.messageId).catch(() => null));
        if (msg) await msg.edit(formPayload(id, f)).catch(logger.catch('apply'));
      }
      db.save();
      return ctx.ok(`تم إغلاق ${forms.length} تقديم.`);
    },
  },
];

module.exports = { ns: 'ap', commands, onComponent };
