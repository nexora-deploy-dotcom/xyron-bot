const BRAND_ICON = 'https://xyron-bot.pages.dev/icons/apple-touch-icon.png';
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType, EmbedBuilder } = require('discord.js');
const config = require('./settings');
const { extractId } = require('./util');
const logger = require('./logger');
const cooldowns = new Map();

class Ctx {
  constructor(o) { Object.assign(this, o); this.args = o.args || {}; this.sub = o.sub || null; }
  get isSlash() { return !!this.interaction; }

  async defer(ephemeral = false) {
    if (this.interaction) {
      const i = this.interaction;
      if (!i.deferred && !i.replied) await i.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
    } else {
      this.channel.sendTyping().catch(logger.catch('core'));
    }
  }

  async reply(p) {
    p = typeof p === 'string' ? { content: p } : { ...p };
    const eph = p.ephemeral;
    delete p.ephemeral;
    if (this.interaction) {
      const i = this.interaction;
      if (i.deferred && !i.replied && !this._edited) { this._edited = true; return i.editReply(p); }
      if (eph) p.flags = MessageFlags.Ephemeral;
      if (!i.replied && !i.deferred) return i.reply(p);
      return i.followUp(p);
    }
    return this.message
      .reply({ ...p, allowedMentions: { repliedUser: false, ...(p.allowedMentions || {}) } })
      .catch((e) => { logger.warn('ctx-reply', e.message); return this.channel.send(p).catch(logger.catch('ctx-send')); });
  }

  ok(t) { return this.reply({ embeds: [new EmbedBuilder().setColor(0x0E6B5C).setDescription('✅ ' + t).setFooter({ text: 'Xyron Bot', iconURL: BRAND_ICON })], ephemeral: true }); }
  err(t) { return this.reply({ embeds: [new EmbedBuilder().setColor(0x8E2B2B).setDescription('❌ ' + t).setFooter({ text: 'Xyron Bot', iconURL: BRAND_ICON })], ephemeral: true }); }

  async getMember(name) {
    const u = this.args[name];
    if (!u) return null;
    return this.guild.members.fetch(u.id).catch(() => null);
  }
}

// ---------------- بناء السلاش ----------------
const sortOpts = (opts) => [...(opts || [])].sort((a, b) => (b.required ? 1 : 0) - (a.required ? 1 : 0));

function addOpt(b, o) {
  const base = (x) => {
    x.setName(o.name).setDescription(o.description);
    if (o.required) x.setRequired(true);
    return x;
  };
  switch (o.type) {
    case 'string':
      b.addStringOption((x) => {
        base(x);
        if (o.choices) x.addChoices(...o.choices.map(([name, value]) => ({ name, value })));
        else if (o.autocomplete) x.setAutocomplete(true);
        if (o.maxLength) x.setMaxLength(o.maxLength);
        return x;
      });
      break;
    case 'integer':
      b.addIntegerOption((x) => {
        base(x);
        if (o.min != null) x.setMinValue(o.min);
        if (o.max != null) x.setMaxValue(o.max);
        return x;
      });
      break;
    case 'boolean': b.addBooleanOption(base); break;
    case 'user': b.addUserOption(base); break;
    case 'role': b.addRoleOption(base); break;
    case 'attachment': b.addAttachmentOption(base); break;
    case 'channel':
      b.addChannelOption((x) => {
        base(x);
        if (o.channelTypes) x.addChannelTypes(...o.channelTypes);
        return x;
      });
      break;
    default: throw new Error('unknown option type ' + o.type);
  }
}

function buildSlash(def) {
  const b = new SlashCommandBuilder().setName(def.name).setDescription(def.description).setContexts(InteractionContextType.Guild);
  if (def.perm && !def.noDefault) b.setDefaultMemberPermissions(PermissionFlagsBits[def.perm]);
  if (def.subs) {
    for (const s of def.subs) {
      b.addSubcommand((sc) => {
        sc.setName(s.name).setDescription(s.description);
        for (const o of sortOpts(s.options)) addOpt(sc, o);
        return sc;
      });
    }
  } else {
    for (const o of sortOpts(def.options)) addOpt(b, o);
  }
  return b.toJSON();
}

function getSlashArgs(i, options) {
  const a = {};
  for (const o of options || []) {
    let v = null;
    switch (o.type) {
      case 'string': v = i.options.getString(o.name); break;
      case 'integer': v = i.options.getInteger(o.name); break;
      case 'boolean': v = i.options.getBoolean(o.name); break;
      case 'user': v = i.options.getUser(o.name); break;
      case 'role': { const r = i.options.getRole(o.name); v = r ? i.guild.roles.cache.get(r.id) || r : null; break; }
      case 'channel': { const c = i.options.getChannel(o.name); v = c ? i.guild.channels.cache.get(c.id) || c : null; break; }
      case 'attachment': v = i.options.getAttachment(o.name); break;
      default: break;
    }
    if (v !== null && v !== undefined) a[o.name] = v;
  }
  return a;
}

// ---------------- برفكس ----------------
function usage(def, alias) {
  const ch = def.prefixChar || config.prefix;
  const parts = (def.options || []).filter((o) => o.type !== 'attachment').map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`));
  return `الاستخدام: \`${ch}${alias || def.prefix[0]} ${parts.join(' ')}\``;
}

async function parsePrefixArgs(def, message, text, preset = {}, alias, optionsOverride) {
  const args = { ...preset };
  let rest = text.trim();
  const opts = (optionsOverride || def.options || []).filter((o) => !(o.name in preset));
  for (const o of opts) {
    if (o.type === 'attachment') {
      const a = message.attachments.first();
      if (a) args[o.name] = a;
      continue;
    }
    if (!rest) {
      if (o.required) return { error: usage(def, alias) };
      continue;
    }
    if (o.rest) { args[o.name] = rest; rest = ''; continue; }
    const m = rest.match(/^(\S+)\s*([\s\S]*)$/);
    const tok = m[1];
    rest = m[2];
    switch (o.type) {
      case 'user': {
        const id = extractId(tok);
        const u = id ? await message.client.users.fetch(id).catch(() => null) : null;
        if (!u) { if (o.required) return { error: 'ما لقيت العضو. منشنه أو اكتب الآيدي.\n' + usage(def, alias) }; break; }
        args[o.name] = u;
        break;
      }
      case 'role': {
        const id = extractId(tok);
        const r = id ? message.guild.roles.cache.get(id) : null;
        if (!r) { if (o.required) return { error: 'ما لقيت الرتبة.\n' + usage(def, alias) }; break; }
        args[o.name] = r;
        break;
      }
      case 'channel': {
        const id = extractId(tok);
        const c = id ? message.guild.channels.cache.get(id) : null;
        if (!c) { if (o.required) return { error: 'ما لقيت الروم.\n' + usage(def, alias) }; break; }
        args[o.name] = c;
        break;
      }
      case 'integer': {
        const n = parseInt(tok, 10);
        if (Number.isNaN(n) || (o.min != null && n < o.min) || (o.max != null && n > o.max)) {
          return { error: `القيمة غير صحيحة${o.min != null ? ` (من ${o.min} إلى ${o.max})` : ''}.\n` + usage(def, alias) };
        }
        args[o.name] = n;
        break;
      }
      case 'boolean': args[o.name] = ['on', 'true', 'yes', 'نعم', 'تفعيل', '1'].includes(tok.toLowerCase()); break;
      default: args[o.name] = tok;
    }
  }
  return { args };
}

// ---------------- تنفيذ ----------------
async function execute(def, ctx) {
  try {
    const subDef = def.subs && ctx.sub ? def.subs.find((x) => x.name === ctx.sub) : null;
    const perm = (subDef && subDef.perm !== undefined) ? subDef.perm : def.perm;
    if (perm && !ctx.member.permissions.has(PermissionFlagsBits[perm])) {
      return await ctx.err('ما عندك صلاحية لاستخدام هذا الأمر.');
    }
    const check = (subDef && subDef.check) || def.check;
    if (check) {
      const e = await check(ctx);
      if (e) return await ctx.err(e);
    }
    const cd = (subDef && subDef.cooldown) || def.cooldown || 0;
    if (cd > 0) {
      const key = `${ctx.guild.id}:${ctx.user.id}:${def.name}:${ctx.sub || ''}`;
      const left = (cooldowns.get(key) || 0) + cd * 1000 - Date.now();
      if (left > 0) return await ctx.err(`استنى ${Math.ceil(left / 1000)} ثانية قبل استخدام الأمر مرة ثانية.`);
      cooldowns.set(key, Date.now());
      if (cooldowns.size > 5000) {
        const now = Date.now();
        for (const [k, t] of cooldowns) if (now - t > 3600000) cooldowns.delete(k);
      }
    }
    await def.run(ctx);
  } catch (e) {
    logger.error(`command:${def.name}`, e);
    await ctx.err('صار خطأ أثناء التنفيذ: ' + String(e.message || e).slice(0, 300)).catch(logger.catch('command-reply'));
  }
}

module.exports = { Ctx, buildSlash, getSlashArgs, parsePrefixArgs, execute, usage };
