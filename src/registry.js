const { MessageFlags } = require('discord.js');
const config = require('./settings');
const db = require('./db');
const core = require('./core');
const logger = require('./logger');

const MODULES = [
  'general', 'moderation', 'staff', 'help', 'tickets', 'ratings', 'bank', 'games', 'giveaways', 'protection', 'logs',
  'apply', 'broadcast', 'system', 'channels', 'rolepanel', 'photo', 'invites', 'misc', 'extras', 'play',
];

const mods = [];
const slash = new Map();
const prefix = new Map();
const barePrefix = new Map();
const byNs = new Map();

function load(client) {
  for (const n of MODULES) {
    const m = require('./modules/' + n);
    mods.push(m);
    if (m.ns) byNs.set(m.ns, m);
    for (const def of m.commands || []) {
      if (def.slash !== false) {
        if (slash.has(def.name)) throw new Error('اسم سلاش مكرر: ' + def.name);
        slash.set(def.name, def);
      }
      for (const a of def.prefix || []) {
        const key = (def.prefixChar || config.prefix) + a.toLowerCase();
        if (prefix.has(key)) throw new Error('أمر برفكس مكرر: ' + key);
        prefix.set(key, def);
      }
      for (const a of def.barePrefix || []) {
        const key = a.toLowerCase();
        if (barePrefix.has(key)) throw new Error('أمر بدون برفكس مكرر: ' + key);
        barePrefix.set(key, def);
      }
    }
    if (m.init) m.init(client);
  }
  installBareWords();
}

async function deploy(client) {
  const bodies = [...slash.values()].map(core.buildSlash);
  if (bodies.length > 100) { logger.error('deploy', `عدد أوامر السلاش ${bodies.length} أكثر من حد ديسكورد (100)، سيتم تسجيل أول 100 فقط`); bodies.length = 100; }
  try {
    if (config.guildId) {
      const g = client.guilds.cache.get(config.guildId);
      if (g) {
        await g.commands.set(bodies);
        await client.application.commands.set([]);
        console.log(`✅ تم تسجيل ${bodies.length} أمر سلاش في السيرفر ${g.name}`);
        return;
      }
      console.warn('⚠️ guildId غير صحيح أو البوت مو داخل السيرفر، بيتم التسجيل عالمياً');
    }
    await client.application.commands.set(bodies);
    console.log(`✅ تم تسجيل ${bodies.length} أمر سلاش (عالمي)`);
  } catch (e) {
    logger.error('deploy', 'فشل تسجيل أوامر السلاش', e.message, JSON.stringify(e.rawError?.errors || {}).slice(0, 1500));
  }
}

async function ready(client) {
  for (const m of mods) if (m.onReady) { try { await m.onReady(client); } catch (e) { logger.error('onReady', e); } }
}

async function runSlash(i, client) {
  const def = slash.get(i.commandName);
  if (!def) return;
  if (i.guild) {
    const G = db.guild(i.guild.id);
    if (G.panelSettings?.botEnabled === false) return i.reply({ content: 'البوت موقوف مؤقتًا في هذا السيرفر من لوحة التحكم.', flags: MessageFlags.Ephemeral });
    if ((G.commandToggles || {})[def.name] === false) return i.reply({ content: 'هذا الأمر معطل في هذا السيرفر من لوحة التحكم.', flags: MessageFlags.Ephemeral });
  }
  if (!i.guild) return i.reply({ content: 'الأوامر تعمل داخل السيرفرات فقط.', flags: MessageFlags.Ephemeral });
  const sub = def.subs ? i.options.getSubcommand() : null;
  const optList = def.subs ? def.subs.find((s) => s.name === sub).options : def.options;
  const member = await i.guild.members.fetch(i.user.id).catch(() => i.member);
  const channel = i.channel || (await i.guild.channels.fetch(i.channelId).catch(() => null));
  const ctx = new core.Ctx({ client, guild: i.guild, channel, member, user: i.user, interaction: i, args: core.getSlashArgs(i, optList), sub });
  await core.execute(def, ctx);
}

async function runAuto(i) {
  const def = slash.get(i.commandName);
  if (!def || !def.autocomplete) return i.respond([]);
  const f = i.options.getFocused(true);
  const out = await def.autocomplete(i, f.name, String(f.value || ''));
  await i.respond((out || []).slice(0, 25));
}

async function handleInteraction(i, client) {
  try {
    if (i.isChatInputCommand()) return await runSlash(i, client);
    if (i.isAutocomplete()) return await runAuto(i);
    if (i.isMessageComponent() || i.isModalSubmit()) {
      const ns = i.customId.split(':')[0];
      const m = byNs.get(ns);
      if (m) return await m.onComponent(i, client);
    }
  } catch (e) {
    logger.error('interaction', e);
    try {
      const p = { content: '❌ صار خطأ غير متوقع، جرب مرة ثانية.', flags: MessageFlags.Ephemeral };
      if (i.replied || i.deferred) await i.followUp(p);
      else await i.reply(p);
    } catch (err) { logger.warn('interaction-reply', err.message); }
  }
}

async function handleMessage(message, client) {
  if (message.author.bot || !message.guild || !message.content) return;
  let content = message.content;
  const G = db.guild(message.guild.id);
  const first = content.split(/\s+/)[0];
  const sc = G.shortcuts && G.shortcuts[first.toLowerCase()];
  if (sc) content = sc + content.slice(first.length);
  const c = content[0];
  let mm; let alias; let def;
  if (c !== config.prefix && c !== config.helpPrefix && c !== '#') {
    // أوامر بدون برفكس (مثل: خط FARYAL) — بحذر حتى لا تلتقط كلامًا عاديًا:
    // الكلمة الأولى مطابقة تمامًا + نص بعدها في نفس السطر، قصير (<=40 حرفًا و<=4 كلمات).
    // الكولداون مطبق في core.execute. ما لا يطابق يُتجاهل بصمت.
    mm = content.match(/^(\S+)(?:\s+([^\n]+))?$/);
    if (!mm) return;
    alias = mm[1].toLowerCase().replace(/^[{]|[}]$/g, '');
    def = barePrefix.get(alias);
    if (!def) return;
    if (!mm[2] && !def.bareAlone) return;
    mm[2] = mm[2] || '';
    const bareText = mm[2].trim();
    const maxLen = def.bareMaxLength || 40;
    const maxWords = def.bareMaxWords || 4;
    if (!bareText || bareText.length > maxLen || bareText.split(/\s+/).length > maxWords) return;
  } else {
    mm = content.slice(1).match(/^(\S+)\s*([\s\S]*)$/);
    if (!mm) return;
    alias = mm[1].toLowerCase();
    def = prefix.get(c + alias);
    if (!def) return;
  }
  if (G.panelSettings?.botEnabled === false || (G.commandToggles || {})[def.name] === false) return;
  const member = message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (!member) return;
  const preset = { ...((def.prefixPresets && def.prefixPresets[alias]) || {}) };
  let sub = null;
  let rest = mm[2];
  if (def.subs) {
    if (preset.sub) { sub = preset.sub; delete preset.sub; }
    else {
      const first = rest.trim().split(/\s+/)[0];
      const found = def.subs.find((x) => x.name === first || (x.prefixAliases || []).includes(first));
      if (found) { sub = found.name; rest = rest.trim().slice(first.length).trim(); }
      else if (def.defaultSub) sub = def.defaultSub;
    }
  }
  const ctx = new core.Ctx({ client, guild: message.guild, channel: message.channel, member, user: message.author, message, sub });
  const subDef = def.subs && sub ? def.subs.find((x) => x.name === sub) : null;
  const parsed = await core.parsePrefixArgs(def, message, rest, preset, alias, subDef ? subDef.options : undefined);
  if (parsed.error) return ctx.err(parsed.error);
  ctx.args = parsed.args;
  await core.execute(def, ctx);
}


// ===== أوامر بالكلمات العادية (بدون / أو برفكس) =====
const BARE_WORDS = {
  'بان': { cmd: 'ban' },
  'كيك': { cmd: 'kick' },
  'تايم': { cmd: 'timeout' },
  'انتايم': { cmd: 'timeout', preset: { duration: '0' } },
  'ترقية': { cmd: 'ترقية' },
  'تخفيض': { cmd: 'تخفيض' },
  'سجن': { cmd: 'سجن' },
  'افراج': { cmd: 'سجن', preset: { sub: 'افراج' } },
  'قفل': { cmd: 'قفل', alone: true },
  'فتح': { cmd: 'فتح', alone: true },
  'ق': { cmd: 'قفل', alone: true },
  'ف': { cmd: 'فتح', alone: true },
};

function installBareWords() {
  // أي أمر اسمه عربي يشتغل بدون برفكس (بشرط رسالة قصيرة) — بدون أسماء إنجليزية عامة
  for (const def of slash.values()) {
    if (!/[\u0600-\u06FF]/.test(def.name)) continue;
    const word = def.name;
    if (!barePrefix.has(word)) barePrefix.set(word, def);
    def.bareWords = [...new Set([...(def.bareWords || []), word])];
    def.bareMaxLength = def.bareMaxLength || 60;
    def.bareMaxWords = def.bareMaxWords || 6;
  }
  for (const [word, cfg] of Object.entries(BARE_WORDS)) {
    let def = slash.get(cfg.cmd);
    if (!def) def = [...slash.values()].find((d) => d.name === cfg.cmd);
    if (!def) continue;
    if (!barePrefix.has(word)) barePrefix.set(word, def);
    def.barePrefix = [...new Set([...(def.barePrefix || []), word])];
    if (cfg.alone) def.bareAlone = true;
    if (cfg.preset) {
      def.prefixPresets = def.prefixPresets || {};
      def.prefixPresets[word] = { ...(def.prefixPresets[word] || {}), ...cfg.preset };
    }
    def.bareWords = [...new Set([...(def.bareWords || []), word])];
  }
}

module.exports = { load, deploy, ready, handleInteraction, handleMessage, slash, prefix, barePrefix, mods };
