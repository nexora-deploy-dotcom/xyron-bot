const { ButtonBuilder, ButtonStyle, ChannelType, MessageFlags } = require('discord.js');
const { emb, addButtonToMessage } = require('../util');
const { ActionRowBuilder } = require('discord.js');

function roleButton(role, label, emoji) {
  const b = new ButtonBuilder().setCustomId(`rp:${role.id}`).setLabel(String(label).slice(0, 80)).setStyle(ButtonStyle.Secondary);
  if (emoji) b.setEmoji(emoji);
  return b;
}

async function onComponent(i) {
  const id = i.customId.split(':')[1];
  const role = i.guild.roles.cache.get(id);
  if (!role) return i.reply({ content: 'الرتبة غير موجودة.', flags: MessageFlags.Ephemeral });
  if (role.managed || role.position >= i.guild.members.me.roles.highest.position) return i.reply({ content: 'ما أقدر أتحكم بهذي الرتبة (رتبتي أقل منها).', flags: MessageFlags.Ephemeral });
  try {
    if (i.member.roles.cache.has(id)) {
      await i.member.roles.remove(role);
      return i.reply({ content: `➖ تم سحب الرتبة ${role}`, flags: MessageFlags.Ephemeral });
    }
    await i.member.roles.add(role);
    return i.reply({ content: `➕ تم إعطاؤك الرتبة ${role}`, flags: MessageFlags.Ephemeral });
  } catch (e) {
    return i.reply({ content: 'تعذر تعديل الرتبة: ' + e.message, flags: MessageFlags.Ephemeral });
  }
}

const commands = [
  {
    name: 'new-panel', description: 'لاضافة بنل اعطاء رتب', perm: 'Administrator',
    options: [
      { name: 'channel', type: 'channel', description: 'الروم', required: true, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
      { name: 'role', type: 'role', description: 'الرتبة', required: true },
      { name: 'label', type: 'string', description: 'اسم الزر', required: true },
      { name: 'title', type: 'string', description: 'عنوان اللوحة' },
      { name: 'description', type: 'string', description: 'وصف اللوحة' },
      { name: 'emoji', type: 'string', description: 'إيموجي الزر' },
    ],
    async run(ctx) {
      const a = ctx.args;
      try {
        const e = emb((a.description || 'اضغط على الزر لأخذ الرتبة أو سحبها.').replace(/\\n/g, '\n'), a.title || '🎭 اختيار الرتب');
        const msg = await a.channel.send({ embeds: [e], components: [new ActionRowBuilder().addComponents(roleButton(a.role, a.label, a.emoji))] });
        return ctx.ok(`تم إرسال اللوحة في ${a.channel}\nآيدي الرسالة: \`${msg.id}\` (استخدمه مع /add-button)`);
      } catch (e) { return ctx.err('تعذر إرسال اللوحة (تأكد من الإيموجي والصلاحيات): ' + e.message); }
    },
  },
  {
    name: 'add-button', description: 'اضافة زر للرتبة أخرى', perm: 'Administrator',
    options: [
      { name: 'message-id', type: 'string', description: 'آيدي رسالة اللوحة', required: true },
      { name: 'role', type: 'role', description: 'الرتبة', required: true },
      { name: 'label', type: 'string', description: 'اسم الزر', required: true },
      { name: 'channel', type: 'channel', description: 'روم اللوحة (الافتراضي الحالي)', channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
      { name: 'emoji', type: 'string', description: 'إيموجي الزر' },
    ],
    async run(ctx) {
      const a = ctx.args;
      const ch = a.channel || ctx.channel;
      const msg = await ch.messages.fetch(a['message-id']).catch(() => null);
      if (!msg) return ctx.err('ما لقيت الرسالة (تأكد من الروم والآيدي).');
      if (msg.author.id !== ctx.client.user.id) return ctx.err('لازم تكون رسالة من البوت.');
      try { await addButtonToMessage(msg, roleButton(a.role, a.label, a.emoji)); } catch (e) { return ctx.err(e.message); }
      return ctx.ok(`تمت إضافة زر ${a.role} للوحة.`);
    },
  },
];

module.exports = { ns: 'rp', commands, onComponent };
