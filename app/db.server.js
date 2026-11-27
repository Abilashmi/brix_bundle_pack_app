// Prisma-style raw-query facade ($queryRawUnsafe / $executeRawUnsafe) over the
// shared MySQL pool, for the routes that used Prisma's MySQL raw API.
// Shopify session storage does NOT use this file (see session-db.server.js).
import { getDb } from './services/db.server';

const prisma = {
  async $queryRawUnsafe(sql, ...params) {
    const [rows] = await getDb().execute(sql, params);
    return rows;
  },
  async $executeRawUnsafe(sql, ...params) {
    const [result] = await getDb().execute(sql, params);
    return result.affectedRows;
  },
};

export default prisma;
