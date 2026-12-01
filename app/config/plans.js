// Single source of truth for pricing plans and feature gating.
// Server and client code both import this file directly (no secrets here).
// To change what a plan includes: edit PLAN_FEATURES only — do not hardcode
// plan names or feature availability anywhere else in the app.
//
// Approved pricing (see the public pricing page):
//   Free     $0               Cart Upsell, Coupons, Progress Bar, "Powered by BRIX" shown
//   Lite     $9 / $90 yearly  + Product Packs, Product Bundles, watermark removed
//   Starter  $29 / $290 yearly + Frequently Bought Together, BRIX AI offer creation,
//                              30 AI prompt-based update credits
// Every plan: unlimited orders, zero commissions, no extra charges.
//
// The browser only ever uses this file to decide what to SHOW. What a shop may
// actually DO is decided on the server from the shop's verified Shopify
// subscription (services/plan-permissions.server.js), never from a plan value
// the browser sends.

// Plans a merchant can pick, cheapest first.
export const PLAN_KEYS = ['free', 'lite', 'starter'];
export const PAID_PLAN_KEYS = ['lite', 'starter'];

// Plans sold before the approved pricing. A shop still subscribed to one keeps
// it (it is never cancelled for them) and gets Starter's features; they are not
// offered any more.
export const LEGACY_PLAN_KEYS = ['growth', 'pro', 'scale', 'enterprise'];
export const LEGACY_PLAN_LABELS = { growth: 'Growth', pro: 'Pro', scale: 'Scale', enterprise: 'Enterprise' };
const LEGACY_EFFECTIVE_PLAN = 'starter';

// ── Entitlements: the features plans are sold by ──
export const ENTITLEMENTS = {
  cart_upsell: {
    label: 'Cart Upsell',
    description: 'Show upsell products in your cart drawer.',
  },
  coupons: {
    label: 'Coupons',
    description: 'Show coupon offers in your cart drawer.',
  },
  progress_bar: {
    label: 'Progress Bar',
    description: 'Show a free shipping and rewards progress bar in your cart drawer.',
  },
  product_packs: {
    label: 'Product Packs',
    description: 'Product Packs help you create quantity-based offers, like "Buy 2, save 10%", and increase your average order value.',
  },
  product_bundles: {
    label: 'Product Bundles',
    description: 'Product Bundles let shoppers build their own bundle or combo box with tiered discounts, on a page of your store.',
  },
  remove_watermark: {
    label: 'Remove the "Powered by BRIX" watermark',
    description: 'Hide the "Powered by BRIX" line from your cart drawer.',
  },
  frequently_bought_together: {
    label: 'Frequently Bought Together',
    description: 'Frequently Bought Together recommends products that go well together on your product pages, with an optional bundle discount at checkout.',
  },
  brix_ai: {
    label: 'BRIX AI',
    description: 'BRIX AI creates offers for you: AI pairings for Frequently Bought Together, AI cart upsell recommendations and AI suggestions in your bundles.',
  },
  ai_update_credits: {
    label: 'AI prompt-based updates',
    description: 'Describe what you want in your own words and BRIX AI updates your offers. Each update uses 1 AI credit.',
  },
};
export const ENTITLEMENT_KEYS = Object.keys(ENTITLEMENTS);

const FREE_FEATURES = ['cart_upsell', 'coupons', 'progress_bar'];
const LITE_FEATURES = [...FREE_FEATURES, 'product_packs', 'product_bundles', 'remove_watermark'];
const STARTER_FEATURES = [...LITE_FEATURES, 'frequently_bought_together', 'brix_ai', 'ai_update_credits'];

export const PLAN_FEATURES = Object.freeze({
  free: Object.freeze(FREE_FEATURES),
  lite: Object.freeze(LITE_FEATURES),
  starter: Object.freeze(STARTER_FEATURES),
});

// `aiCredits`: AI prompt-based update credits per 30-day billing cycle (see
// services/ai-credits.server.js). The other numeric fields are kept for older
// call sites: no plan has an order cap, an overage rate or a combo limit.
export const PLANS = {
  free: {
    key: 'free',
    label: 'Free',
    tagline: 'Free forever',
    price: { monthly: 0, annual: 0 },
    rank: 0,
    aiCredits: 0,
    highlights: ['Unlimited orders', 'Cart Upsell', 'Coupons', 'Progress Bar', 'Zero commissions and no extra charges'],
  },
  lite: {
    key: 'lite',
    label: 'Lite',
    tagline: 'Packs and bundles',
    price: { monthly: 9, annual: 90 },
    rank: 1,
    aiCredits: 0,
    highlights: ['Everything in Free', 'Product Packs', 'Product Bundles', 'No "Powered by BRIX" watermark', 'Unlimited orders'],
  },
  starter: {
    key: 'starter',
    label: 'Starter',
    tagline: 'Most popular',
    price: { monthly: 29, annual: 290 },
    rank: 2,
    aiCredits: 30,
    popular: true,
    highlights: ['Everything in Lite', 'Frequently Bought Together', 'BRIX AI offer creation', '30 AI prompt-based update credits', 'No "Powered by BRIX" watermark', 'Unlimited orders'],
  },
};
for (const key of PLAN_KEYS) {
  Object.assign(PLANS[key], {
    features: PLAN_FEATURES[key],
    watermarkRemovable: PLAN_FEATURES[key].includes('remove_watermark'),
    // Compatibility with older call sites: unlimited orders, nothing billed by usage.
    aiBrixCredits: PLANS[key].aiCredits,
    aiBrixOverageRate: 0,
    overageRate: 0,
    orderCap: null,
    ordersUpTo: null,
    comboTemplateLimit: null,
  });
}

// ── Feature keys used around the app, mapped to the entitlement that unlocks them ──
// `null` = not sold by plan: available on every plan (no new restrictions).
const FEATURE_ENTITLEMENT = {
  // Cart drawer: free on every plan.
  cart_drawer: null,
  announcement_bar: null,
  empty_cart_customization: null,
  progress_bar: 'progress_bar',
  confetti: null,
  coupon_lock_pro: 'coupons',
  open_countdown: null,
  ai_cart_upsell: 'cart_upsell', // the cart drawer's upsell section; generating AI upsells is brix_ai
  mobile_swipe_checkout: null,
  custom_css: null,
  // Product Packs.
  packs: 'product_packs',
  // Product Bundles = Build a Combo, every combo template and its box pricing.
  build_a_combo: 'product_bundles',
  combo_quantity_pricing: 'product_bundles',
  combo_weight_pricing: 'product_bundles',
  combo_value_pricing: 'product_bundles',
  combo_tier_pricing: 'product_bundles',
  // Frequently Bought Together.
  fbt: 'frequently_bought_together',
  // BRIX AI.
  ai_brix: 'brix_ai',
  // Not sold by plan.
  full_analytics: null,
  priority_email_support: null,
  ai_support_247: null,
  ai_analytics: null,
  advanced_ai_analytics: null,
  unlimited_ai_agents: null,
};

const FEATURE_LABELS = {
  cart_drawer: 'Cart drawer (Cart Editor)',
  announcement_bar: 'Announcement Bar',
  empty_cart_customization: 'Empty Cart Customization',
  confetti: 'Confetti',
  coupon_lock_pro: 'Coupons',
  open_countdown: 'Open Countdown',
  ai_cart_upsell: 'Cart Upsell',
  mobile_swipe_checkout: 'Mobile Swipe Checkout',
  custom_css: 'Custom CSS',
  packs: 'Product Packs',
  build_a_combo: 'Product Bundles',
  combo_quantity_pricing: 'Quantity Box combos',
  combo_weight_pricing: 'Weight Box combos',
  combo_value_pricing: 'Value Box combos',
  combo_tier_pricing: 'Tiered pricing on older Classic combos',
  fbt: 'Frequently Bought Together',
  ai_brix: 'BRIX AI',
  full_analytics: 'Full Analytics',
  priority_email_support: 'Priority Email Support',
  ai_support_247: '24/7 AI Support',
  ai_analytics: 'AI Analytics',
  advanced_ai_analytics: 'Advanced AI Analytics',
  unlimited_ai_agents: 'Unlimited AI Agents',
};

// The entitlement behind any feature key (an entitlement key maps to itself).
// Returns null for a feature every plan has, undefined for an unknown key.
export function toEntitlementKey(featureKey) {
  if (ENTITLEMENTS[featureKey]) return featureKey;
  if (Object.prototype.hasOwnProperty.call(FEATURE_ENTITLEMENT, featureKey)) return FEATURE_ENTITLEMENT[featureKey];
  return undefined;
}

export function isValidPlanKey(key) {
  return PLAN_KEYS.includes(key) || LEGACY_PLAN_KEYS.includes(key);
}

export function isOfferedPlanKey(key) {
  return PLAN_KEYS.includes(key);
}

// The plan whose features a stored plan key gets: a legacy plan gets Starter's,
// anything unknown gets Free's.
export function resolvePlanKey(planKey) {
  if (PLANS[planKey]) return planKey;
  if (LEGACY_PLAN_KEYS.includes(planKey)) return LEGACY_EFFECTIVE_PLAN;
  return 'free';
}

export function planFeatureList(planKey) {
  return [...PLAN_FEATURES[resolvePlanKey(planKey)]];
}

// ── Permission functions (pure: the plan key comes from the caller) ──
// The server versions in services/plan-permissions.server.js resolve the
// shop's verified plan first; the client versions (components/PlanContext.jsx)
// use the plan the server put in the page.

export function hasFeatureAccess(planKey, featureKey) {
  const entitlement = toEntitlementKey(featureKey);
  if (entitlement === null) return true;
  if (entitlement === undefined) return false;
  return PLAN_FEATURES[resolvePlanKey(planKey)].includes(entitlement);
}

// Cheapest plan that includes the feature (null for one every plan has or an unknown key).
export function getRequiredPlan(featureKey) {
  const entitlement = toEntitlementKey(featureKey);
  if (!entitlement) return null;
  return PLAN_KEYS.find((key) => PLAN_FEATURES[key].includes(entitlement)) || null;
}

// Every paid plan that includes the feature, cheapest first.
export function getPlansWithFeature(featureKey) {
  const entitlement = toEntitlementKey(featureKey);
  if (entitlement === null) return [...PLAN_KEYS];
  if (!entitlement) return [];
  return PLAN_KEYS.filter((key) => PLAN_FEATURES[key].includes(entitlement));
}

export function checkFeaturePermission(planKey, featureKey) {
  const currentPlan = resolvePlanKey(planKey);
  const entitlement = toEntitlementKey(featureKey);
  return {
    allowed: hasFeatureAccess(currentPlan, featureKey),
    feature: entitlement || featureKey,
    currentPlan,
    requiredPlan: getRequiredPlan(featureKey),
  };
}

function featureCopy(featureKey) {
  const entitlement = toEntitlementKey(featureKey);
  const info = (entitlement && ENTITLEMENTS[entitlement]) || null;
  return {
    feature: entitlement || featureKey,
    label: info?.label || FEATURE_LABELS[featureKey] || 'This feature',
    description: info?.description || '',
  };
}

// What the upgrade modal shows for a locked feature: only the plans the
// merchant can upgrade to that include it (never Free, never the current plan
// or a cheaper one).
export function getPlanUpgradeDetails(featureKey, currentPlanKey = 'free') {
  const currentPlan = resolvePlanKey(currentPlanKey);
  const currentRank = PLANS[currentPlan].rank;
  const plans = getPlansWithFeature(featureKey)
    .filter((key) => key !== 'free' && PLANS[key].rank > currentRank)
    .map((key) => ({
      key,
      label: PLANS[key].label,
      price: { ...PLANS[key].price },
      aiCredits: PLANS[key].aiCredits,
      highlights: [...PLANS[key].highlights],
      popular: Boolean(PLANS[key].popular),
    }));
  return {
    ...featureCopy(featureKey),
    currentPlan,
    requiredPlan: getRequiredPlan(featureKey),
    allowed: hasFeatureAccess(currentPlan, featureKey),
    plans,
  };
}

// The structured 403 body every paid backend action returns to a shop whose
// plan does not include the feature.
export function planUpgradeRequiredBody(featureKey, currentPlanKey) {
  const { feature, label } = featureCopy(featureKey);
  const requiredPlan = getRequiredPlan(featureKey);
  return {
    success: false,
    code: 'PLAN_UPGRADE_REQUIRED',
    feature,
    currentPlan: resolvePlanKey(currentPlanKey),
    requiredPlan,
    error: `${label} is available on the ${PLANS[requiredPlan]?.label || 'Starter'} plan. Upgrade to use it.`,
  };
}

export function isPlanUpgradeRequired(body) {
  return Boolean(body && body.code === 'PLAN_UPGRADE_REQUIRED');
}

// ── Older API (feature states), now driven by PLAN_FEATURES ──
// state: 'enabled' (open, save and publish) | 'locked' (no editor; upgrade).
// 'preview' is no longer used by any plan but stays a valid state.
export const FEATURES = Object.fromEntries(
  Object.keys(FEATURE_ENTITLEMENT).map((key) => [key, {
    label: FEATURE_LABELS[key] || key,
    entitlement: FEATURE_ENTITLEMENT[key],
    states: Object.freeze(Object.fromEntries(PLAN_KEYS.map((plan) => [plan, hasFeatureAccess(plan, key) ? 'enabled' : 'locked']))),
  }]),
);

export function getFeatureState(planKey, featureKey) {
  return hasFeatureAccess(planKey, featureKey) ? 'enabled' : 'locked';
}

export function canAccessFeature(planKey, featureKey) {
  return hasFeatureAccess(planKey, featureKey);
}

export function canPublishFeature(planKey, featureKey) {
  return hasFeatureAccess(planKey, featureKey);
}

export function canPreviewFeature(planKey, featureKey) {
  return getFeatureState(planKey, featureKey) === 'preview';
}

// Lowest plan that has the feature fully enabled (older name of getRequiredPlan;
// returns 'free' for a feature every plan has).
export function getMinPlanForFeature(featureKey) {
  if (toEntitlementKey(featureKey) === null) return 'free';
  return getRequiredPlan(featureKey);
}

// ── AI credits ──
export function getAiCreditAllowance(planKey) {
  return hasFeatureAccess(planKey, 'ai_update_credits') ? PLANS[resolvePlanKey(planKey)].aiCredits : 0;
}

export function getAiBrixCreditLimit(planKey) {
  return getAiCreditAllowance(planKey);
}

export function getAiBrixOverageRate() {
  return 0;
}

// Whether one more AI credit may be used this cycle: never past the allowance.
export function aiCreditAllowed(planKey, _interval, creditsUsed) {
  return creditsUsed < getAiCreditAllowance(planKey);
}

// ── Orders: unlimited on every plan ──
export function getComboTemplateLimit() {
  return null;
}

export function getOrderCap() {
  return null;
}

export function getOrderRange() {
  return { from: 1, to: null };
}

export function getOverageRate() {
  return 0;
}

// A day's orders past a monthly cap (kept for the billing code; no plan has a cap).
export function dayOverageOrders(monthToDate, dayOrders, orderCap) {
  if (orderCap === null || orderCap === undefined) return 0;
  return Math.max(0, monthToDate - orderCap) - Math.max(0, monthToDate - dayOrders - orderCap);
}

// ── Billing interval (monthly | annual) ──
// Paid plans are billed every 30 days or yearly (price.annual = 10 × monthly),
// both with the same 7-day trial. No plan bills usage.
export const BILLING_INTERVALS = ['monthly', 'annual'];
export const TRIAL_DAYS = 7;

export function normalizeBillingInterval(value) {
  return /annual|year/i.test(String(value || '')) ? 'annual' : 'monthly';
}

export function billsUsage(interval) {
  return normalizeBillingInterval(interval) !== 'annual';
}

// Past a monthly order cap: 'charge' | 'pause' | 'none'. Every plan has
// unlimited orders, so always 'none' (storefront features never pause).
export function orderCapBehavior() {
  return 'none';
}

export function planPrice(planKey, interval) {
  const plan = PLANS[resolvePlanKey(planKey)];
  return normalizeBillingInterval(interval) === 'annual' ? plan.price.annual : plan.price.monthly;
}

// Longest trial a shop override may set.
export const MAX_SHOP_TRIAL_DAYS = 365;

// Trial length for a new subscription, monthly or yearly: a redeemed promo
// code's length, else the standard 7 days. A shop with its own trial gets that
// instead, and a promo code can only make it longer, never shorter.
export function trialDaysFor(promoTrialDays = 0, shopTrialDays = 0) {
  const promo = Number(promoTrialDays) || 0;
  const shop = Number(shopTrialDays) || 0;
  if (shop > 0) return Math.max(promo, shop);
  return promo > 0 ? promo : TRIAL_DAYS;
}
