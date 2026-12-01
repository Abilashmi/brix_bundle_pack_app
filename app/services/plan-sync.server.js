// Brings the shop's checkout discounts in line with its plan after the plan
// changed (app_subscriptions/update webhook, the billing return page, a move
// to Free). The storefront endpoints already stop serving locked features on
// their own; this makes sure the checkout Functions stop discounting them too,
// so a hand-made cart can't claim a locked offer, and that they come back
// after an upgrade. Never throws: each part logs its own failure.
import { getDb } from './db.server';
import {
  getShopPlan, getMerchantPlan, invalidateShopPlanCache, applyActiveSubscription, syncPlanFromShopify,
  fetchSubscription, subscriptionGid,
} from './plan-permissions.server';
import { hasFeatureAccess } from '../config/plans';
import { listActivePacks } from './packs.server';
import { syncCheckoutDiscount } from './packs-shopify.server';
import { syncFbtOfferDiscount } from './fbt-offer-shopify.server';
import { loadWeightTemplates, syncComboWeightDiscount } from './combo-weight-shopify.server';
import { getShopCurrency } from '../utils/currency.server';

async function step(name, shop, fn) {
  try {
    return await fn();
  } catch (error) {
    console.error(`[plan-sync] ${name} failed for ${shop}:`, String(error?.message || error).slice(0, 200));
    return null;
  }
}

/**
 * The merchant is back from Shopify's plan page (Shopify adds `charge_id` to the
 * app URL it sends them to). Confirms with Shopify before anything changes:
 * that subscription when it's ACTIVE, else whatever Shopify says is active now.
 * When the plan changed, the checkout discounts follow it.
 * Returns { outcome: 'approved' | 'not_approved' | 'checked' | 'error', planKey, previousPlanKey, changed }.
 */
export async function confirmBillingReturn(admin, shop, chargeId, { onChanged = applyPlanToShop } = {}) {
  invalidateShopPlanCache(shop);
  const previousPlanKey = (await getMerchantPlan(shop)).planKey;
  let outcome;
  try {
    const gid = subscriptionGid(chargeId);
    const sub = gid ? await fetchSubscription(admin, gid) : null;
    if (sub && sub.status === 'active') {
      await applyActiveSubscription(shop, sub);
      outcome = 'approved';
    } else {
      await syncPlanFromShopify(shop, admin);
      outcome = sub ? 'not_approved' : 'checked';
    }
  } catch (error) {
    console.error(`[plan-sync] confirming the plan for ${shop} failed:`, String(error?.message || error).slice(0, 200));
    return { outcome: 'error', planKey: previousPlanKey, previousPlanKey, changed: false };
  }
  const planKey = (await getMerchantPlan(shop)).planKey;
  const changed = planKey !== previousPlanKey;
  if (changed) await onChanged(admin, shop);
  return { outcome: outcome === 'checked' && changed ? 'approved' : outcome, planKey, previousPlanKey, changed };
}

export async function applyPlanToShop(admin, shop) {
  if (!admin || !shop) return { skipped: true };
  const planKey = await getShopPlan(shop);
  const results = { planKey };

  // Product Packs: the function config holds the active Packs only while the plan includes them.
  results.packs = await step('packs discount', shop, async () => {
    const active = await listActivePacks(shop);
    if (!active.length) return { skipped: 'no active packs' };
    const entitled = hasFeatureAccess(planKey, 'product_packs');
    const currency = await getShopCurrency(admin, shop).catch(() => ({ code: null }));
    return syncCheckoutDiscount(admin, entitled ? active : [], { install: entitled, currencyCode: currency.code });
  });

  // Frequently Bought Together: its bundle offer discount (reads the plan itself).
  results.fbt = await step('fbt offer discount', shop, async () => {
    const [rows] = await getDb().execute('SELECT 1 AS found FROM fbt_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]);
    if (!rows.length) return { skipped: 'fbt not set up' };
    return syncFbtOfferDiscount(admin, shop);
  });

  // Product Bundles: box-priced combos' checkout discount (reads the plan itself).
  results.bundles = await step('combo box discount', shop, async () => {
    if (!(await loadWeightTemplates(shop)).length) return { skipped: 'no box combos' };
    return syncComboWeightDiscount(admin, shop);
  });

  return results;
}
