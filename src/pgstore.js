// تخزين الحالة في Neon Postgres (اختياري): يعمل فقط لو DATABASE_URL مضبوطة وحزمة pg مثبتة.
const logger = require('./logger');
let pool = null;
function enabled() { return !!process.env.DATABASE_URL; }
function getPool() {
  if (!enabled()) return null;
  if (pool) return pool;
  try {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 4 });
    pool.on('error', (e) => logger.error('pg', e.message));
    return pool;
  } catch (e) {
    logger.warn('pg', 'DATABASE_URL مضبوطة لكن حزمة pg غير مثبتة', e.message);
    return null;
  }
}
async function init() {
  const p = getPool();
  if (!p) return null;
  await p.query('CREATE TABLE IF NOT EXISTS bot_state (id int PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
  await p.query('CREATE TABLE IF NOT EXISTS bot_sessions (id text PRIMARY KEY, data jsonb NOT NULL, expires_at timestamptz NOT NULL)');
  try {
    const fs = require('fs'); const path = require('path');
    const dir = path.join(__dirname, '..', 'db', 'migrations');
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
        try { await p.query(fs.readFileSync(path.join(dir, f), 'utf8')); logger.info('pg', 'migration ok: ' + f); }
        catch (e) { logger.warn('pg', 'migration skip ' + f + ': ' + e.message); }
      }
    }
  } catch (e) { logger.warn('pg', 'migrations: ' + e.message); }
  const r = await p.query('SELECT data FROM bot_state WHERE id = 1');
  return r.rows[0] ? r.rows[0].data : null;
}
let saving = false, queued = null;
async function saveState(json) {
  const p = getPool();
  if (!p) return;
  if (saving) { queued = json; return; }
  saving = true;
  try {
    await p.query('INSERT INTO bot_state (id, data, updated_at) VALUES (1, $1::jsonb, now()) ON CONFLICT (id) DO UPDATE SET data = $1::jsonb, updated_at = now()', [json]);
  } catch (e) { logger.error('pg-save', e.message); }
  saving = false;
  if (queued) { const q = queued; queued = null; saveState(q); }
}
async function health() {
  const p = getPool();
  if (!p) return { configured: enabled(), connected: false };
  try { await p.query('SELECT 1'); return { configured: true, connected: true }; }
  catch (e) { return { configured: true, connected: false, error: e.message }; }
}
module.exports = { enabled, getPool, init, saveState, health };
