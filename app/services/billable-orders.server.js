// REIMPLEMENTED for the new app (the BRIX original was not in the copied source).
// Marks an order as counting toward the plan's monthly order total, once.
// Test orders never count. No charge is created here (overage rates are 0 in plans.js).
import { applyOrderDelta } from './analytics-aggregator.server';

export async function countBillableOrder(db, shop, payload, dateStr) {
  if (payload.test) return false;
  const [result] = await db.execute(
    `UPDATE store_orders SET is_billable = 1
      WHERE shop_domain = ? AND order_id = ? AND is_billable = 0 AND is_test = 0`,
    [shop, String(payload.id)]
  );
  if (!result.affectedRows) return false;
  await applyOrderDelta(shop, dateStr, 0, 0, 1);
  return true;
}
