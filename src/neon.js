// Neon Postgres adapter (اختياري): يعمل فقط لو DATABASE_URL مضبوطة وحزمة pg مثبتة.
// بدونه يظل البوت والموقع على fallback JSON الآمن في src/db.js دون أي كسر.
const logger = require('./logger');
let pool = null;
function configured() { return !!process.env.DATABASE_URL; }
function getPool() {
  if (!configured()) return null;
  if (pool) return pool;
  try {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 5 });
    pool.on('error', (e) => logger.error('neon', e));
    return pool;
  } catch (e) {
    logger.warn('neon', 'DATABASE_URL مضبوطة لكن حزمة pg غير مثبتة؛ العمل على JSON. ثبّت: npm i pg', e.message);
    return null;
  }
}
async function health() {
  const p = getPool();
  if (!p) return { configured: configured(), connected: false, fallback: 'json' };
  try { await p.query('SELECT 1'); return { configured: true, connected: true, fallback: null }; }
  catch (e) { return { configured: true, connected: false, fallback: 'json', error: e.message }; }
}
module.exports = { configured, getPool, health };
