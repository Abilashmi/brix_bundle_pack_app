// Broken-import check: resolves every relative import/export-from/dynamic import in app/ and
// extensions/ and reports files that do not exist. No network, no side effects.
import fs from 'node:fs';
import path from 'node:path';

const roots = ['app', 'extensions'];
const exts = ['', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css', '/index.js', '/index.jsx'];
const re = /(?:import|export)\s+(?:[^'"()]*?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(js|jsx|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

let missing = 0;
let checked = 0;
for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  for (const file of walk(root)) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(re)) {
      const spec = (m[1] || m[2]).split('?')[0];
      const base = path.resolve(path.dirname(file), spec);
      checked += 1;
      if (!exts.some((x) => fs.existsSync(base + x) && fs.statSync(base + x).isFile())) {
        missing += 1;
        console.log(`MISSING  ${file}  ->  ${spec}`);
      }
    }
  }
}
console.log(`Checked ${checked} relative imports, ${missing} unresolved.`);
process.exit(missing ? 1 : 0);
