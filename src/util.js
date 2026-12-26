const { EmbedBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } = require('discord.js');
const config = require('./settings');
const db = require('./db');
const logger = require('./logger');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

function emb(desc, title) {
  const e = new EmbedBuilder().setColor(config.embedColor);
  if (desc) e.setDescription(desc);
  if (title) e.setTitle(title);
  return e;
}
const ts = (ms, f = 'R') => `<t:${Math.floor(ms / 1000)}:${f}>`;
const fmt = (n) => Number(n).toLocaleString('en-US');
const extractId = (s) => { const m = String(s || '').match(/(\d{17,20})/); return m ? m[1] : null; };
const cleanText = (t) => String(t || '').replace(/\\n/g, '\n');

function parseDuration(s) {
  if (s === undefined || s === null) return null;
  const m = String(s).trim().toLowerCase().match(/^(\d+)\s*(s|m|h|d|w)?$/);
  if (!m) return null;
  const unit = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }[m[2] || 'm'];
  return Number(m[1]) * unit;
}
function fmtDuration(ms) {
  const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4), s = Math.floor((ms % 6e4) / 1e3);
  const p = [];
  if (d) p.push(`${d} يوم`);
  if (h) p.push(`${h} ساعة`);
  if (m) p.push(`${m} دقيقة`);
  if (!p.length) p.push(`${s} ثانية`);
  return p.join(' و ');
}
function parseAmount(s) {
  if (s === undefined || s === null) return null;
  const m = String(s).replace(/,/g, '').trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(k|m|b)?$/);
  if (!m) return null;
  const v = Math.floor(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1));
  return v > 0 ? v : null;
}
function calcTax(amount) {
  const total = Math.floor(amount * (20 / 19) + 1);
  return { amount, total, tax: total - amount };
}
function fill(text, member) {
  return cleanText(text)
    .replace(/\{user\}/gi, `<@${member.id}>`)
    .replace(/\{username\}/gi, member.user.username)
    .replace(/\{server\}/gi, member.guild.name)
    .replace(/\{count\}/gi, String(member.guild.memberCount));
}
function parseColor(s, def = config.embedColor) {
  const m = String(s || '').trim().match(/^#?([0-9a-f]{6})$/i);
  return m ? parseInt(m[1], 16) : def;
}

// ---------- صلاحيات ----------
function supportRoleIds(guildId) {
  const G = db.guild(guildId);
  const set = new Set(G.staffRoles || []);
  for (const p of Object.values(G.tickets?.panels || {})) for (const t of p.types) if (t.role) set.add(t.role);
  return set;
}
function hasSupportRole(member) {
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  const s = supportRoleIds(member.guild.id);
  return member.roles.cache.some((r) => s.has(r.id));
}
function isStaff(member) {
  if (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageMessages)) return true;
  return hasSupportRole(member);
}
function isOwner(member) {
  return member.id === member.guild.ownerId || config.ownerIds.includes(member.id);
}

// ---------- إيموجي ----------
async function addEmojis(guild, text, reason) {
  const re = /<(a?):(\w+):(\d+)>/g;
  const out = [];
  let m;
  while ((m = re.exec(text || ''))) {
    const [, a, name, id] = m;
    try {
      const e = await guild.emojis.create({ attachment: `https://cdn.discordapp.com/emojis/${id}.${a ? 'gif' : 'png'}?size=128`, name, reason });
      out.push({ ok: true, e });
    } catch (err) { out.push({ ok: false, name, err: err.message }); }
  }
  return out;
}

// ---------- أزرار ----------
async function addButtonToMessage(message, button) {
  const rows = message.components.map((r) => ActionRowBuilder.from(r));
  let row = rows.find((r) => r.components.length < 5 && r.components.every((c) => c.data.type === ComponentType.Button));
  if (!row) {
    if (rows.length >= 5) throw new Error('الرسالة وصلت للحد الأقصى من الأزرار');
    row = new ActionRowBuilder();
    rows.push(row);
  }
  row.addComponents(button);
  return message.edit({ components: rows });
}

// ---------- تأكيد ----------
async function confirm(ctx, text) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('cf:yes').setLabel('تأكيد').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('cf:no').setLabel('إلغاء').setStyle(ButtonStyle.Secondary),
  );
  await ctx.reply({ content: `⚠️ ${text}`, components: [row], ephemeral: true });
  const r = await ctx.channel
    .awaitMessageComponent({ filter: (x) => x.user.id === ctx.user.id && x.customId.startsWith('cf:'), time: 30000 })
    .catch(() => null);
  if (!r) {
    if (ctx.interaction) await ctx.interaction.editReply({ content: '⌛ انتهى الوقت.', components: [] }).catch(logger.catch('util'));
    return false;
  }
  if (r.customId === 'cf:no') { await r.update({ content: 'تم الإلغاء.', components: [] }).catch(logger.catch('util')); return false; }
  await r.update({ content: '⏳ جاري التنفيذ...', components: [] }).catch(logger.catch('util'));
  return true;
}

// زر رابط لصفحة إعداد الميزة في الموقع (35). يظهر فقط لو DASHBOARD_URL مضبوط.
function dashboardUrl(guildId, section) {
  const base = process.env.DASHBOARD_URL;
  if (!base) return null;
  const u = new URL('/dashboard', base.endsWith('/') ? base : base + '/');
  if (guildId) u.searchParams.set('guild', guildId);
  if (section) u.hash = section;
  return u.toString();
}
function dashboardButton(guildId, section, label = '⚙️ فتح الإعداد في الموقع') {
  const url = dashboardUrl(guildId, section);
  if (!url) return null;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel(label.slice(0, 80)).setStyle(ButtonStyle.Link).setURL(url),
  );
}
function withDashboard(payload, guildId, section, label) {
  const row = dashboardButton(guildId, section, label);
  if (row) payload.components = [...(payload.components || []), row];
  return payload;
}

module.exports = {
  sleep, withTimeout, emb, ts, fmt, extractId, cleanText, parseDuration, fmtDuration, parseAmount, calcTax, fill, parseColor,
  supportRoleIds, hasSupportRole, isStaff, isOwner, addEmojis, addButtonToMessage, confirm,
  dashboardUrl, dashboardButton, withDashboard,
};
