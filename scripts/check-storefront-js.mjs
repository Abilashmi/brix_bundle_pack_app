// Syntax-checks the storefront scripts that ship as strings or plain files, which a
// normal build does not parse:
//   - the combo-page script, extracted exactly as app/routes/combo-page[.]js.jsx serves it
//   - extensions/brix-storefront/assets/*.js
// Usage: node scripts/check-storefront-js.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { loadComboPageScript } from '../tests/combo-weight/storefront-script.mjs';

let bad = 0;
function check(name, code) {
  try {
    new vm.Script(code, { filename: name });
    console.log(`  ok    ${name}`);
  } catch (e) {
    bad += 1;
    console.log(`  FAIL  ${name}: ${e.message}`);
  }
}

check('combo-page.js (served script)', loadComboPageScript());
const assets = 'extensions/brix-storefront/assets';
if (fs.existsSync(assets)) {
  for (const f of fs.readdirSync(assets)) {
    if (f.endsWith('.js')) check(`${assets}/${f}`, fs.readFileSync(path.join(assets, f), 'utf8'));
  }
}
console.log(bad ? `${bad} script(s) failed to parse` : 'All storefront scripts parse.');
process.exit(bad ? 1 : 0);
