const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'data' ? [] : walk(p);
    return e.name.endsWith('.js') ? [p] : [];
  });
}
const files = walk(path.join(__dirname, '..'));
for (const f of files) execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
console.log(`✅ syntax OK (${files.length} files)`);
