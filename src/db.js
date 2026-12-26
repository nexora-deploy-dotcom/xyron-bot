const fs = require('fs');
const path = require('path');
const logger = require('./logger');

const DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');
const BACKUP_DIR = path.join(DIR, 'backups-db');
let data = {};
let timer = null;
let lastBackupAt = 0;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function load() {
  fs.mkdirSync(DIR, { recursive: true });
  if (!fs.existsSync(FILE)) return;
  try {
    data = readJson(FILE);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('db root is not an object');
  } catch (e) {
    logger.error('db', 'تعذر قراءة db.json، محاولة استرجاع آخر نسخة احتياطية', e);
    try {
      const files = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json')).sort().reverse() : [];
      for (const f of files) {
        try { data = readJson(path.join(BACKUP_DIR, f)); logger.warn('db', `تم الاسترجاع من ${f}`); return; }
        catch (err) { logger.error('db', `نسخة تالفة ${f}`, err); }
      }
    } catch (err) { logger.error('db', err); }
    data = {};
  }
}
function rotateBackups() {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    if (fs.existsSync(FILE) && Date.now() - lastBackupAt > 10 * 60 * 1000) {
      lastBackupAt = Date.now();
      const name = `db-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      fs.copyFileSync(FILE, path.join(BACKUP_DIR, name));
      const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json')).sort().reverse();
      for (const f of files.slice(5)) fs.unlinkSync(path.join(BACKUP_DIR, f));
    }
  } catch (e) { logger.error('db-backup', e); }
}
function flush() {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    rotateBackups();
    const tmp = `${FILE}.tmp-${process.pid}`;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(data));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, FILE);
    try { fs.chmodSync(FILE, 0o600); } catch { /* Windows/hosting may ignore */ }
  } catch (e) { logger.error('db-save', e); }
}
function save() {
  if (timer) return;
  localDirty = true;
  timer = setTimeout(() => { timer = null; flush(); if (pgstore.enabled()) pgstore.saveState(JSON.stringify(data)); }, 800);
  if (timer.unref) timer.unref();
}
// معاملة متزامنة: تمنع تداخل تعديلات البنك/الرهانات داخل نفس العملية.
function transaction(fn) {
  const result = fn(data);
  save();
  return result;
}
function guild(id) { return data[id] || (data[id] = {}); }
function all() { return data; }
function replaceGuild(id, value) { data[id] = value; save(); }

load();
const pgstore = require('./pgstore');
let localDirty = false;
if (pgstore.enabled()) {
  pgstore.init().then((remote) => {
    if (remote && typeof remote === 'object' && !localDirty && Object.keys(remote).length) {
      data = remote;
      logger.info('db', 'تم تحميل الحالة من Neon');
    }
    if (localDirty) pgstore.saveState(JSON.stringify(data));
  }).catch((e) => logger.warn('db', 'Neon غير متاح، استمرار على JSON: ' + e.message));
}
let shuttingDown = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    flush();
    if (pgstore.enabled()) { pgstore.saveState(JSON.stringify(data)).finally(() => process.exit(0)); return; }
    process.exit(0);
  });
}
process.on('exit', flush);

module.exports = { guild, save, flush, all, transaction, replaceGuild, DIR, FILE };
