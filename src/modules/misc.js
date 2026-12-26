const { Events } = require('discord.js');
const config = require('../settings');
const db = require('../db');
const { emb, ts, fmt } = require('../util');

// ---- تاق السيرفر ----
function usesTag(m, guild) {
  const pg = m.user.primaryGuild;
  if (pg && pg.identityGuildId === guild.id && pg.identityEnabled !== false) return true;
  return !!(config.serverTagText && (m.displayName || '').includes(config.serverTagText));
}
function scanTags(guild) {
  const G = db.guild(guild.id);
  const since = (G.tagSince ??= {});
  let changed = false;
  for (const m of guild.members.cache.values()) {
    if (m.user.bot) continue;
    const u = usesTag(m, guild);
    if (u && !since[m.id]) { since[m.id] = Date.now(); changed = true; }
    else if (!u && since[m.id]) { delete since[m.id]; changed = true; }
  }
  if (changed) db.save();
}

function topCfg(G) { return (G.topCfg ??= { countChannels: [], sendChannel: null, hour: 0, offset: 3, limit: 10, enabled: false, last: null }); }

function init(client) {
  client.on(Events.MessageCreate, (m) => {
    if (m.author.bot || !m.guild) return;
    const G = db.guild(m.guild.id);
    const cfg = G.topCfg;
    if (!cfg || !cfg.countChannels.includes(m.channelId)) return;
    (G.topCounts ??= {})[m.author.id] = (G.topCounts[m.author.id] || 0) + 1;
    db.save();
  });
}

const hour12 = (h24) => `${h24 % 12 === 0 ? 12 : h24 % 12} ${h24 < 12 ? 'صباحاً' : 'مساءً'}`;
const local = (offset) => { const d = new Date(Date.now() + offset * 36e5); return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() }; };

function topEmbed(G, title) {
  const cfg = topCfg(G);
  const rows = Object.entries(G.topCounts || {}).sort((a, b) => b[1] - a[1]).slice(0, cfg.limit)
    .map(([id, n], i) => `${['🥇', '🥈', '🥉'][i] || `**${i + 1}.**`} <@${id}> — **${fmt(n)}** رسالة`);
  return emb(rows.join('\n') || 'ما فيه رسائل مسجلة بعد.', title);
}

async function sendTop(client, gid) {
  const guild = client.guilds.cache.get(gid);
  const G = db.guild(gid);
  const cfg = topCfg(G);
  const ch = guild && cfg.sendChannel && guild.channels.cache.get(cfg.sendChannel);
  if (!ch) return;
  await ch.send({ embeds: [topEmbed(G, '🏆 توب التفاعل').setFooter({ text: 'تم تصفير العداد، وتبدأ الحسبة من جديد' }).setTimestamp()] }).catch((e) => console.error('[top]', e.message));
  G.topCounts = {};
  db.save();
}

function onReady(client) {
  const run = () => client.guilds.cache.forEach(scanTags);
  run();
  setInterval(run, 10 * 60 * 1000);
  setInterval(() => {
    for (const [gid, G] of Object.entries(db.all())) {
      const cfg = G.topCfg;
      if (!cfg || !cfg.enabled || !cfg.sendChannel) continue;
      const t = local(cfg.offset);
      // يرسل مرة باليوم عند الساعة المحددة (ويلحق عليها خلال ساعتين لو البوت كان واقف)
      if (t.date !== cfg.last && t.hour >= cfg.hour && t.hour < cfg.hour + 2) {
        cfg.last = t.date;
        db.save();
        sendTop(client, gid).catch((e) => console.error('[top]', e));
      }
    }
  }, 30000);
}

const commands = [
  {
    name: 'set-shortcut', description: 'تحديد اختصار لأمر معين', perm: 'Administrator',
    options: [
      { name: 'shortcut', type: 'string', description: 'الاختصار (كلمة وحدة بدون مسافات)', required: true, maxLength: 20 },
      { name: 'command', type: 'string', description: 'الأمر مثل $ban أو -help (فاضي = حذف الاختصار)', maxLength: 50 },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const sc = ctx.args.shortcut.trim().toLowerCase();
      if (/\s/.test(sc)) return ctx.err('الاختصار لازم يكون كلمة وحدة.');
      const sh = (G.shortcuts ??= {});
      if (!ctx.args.command) {
        if (!sh[sc]) return ctx.err('ما فيه اختصار بهذا الاسم.');
        delete sh[sc]; db.save();
        return ctx.ok(`تم حذف الاختصار **${sc}**`);
      }
      const cmd = ctx.args.command.trim();
      if (![config.prefix, config.helpPrefix].includes(cmd[0])) return ctx.err(`الأمر لازم يبدأ بـ \`${config.prefix}\` أو \`${config.helpPrefix}\` (مثال: ${config.prefix}ban)`);
      sh[sc] = cmd; db.save();
      return ctx.ok(`تم! الحين لما تكتب \`${sc}\` يشتغل \`${cmd}\``);
    },
  },
  {
    name: 'tag-count', description: 'يعرض الأعضاء الذين يستخدمون تاق السيرفر ومدة استخدام كل واحد', perm: 'ManageGuild',
    async run(ctx) {
      scanTags(ctx.guild);
      const since = db.guild(ctx.guild.id).tagSince || {};
      const rows = Object.entries(since).sort((a, b) => a[1] - b[1]).map(([id, t], i) => `**${i + 1}.** <@${id}> — منذ ${ts(t)}`);
      const e = emb(rows.join('\n').slice(0, 3900) || 'ما أحد يستخدم تاق السيرفر.', `🏷️ مستخدمو التاق (${rows.length})`)
        .setFooter({ text: 'المدة محسوبة من أول مرة رصدها البوت' });
      return ctx.reply({ embeds: [e] });
    },
  },
  {
    name: 'top-texts', description: 'توب الرسائل: عرض / اعداد / ايقاف',
    subs: [
      { name: 'عرض', description: 'عرض التوب الحالي وإعداداته', options: [] },
      {
        name: 'اعداد', description: 'للأدمن: إعداد روم الحساب وروم الإرسال ووقت التوب اليومي',
        options: [
          { name: 'count-channel', type: 'channel', description: 'روم تنحسب فيه الرسائل (اختره مرة ثانية لإزالته)', channelTypes: [0, 5] },
          { name: 'send-channel', type: 'channel', description: 'روم إرسال التوب', channelTypes: [0, 5] },
          {
            name: 'hour', type: 'string', description: 'الساعة', choices: Array.from({ length: 12 }, (_, i) => [`${i + 1}`, String(i + 1)]),
          },
          { name: 'period', type: 'string', description: 'صباحاً أو مساءً', choices: [['صباحاً (AM)', 'am'], ['مساءً (PM)', 'pm']] },
          { name: 'offset', type: 'integer', description: 'فرق توقيتك عن UTC (السعودية = 3)', min: -12, max: 14 },
          { name: 'limit', type: 'integer', description: 'عدد الأعضاء بالتوب (الافتراضي 10)', min: 3, max: 25 },
          { name: 'clear-channels', type: 'boolean', description: 'مسح كل رومات الحساب' },
        ],
      },
      { name: 'ايقاف', description: 'للأدمن: إيقاف إرسال التوب التلقائي', options: [] },
    ],
    async run(ctx) {
      const G = db.guild(ctx.guild.id);
      const cfg = topCfg(G);
      const summary = () => `**رومات الحساب:** ${cfg.countChannels.length ? cfg.countChannels.map((c) => `<#${c}>`).join(' ') : '❌ ما انحدد'}\n**روم الإرسال:** ${cfg.sendChannel ? `<#${cfg.sendChannel}>` : '❌ ما انحدد'}\n**الوقت:** ${hour12(cfg.hour)} (UTC${cfg.offset >= 0 ? '+' : ''}${cfg.offset}) يومياً\n**عدد الأعضاء:** ${cfg.limit}\n**الحالة:** ${cfg.enabled ? '✅ شغال' : '⏸️ موقف'}\nبعد كل إرسال يتصفر العداد.`;
      if (ctx.sub === 'عرض') {
        return ctx.reply({ embeds: [topEmbed(G, '🏆 التوب الحالي').addFields({ name: '⚙️ الإعدادات', value: summary() })] });
      }
      if (!ctx.member.permissions.has('Administrator')) return ctx.err('هذا الأمر للأدمن فقط.');
      if (ctx.sub === 'ايقاف') {
        cfg.enabled = false; db.save();
        return ctx.ok('تم إيقاف إرسال التوب التلقائي.');
      }
      const a = ctx.args;
      if (a['clear-channels']) cfg.countChannels = [];
      let note = '';
      if (a['count-channel']) {
        const id = a['count-channel'].id;
        const k = cfg.countChannels.indexOf(id);
        if (k >= 0) { cfg.countChannels.splice(k, 1); note += `➖ تمت إزالة <#${id}> من الحساب\n`; } else { cfg.countChannels.push(id); note += `➕ تمت إضافة <#${id}> للحساب\n`; }
      }
      if (a['send-channel']) cfg.sendChannel = a['send-channel'].id;
      if (a.offset !== undefined) cfg.offset = a.offset;
      if (a.limit) cfg.limit = a.limit;
      if (a.hour || a.period) {
        const h = a.hour ? parseInt(a.hour, 10) : (cfg.hour % 12 === 0 ? 12 : cfg.hour % 12);
        const pm = a.period ? a.period === 'pm' : cfg.hour >= 12;
        cfg.hour = (h % 12) + (pm ? 12 : 0);
      }
      cfg.enabled = !!(cfg.sendChannel && cfg.countChannels.length);
      cfg.last = null;
      db.save();
      const warn = cfg.enabled ? '' : '\n⚠️ لازم تحدد روم حساب واحد على الأقل وروم إرسال عشان يشتغل.';
      return ctx.reply({ embeds: [emb(`${note}${summary()}${warn}`, '⚙️ إعدادات التوب')], ephemeral: true });
    },
  },
  {
    name: 'discounts', description: 'أكواد الخصم: إضافة / عرض / إلغاء', perm: 'Administrator',
    prefix: ['add-discount-code', 'list-discount-codes', 'remove-discount-code'],
    prefixPresets: { 'add-discount-code': { sub: 'add' }, 'list-discount-codes': { sub: 'list' }, 'remove-discount-code': { sub: 'remove' } },
    subs: [
      { name: 'add', description: 'إنشاء كود خصم للإعلانات أو الرتب', options: [
        { name: 'code', type: 'string', description: 'الكود', required: true, maxLength: 30 },
        { name: 'percent', type: 'integer', description: 'نسبة الخصم %', required: true, min: 1, max: 100 },
        { name: 'type', type: 'string', description: 'يخص إيش؟', required: true, choices: [['الإعلانات', 'ads'], ['الرتب', 'roles'], ['الكل', 'all']] },
        { name: 'uses', type: 'integer', description: 'أقصى عدد استخدامات (بدونه مفتوح)', min: 1, max: 100000 },
        { name: 'days', type: 'integer', description: 'صلاحية الكود بالأيام (بدونه بلا انتهاء)', min: 1, max: 3650 },
      ] },
      { name: 'list', description: 'عرض أكواد الخصم الحالية', options: [] },
      { name: 'remove', description: 'إلغاء كود خصم', options: [{ name: 'code', type: 'string', description: 'الكود', required: true, autocomplete: true }] },
    ],
    async autocomplete(i, n, v) {
      return Object.keys(db.guild(i.guild.id).discounts || {}).filter((c) => c.includes(v.toUpperCase())).map((c) => ({ name: c, value: c }));
    },
    async run(ctx) {
      const d = (db.guild(ctx.guild.id).discounts ??= {});
      if (ctx.sub === 'add') {
        const a = ctx.args;
        const code = a.code.trim().toUpperCase();
        if (d[code]) return ctx.err('الكود موجود من قبل.');
        d[code] = { percent: a.percent, type: a.type, uses: a.uses || null, used: 0, expires: a.days ? Date.now() + a.days * 864e5 : null, by: ctx.user.id };
        db.save();
        return ctx.ok(`تم إنشاء الكود \`${code}\` — خصم ${a.percent}%`);
      }
      if (ctx.sub === 'list') {
        const T = { ads: 'إعلانات', roles: 'رتب', all: 'الكل' };
        const rows = Object.entries(d).map(([c, v]) => `\`${c}\` — **${v.percent}%** — ${T[v.type]} — استخدام ${v.used}/${v.uses || '∞'} — ${v.expires ? `ينتهي ${ts(v.expires)}` : 'بلا انتهاء'}`);
        return ctx.reply({ embeds: [emb(rows.join('\n').slice(0, 3900) || 'لا توجد أكواد.', '🏷️ أكواد الخصم')], ephemeral: true });
      }
      const code = ctx.args.code.trim().toUpperCase();
      if (!d[code]) return ctx.err('الكود غير موجود.');
      delete d[code]; db.save();
      return ctx.ok(`تم إلغاء الكود \`${code}\``);
    },
  },
];

module.exports = { commands, init, onReady };
