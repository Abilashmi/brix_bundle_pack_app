// REIMPLEMENTED for the new app (the BRIX original was not in the copied source).
// Contract taken from the call sites in webhooks.orders.paid / .cancelled:
//   upsertOrderFromPayload(db, shop, payload, { financialStatusOverride }) -> { dateStr, revenue }
// Writes store_orders + store_order_line_items (tables: db/mysql/schema.sql).
// Flags set elsewhere (is_billable, is_fbt_order, is_combo_order, revenue_counted)
// are never overwritten here.

function money(value) {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

// Shopify ISO timestamp -> MySQL DATETIME in UTC.
export function toMysqlDatetime(iso) {
  const d = iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  return safe.toISOString().slice(0, 19).replace('T', ' ');
}

function refundedAmount(payload) {
  let total = 0;
  for (const refund of Array.isArray(payload.refunds) ? payload.refunds : []) {
    for (const t of Array.isArray(refund.transactions) ? refund.transactions : []) {
      if (String(t.kind || '').toLowerCase() === 'refund') total += money(t.amount);
    }
  }
  return total;
}

export async function upsertOrderFromPayload(db, shop, payload, { financialStatusOverride } = {}) {
  const orderId = String(payload.id);
  const createdAt = toMysqlDatetime(payload.created_at);
  const dateStr = createdAt.slice(0, 10);
  const revenue = money(payload.current_total_price ?? payload.total_price);
  const financialStatus = String(financialStatusOverride || payload.financial_status || 'pending').slice(0, 32);

  await db.execute(
    `INSERT INTO store_orders
       (shop_domain, order_id, order_number, financial_status, fulfillment_status, currency,
        subtotal_price, total_discounts, total_tax, total_price, cancelled_at, refunded_amount,
        is_test, created_at_shopify)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       order_number = VALUES(order_number), financial_status = VALUES(financial_status),
       fulfillment_status = VALUES(fulfillment_status), currency = VALUES(currency),
       subtotal_price = VALUES(subtotal_price), total_discounts = VALUES(total_discounts),
       total_tax = VALUES(total_tax), total_price = VALUES(total_price),
       cancelled_at = VALUES(cancelled_at), refunded_amount = VALUES(refunded_amount),
       is_test = VALUES(is_test)`,
    [
      shop,
      orderId,
      payload.order_number != null ? String(payload.order_number).slice(0, 64) : null,
      financialStatus,
      payload.fulfillment_status ? String(payload.fulfillment_status).slice(0, 32) : null,
      String(payload.currency || 'USD').slice(0, 10),
      money(payload.current_subtotal_price ?? payload.subtotal_price),
      money(payload.current_total_discounts ?? payload.total_discounts),
      money(payload.current_total_tax ?? payload.total_tax),
      revenue,
      payload.cancelled_at ? toMysqlDatetime(payload.cancelled_at) : null,
      refundedAmount(payload),
      payload.test ? 1 : 0,
      createdAt,
    ]
  );

  for (const item of Array.isArray(payload.line_items) ? payload.line_items : []) {
    const quantity = Number(item.quantity) || 0;
    const price = money(item.price);
    const discount = money(item.total_discount);
    await db.execute(
      `INSERT INTO store_order_line_items
         (shop_domain, order_id, line_item_id, product_id, variant_id, product_title, sku,
          quantity, price, total_discount, line_revenue, created_at_shopify)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         quantity = VALUES(quantity), price = VALUES(price), total_discount = VALUES(total_discount),
         line_revenue = VALUES(line_revenue), product_title = VALUES(product_title)`,
      [
        shop,
        orderId,
        String(item.id),
        item.product_id != null ? String(item.product_id) : null,
        item.variant_id != null ? String(item.variant_id) : null,
        String(item.title || item.name || '').slice(0, 500),
        item.sku ? String(item.sku).slice(0, 255) : null,
        quantity,
        price,
        discount,
        Math.max(0, price * quantity - discount),
        createdAt,
      ]
    );
  }

  return { dateStr, revenue };
}
