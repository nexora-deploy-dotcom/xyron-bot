const crypto = require('crypto');
// تشفير AES-256-GCM لتوكنات البرودكاست الإضافية. المفتاح من البيئة فقط.
function key() {
  const raw = process.env.BROADCAST_ENCRYPTION_KEY || process.env.ENCRYPTION_KEY || '';
  if (!raw) return null;
  try {
    const b = Buffer.from(raw, 'base64');
    if (b.length === 32) return b;
  } catch { /* passphrase below */ }
  return crypto.createHash('sha256').update(raw).digest();
}
const hasKey = () => !!key();
function encrypt(plain) {
  const k = key();
  if (!k) throw new Error('BROADCAST_ENCRYPTION_KEY غير مضبوط في البيئة');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}
function decrypt(payload) {
  const k = key();
  if (!k) throw new Error('BROADCAST_ENCRYPTION_KEY غير مضبوط في البيئة');
  const [v, iv, tag, enc] = String(payload).split(':');
  if (v !== 'v1') throw new Error('صيغة توكن مشفر غير مدعومة');
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}
const isEncrypted = (v) => typeof v === 'string' && v.startsWith('v1:');
module.exports = { encrypt, decrypt, hasKey, isEncrypted };
