// Pure order aggregation for the Home and Analytics pages. No I/O.
//
// Input is a list of normalized orders (see normalizeOrderNode):
//   { id, createdAt, total, cancelled, financial, attrs: {key: value},
//     lines: [{ quantity, total, attrs: {key: value} }] }
//
// How BRIX marks what it sold:
//   - a Pack puts line property `_brix_pack_id` on every line it adds
//   - a weight/box combo puts `_brix_combo_id` on its lines
//   - a classic combo sets order attributes `combo_source` and `combo_template_id`
//   - the FBT widget puts the hidden line property `_brix_source = fbt` on every line it adds
//
// Only paid orders count (PAID, PARTIALLY_PAID, PARTIALLY_REFUNDED); cancelled orders never do.

export const COUNTED_FINANCIAL = new Set(['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED']);
export const PACK_LINE_KEY = '_brix_pack_id';
export const COMBO_LINE_KEY = '_brix_combo_id';
export const FBT_LINE_KEY = '_brix_source';
export const FBT_LINE_VALUE = 'fbt';

const num = (value) => {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (value) => Math.round(value * 100) / 100;

export function attrsToObject(list) {
  const out = {};
  for (const item of Array.isArray(list) ? list : []) if (item && item.key != null) out[String(item.key)] = item.value == null ? '' : String(item.value);
  return out;
}

// One Admin API order node -> the shape aggregateOrders reads.
export function normalizeOrderNode(node) {
  return {
    id: String(node?.id ?? ''),
    createdAt: node?.createdAt || '',
    total: num(node?.currentTotalPriceSet?.shopMoney?.amount),
    cancelled: Boolean(node?.cancelledAt),
    financial: String(node?.displayFinancialStatus || ''),
    attrs: attrsToObject(node?.customAttributes),
    lines: (node?.lineItems?.nodes || []).map((line) => ({
      title: String(line?.title || ''),
      quantity: Number(line?.quantity) || 0,
      total: num(line?.discountedTotalSet?.shopMoney?.amount),
      attrs: attrsToObject(line?.customAttributes),
    })),
  };
}

export function isCountable(order) {
  return !order.cancelled && COUNTED_FINANCIAL.has(order.financial);
}

const dayKey = (iso) => String(iso || '').slice(0, 10);

// Every date (YYYY-MM-DD, UTC) from `days - 1` days ago through today.
export function dayRange(days, now = new Date()) {
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) out.push(new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10));
  return out;
}

const emptyDay = (date) => ({ date, orders: 0, revenue: 0, comboOrders: 0, comboRevenue: 0, packOrders: 0, packRevenue: 0, fbtOrders: 0, fbtRevenue: 0 });

const isFbtLine = (line) => line.attrs[FBT_LINE_KEY] === FBT_LINE_VALUE || line.attrs._brix_fbt === FBT_LINE_VALUE;

export function aggregateOrders(orders, { days = 30, now = new Date() } = {}) {
  const daily = new Map(dayRange(days, now).map((date) => [date, emptyDay(date)]));
  const totals = { orders: 0, revenue: 0 };
  const combo = { orders: 0, revenue: 0, byTemplate: {} };
  const packs = { orders: 0, revenue: 0, units: 0, byPack: {} };
  const fbt = { orders: 0, revenue: 0, units: 0, byProduct: {} };

  for (const order of orders) {
    if (!isCountable(order)) continue;
    const day = daily.get(dayKey(order.createdAt));
    if (!day) continue; // outside the window
    totals.orders += 1;
    totals.revenue += order.total;
    day.orders += 1;
    day.revenue += order.total;

    // Combo: an order-level source tag, or box lines.
    const comboLines = order.lines.filter((line) => line.attrs[COMBO_LINE_KEY]);
    const isCombo = Boolean(order.attrs.combo_source) || comboLines.length > 0;
    if (isCombo) {
      const templateId = String(order.attrs.combo_template_id || (comboLines[0] && comboLines[0].attrs[COMBO_LINE_KEY]) || 'unknown');
      combo.orders += 1;
      combo.revenue += order.total;
      day.comboOrders += 1;
      day.comboRevenue += order.total;
      const row = combo.byTemplate[templateId] || (combo.byTemplate[templateId] = { orders: 0, revenue: 0 });
      row.orders += 1;
      row.revenue += order.total;
    }

    // Packs: line-level, revenue is what the Pack lines actually sold for (after discounts).
    const packLines = order.lines.filter((line) => line.attrs[PACK_LINE_KEY]);
    if (packLines.length) {
      const seen = new Set();
      let revenue = 0;
      for (const line of packLines) {
        const id = String(line.attrs[PACK_LINE_KEY]);
        const row = packs.byPack[id] || (packs.byPack[id] = { orders: 0, revenue: 0, units: 0 });
        row.revenue += line.total;
        row.units += line.quantity;
        if (!seen.has(id)) { row.orders += 1; seen.add(id); }
        revenue += line.total;
        packs.units += line.quantity;
      }
      packs.orders += 1;
      packs.revenue += revenue;
      day.packOrders += 1;
      day.packRevenue += revenue;
    }

    // FBT: lines the FBT widget added; revenue is what those lines sold for (after discounts).
    const fbtLines = order.lines.filter(isFbtLine);
    if (fbtLines.length) {
      let revenue = 0;
      for (const line of fbtLines) {
        const name = line.title || 'Untitled product';
        const row = fbt.byProduct[name] || (fbt.byProduct[name] = { orders: 0, revenue: 0, units: 0 });
        row.orders += 1;
        row.revenue += line.total;
        row.units += line.quantity;
        revenue += line.total;
        fbt.units += line.quantity;
      }
      fbt.orders += 1;
      fbt.revenue += revenue;
      day.fbtOrders += 1;
      day.fbtRevenue += revenue;
    }
  }

  const rounded = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === 'number' ? round2(v) : v]));
  return {
    totals: rounded(totals),
    combo: { ...rounded({ orders: combo.orders, revenue: combo.revenue }), byTemplate: Object.fromEntries(Object.entries(combo.byTemplate).map(([k, v]) => [k, rounded(v)])) },
    packs: { ...rounded({ orders: packs.orders, revenue: packs.revenue, units: packs.units }), byPack: Object.fromEntries(Object.entries(packs.byPack).map(([k, v]) => [k, rounded(v)])) },
    fbt: { ...rounded({ orders: fbt.orders, revenue: fbt.revenue, units: fbt.units }), byProduct: Object.fromEntries(Object.entries(fbt.byProduct).map(([k, v]) => [k, rounded(v)])) },
    daily: [...daily.values()].map(rounded),
  };
}

// Share of combo/pack orders in all counted orders, or null when there are none.
export function share(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

// a ÷ b as a percentage with one decimal, or null when b is 0 (never a made-up 0%).
export function percent(a, b) {
  return b > 0 ? Math.round((a / b) * 1000) / 10 : null;
}
