// REIMPLEMENTED for the new app (the BRIX original was not in the copied source).
// Maintains analytics_daily_rollup (db/mysql/schema.sql).
//   applyOrderDelta(shop, dateStr, revenue, orders, billable, fbt, combo)
//     adds (or, with negatives, reverses) one order's contribution to a day.
//   reconcileShop / reconcileAllShops recompute the rollup from store_orders so
//     missed or duplicated webhooks self-heal.
import { getDb } from './db.server';

export async function applyOrderDelta(shop, dateStr, revenue = 0, orders = 0, billable = 0, fbt = 0, combo = 0) {
  await getDb().execute(
    `INSERT INTO analytics_daily_rollup
       (shop_domain, date, revenue, order_count, billable_order_count, fbt_order_count, combo_order_count)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       revenue = revenue + VALUES(revenue),
       order_count = order_count + VALUES(order_count),
       billable_order_count = billable_order_count + VALUES(billable_order_count),
       fbt_order_count = fbt_order_count + VALUES(fbt_order_count),
       combo_order_count = combo_order_count + VALUES(combo_order_count)`,
    [shop, dateStr, revenue, orders, billable, fbt, combo]
  );
}

// Recomputes revenue / order counts for the last `days` days from store_orders.
// Counts paid, non-test, non-cancelled orders (the ones applyOrderDelta counted).
export async function reconcileShop(shop, { days = 3 } = {}) {
  const db = getDb();
  const [rows] = await db.execute(
    `SELECT DATE(created_at_shopify) AS d,
            COALESCE(SUM(total_price), 0) AS revenue,
            COUNT(*) AS orders,
            COALESCE(SUM(is_billable), 0) AS billable,
            COALESCE(SUM(is_fbt_order), 0) AS fbt,
            COALESCE(SUM(is_combo_order), 0) AS combo
       FROM store_orders
      WHERE shop_domain = ? AND revenue_counted = 1 AND cancelled_at IS NULL AND is_test = 0
        AND created_at_shopify >= (UTC_TIMESTAMP() - INTERVAL ? DAY)
      GROUP BY DATE(created_at_shopify)`,
    [shop, Number(days)]
  );
  for (const r of rows) {
    await db.execute(
      `INSERT INTO analytics_daily_rollup
         (shop_domain, date, revenue, order_count, billable_order_count, fbt_order_count, combo_order_count)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE revenue = VALUES(revenue), order_count = VALUES(order_count),
         billable_order_count = VALUES(billable_order_count), fbt_order_count = VALUES(fbt_order_count),
         combo_order_count = VALUES(combo_order_count)`,
      [shop, r.d, r.revenue, r.orders, r.billable, r.fbt, r.combo]
    );
  }
}

export async function reconcileAllShops({ days = 3 } = {}) {
  const [shops] = await getDb().execute(
    `SELECT DISTINCT shop_domain FROM store_orders WHERE created_at_shopify >= (UTC_TIMESTAMP() - INTERVAL ? DAY)`,
    [Number(days)]
  );
  for (const row of shops) {
    try {
      await reconcileShop(row.shop_domain, { days });
    } catch (error) {
      console.error('[analytics-aggregator] reconcile failed for', row.shop_domain, error.message);
    }
  }
}
