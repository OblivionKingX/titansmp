// Rewrite the ?v= stamp on every script and style link, so a new deploy
// loads fresh files on phones that still hold an old copy.
//
// Usage: node scripts/version-assets.mjs <version>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const version = (process.argv[2] || Date.now().toString(36)).replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
const dir = 'frontend';
let changed = 0;

for (const file of readdirSync(dir)) {
  if (!/\.(js|html)$/.test(file)) continue;
  const path = `${dir}/${file}`;
  const before = readFileSync(path, 'utf8');
  const after = before.replace(/(\?v=)[A-Za-z0-9]+/g, `$1${version}`);
  if (after !== before) {
    writeFileSync(path, after);
    changed += 1;
  }
}

console.log(`Asset version ${version}: ${changed} files updated.`);
