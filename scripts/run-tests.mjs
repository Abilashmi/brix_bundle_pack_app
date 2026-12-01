// Runs every tests/**/*.test.mjs (unit/integration, no browser, no network, no database)
// with the module-resolution hook the BRIX tests need. Browser checks (*-browser-check.mjs)
// and tests/not-applicable are excluded. Usage: node scripts/run-tests.mjs [suite...]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const suites = process.argv.slice(2);
const wanted = suites.length ? suites : ['plans', 'packs', 'combo-weight', 'combo-ai', 'analytics', 'fbt-offer', 'pairing', 'ai-handoff', 'cart-drawer'];
const files = [];
for (const suite of wanted) {
  const dir = path.join('tests', suite);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.test.mjs')) files.push(path.join(dir, f));
}
const result = spawnSync(process.execPath, ['--import', './tests/packs/register.mjs', '--test', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);
