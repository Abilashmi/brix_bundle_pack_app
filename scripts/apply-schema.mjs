// Applies db/mysql/schema.sql to the database named in .env.
// Creates the database if it is missing. Only ever uses CREATE ... IF NOT EXISTS.
import fs from 'node:fs';
import mysql from 'mysql2/promise';

const env = process.env;
const database = env.MYSQL_DATABASE || 'brix_bundle_packs';
const conn = await mysql.createConnection({
  host: env.MYSQL_HOST || '127.0.0.1',
  port: Number(env.MYSQL_PORT || 3306),
  user: env.MYSQL_USER || 'root',
  password: env.MYSQL_PASSWORD || '',
  multipleStatements: true,
});
await conn.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
await conn.query(`USE \`${database}\``);
await conn.query(fs.readFileSync(new URL('../db/mysql/schema.sql', import.meta.url), 'utf8'));
const [tables] = await conn.query('SHOW TABLES');
console.log(`Applied schema to ${database}. Tables:`, tables.map((t) => Object.values(t)[0]).join(', '));
await conn.end();
