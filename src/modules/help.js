const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, MessageFlags,
} = require('discord.js');
const config = require('../settings');
const { emb } = require('../util');
const { SECTIONS, PREFIX_BUTTONS, PREFIX_GROUPS } = require('../helpData');

function selectRow(uid) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(`hp:sel:${uid}`).setPlaceholder('اختر القسم لعرض أوامره').addOptions(
      SECTIONS.map((s) => new StringSelectMenuOptionBuilder().setLabel(s.label).setValue(s.key).setEmoji(s.emoji)),
    ),
  );
}

function mainPayload(user) {
  const e = emb(
    'اختر القسم من القائمة المنسدلة، وبتظهر لك الأوامر وكل أمر تحته شرح بالعربي يوضح وش يسوي.\n' +
      'قسم **أوامر البرفكس** فيه الأوامر اللي تبدأ برفكس مع أزرار للنسخ.\n\n' +
      '💡 كل أوامر البرفكس متوفرة أيضاً كسلاش.',
    `قائمة أوامر ${config.botName}`,
  ).setFooter({ text: `Requested By ${user.username}` });
  return { embeds: [e], components: [selectRow(user.id)] };
}

function sectionPayload(key, user) {
  const s = SECTIONS.find((x) => x.key === key);
  if (!s) return mainPayload(user);
  if (key === 'prefix') {
    const e = emb(
      `هذي الأوامر تبدأ بـ \`${config.prefix}\` وتكتبها في الشات مباشرة (مو سلاش).\n**اضغط على زر أي أمر تحت** وبيرسل لك البوت الأمر جاهز للنسخ.`,
      'أوامر البرفكس',
    );
    for (const [title, list] of PREFIX_GROUPS) {
      e.addFields({ name: title, value: list.map(([c, d]) => `\`${c}\`\n> ${d}`).join('\n').slice(0, 1024) });
    }
    e.setFooter({ text: `Requested By ${user.username} • عدد الأوامر: ${PREFIX_BUTTONS.length}` });
    const rows = [];
    for (let i = 0; i < PREFIX_BUTTONS.length; i += 5) {
      rows.push(new ActionRowBuilder().addComponents(
        PREFIX_BUTTONS.slice(i, i + 5).map((c) => new ButtonBuilder().setCustomId(`hp:cmd:${c}:${user.id}`).setLabel(`$${c}`).setStyle(ButtonStyle.Secondary)),
      ));
    }
    rows.push(selectRow(user.id));
    return { embeds: [e], components: rows };
  }
  const e = emb(s.cmds.map(([c, d]) => `**\`${c}\`**\n> ${d}`).join('\n\n'), s.title)
    .setFooter({ text: `Requested By ${user.username} • عدد الأوامر: ${s.cmds.length}` });
  return { embeds: [e], components: [selectRow(user.id)] };
}

async function onComponent(i) {
  const [, action, a, b] = i.customId.split(':');
  const uid = action === 'sel' ? a : b;
  if (uid !== i.user.id) {
    return i.reply({ content: 'هذي القائمة مو لك، اكتب `-help` تطلع لك قائمتك.', flags: MessageFlags.Ephemeral });
  }
  if (action === 'sel') return i.update(sectionPayload(i.values[0], i.user));
  if (action === 'cmd') {
    return i.reply({ content: `\`\`\`\n${config.prefix}${a}\n\`\`\`اضغط مطولاً على الأمر للنسخ.`, flags: MessageFlags.Ephemeral });
  }
}

module.exports = {
  ns: 'hp',
  commands: [{
    name: 'help', slash: false, description: 'help', prefix: ['help'], prefixChar: config.helpPrefix,
    run: (ctx) => ctx.reply(mainPayload(ctx.user)),
  }],
  onComponent,
};
