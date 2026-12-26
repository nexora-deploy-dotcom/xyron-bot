const { PermissionFlagsBits } = require('discord.js');
const { sleep } = require('./util');

// يرجع سجل التدقيق المطابق (للمعرفة من فعل الشيء)
async function find(guild, type, targetId, { within = 15000, filter } = {}) {
  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ViewAuditLog)) return null;
  await sleep(1200);
  const logs = await guild.fetchAuditLogs({ type, limit: 10 }).catch(() => null);
  if (!logs) return null;
  return logs.entries.find((e) => (targetId == null || e.targetId === targetId) && Date.now() - e.createdTimestamp < within && (!filter || filter(e))) || null;
}

// نص المنفذ
function actor(guild, entry) {
  if (!entry || !entry.executor) return 'غير معروف';
  const ex = entry.executor;
  if (ex.id === guild.client.user.id) return `${ex} (عبر أمر من البوت${entry.reason ? ` — ${entry.reason}` : ''})`;
  return `${ex} (${ex.username})${entry.reason ? `\n**السبب:** ${entry.reason}` : ''}`;
}

module.exports = { find, actor };
