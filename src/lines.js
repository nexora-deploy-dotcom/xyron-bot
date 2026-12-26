const fs = require('fs');
const path = require('path');
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const config = require('./settings');
const db = require('./db');
const logger = require('./logger');

const DIR = path.join(__dirname, '..', 'data', 'lines');

async function setLine(guildId, key, { url, attachment }) {
  const G = db.guild(guildId);
  G.lines ??= {};
  if (attachment) {
    const res = await fetch(attachment.url);
    if (!res.ok) throw new Error('تعذر تحميل الصورة المرفقة');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) throw new Error('الصورة كبيرة (الحد 8MB)');
    fs.mkdirSync(DIR, { recursive: true });
    const ext = ((attachment.name || 'line.png').split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    const file = `${guildId}_${key}.${ext}`;
    fs.writeFileSync(path.join(DIR, file), buf);
    G.lines[key] = { file };
  } else if (url) {
    if (!/^https?:\/\//i.test(url)) throw new Error('الرابط لازم يبدأ بـ http');
    G.lines[key] = { url };
  } else {
    throw new Error('حط رابط الصورة أو ارفع صورة');
  }
  db.save();
}

async function sendLine(channel, key, mode = 'image') {
  const L = db.guild(channel.guild.id).lines?.[key];
  if (!L) return;
  try {
    if (L.file) {
      const p = path.join(DIR, L.file);
      if (fs.existsSync(p)) await channel.send({ files: [new AttachmentBuilder(p)] });
    } else if (mode === 'link') {
      await channel.send({ content: L.url });
    } else {
      await channel.send({ embeds: [new EmbedBuilder().setColor(config.embedColor).setImage(L.url)] });
    }
  } catch (e) { logger.warn('lines', e.message); }
}


// ===== الخط الفاصل =====
const DEFAULT_DIVIDER = path.join(__dirname, '..', 'apps', 'web', 'dist', 'assets', 'divider.png');
const DIVIDER_TOKEN = /\{خط\}|\{line\}|(?:^|\n)[ \t]*خط[ \t]*(?=\n|$)/;

function hasDividerToken(t) { return typeof t === 'string' && DIVIDER_TOKEN.test(t); }
function stripDivider(t) {
  if (typeof t !== 'string') return t;
  return t.replace(/\{خط\}|\{line\}/g, '')
    .replace(/(^|\n)[ \t]*خط[ \t]*(?=\n|$)/g, '$1')
    .replace(/\n{3,}/g, '\n\n').trim();
}
function dividerBuffer(guildId) {
  const L = (db.guild(guildId).lines || {}).divider;
  if (L && L.data) { try { return Buffer.from(L.data, 'base64'); } catch { /* ignore */ } }
  if (L && L.file) { const q = path.join(DIR, L.file); if (fs.existsSync(q)) return fs.readFileSync(q); }
  if (fs.existsSync(DEFAULT_DIVIDER)) return fs.readFileSync(DEFAULT_DIVIDER);
  return null;
}
async function sendDivider(channel, guildId) {
  const buf = dividerBuffer(guildId || channel.guild?.id);
  if (!buf) return null;
  try { return await channel.send({ files: [new AttachmentBuilder(buf, { name: 'divider.png' })] }); }
  catch (e) { logger.warn('divider', e.message); return null; }
}

module.exports = { setLine, sendLine, hasDividerToken, stripDivider, dividerBuffer, sendDivider, DEFAULT_DIVIDER };
