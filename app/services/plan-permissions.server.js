import { getDb } from './db.server';
import { ensurePlanTables } from './plan-schema.server';
import {
  PLANS,
  PLAN_KEYS,
  LEGACY_PLAN_LABELS,
  isValidPlanKey,
  resolvePlanKey,
  planFeatureList,
  normalizeBillingInterval,
  hasFeatureAccess as planHasFeatureAccess,
  checkFeaturePermission as planCheckFeaturePermission,
  getRequiredPlan,
  getPlanUpgradeDetails,
  planUpgradeRequiredBody,
  getFeatureState as configGetFeatureState,
  canAccessFeature as configCanAccessFeature,
  canPublishFeature as configCanPublishFeature,
  canPreviewFeature as configCanPreviewFeature,
  getMinPlanForFeature,
} from '../config/plans';
import {
  describeSubscription,
  subscriptionEventAction,
  toSqlDateTime,
  fromSqlDateTime,
} from '../utils/subscription.shared';

// ─────────────────────────────────────────────────────────────────────────────
// The shop's plan, from its VERIFIED Shopify subscription.
//
// shops.plan_key is only ever written from Shopify's own subscription state:
//   - applyActiveSubscription: a subscription Shopify reports ACTIVE
//     (app_subscriptions/update webhook, the billing return page, live sync);
//   - setFreePlan: Shopify reports no ACTIVE subscription, or the merchant
//     moved to Free (their subscription was cancelled first).
// Clicking Upgrade only records pending_plan_key (shown as "waiting for
// approval"); it never unlocks anything. A plan value sent by the browser is
// never trusted.
// ─────────────────────────────────────────────────────────────────────────────

// Short-lived in-process cache so multiple loaders/actions on the same
// request cycle don't each hit the DB for the same shop.
const CACHE_TTL_MS = 30_000;
const recordCache = new Map(); // shop -> { record, expiresAt }

// How often a shop's plan is re-checked against Shopify's Billing API when an
// authenticated admin client is available (the app's layout loader). Catches a
// webhook that never arrived, in both directions: a Free shop that did pay, a
// paid shop whose subscription ended.
const FREE_LIVE_SYNC_TTL_MS = 24 * 60 * 60 * 1000;
const PAID_LIVE_SYNC_TTL_MS = 6 * 60 * 60 * 1000;
// While a plan the merchant clicked is waiting (pending_plan_key), re-check at
// most this often: a plan picked on Shopify's own page (managed pricing) or
// approved while the webhook is still on its way shows up on the next page load.
const PENDING_LIVE_SYNC_MS = 60 * 1000;

// When a live check changed the plan, the checkout discounts follow it
// (plan-sync.server.js, loaded lazily: it imports this file). Never awaited.
let planChangeHook = (admin, shop) => import('./plan-sync.server')
  .then((m) => m.applyPlanToShop(admin, shop))
  .catch((error) => console.error('[Plan] ❌ Syncing discounts after a plan change failed:', error.message));

/** Test seam: replace what runs after a live check changed a shop's plan. */
export function setPlanChangeHookForTests(hook) {
  planChangeHook = hook;
}

// shops.plan_name values written before plan_key existed.
function aliasLegacyPlanName(planName) {
  if (!planName) return 'free';
  const normalized = String(planName).toLowerCase();
  if (normalized === 'free') return 'free';
  if (normalized.includes('enterprise')) return 'enterprise';
  if (normalized.includes('scale')) return 'scale';
  if (normalized.includes('lite')) return 'lite';
  if (normalized.includes('growth')) return 'growth';
  if (normalized.includes('starter')) return 'starter';
  if (normalized.includes('pro')) return 'pro';
  return 'starter';
}

function freeRecord(shop) {
  return {
    shop: shop || null,
    planKey: 'free',
    storedPlanKey: 'free',
    interval: 'monthly',
    subscriptionId: null,
    subscriptionStatus: null,
    trialEndsOn: null,
    currentPeriodEnd: null,
    pendingPlanKey: null,
    pendingInterval: null,
    creditCycleAnchor: null,
    syncedAt: null,
  };
}

function recordFromRow(shop, row) {
  const storedPlanKey = row.plan_key && isValidPlanKey(row.plan_key) ? row.plan_key : aliasLegacyPlanName(row.plan_name);
  const planKey = resolvePlanKey(storedPlanKey);
  return {
    shop,
    planKey,
    storedPlanKey,
    interval: planKey === 'free' ? 'monthly' : normalizeBillingInterval(row.billing_interval),
    subscriptionId: row.subscription_id || null,
    subscriptionStatus: row.subscription_status || null,
    trialEndsOn: row.trial_ends_on || null,
    currentPeriodEnd: row.current_period_end || null,
    pendingPlanKey: row.pending_plan_key && isValidPlanKey(row.pending_plan_key) ? row.pending_plan_key : null,
    pendingInterval: row.pending_billing_interval || null,
    creditCycleAnchor: row.credit_cycle_anchor || null,
    syncedAt: row.plan_synced_at || null,
  };
}

async function readShopRecord(shop) {
  const db = getDb();
  await ensurePlanTables(db);
  const [rows] = await db.execute(
    `SELECT plan_key, plan_name, billing_interval, subscription_id, subscription_status, trial_ends_on,
            current_period_end, pending_plan_key, pending_billing_interval, credit_cycle_anchor, plan_synced_at
     FROM shops WHERE shop_domain = ? LIMIT 1`,
    [shop]
  );
  return rows.length ? recordFromRow(shop, rows[0]) : null;
}

function withDetails(record) {
  const legacy = LEGACY_PLAN_LABELS[record.storedPlanKey] || null;
  return {
    ...record,
    label: PLANS[record.planKey].label,
    legacyPlanLabel: legacy,
    features: planFeatureList(record.planKey),
    aiCredits: PLANS[record.planKey].aiCredits,
  };
}

export function invalidateShopPlanCache(shop) {
  recordCache.delete(shop);
}

/**
 * getMerchantPlan(shop, admin?) — the shop's verified plan and subscription.
 * `admin` (an authenticated Admin API client) is optional; when given and the
 * plan hasn't been checked against Shopify recently, it is re-verified first.
 * A shop with no row, or a database error, resolves to Free (fails closed:
 * paid features need a verified paid plan).
 */
export async function getMerchantPlan(shop, admin = null) {
  if (!shop) return withDetails(freeRecord(shop));

  const cached = recordCache.get(shop);
  if (cached && cached.expiresAt > Date.now() && !(admin && cached.needsSync)) return cached.record;

  let record = freeRecord(shop);
  let needsSync = false;
  try {
    const stored = await readShopRecord(shop);
    if (stored) record = stored;
    const syncedAt = fromSqlDateTime(record.syncedAt)?.getTime() || 0;
    const age = Date.now() - syncedAt;
    const ttl = record.planKey === 'free' ? FREE_LIVE_SYNC_TTL_MS : PAID_LIVE_SYNC_TTL_MS;
    needsSync = age > ttl || (Boolean(record.pendingPlanKey) && age > PENDING_LIVE_SYNC_MS);
  } catch (error) {
    console.error('[Plan] ❌ Failed to resolve shop plan:', error.message);
  }

  if (needsSync && admin) {
    try {
      const before = record.planKey;
      record = (await syncPlanFromShopify(shop, admin)) || record;
      needsSync = false;
      if (record.planKey !== before) planChangeHook(admin, shop);
    } catch (error) {
      console.error('[Plan] ❌ Live check against Shopify failed:', error.message);
    }
  }

  const detailed = withDetails(record);
  recordCache.set(shop, { record: detailed, needsSync, expiresAt: Date.now() + CACHE_TTL_MS });
  return detailed;
}

/** The plan key whose features the shop has ('free' | 'lite' | 'starter'). */
export async function getShopPlan(shop, admin = null) {
  return (await getMerchantPlan(shop, admin)).planKey;
}

/** 'monthly' | 'annual': how the shop's plan is billed. */
export async function getShopBillingInterval(shop) {
  return (await getMerchantPlan(shop)).interval;
}

// ── Server permission functions ──────────────────────────────────────────────
// Every paid backend action goes through one of these. They read the verified
// plan; nothing the request says about the plan is used.

export async function hasFeatureAccess(shop, featureKey, admin = null) {
  return planHasFeatureAccess(await getShopPlan(shop, admin), featureKey);
}

export async function checkFeaturePermission(shop, featureKey, admin = null) {
  return planCheckFeaturePermission(await getShopPlan(shop, admin), featureKey);
}

export { getRequiredPlan, getPlanUpgradeDetails };

/** The structured 403 for a feature the shop's plan doesn't include. */
export function planUpgradeResponse(featureKey, currentPlanKey, headers = undefined) {
  return Response.json(planUpgradeRequiredBody(featureKey, currentPlanKey), { status: 403, headers });
}

/**
 * Returns the structured 403 Response when the shop's plan lacks the feature,
 * else null. Usage in an action/loader:
 *   const denied = await denyUnlessFeature(shop, 'product_packs', { admin });
 *   if (denied) return denied;
 */
export async function denyUnlessFeature(shop, featureKey, { admin = null, headers } = {}) {
  const permission = await checkFeaturePermission(shop, featureKey, admin);
  return permission.allowed ? null : planUpgradeResponse(featureKey, permission.currentPlan, headers);
}

/**
 * For a module's page loaders (Packs, Bundles, FBT): the data the locked
 * screen needs when the plan doesn't include the module, else null. The page
 * then shows the upgrade experience and never loads its editor.
 */
export async function lockedModuleState(shop, featureKey, admin = null) {
  const planKey = await getShopPlan(shop, admin);
  if (planHasFeatureAccess(planKey, featureKey)) return null;
  return { locked: true, upgrade: getPlanUpgradeDetails(featureKey, planKey) };
}

// ── Reading Shopify's subscriptions ──────────────────────────────────────────

const SUBSCRIPTION_FIELDS = `
  id name status createdAt currentPeriodEnd trialDays test
  lineItems { plan { pricingDetails { __typename ... on AppRecurringPricing { price { amount } interval } } } }
`;

/**
 * The app's subscriptions Shopify lists as current (ACTIVE and PENDING; ended
 * ones are never listed). Returns null when Shopify's answer couldn't be read,
 * so a failed call is never mistaken for "no subscription".
 */
export async function fetchCurrentSubscriptions(admin) {
  const res = await admin.graphql(`query BrixSubscriptions { currentAppInstallation { activeSubscriptions { ${SUBSCRIPTION_FIELDS} } } }`);
  const data = await res.json();
  const installation = data?.data?.currentAppInstallation;
  if (!installation || !Array.isArray(installation.activeSubscriptions)) return null;
  return installation.activeSubscriptions.map(describeSubscription).filter(Boolean);
}

/** One subscription by id (e.g. the charge_id Shopify adds to the return URL). */
export async function fetchSubscription(admin, id) {
  const res = await admin.graphql(
    `query BrixSubscription($id: ID!) { node(id: $id) { ... on AppSubscription { ${SUBSCRIPTION_FIELDS} } } }`,
    { variables: { id } }
  );
  const data = await res.json();
  return describeSubscription(data?.data?.node);
}

export function subscriptionGid(chargeId) {
  const raw = String(chargeId || '').trim();
  if (/^gid:\/\/shopify\/AppSubscription\/\d+$/.test(raw)) return raw;
  return /^\d{1,20}$/.test(raw) ? `gid://shopify/AppSubscription/${raw}` : null;
}

// ── Writing the plan (only from Shopify's subscription state) ────────────────

/** A subscription Shopify reports ACTIVE: the shop gets its plan. */
export async function applyActiveSubscription(shop, sub) {
  if (!shop || !sub || sub.status !== 'active') return null;
  const db = getDb();
  await ensurePlanTables(db);
  const planKey = isValidPlanKey(sub.planKey) ? sub.planKey : 'free';
  const interval = planKey === 'free' ? 'monthly' : normalizeBillingInterval(sub.interval);
  const anchor = toSqlDateTime(sub.createdAt || new Date());
  // credit_cycle_anchor is assigned FIRST (MySQL applies these left to right):
  // it resets only when a different subscription becomes active.
  await db.execute(
    `INSERT INTO shops (shop_domain, plan_key, plan_name, subscription_id, subscription_status, billing_interval,
                        trial_ends_on, current_period_end, credit_cycle_anchor, pending_plan_key, pending_billing_interval,
                        subscription_updated_at, plan_synced_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, NULL, NOW(), NOW(), NOW())
     ON DUPLICATE KEY UPDATE
       credit_cycle_anchor = IF(subscription_id <=> VALUES(subscription_id) AND credit_cycle_anchor IS NOT NULL, credit_cycle_anchor, VALUES(credit_cycle_anchor)),
       plan_key = VALUES(plan_key), plan_name = VALUES(plan_name), subscription_id = VALUES(subscription_id),
       subscription_status = 'active', billing_interval = VALUES(billing_interval), trial_ends_on = VALUES(trial_ends_on),
       current_period_end = VALUES(current_period_end), pending_plan_key = NULL, pending_billing_interval = NULL,
       subscription_updated_at = NOW(), plan_synced_at = NOW(), updated_at = NOW()`,
    [
      shop, planKey, sub.name || PLANS[resolvePlanKey(planKey)].label, sub.id, interval,
      sub.trialEndsOn ? toSqlDateTime(sub.trialEndsOn).slice(0, 10) : null,
      sub.currentPeriodEnd ? toSqlDateTime(sub.currentPeriodEnd) : null,
      anchor,
    ]
  );
  invalidateShopPlanCache(shop);
  return planKey;
}

/** No ACTIVE subscription (verified with Shopify, or just cancelled by the app): Free. */
export async function setFreePlan(shop, { status = null } = {}) {
  if (!shop) return 'free';
  const db = getDb();
  await ensurePlanTables(db);
  await db.execute(
    `INSERT INTO shops (shop_domain, plan_key, plan_name, subscription_id, subscription_status, billing_interval,
                        trial_ends_on, current_period_end, pending_plan_key, pending_billing_interval,
                        subscription_updated_at, plan_synced_at, updated_at)
     VALUES (?, 'free', 'free', NULL, ?, 'monthly', NULL, NULL, NULL, NULL, NOW(), NOW(), NOW())
     ON DUPLICATE KEY UPDATE plan_key = 'free', plan_name = 'free', subscription_id = NULL,
       subscription_status = VALUES(subscription_status), billing_interval = 'monthly', trial_ends_on = NULL,
       current_period_end = NULL, pending_plan_key = NULL, pending_billing_interval = NULL,
       subscription_updated_at = NOW(), plan_synced_at = NOW(), updated_at = NOW()`,
    [shop, status]
  );
  invalidateShopPlanCache(shop);
  return 'free';
}

async function markSynced(shop) {
  const db = getDb();
  await db.execute('UPDATE shops SET plan_synced_at = NOW() WHERE shop_domain = ?', [shop]);
}

/**
 * Re-reads the shop's subscriptions from Shopify and stores what it finds: the
 * ACTIVE subscription's plan, or Free when there is none. `excludeId` skips a
 * subscription a webhook just reported as ended (Shopify's list can lag).
 * Returns the stored record, or null when Shopify's answer couldn't be read
 * (nothing is changed then).
 */
export async function syncPlanFromShopify(shop, admin, { excludeId = null } = {}) {
  const subs = await fetchCurrentSubscriptions(admin);
  if (!subs) return null;
  const active = subs.find((s) => s.status === 'active' && s.id !== excludeId);
  if (active) {
    await applyActiveSubscription(shop, active);
  } else {
    const current = await readShopRecord(shop).catch(() => null);
    if (current && current.planKey === 'free' && !current.subscriptionId) await markSynced(shop);
    else await setFreePlan(shop, { status: excludeId ? 'ended' : 'none' });
  }
  invalidateShopPlanCache(shop);
  return (await readShopRecord(shop)) || freeRecord(shop);
}

/**
 * The app_subscriptions/update webhook. `payloadSub` is the webhook's
 * app_subscription. Returns { previousPlanKey, planKey, changed, action }.
 */
export async function applySubscriptionWebhook(shop, payloadSub, admin = null) {
  const before = (await readShopRecord(shop).catch(() => null)) || freeRecord(shop);
  const eventId = payloadSub?.admin_graphql_api_id || null;
  const action = subscriptionEventAction({
    status: payloadSub?.status,
    eventSubscriptionId: eventId,
    recordSubscriptionId: before.subscriptionId,
  });

  if (action === 'activate') {
    // Read the subscription itself for its price and dates; fall back to the payload.
    let sub = null;
    if (admin && eventId) sub = await fetchSubscription(admin, eventId).catch(() => null);
    if (!sub) {
      sub = describeSubscription({ id: eventId, name: payloadSub?.name, status: 'ACTIVE', createdAt: payloadSub?.created_at });
    }
    if (sub) {
      sub = { ...sub, status: 'active' };
      await applyActiveSubscription(shop, sub);
    }
  } else if (action === 'resync') {
    const synced = admin ? await syncPlanFromShopify(shop, admin, { excludeId: eventId }).catch(() => null) : null;
    // Shopify couldn't be read: the subscription in force ended, so Free.
    if (!synced) await setFreePlan(shop, { status: String(payloadSub?.status || '').toLowerCase() || 'ended' });
  } else if (String(payloadSub?.status || '').toLowerCase() === 'declined' && before.pendingPlanKey) {
    // The merchant declined the plan they clicked: forget it.
    await getDb().execute('UPDATE shops SET pending_plan_key = NULL, pending_billing_interval = NULL WHERE shop_domain = ?', [shop]);
    invalidateShopPlanCache(shop);
  }

  const after = (await readShopRecord(shop).catch(() => null)) || before;
  return { previousPlanKey: before.planKey, planKey: after.planKey, changed: before.planKey !== after.planKey, action };
}

/**
 * The merchant clicked a plan (Shopify created a PENDING subscription and
 * returned its confirmation URL). Recorded for display only; it never changes
 * plan_key.
 */
export async function setPendingPlanKey(shop, planKey, interval = 'monthly') {
  if (!shop || !isValidPlanKey(planKey)) return;
  const db = getDb();
  await ensurePlanTables(db);
  await db.execute(
    `INSERT INTO shops (shop_domain, pending_plan_key, pending_billing_interval, updated_at)
     VALUES (?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE pending_plan_key = VALUES(pending_plan_key), pending_billing_interval = VALUES(pending_billing_interval), updated_at = NOW()`,
    [shop, planKey, normalizeBillingInterval(interval)]
  );
  invalidateShopPlanCache(shop);
}

// ── Older API, kept for existing call sites (plan-key based) ─────────────────
export function getFeatureState(planKey, featureKey) {
  return configGetFeatureState(planKey, featureKey);
}
export function canAccessFeature(planKey, featureKey) {
  return configCanAccessFeature(planKey, featureKey);
}
export function canPublishFeature(planKey, featureKey) {
  return configCanPublishFeature(planKey, featureKey);
}
export function canPreviewFeature(planKey, featureKey) {
  return configCanPreviewFeature(planKey, featureKey);
}

export { PLANS, PLAN_KEYS, getMinPlanForFeature };
