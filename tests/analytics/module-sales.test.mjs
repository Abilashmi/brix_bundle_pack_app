// Run with: npm test   (node:test, no network, no database)
import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateOrders, normalizeOrderNode, attrsToObject, dayRange, percent, share } from '../../app/utils/module-sales.shared.js';

const NOW = new Date('2025-11-20T12:00:00Z');
const order = (over = {}) => ({ id: 'o1', createdAt: '2025-11-20T08:00:00Z', total: 100, cancelled: false, financial: 'PAID', attrs: {}, lines: [], ...over });
const line = (over = {}) => ({ quantity: 1, total: 50, attrs: {}, ...over });

test('dayRange: today and the previous days, in order', () => {
  assert.deepEqual(dayRange(3, NOW), ['2025-11-18', '2025-11-19', '2025-11-20']);
});

test('attrsToObject / normalizeOrderNode read Shopify nodes', () => {
  assert.deepEqual(attrsToObject([{ key: 'a', value: '1' }, { key: 'b', value: null }]), { a: '1', b: '' });
  const o = normalizeOrderNode({
    id: 'gid://shopify/Order/1', createdAt: '2025-11-20T08:00:00Z', cancelledAt: null, displayFinancialStatus: 'PAID',
    currentTotalPriceSet: { shopMoney: { amount: '250.50' } }, customAttributes: [{ key: 'combo_source', value: 'ComboForge' }],
    lineItems: { nodes: [{ quantity: 2, discountedTotalSet: { shopMoney: { amount: '99.00' } }, customAttributes: [{ key: '_brix_pack_id', value: '7' }] }] },
  });
  assert.equal(o.total, 250.5);
  assert.equal(o.cancelled, false);
  assert.equal(o.lines[0].total, 99);
  assert.equal(o.lines[0].attrs._brix_pack_id, '7');
});

test('only paid, non-cancelled orders inside the window count', () => {
  const orders = [
    order({ id: 'a' }),
    order({ id: 'b', financial: 'PENDING' }),
    order({ id: 'c', cancelled: true }),
    order({ id: 'd', createdAt: '2025-09-01T00:00:00Z' }), // outside a 30-day window
    order({ id: 'e', financial: 'PARTIALLY_REFUNDED', total: 40 }),
  ];
  const r = aggregateOrders(orders, { days: 30, now: NOW });
  assert.equal(r.totals.orders, 2);
  assert.equal(r.totals.revenue, 140);
  assert.equal(r.daily.length, 30);
  assert.equal(r.daily.at(-1).orders, 2);
});

test('combo orders: order-level source tag or box line property, per template', () => {
  const orders = [
    order({ id: 'a', total: 120, attrs: { combo_source: 'ComboForge', combo_template_id: '5' } }),
    order({ id: 'b', total: 80, lines: [line({ attrs: { _brix_combo_id: '9' } })] }),
    order({ id: 'c', total: 60 }), // a plain order is not a combo order
  ];
  const r = aggregateOrders(orders, { days: 7, now: NOW });
  assert.equal(r.combo.orders, 2);
  assert.equal(r.combo.revenue, 200);
  assert.deepEqual(r.combo.byTemplate['5'], { orders: 1, revenue: 120 });
  assert.deepEqual(r.combo.byTemplate['9'], { orders: 1, revenue: 80 });
  assert.equal(r.totals.orders, 3);
});

test('packs: line-level revenue and units, one order counted once per pack', () => {
  const orders = [
    order({ id: 'a', total: 300, lines: [
      line({ quantity: 2, total: 90, attrs: { _brix_pack_id: '7' } }),
      line({ quantity: 1, total: 45, attrs: { _brix_pack_id: '7' } }), // same pack, second variant line
      line({ quantity: 1, total: 150 }), // not a pack line
    ] }),
    order({ id: 'b', total: 100, lines: [line({ quantity: 3, total: 100, attrs: { _brix_pack_id: '8' } })] }),
  ];
  const r = aggregateOrders(orders, { days: 7, now: NOW });
  assert.equal(r.packs.orders, 2);
  assert.equal(r.packs.units, 6);
  assert.equal(r.packs.revenue, 235);
  assert.deepEqual(r.packs.byPack['7'], { orders: 1, revenue: 135, units: 3 });
  assert.deepEqual(r.packs.byPack['8'], { orders: 1, revenue: 100, units: 3 });
});

test('an order with both a combo and a pack is counted in both, once each', () => {
  const r = aggregateOrders([order({ total: 200, attrs: { combo_source: 'ComboForge', combo_template_id: '1' }, lines: [line({ total: 60, attrs: { _brix_pack_id: '3' } })] })], { days: 7, now: NOW });
  assert.equal(r.combo.orders, 1);
  assert.equal(r.packs.orders, 1);
  assert.equal(r.totals.orders, 1);
});

test('no orders gives zeros and a full day series, never invented numbers', () => {
  const r = aggregateOrders([], { days: 7, now: NOW });
  assert.deepEqual(r.totals, { orders: 0, revenue: 0 });
  assert.equal(r.combo.orders, 0);
  assert.equal(r.packs.units, 0);
  assert.equal(r.daily.length, 7);
  assert.ok(r.daily.every((d) => d.revenue === 0));
});

test('percent and share: null (not 0%) when there is nothing to divide by', () => {
  assert.equal(percent(1, 0), null);
  assert.equal(percent(1, 4), 25);
  assert.equal(share(1, 3), 33.3);
  assert.equal(share(0, 0), null);
});

test('FBT: lines the widget marked, revenue after discounts, per product, not confused with packs or combos', () => {
  const orders = [
    order({ id: 'a', total: 300, lines: [
      line({ quantity: 1, total: 90, title: 'Tee', attrs: { _brix_source: 'fbt' } }),
      line({ quantity: 2, total: 60, title: 'Socks', attrs: { _brix_source: 'fbt' } }),
      line({ quantity: 1, total: 150, title: 'Jacket' }), // bought normally
    ] }),
    order({ id: 'b', total: 50, lines: [line({ quantity: 1, total: 50, title: 'Tee', attrs: { _brix_fbt: 'fbt' } })] }),
    order({ id: 'c', total: 80, lines: [line({ total: 80, title: 'Mug', attrs: { _brix_source: 'something-else' } })] }),
    order({ id: 'd', total: 40, financial: 'PENDING', lines: [line({ total: 40, title: 'Tee', attrs: { _brix_source: 'fbt' } })] }),
  ];
  const r = aggregateOrders(orders, { days: 7, now: NOW });
  assert.equal(r.fbt.orders, 2);
  assert.equal(r.fbt.units, 4);
  assert.equal(r.fbt.revenue, 200);
  assert.deepEqual(r.fbt.byProduct.Tee, { orders: 2, revenue: 140, units: 2 });
  assert.deepEqual(r.fbt.byProduct.Socks, { orders: 1, revenue: 60, units: 2 });
  assert.equal(r.fbt.byProduct.Mug, undefined);
  assert.equal(r.packs.orders, 0);
  assert.equal(r.combo.orders, 0);
  assert.equal(r.daily.at(-1).fbtOrders, 2);
  assert.equal(r.daily.at(-1).fbtRevenue, 200);
});

test('FBT: no marked lines gives zeros', () => {
  const r = aggregateOrders([order({ lines: [line()] })], { days: 7, now: NOW });
  assert.deepEqual(r.fbt, { orders: 0, revenue: 0, units: 0, byProduct: {} });
});

// ── loadModuleSales: why sales could not be loaded ──
const { loadModuleSales } = await import('../../app/services/module-sales.server.js');
const DENIED = 'This app is not approved to access the Order object. See https://shopify.dev/docs/apps/launch/protected-customer-data for more details.';
// What the Admin client throws for GraphQL errors (@shopify/shopify-api GraphqlQueryError).
const graphqlQueryError = (message) => Object.assign(new Error(message), { body: { errors: { graphQLErrors: [{ message }] } } });

test('sales: order data not granted (thrown by the Admin client) is access_denied, not a generic error', async () => {
  const admin = { graphql: async () => { throw graphqlQueryError(DENIED); } };
  const r = await loadModuleSales(admin, 'denied-thrown.myshopify.com', 30, { fresh: true });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'access_denied');
  assert.equal(r.message, DENIED);
});

test('sales: the same refusal returned in the response is access_denied too', async () => {
  const admin = { graphql: async () => ({ json: async () => ({ errors: [{ message: DENIED }] }) }) };
  const r = await loadModuleSales(admin, 'denied-json.myshopify.com', 30, { fresh: true });
  assert.equal(r.reason, 'access_denied');
});

test('sales: any other failure stays a plain error', async () => {
  const admin = { graphql: async () => { throw new Error('Http request error, no response available: socket hang up'); } };
  const r = await loadModuleSales(admin, 'down.myshopify.com', 30, { fresh: true });
  assert.equal(r.reason, 'error');
  assert.match(r.message, /socket hang up/);
});
