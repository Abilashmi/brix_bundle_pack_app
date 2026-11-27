// Test helper. Several tests emulate the old php_backend/db_proxy.php by replacing
// globalThis.fetch. The app now talks to MySQL directly (app/services/db.server.js),
// so this bridge swaps in a database whose execute() calls that same fake endpoint
// and converts its wire format back into the mysql2 shape:
//   reads -> [rows]      writes -> [{ insertId, affectedRows }]
// Import it AFTER the test has installed its fake fetch.
import { setDbForTests } from '../../app/services/db.server.js';

const READ = /^\s*(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i;

export function useFakeProxyDb() {
  setDbForTests({
    async execute(sql, params = []) {
      const res = await globalThis.fetch('http://test.invalid/db_proxy.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, params }),
      });
      const json = JSON.parse(await res.text());
      if (!res.ok || !json.success) throw new Error(json.error || json.message || `DB proxy error (HTTP ${res.status})`);
      return READ.test(sql) ? [json.rows] : [{ insertId: json.insertId, affectedRows: json.affectedRows }];
    },
  });
}
