// Direct MySQL access (local XAMPP / configured MySQL) via a mysql2 pool.
//
// Replaces the BRIX Convert HTTPS proxy (php_backend/db_proxy.php). The shape
// intentionally matches what every call site already expects:
//   reads  -> [rows]
//   writes -> [{ insertId, affectedRows }]
// `?` placeholders are interpolated client-side (query, not execute) so that
// DDL, SHOW COLUMNS and `LIMIT ?` behave like the old PDO-backed proxy.
import mysql from 'mysql2/promise';

let pool = null;

function createPool() {
  return mysql.createPool({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'brix_bundle_packs',
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: true,
    connectionLimit: Number(process.env.MYSQL_POOL_SIZE || 10),
    connectTimeout: 10_000,
  });
}

async function execute(sql, params = []) {
  if (!pool) pool = createPool();
  const safe = params.map((value) => (value === undefined ? null : value));
  const [result] = await pool.query(sql, safe);
  if (Array.isArray(result)) return [result];
  return [{ insertId: result.insertId, affectedRows: result.affectedRows }];
}

let db = null;

export function getDb() {
  if (!db) db = { execute };
  return db;
}

// Test seam only: lets unit tests swap in an in-memory database so they never
// touch a real MySQL server. Application code must not call this.
export function setDbForTests(replacement) {
  db = replacement;
}
