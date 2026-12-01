// The cart drawer's main record, `cart_drawer` (one row per shop): the drawer's
// on/off switch (`cartStatus`) and the JSON blobs the storefront drawer reads
// (progress_data, coupon_data, upsell_data, countdown_data,
// checkout_button_style) plus the checkout texts and custom CSS.
//
// In BRIX Convert this row lived behind php_backend/save_cart_drawer.php: Node
// read it through the PHP storefront GET (a plan-trimmed copy) and wrote it with
// an internal-secret POST. Here it is read and written directly in this app's
// MySQL database. The write keeps every rule the PHP POST enforced (flag and
// JSON normalisation, plan gating), and applyPlanGating is the one copy of the
// plan rules, also used by the storefront config (cart-drawer-storefront.server.js).
import { getDb } from './db.server';
import { getShopPlan } from './plan-permissions.server';
import { canPublishFeature, hasFeatureAccess } from '../config/plans';

function normalizeShopDomain(shopDomain) {
  return (shopDomain || '').toString().trim().toLowerCase();
}

export function truthyFlag(value) {
  return value === 1 || value === '1' || value === true;
}

// 0 / 1 from anything the editor or an old record may hold (PHP normalizeFlag).
export function normalizeFlag(value, def = 0) {
  if (value === null || value === undefined || value === '') return def ? 1 : 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value ? 1 : 0;
  const s = String(value).trim().toLowerCase();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s) ? 1 : 0;
  if (['active', 'enabled', 'true', 'yes'].includes(s)) return 1;
  if (['inactive', 'disabled', 'false', 'no'].includes(s)) return 0;
  return def ? 1 : 0;
}

// A JSON column value: objects are stored as JSON text, strings as they are.
export function normalizeJsonField(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function parseJsonObject(value) {
  if (value === null || value === undefined || value === '') return null;
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The record with every field the shop's plan may not publish switched off.
 * Returns a new object, never changes `record`. Same rules as BRIX Convert's
 * save_cart_drawer.php (applyPlanGatingToCartDrawerResult and its POST twin):
 * the storefront flags AND the `enabled` flag inside each JSON blob, because the
 * drawer script falls back to the blob's own flag.
 * `canPublish` is the plans.js check; tests pass their own to lock features.
 */
export function applyPlanGating(record, planKey, canPublish = canPublishFeature) {
  const out = { ...record };
  const setJson = (key, change) => {
    const data = parseJsonObject(out[key]);
    if (!data) return;
    change(data);
    out[key] = JSON.stringify(data);
  };

  if (!canPublish(planKey, 'progress_bar')) {
    out.progress_status = 0;
    out.progressStatus = 0;
    setJson('progress_data', (d) => { d.enabled = false; });
  } else if (!canPublish(planKey, 'confetti')) {
    setJson('progress_data', (d) => { d.confetti = false; d.enableConfetti = false; });
  }

  if (!canPublish(planKey, 'ai_cart_upsell')) {
    out.upsell_status = 0;
    out.upsellStatus = 0;
    setJson('upsell_data', (d) => { d.enabled = false; });
  }

  if (!canPublish(planKey, 'custom_css')) out.customCSS = null;

  // Swipe and animated buttons are one gated feature (the "Mobile Button Type" card).
  if (!canPublish(planKey, 'mobile_swipe_checkout')) {
    setJson('checkout_button_style', (d) => {
      if (d.mobileButtonType === 'swipe' || d.mobileButtonType === 'animated') d.mobileButtonType = 'standard';
    });
  }

  if (!canPublish(planKey, 'open_countdown')) {
    setJson('coupon_data', (d) => {
      if (Array.isArray(d.selectedCoupons)) {
        d.selectedCoupons = d.selectedCoupons.map((c) => (c && typeof c === 'object' ? { ...c, timerEnabled: false } : c));
      }
    });
  }

  return out;
}

/**
 * Whether the "Powered by BRIX" line shows: on every plan without the
 * remove_watermark entitlement (Free). Decided from the shop's verified plan,
 * never from the editor's own watermark setting.
 */
export function showWatermarkFor(planKey) {
  return !hasFeatureAccess(planKey, 'remove_watermark');
}

/** The shop's `cart_drawer` row as stored, or null when the shop has never saved the Cart Editor. */
export async function fetchCartDrawerRecord(shop) {
  const shopKey = normalizeShopDomain(shop);
  if (!shopKey) return null;
  const [rows] = await getDb().execute('SELECT * FROM cart_drawer WHERE shop = ? LIMIT 1', [shopKey]);
  return rows[0] || null;
}

/**
 * Is the cart drawer switched on for shoppers? The legacy cart_drawer.cartStatus
 * is the one switch: the storefront reads it, and so do the Cart Editor's
 * Active / Inactive pill and Home. (cart_drawer_config.is_enabled is the admin
 * preview's copy and the pill doesn't update it, so it can say "on" for a
 * drawer that is off.) No saved record = the Cart Editor's own default (on).
 */
export async function fetchDrawerEnabled(shop) {
  const record = await fetchCartDrawerRecord(shop);
  return record ? truthyFlag(record.cartStatus ?? record.cart_status) : true;
}

// What the Cart Editor's Save sends for the record; a field it leaves out keeps its stored value.
const EDITOR_FIELDS = [
  'cartStatus', 'progress_status', 'progress_data', 'coupon_status', 'coupon_data',
  'upsell_status', 'upsell_data', 'countdown_status', 'countdown_data',
  'checkoutName', 'checkoutFooterText', 'customCSS', 'checkout_button_style', 'watermark_enabled',
];

/** The Cart Editor's Save: merges the editor's fields over the stored record and saves it. */
export async function saveDrawerRecordFromEditor(shop, body) {
  const existing = (await fetchCartDrawerRecord(shop)) || {};
  const next = { ...existing };
  for (const key of EDITOR_FIELDS) {
    if (body?.[key] !== undefined && body?.[key] !== null) next[key] = body[key];
  }
  if (next.watermark_enabled == null) next.watermark_enabled = 1;
  return persistCartDrawerRecord(shop, next);
}

/**
 * Saves the whole record (insert or update). `record` uses the editor's field
 * names (cartStatus, progress_data, ..., checkout_button_style, watermark_enabled);
 * camelCase variants are accepted like the PHP POST accepted them. Fields the
 * plan can't publish are switched off before saving.
 * Returns { ok, error? } and never throws.
 */
export async function persistCartDrawerRecord(shop, record, { planKey } = {}) {
  const shopKey = normalizeShopDomain(shop);
  if (!shopKey) return { ok: false, error: 'Shop is required' };
  try {
    const p = record || {};
    const plan = planKey || await getShopPlan(shopKey);
    const gated = applyPlanGating({
      cartStatus: normalizeFlag(p.cartstatus ?? p.cartStatus ?? p.cart_status, 0),
      progress_data: normalizeJsonField(p.progress_data ?? p.progressData),
      coupon_data: normalizeJsonField(p.coupon_data ?? p.couponData),
      upsell_data: normalizeJsonField(p.upsell_data ?? p.upsellData),
      countdown_data: normalizeJsonField(p.countdown_data ?? p.countdownData),
      checkoutName: p.checkoutName ?? null,
      checkoutFooterText: p.checkoutFooterText ?? null,
      customCSS: p.customCSS ?? null,
      checkout_button_style: normalizeJsonField(p.checkout_button_style),
      progress_status: normalizeFlag(p.progress_status ?? p.progressStatus, 0),
      coupon_status: normalizeFlag(p.coupon_status ?? p.couponStatus, 0),
      upsell_status: normalizeFlag(p.upsell_status ?? p.upsellStatus, 0),
      countdown_status: normalizeFlag(p.countdown_status ?? p.countdownStatus, 0),
      // The Free plan can't turn the watermark off.
      watermark_enabled: showWatermarkFor(plan) ? 1 : normalizeFlag(p.watermark_enabled, 1),
    }, plan);

    await getDb().execute(
      `INSERT INTO cart_drawer (
         shop, cartStatus, progress_data, coupon_data, upsell_data, countdown_data,
         checkoutName, checkoutFooterText, customCSS, checkout_button_style,
         progress_status, coupon_status, upsell_status, countdown_status, watermark_enabled,
         progress_updated_at, coupon_updated_at, upsell_updated_at, countdown_updated_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE
         cartStatus = VALUES(cartStatus),
         progress_data = VALUES(progress_data),
         coupon_data = VALUES(coupon_data),
         upsell_data = VALUES(upsell_data),
         countdown_data = VALUES(countdown_data),
         checkoutName = VALUES(checkoutName),
         checkoutFooterText = VALUES(checkoutFooterText),
         customCSS = VALUES(customCSS),
         checkout_button_style = VALUES(checkout_button_style),
         progress_status = VALUES(progress_status),
         coupon_status = VALUES(coupon_status),
         upsell_status = VALUES(upsell_status),
         countdown_status = VALUES(countdown_status),
         watermark_enabled = VALUES(watermark_enabled),
         progress_updated_at = IF(VALUES(progress_data) IS NOT NULL, CURRENT_TIMESTAMP(3), progress_updated_at),
         coupon_updated_at = IF(VALUES(coupon_data) IS NOT NULL, CURRENT_TIMESTAMP(3), coupon_updated_at),
         upsell_updated_at = IF(VALUES(upsell_data) IS NOT NULL, CURRENT_TIMESTAMP(3), upsell_updated_at),
         countdown_updated_at = IF(VALUES(countdown_data) IS NOT NULL, CURRENT_TIMESTAMP(3), countdown_updated_at),
         updated_at = CURRENT_TIMESTAMP(3)`,
      [
        shopKey, gated.cartStatus, gated.progress_data, gated.coupon_data, gated.upsell_data, gated.countdown_data,
        gated.checkoutName, gated.checkoutFooterText, gated.customCSS, gated.checkout_button_style,
        gated.progress_status, gated.coupon_status, gated.upsell_status, gated.countdown_status, gated.watermark_enabled,
      ]
    );
    return { ok: true };
  } catch (e) {
    console.error('[cart-drawer-record] save failed:', String(e?.message || e).slice(0, 200));
    return { ok: false, error: 'Could not save the cart drawer.' };
  }
}
