/* eslint-env node */
// Run with: node --import ./tests/packs/register.mjs --test tests/plans/*.test.mjs
// Subscription-based feature gating: the approved plan matrix (config/plans.js),
// the billing decisions (utils/subscription.shared.js, plan-permissions.server.js)
// and AI credits (ai-credits.server.js) against an in-memory MySQL stand-in —
// no database, store, Shopify or model is touched.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setDbForTests } from '../../app/services/db.server.js';
import {
  PLANS, PLAN_KEYS, PLAN_FEATURES, hasFeatureAccess, getRequiredPlan, getPlanUpgradeDetails,
  checkFeaturePermission, planUpgradeRequiredBody, getFeatureState, canPublishFeature, resolvePlanKey,
  getAiCreditAllowance, orderCapBehavior, planPrice, isPlanUpgradeRequired,
} from '../../app/config/plans.js';
import {
  planFromSubscription, subscriptionEventAction, creditCycleWindow, describeSubscription, toSqlDateTime,
} from '../../app/utils/subscription.shared.js';

// ── In-memory MySQL stand-in for the statements the plan and credit services run ──
const DAY = 24 * 60 * 60 * 1000;
const mem = { shops: new Map(), cycles: new Map(), ledger: new Map(), nextId: 1 };
const norm = (sql) => sql.replace(/\s+/g, ' ').trim();
const cycleKey = (shop, start) => `${shop}|${start}`;
const ledgerKey = (shop, key) => `${shop}|${key}`;
const SHOP_COLUMNS = ['plan_key', 'pending_plan_key', 'plan_synced_at', 'billing_interval', 'pending_billing_interval', 'subscription_id',
  'subscription_status', 'subscription_updated_at', 'trial_ends_on', 'current_period_end', 'credit_cycle_anchor'];
const shopRow = (shop) => {
  if (!mem.shops.has(shop)) mem.shops.set(shop, { shop_domain: shop, plan_key: 'free', plan_name: 'free', billing_interval: 'monthly' });
  return mem.shops.get(shop);
};
const nowSql = () => toSqlDateTime(new Date());

const fakeDb = {
  async execute(sql, params = []) {
    const q = norm(sql);
    const write = (affectedRows) => [{ insertId: 0, affectedRows }];
    if (q.startsWith('SHOW COLUMNS FROM shops')) return [SHOP_COLUMNS.map((Field) => ({ Field }))];
    if (/^(CREATE TABLE|ALTER TABLE)/.test(q)) return write(0);

    // shops
    if (q.startsWith('SELECT plan_key, plan_name, billing_interval')) {
      const row = mem.shops.get(params[0]);
      return [row ? [{ ...row }] : []];
    }
    if (q.startsWith('INSERT INTO shops') && q.includes("subscription_status = 'active'")) {
      const [shop, planKey, name, subId, interval, trialEnds, periodEnd, anchor] = params;
      const row = shopRow(shop);
      if (!(row.subscription_id === subId && row.credit_cycle_anchor)) row.credit_cycle_anchor = anchor;
      Object.assign(row, { plan_key: planKey, plan_name: name, subscription_id: subId, subscription_status: 'active', billing_interval: interval,
        trial_ends_on: trialEnds, current_period_end: periodEnd, pending_plan_key: null, pending_billing_interval: null, plan_synced_at: nowSql() });
      return write(1);
    }
    if (q.startsWith('INSERT INTO shops') && q.includes("plan_key = 'free', plan_name = 'free'")) {
      const [shop, status] = params;
      Object.assign(shopRow(shop), { plan_key: 'free', plan_name: 'free', subscription_id: null, subscription_status: status, billing_interval: 'monthly',
        trial_ends_on: null, current_period_end: null, pending_plan_key: null, pending_billing_interval: null, plan_synced_at: nowSql() });
      return write(1);
    }
    if (q.startsWith('INSERT INTO shops') && q.includes('pending_plan_key = VALUES(pending_plan_key)')) {
      const [shop, planKey, interval] = params;
      Object.assign(shopRow(shop), { pending_plan_key: planKey, pending_billing_interval: interval });
      return write(1);
    }
    if (q.startsWith('UPDATE shops SET plan_synced_at = NOW()')) { shopRow(params[0]).plan_synced_at = nowSql(); return write(1); }
    if (q.startsWith('UPDATE shops SET pending_plan_key = NULL')) { Object.assign(shopRow(params[0]), { pending_plan_key: null, pending_billing_interval: null }); return write(1); }
    if (q.startsWith('UPDATE shops SET credit_cycle_anchor = ?')) {
      const row = shopRow(params[1]);
      if (row.credit_cycle_anchor) return write(0);
      row.credit_cycle_anchor = params[0];
      return write(1);
    }
    if (q.startsWith('SELECT credit_cycle_anchor FROM shops')) return [[{ credit_cycle_anchor: mem.shops.get(params[0])?.credit_cycle_anchor || null }]];

    // ai_credit_cycles
    if (q.startsWith('INSERT IGNORE INTO ai_credit_cycles')) {
      const [shop, start, end, planKey, allocated] = params;
      const key = cycleKey(shop, start);
      if (mem.cycles.has(key)) return write(0);
      mem.cycles.set(key, { shop, start, end, plan_key: planKey, credits_allocated: allocated, credits_used: 0 });
      return write(1);
    }
    if (q.startsWith('UPDATE ai_credit_cycles SET plan_key = ?')) {
      const [planKey, allocated, shop, start, notPlan] = params;
      const row = mem.cycles.get(cycleKey(shop, start));
      if (!row || row.plan_key === notPlan) return write(0);
      Object.assign(row, { plan_key: planKey, credits_allocated: allocated });
      return write(1);
    }
    if (q.startsWith('SELECT credits_allocated, credits_used FROM ai_credit_cycles')) {
      const row = mem.cycles.get(cycleKey(params[0], params[1]));
      return [row ? [{ credits_allocated: row.credits_allocated, credits_used: row.credits_used }] : []];
    }
    if (q.startsWith('UPDATE ai_credit_cycles SET credits_used = credits_used + 1')) {
      const row = mem.cycles.get(cycleKey(params[0], params[1]));
      if (!row || !(row.credits_used < row.credits_allocated)) return write(0);
      row.credits_used += 1;
      return write(1);
    }
    if (q.startsWith('UPDATE ai_credit_cycles SET credits_used = credits_used - 1')) {
      const row = mem.cycles.get(cycleKey(params[0], params[1]));
      if (!row || !(row.credits_used > 0)) return write(0);
      row.credits_used -= 1;
      return write(1);
    }

    // ai_credit_ledger
    if (q.startsWith('SELECT request_key, cycle_start FROM ai_credit_ledger')) {
      const cutoff = Date.now() - 15 * 60 * 1000;
      return [[...mem.ledger.values()].filter((r) => r.shop === params[0] && r.status === 'reserved' && r.updatedAt < cutoff)
        .map((r) => ({ request_key: r.key, cycle_start: r.cycle_start }))];
    }
    if (q.startsWith('INSERT IGNORE INTO ai_credit_ledger')) {
      const [shop, key, start, feature, detail] = params;
      if (mem.ledger.has(ledgerKey(shop, key))) return write(0);
      mem.ledger.set(ledgerKey(shop, key), { id: mem.nextId++, shop, key, cycle_start: start, feature, credits: 1, status: 'reserved', detail, created_at: nowSql(), updatedAt: Date.now() });
      return write(1);
    }
    if (q.startsWith('SELECT status FROM ai_credit_ledger')) {
      const row = mem.ledger.get(ledgerKey(params[0], params[1]));
      return [row ? [{ status: row.status }] : []];
    }
    const ledgerUpdate = (shop, key, from, change) => {
      const row = mem.ledger.get(ledgerKey(shop, key));
      if (!row || row.status !== from) return write(0);
      Object.assign(row, change, { updatedAt: Date.now() });
      return write(1);
    };
    if (q.startsWith("UPDATE ai_credit_ledger SET status = 'reserved'")) return ledgerUpdate(params[2], params[3], 'released', { status: 'reserved', cycle_start: params[0], detail: params[1] });
    if (q.startsWith("UPDATE ai_credit_ledger SET status = 'released', detail = 'exhausted'")) return ledgerUpdate(params[0], params[1], 'reserved', { status: 'released', detail: 'exhausted' });
    if (q.startsWith("UPDATE ai_credit_ledger SET status = 'committed'")) return ledgerUpdate(params[1], params[2], 'reserved', { status: 'committed' });
    if (q.startsWith("UPDATE ai_credit_ledger SET status = 'released', detail = ?")) return ledgerUpdate(params[1], params[2], 'reserved', { status: 'released', detail: params[0] });
    if (q.startsWith('SELECT feature, status, credits, detail, created_at FROM ai_credit_ledger')) {
      const rows = [...mem.ledger.values()].filter((r) => r.shop === params[0] && ['committed', 'released'].includes(r.status))
        .sort((a, b) => b.id - a.id).slice(0, params[1]);
      return [rows.map((r) => ({ feature: r.feature, status: r.status, credits: r.credits, detail: r.detail, created_at: r.created_at }))];
    }
    throw new Error(`fake db: unhandled SQL: ${q.slice(0, 120)}`);
  },
};
setDbForTests(fakeDb);

const perms = await import('../../app/services/plan-permissions.server.js');
const credits = await import('../../app/services/ai-credits.server.js');
const { showWatermarkFor } = await import('../../app/services/cart-drawer-record.server.js');

let shopCounter = 0;
const newShop = (planKey = 'free', extra = {}) => {
  shopCounter += 1;
  const shop = `gate-${shopCounter}.myshopify.com`;
  mem.shops.set(shop, { shop_domain: shop, plan_key: planKey, plan_name: planKey, billing_interval: 'monthly', subscription_id: planKey === 'free' ? null : `gid://shopify/AppSubscription/${shopCounter}`, plan_synced_at: nowSql(), ...extra });
  return shop;
};

beforeEach(() => { mem.cycles.clear(); mem.ledger.clear(); });

// ── 1. The approved plan matrix ──────────────────────────────────────────────

test('FREE: Cart Upsell, Coupons, Progress Bar; Packs, Bundles, FBT and BRIX AI blocked; watermark shown', () => {
  for (const f of ['cart_upsell', 'coupons', 'progress_bar']) assert.equal(hasFeatureAccess('free', f), true, f);
  for (const f of ['product_packs', 'product_bundles', 'frequently_bought_together', 'brix_ai', 'ai_update_credits', 'remove_watermark']) {
    assert.equal(hasFeatureAccess('free', f), false, f);
  }
  assert.equal(showWatermarkFor('free'), true);
});

test('LITE: Free features, Packs and Bundles work; FBT and BRIX AI blocked; watermark removed', () => {
  for (const f of ['cart_upsell', 'coupons', 'progress_bar', 'product_packs', 'product_bundles', 'remove_watermark']) assert.equal(hasFeatureAccess('lite', f), true, f);
  for (const f of ['frequently_bought_together', 'brix_ai', 'ai_update_credits']) assert.equal(hasFeatureAccess('lite', f), false, f);
  assert.equal(showWatermarkFor('lite'), false);
});

test('STARTER: every feature, 30 AI credits, watermark removed', () => {
  for (const f of Object.values(PLAN_FEATURES).flat()) assert.equal(hasFeatureAccess('starter', f), true, f);
  assert.equal(getAiCreditAllowance('starter'), 30);
  assert.equal(getAiCreditAllowance('lite'), 0);
  assert.equal(getAiCreditAllowance('free'), 0);
  assert.equal(showWatermarkFor('starter'), false);
});

test('approved prices, plans and unlimited orders; nothing else is sold', () => {
  assert.deepEqual(PLAN_KEYS, ['free', 'lite', 'starter']);
  assert.deepEqual([planPrice('lite', 'monthly'), planPrice('lite', 'annual')], [9, 90]);
  assert.deepEqual([planPrice('starter', 'monthly'), planPrice('starter', 'annual')], [29, 290]);
  assert.deepEqual([planPrice('free', 'monthly'), planPrice('free', 'annual')], [0, 0]);
  for (const key of PLAN_KEYS) {
    assert.equal(PLANS[key].orderCap, null, key);
    assert.equal(orderCapBehavior(key, 'monthly'), 'none', key);
  }
  assert.deepEqual(PLAN_FEATURES.starter, ['cart_upsell', 'coupons', 'progress_bar', 'product_packs', 'product_bundles', 'remove_watermark', 'frequently_bought_together', 'brix_ai', 'ai_update_credits']);
});

test('existing feature keys map onto the entitlements; features not sold by plan stay on every plan', () => {
  assert.equal(canPublishFeature('free', 'packs'), false);
  assert.equal(canPublishFeature('lite', 'packs'), true);
  assert.equal(canPublishFeature('lite', 'build_a_combo'), true);
  assert.equal(canPublishFeature('lite', 'fbt'), false);
  assert.equal(canPublishFeature('starter', 'fbt'), true);
  assert.equal(canPublishFeature('free', 'ai_cart_upsell'), true, 'the cart upsell section is Cart Upsell (free)');
  for (const f of ['cart_drawer', 'custom_css', 'confetti', 'open_countdown', 'mobile_swipe_checkout', 'announcement_bar', 'full_analytics']) {
    assert.equal(getFeatureState('free', f), 'enabled', `${f}: no new restrictions`);
  }
  assert.equal(getFeatureState('starter', 'not_a_feature'), 'locked', 'unknown keys fail closed');
});

test('legacy Growth/Pro/Scale/Enterprise subscribers keep Starter features', () => {
  for (const key of ['growth', 'pro', 'scale', 'enterprise']) {
    assert.equal(resolvePlanKey(key), 'starter', key);
    assert.equal(hasFeatureAccess(key, 'frequently_bought_together'), true, key);
  }
  assert.equal(resolvePlanKey('made-up'), 'free');
});

// ── 2. Required plan, upgrade options and the 403 body ───────────────────────

test('required plan per feature', () => {
  assert.equal(getRequiredPlan('product_packs'), 'lite');
  assert.equal(getRequiredPlan('product_bundles'), 'lite');
  assert.equal(getRequiredPlan('remove_watermark'), 'lite');
  assert.equal(getRequiredPlan('frequently_bought_together'), 'starter');
  assert.equal(getRequiredPlan('brix_ai'), 'starter');
  assert.equal(getRequiredPlan('cart_upsell'), 'free');
});

test('upgrade modal: Packs for a Free merchant offers Lite and Starter, never Free', () => {
  const details = getPlanUpgradeDetails('product_packs', 'free');
  assert.equal(details.label, 'Product Packs');
  assert.match(details.description, /quantity-based offers/);
  assert.deepEqual(details.plans.map((p) => [p.key, p.price.monthly, p.price.annual]), [['lite', 9, 90], ['starter', 29, 290]]);
});

test('upgrade modal: FBT and BRIX AI offer Starter only; Lite merchants see only Starter', () => {
  assert.deepEqual(getPlanUpgradeDetails('frequently_bought_together', 'free').plans.map((p) => p.key), ['starter']);
  assert.deepEqual(getPlanUpgradeDetails('brix_ai', 'lite').plans.map((p) => p.key), ['starter']);
  assert.deepEqual(getPlanUpgradeDetails('remove_watermark', 'free').plans.map((p) => p.key), ['lite', 'starter']);
  assert.deepEqual(getPlanUpgradeDetails('product_packs', 'starter').plans, [], 'included: nothing to offer');
  assert.equal(getPlanUpgradeDetails('product_packs', 'starter').allowed, true);
});

test('structured 403 body for a locked feature', () => {
  assert.deepEqual(
    (({ success, code, feature, currentPlan, requiredPlan }) => ({ success, code, feature, currentPlan, requiredPlan }))(planUpgradeRequiredBody('fbt', 'lite')),
    { success: false, code: 'PLAN_UPGRADE_REQUIRED', feature: 'frequently_bought_together', currentPlan: 'lite', requiredPlan: 'starter' },
  );
  assert.equal(isPlanUpgradeRequired(planUpgradeRequiredBody('packs', 'free')), true);
  assert.deepEqual(checkFeaturePermission('free', 'packs'), { allowed: false, feature: 'product_packs', currentPlan: 'free', requiredPlan: 'lite' });
});

// ── 3. Server permission checks read the stored (verified) plan ─────────────

test('server: denyUnlessFeature answers a direct API call with the structured 403', async () => {
  const lite = newShop('lite');
  const denied = await perms.denyUnlessFeature(lite, 'frequently_bought_together');
  assert.equal(denied.status, 403);
  const body = await denied.json();
  assert.equal(body.code, 'PLAN_UPGRADE_REQUIRED');
  assert.equal(body.currentPlan, 'lite');
  assert.equal(body.requiredPlan, 'starter');
  assert.equal(await perms.denyUnlessFeature(lite, 'product_packs'), null, 'Lite has Packs');
  assert.equal(await perms.hasFeatureAccess(newShop('free'), 'product_bundles'), false);
  assert.equal(await perms.hasFeatureAccess('unknown-shop.myshopify.com', 'product_packs'), false, 'no row: Free');
});

test('server: a module page loader gets the locked state (never the editor) on a plan without it', async () => {
  const locked = await perms.lockedModuleState(newShop('free'), 'product_packs');
  assert.equal(locked.locked, true);
  assert.deepEqual(locked.upgrade.plans.map((p) => p.key), ['lite', 'starter']);
  assert.equal(await perms.lockedModuleState(newShop('starter'), 'frequently_bought_together'), null);
});

// ── 4. Billing: only Shopify-confirmed subscriptions change the plan ────────

test('a subscription names its plan: our names first, then price, then legacy names', () => {
  assert.equal(planFromSubscription({ name: 'BRIX Lite', amount: 9 }), 'lite');
  assert.equal(planFromSubscription({ name: 'BRIX Starter (Yearly)', amount: 290, interval: 'ANNUAL' }), 'starter');
  assert.equal(planFromSubscription({ name: 'Something', amount: 90, interval: 'ANNUAL' }), 'lite');
  assert.equal(planFromSubscription({ name: 'Cart Ninja Pro', amount: 29 }), 'starter');
  assert.equal(planFromSubscription({ name: 'BRIX Growth', amount: 59 }), 'growth');
  assert.equal(planFromSubscription({ name: 'free', amount: 0 }), 'free');
});

test('webhook decisions: clicking Upgrade (PENDING) never unlocks; only ACTIVE does', () => {
  assert.equal(subscriptionEventAction({ status: 'PENDING', eventSubscriptionId: 'b', recordSubscriptionId: null }), 'ignore');
  assert.equal(subscriptionEventAction({ status: 'ACCEPTED', eventSubscriptionId: 'b', recordSubscriptionId: 'a' }), 'ignore');
  assert.equal(subscriptionEventAction({ status: 'ACTIVE', eventSubscriptionId: 'b', recordSubscriptionId: 'a' }), 'activate');
  assert.equal(subscriptionEventAction({ status: 'CANCELLED', eventSubscriptionId: 'a', recordSubscriptionId: 'a' }), 'resync', 'the plan in force ended');
  assert.equal(subscriptionEventAction({ status: 'CANCELLED', eventSubscriptionId: 'old', recordSubscriptionId: 'new' }), 'ignore', 'a replaced plan ending changes nothing');
  assert.equal(subscriptionEventAction({ status: 'DECLINED', eventSubscriptionId: 'b', recordSubscriptionId: 'a' }), 'ignore', 'a declined upgrade keeps the current plan');
  assert.equal(subscriptionEventAction({ status: 'EXPIRED', eventSubscriptionId: 'a', recordSubscriptionId: 'a' }), 'resync');
});

function gqlSub(id, name, amount, interval = 'EVERY_30_DAYS', status = 'ACTIVE') {
  return {
    id, name, status, createdAt: '2026-11-01T10:00:00Z', currentPeriodEnd: '2026-12-01T10:00:00Z', trialDays: 7, test: true,
    lineItems: [{ plan: { pricingDetails: { __typename: 'AppRecurringPricing', price: { amount: String(amount) }, interval } } }],
  };
}

function fakeAdmin(subs) {
  return {
    async graphql(query, { variables } = {}) {
      const data = query.includes('BrixSubscription(')
        ? { node: subs.find((s) => s.id === variables.id) || null }
        : { currentAppInstallation: { activeSubscriptions: subs.filter((s) => ['ACTIVE', 'PENDING'].includes(s.status)) } };
      return { json: async () => ({ data }) };
    },
  };
}

test('webhook flow: Free → clicked Starter (PENDING) stays Free → approved (ACTIVE) becomes Starter', async () => {
  const shop = newShop('free');
  const subs = [gqlSub('gid://shopify/AppSubscription/900', 'BRIX Starter', 29, 'EVERY_30_DAYS', 'PENDING')];
  await perms.setPendingPlanKey(shop, 'starter', 'monthly');
  let r = await perms.applySubscriptionWebhook(shop, { admin_graphql_api_id: subs[0].id, name: 'BRIX Starter', status: 'PENDING' }, fakeAdmin(subs));
  assert.equal(r.planKey, 'free', 'clicking Upgrade unlocks nothing');
  assert.equal(await perms.hasFeatureAccess(shop, 'frequently_bought_together'), false);

  subs[0].status = 'ACTIVE';
  r = await perms.applySubscriptionWebhook(shop, { admin_graphql_api_id: subs[0].id, name: 'BRIX Starter', status: 'ACTIVE' }, fakeAdmin(subs));
  assert.deepEqual([r.previousPlanKey, r.planKey, r.changed], ['free', 'starter', true]);
  const merchant = await perms.getMerchantPlan(shop);
  assert.equal(merchant.subscriptionId, subs[0].id);
  assert.equal(merchant.pendingPlanKey, null);
  assert.equal(await perms.hasFeatureAccess(shop, 'frequently_bought_together'), true);
});

test('webhook flow: a declined upgrade keeps the paid plan the merchant already has', async () => {
  const shop = newShop('free');
  const lite = gqlSub('gid://shopify/AppSubscription/910', 'BRIX Lite', 9);
  await perms.applyActiveSubscription(shop, describeSubscription(lite));
  const starter = gqlSub('gid://shopify/AppSubscription/911', 'BRIX Starter', 29, 'EVERY_30_DAYS', 'DECLINED');
  const r = await perms.applySubscriptionWebhook(shop, { admin_graphql_api_id: starter.id, status: 'DECLINED' }, fakeAdmin([lite, starter]));
  assert.equal(r.action, 'ignore');
  assert.equal(r.planKey, 'lite');
});

test('webhook flow: plan switch events in either order end on the new plan', async () => {
  for (const order of ['active-first', 'cancel-first']) {
    const shop = newShop('free');
    const lite = gqlSub(`gid://shopify/AppSubscription/92${order.length}`, 'BRIX Lite', 9);
    const starter = gqlSub(`gid://shopify/AppSubscription/93${order.length}`, 'BRIX Starter', 29);
    await perms.applyActiveSubscription(shop, describeSubscription(lite));
    const liteCancelled = { ...lite, status: 'CANCELLED' };
    const admin = fakeAdmin([liteCancelled, starter]); // Shopify: Starter active, Lite replaced
    const events = [
      { admin_graphql_api_id: starter.id, name: 'BRIX Starter', status: 'ACTIVE' },
      { admin_graphql_api_id: lite.id, name: 'BRIX Lite', status: 'CANCELLED' },
    ];
    if (order === 'cancel-first') events.reverse();
    for (const event of events) await perms.applySubscriptionWebhook(shop, event, admin);
    assert.equal((await perms.getMerchantPlan(shop)).planKey, 'starter', order);
  }
});

test('webhook flow: cancelling or expiring the plan in force drops to Free', async () => {
  const shop = newShop('free');
  const starter = gqlSub('gid://shopify/AppSubscription/950', 'BRIX Starter (Yearly)', 290, 'ANNUAL');
  await perms.applyActiveSubscription(shop, describeSubscription(starter));
  assert.equal((await perms.getMerchantPlan(shop)).interval, 'annual');
  const r = await perms.applySubscriptionWebhook(shop, { admin_graphql_api_id: starter.id, status: 'EXPIRED' }, fakeAdmin([{ ...starter, status: 'EXPIRED' }]));
  assert.deepEqual([r.planKey, r.changed], ['free', true]);
  assert.equal(await perms.hasFeatureAccess(shop, 'product_packs'), false);
});

test('live sync: a stored paid plan with no ACTIVE subscription at Shopify becomes Free; an unreadable answer changes nothing', async () => {
  const shop = newShop('starter');
  await perms.syncPlanFromShopify(shop, { graphql: async () => ({ json: async () => ({ errors: [{ message: 'throttled' }] }) }) });
  perms.invalidateShopPlanCache(shop);
  assert.equal((await perms.getMerchantPlan(shop)).planKey, 'starter', 'Shopify unreadable: kept');
  await perms.syncPlanFromShopify(shop, fakeAdmin([]));
  assert.equal((await perms.getMerchantPlan(shop)).planKey, 'free');
});

test('managed pricing: plans named on Shopify\'s own plan page resolve by name and price', () => {
  assert.equal(planFromSubscription({ name: 'Lite', amount: 9 }), 'lite');
  assert.equal(planFromSubscription({ name: 'Starter', amount: 290, interval: 'ANNUAL' }), 'starter');
  assert.equal(planFromSubscription({ name: 'Starter plan', amount: 29 }), 'starter');
  assert.equal(planFromSubscription({ name: 'Free', amount: 0 }), 'free');
  assert.equal(planFromSubscription({ name: 'Anything', amount: 9, planHandle: 'lite' }), 'lite', 'Shopify\'s plan handle first');
});

test('a clicked plan (pending) is re-checked with Shopify on the next page load, at most once a minute', async () => {
  const changes = [];
  perms.setPlanChangeHookForTests((_admin, shop) => { changes.push(shop); });
  try {
    const lite = gqlSub('gid://shopify/AppSubscription/990', 'Lite', 9);
    const shop = newShop('free', { pending_plan_key: 'lite', plan_synced_at: toSqlDateTime(new Date(Date.now() - 2 * 60 * 1000)) });
    const merchant = await perms.getMerchantPlan(shop, fakeAdmin([lite]));
    assert.equal(merchant.planKey, 'lite', 'picked on Shopify\'s page, confirmed ACTIVE');
    assert.equal(merchant.pendingPlanKey, null);
    assert.deepEqual(changes, [shop], 'discounts follow the new plan');

    const recent = newShop('free', { pending_plan_key: 'lite', plan_synced_at: toSqlDateTime(new Date(Date.now() - 10 * 1000)) });
    assert.equal((await perms.getMerchantPlan(recent, fakeAdmin([lite]))).planKey, 'free', 'checked under a minute ago: no new call');
  } finally {
    perms.setPlanChangeHookForTests(() => {});
  }
});

test('back from Shopify\'s plan page: the charge_id subscription is confirmed before anything changes', async () => {
  const { confirmBillingReturn } = await import('../../app/services/plan-sync.server.js');
  const changed = [];
  const onChanged = async (_admin, shop) => { changed.push(shop); };

  // Approved: Starter is ACTIVE at Shopify.
  const shop = newShop('free');
  const starter = gqlSub('gid://shopify/AppSubscription/1200', 'Starter', 29);
  const approved = await confirmBillingReturn(fakeAdmin([starter]), shop, '1200', { onChanged });
  assert.deepEqual([approved.outcome, approved.planKey, approved.changed], ['approved', 'starter', true]);
  assert.deepEqual(changed, [shop], 'checkout discounts follow the new plan');

  // Declined: the Lite plan the merchant already has stays, nothing else runs.
  const liteShop = newShop('free');
  const lite = gqlSub('gid://shopify/AppSubscription/1201', 'Lite', 9);
  await perms.applyActiveSubscription(liteShop, describeSubscription(lite));
  const declined = gqlSub('gid://shopify/AppSubscription/1202', 'Starter', 29, 'EVERY_30_DAYS', 'DECLINED');
  const notApproved = await confirmBillingReturn(fakeAdmin([lite, declined]), liteShop, '1202', { onChanged });
  assert.deepEqual([notApproved.outcome, notApproved.planKey, notApproved.changed], ['not_approved', 'lite', false]);
  assert.equal(changed.length, 1);

  // A made-up charge_id unlocks nothing: Shopify has no ACTIVE subscription.
  const sneaky = newShop('free');
  const r = await confirmBillingReturn(fakeAdmin([]), sneaky, '999999', { onChanged });
  assert.deepEqual([r.planKey, r.changed], ['free', false]);
});

// ── 5. AI credits ────────────────────────────────────────────────────────────

test('credit cycles are 30 days from the subscription start', () => {
  const anchor = new Date('2026-11-01T00:00:00Z');
  assert.deepEqual(creditCycleWindow(anchor, new Date('2026-11-15T00:00:00Z')).start, anchor);
  assert.deepEqual(creditCycleWindow(anchor, new Date('2026-12-01T00:00:01Z')).start, new Date(anchor.getTime() + 30 * DAY));
  assert.deepEqual(creditCycleWindow(anchor, new Date('2026-12-01T00:00:01Z')).end, new Date(anchor.getTime() + 60 * DAY));
});

test('Starter gets 30 credits; Free and Lite have none (PLAN_UPGRADE_REQUIRED)', async () => {
  const starter = newShop('starter');
  const status = await credits.getCreditStatus(starter);
  assert.deepEqual([status.entitled, status.allocated, status.used, status.remaining], [true, 30, 0, 30]);
  for (const plan of ['free', 'lite']) {
    const shop = newShop(plan);
    assert.equal((await credits.getCreditStatus(shop)).entitled, false, plan);
    const r = await credits.reserveCredit(shop, { requestKey: 'ai:request-0001' });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'PLAN_UPGRADE_REQUIRED', plan);
    assert.equal(r.upgrade.requiredPlan, 'starter');
  }
});

test('a credit is used only after success; a failed request gives it back', async () => {
  const shop = newShop('starter');
  const ok = await credits.reserveCredit(shop, { requestKey: 'ai:request-ok-0001' });
  assert.equal(ok.ok, true);
  await credits.commitCredit(ok.reservation);
  const failed = await credits.reserveCredit(shop, { requestKey: 'ai:request-fail-0001' });
  assert.equal((await credits.getCreditStatus(shop)).used, 2, 'reserved while the AI runs');
  await credits.releaseCredit(failed.reservation, 'timeout');
  const status = await credits.getCreditStatus(shop);
  assert.deepEqual([status.used, status.remaining], [1, 29]);
  const history = await credits.getCreditHistory(shop);
  assert.deepEqual(history.map((h) => h.status), ['released', 'committed']);
});

test('a retried request (same idempotency key) is never charged twice', async () => {
  const shop = newShop('starter');
  const first = await credits.reserveCredit(shop, { requestKey: 'ai:same-key-0001' });
  await credits.commitCredit(first.reservation);
  const retry = await credits.reserveCredit(shop, { requestKey: 'ai:same-key-0001' });
  assert.deepEqual([retry.ok, retry.code], [false, 'DUPLICATE_REQUEST']);
  assert.equal((await credits.getCreditStatus(shop)).used, 1);

  // In flight: a second copy is refused while the first runs.
  const a = await credits.reserveCredit(shop, { requestKey: 'ai:in-flight-0001' });
  const b = await credits.reserveCredit(shop, { requestKey: 'ai:in-flight-0001' });
  assert.deepEqual([a.ok, b.code], [true, 'REQUEST_IN_PROGRESS']);
  // A request that failed may run again with its key, still one credit.
  await credits.releaseCredit(a.reservation);
  const again = await credits.reserveCredit(shop, { requestKey: 'ai:in-flight-0001' });
  assert.equal(again.ok, true);
  assert.equal((await credits.getCreditStatus(shop)).used, 2);
});

test('credits stop at the allocation and never go negative, even in parallel', async () => {
  const shop = newShop('starter');
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => credits.reserveCredit(shop, { requestKey: `ai:parallel-${String(i).padStart(4, '0')}` })));
  assert.equal(results.filter((r) => r.ok).length, 30);
  assert.ok(results.filter((r) => !r.ok).every((r) => r.code === 'AI_CREDITS_EXHAUSTED'));
  const status = await credits.getCreditStatus(shop);
  assert.deepEqual([status.used, status.remaining, status.exhausted], [30, 0, true]);
  // Releasing more than was reserved can't push usage below zero.
  for (const r of results.filter((x) => x.ok)) {
    await credits.releaseCredit(r.reservation);
    await credits.releaseCredit(r.reservation);
  }
  assert.equal((await credits.getCreditStatus(shop)).used, 0);
});

test('credits refresh with the billing cycle, and a new subscription starts a new cycle', async () => {
  const shop = newShop('starter', { credit_cycle_anchor: toSqlDateTime(new Date(Date.now() - 31 * DAY)) });
  const status = await credits.getCreditStatus(shop);
  assert.equal(status.remaining, 30);
  assert.ok(new Date(status.cycleStart) > new Date(Date.now() - 2 * DAY), 'the second 30-day cycle');

  // Lite → Starter: a new subscription resets the anchor, so Starter starts with its 30.
  const upgraded = newShop('free');
  await perms.applyActiveSubscription(upgraded, describeSubscription(gqlSub('gid://shopify/AppSubscription/980', 'BRIX Lite', 9)));
  await perms.applyActiveSubscription(upgraded, describeSubscription({ ...gqlSub('gid://shopify/AppSubscription/981', 'BRIX Starter', 29), createdAt: new Date().toISOString() }));
  assert.equal((await credits.getCreditStatus(upgraded)).remaining, 30);
});

test('credit session (pairing assistant / FBT instructions): commit on success, give back on failure', async () => {
  const shop = newShop('starter');
  const good = credits.createAiCreditSession(shop, { requestKey: 'ai:session-good-01', feature: 'pairing_prompt' });
  assert.equal(await good.reserve(), true);
  await good.settle(true);
  assert.equal(good.outcome.code, 'CHARGED');
  const bad = credits.createAiCreditSession(shop, { requestKey: 'ai:session-bad-001', feature: 'pairing_prompt' });
  await bad.reserve();
  await bad.settle(false);
  assert.equal(bad.outcome.code, 'RELEASED');
  assert.equal((await credits.getCreditStatus(shop)).used, 1);
});
