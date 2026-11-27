// What the storefront cart drawer (extensions/brix-storefront/assets/cart_drawer_inline.js)
// reads and writes on this app's server. Replaces BRIX Convert's PHP endpoints:
//   getCartDrawerStorefrontResponse  <- save_cart_drawer.php GET (the drawer's settings)
//   getCartBannerImage               <- cart_banner_image.php (Cart Image Banner pictures)
//   recordCartDrawerEvent            <- click.php + session_ping.php (storefront analytics)
// The routes (api.cart-drawer-storefront / api.cart-banner-image / api.cart-drawer-events)
// only parse the request and send what these return.
import crypto from 'node:crypto';
import { getDb } from './db.server';
import { getShopPlan } from './plan-permissions.server';
import { isStorefrontPaused } from './billing.server';
import { canPublishFeature } from '../config/plans';
import { applyPlanGating, showWatermarkFor } from './cart-drawer-record.server';
import {
  ensureAnnouncementColumns, ensureBannerColumns,
} from './cart-config-writes.server';
import { cleanBannerPlacement } from '../utils/cart-banner.shared';

export const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

const HTTPS_IMAGE = /^https:\/\/[^\s"'<>()\\]{1,1000}$/;
const DATA_IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;

function parseJsonObject(value) {
  if (value === null || value === undefined || value === '') return null;
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const imageHash = (value) => crypto.createHash('md5').update(String(value)).digest('hex').slice(0, 12);

/**
 * The banner image as the storefront should load it: an https URL as-is, or, for
 * an image uploaded in the Cart Editor (stored as a data URL), a long-cached URL
 * to this app's /api/cart-banner-image, versioned by the image's hash so a new
 * upload is fetched fresh. The image data itself never goes into the settings JSON.
 */
export function bannerImageSrc(value, shop, slot, appUrl) {
  const v = String(value ?? '');
  if (!v) return '';
  if (HTTPS_IMAGE.test(v)) return v;
  if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(v) || !appUrl) return '';
  return `${appUrl}/api/cart-banner-image?shop=${encodeURIComponent(shop)}&slot=${slot}&v=${imageHash(v)}`;
}

/** Replaces the raw banner columns with what the storefront needs (never the image data). */
export function shapeBanner(row, shop, appUrl) {
  const out = { ...row };
  out.banner_desktop_src = bannerImageSrc(row.banner_desktop_image, shop, 'desktop', appUrl);
  out.banner_mobile_src = bannerImageSrc(row.banner_mobile_image, shop, 'mobile', appUrl);
  out.banner_placement = cleanBannerPlacement(row.banner_placement);
  out.banner_enabled = Number(row.banner_enabled) ? 1 : 0;
  out.banner_alt = String(row.banner_alt ?? '').slice(0, 160);
  for (const key of ['banner_margin_top', 'banner_margin_bottom']) {
    const n = Number(row[key]);
    out[key] = row[key] !== null && row[key] !== undefined && row[key] !== '' && Number.isFinite(n) ? Math.max(0, Math.min(40, Math.trunc(n))) : 12;
  }
  delete out.banner_desktop_image;
  delete out.banner_mobile_image;
  return out;
}

/**
 * The Cart Editor's upsell rules and on/off are saved to upsell_widget_settings
 * (api.upsell-settings), while the drawer reads cart_drawer.upsell_data: bring
 * them together here, the saved rules winning when there are any.
 */
export function mergeUpsellSettings(row, upsellRow) {
  if (!upsellRow) return row;
  const out = { ...row };
  const data = parseJsonObject(out.upsell_data) || {};
  let rules = upsellRow.manual_rules;
  if (typeof rules === 'string') { try { rules = JSON.parse(rules); } catch { rules = null; } }
  if (Array.isArray(rules) && rules.length) data.manualRules = rules;
  const on = Boolean(Number(upsellRow.is_enabled || 0));
  data.enabled = on;
  out.upsell_status = on ? 1 : 0;
  out.upsellStatus = on ? 1 : 0;
  out.upsell_data = JSON.stringify(data);
  return out;
}

/**
 * The drawer's settings for one shop: the cart_drawer record joined with the
 * Cart Editor's cart_drawer_config columns, with the upsell rules merged in, the
 * banner images turned into links, and everything the shop's plan can't publish
 * switched off. Read-only and public by design (it is what the storefront shows).
 * Returns { status, body } for the route to send.
 * getPlan / isPaused default to the real plan and order-cap lookups (tests pass their own).
 */
export async function getCartDrawerStorefrontResponse(shop, { appUrl = '', getPlan = getShopPlan, isPaused = isStorefrontPaused } = {}) {
  try {
    const db = getDb();
    // Columns the Cart Editor adds on its first save; added here too so this
    // read never names a column an older database doesn't have yet.
    await ensureAnnouncementColumns(db);
    await ensureBannerColumns(db);
    const [rows] = await db.execute(`
      SELECT cd.*,
        cdc.announcement_enabled, cdc.announcement_text, cdc.announcement_bg_color,
        cdc.announcement_text_color, cdc.announcement_font_size,
        cdc.announcement_bold, cdc.announcement_italic, cdc.announcement_text_align,
        cdc.announcement_messages, cdc.announcement_auto_rotate, cdc.announcement_interval, cdc.announcement_show_arrows,
        cdc.header_title, cdc.header_bg_color, cdc.header_text_color, cdc.header_border_bottom,
        cdc.design_animation, cdc.design_border_radius, cdc.design_shadow, cdc.design_width,
        cdc.empty_cart_message, cdc.empty_cart_show_continue_shopping, cdc.empty_cart_show_recommendations,
        cdc.banner_enabled, cdc.banner_desktop_image, cdc.banner_mobile_image, cdc.banner_placement, cdc.banner_alt,
        cdc.banner_margin_top, cdc.banner_margin_bottom
      FROM cart_drawer cd
      LEFT JOIN cart_drawer_config cdc ON cdc.shop_domain = cd.shop
      WHERE cd.shop = ?
      LIMIT 1`, [shop]);
    const row = rows[0];
    if (!row) {
      // The drawer then opens with its built-in defaults (Cart Editor default: on).
      return { status: 200, body: { status: 'error', message: 'No data found for this shop' } };
    }

    const [upsellRows] = await db.execute(
      'SELECT is_enabled, manual_rules FROM upsell_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]
    );
    let result = mergeUpsellSettings(row, upsellRows[0]);
    result = shapeBanner(result, shop, appUrl);

    const planKey = await getPlan(shop);
    result = applyPlanGating(result, planKey);
    result.showWatermark = showWatermarkFor(planKey);
    // Past the plan's monthly orders the storefront features pause until next month
    // (same rule as combo pages and Packs); the drawer then stays off.
    if (!canPublishFeature(planKey, 'cart_drawer') || await isPaused(shop)) {
      result.cartStatus = 0;
    }
    // Shiprocket / COD are not part of this app: the drawer always opens Shopify checkout.
    result.shiprocket_enabled = 0;

    return { status: 200, body: { status: 'success', data: result } };
  } catch (e) {
    console.error('[cart-drawer-storefront] DB error:', String(e?.message || e).slice(0, 200));
    return { status: 500, body: { status: 'error', message: 'Could not load the cart drawer settings.' } };
  }
}

/**
 * One Cart Image Banner picture for the storefront.
 * Returns { status: 404 } | { redirect: url } | { contentType, bytes, current }.
 * `current` = the request named the image's current hash (cache it for a year).
 */
export async function getCartBannerImage(shop, slot, version = '') {
  if (!SHOP_RE.test(shop) || (slot !== 'desktop' && slot !== 'mobile')) return { status: 400 };
  const column = slot === 'mobile' ? 'banner_mobile_image' : 'banner_desktop_image';
  let value = '';
  try {
    const [rows] = await getDb().execute(`SELECT ${column} AS img FROM cart_drawer_config WHERE shop_domain = ? LIMIT 1`, [shop]);
    value = String(rows[0]?.img ?? '');
  } catch (e) {
    console.error('[cart-banner-image]', String(e?.message || e).slice(0, 200)); // column not created yet, DB hiccup
    return { status: 404 };
  }
  if (!value) return { status: 404 };
  if (HTTPS_IMAGE.test(value)) return { redirect: value };
  const m = DATA_IMAGE.exec(value);
  if (!m) return { status: 404 };
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length) return { status: 404 };
  return { contentType: `image/${m[1]}`, bytes, current: imageHash(value) === String(version) };
}

// Storefront analytics. Only these clicks are recorded (what the drawer sends).
export const CLICK_EVENTS = ['checkout_click', 'coupon_click', 'upsell_click'];
const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Records one storefront event. kind 'click' = a tap on Checkout / a coupon
 * (cart_click_events); kind 'session' = a page view in a visitor session
 * (analytics_sessions, one row per session with a page view count).
 * The route checks the shop has this app installed before calling this.
 * Returns { status, body }.
 */
export async function recordCartDrawerEvent(kind, payload) {
  const body = payload && typeof payload === 'object' ? payload : {};
  const shop = String(body.domain || '').trim().toLowerCase();
  const sessionId = body.session_id == null ? null : String(body.session_id);
  if (!SHOP_RE.test(shop)) return { status: 400, body: { status: 'error', message: 'a valid domain is required' } };
  if (sessionId !== null && !SESSION_ID_RE.test(sessionId)) return { status: 400, body: { status: 'error', message: 'invalid session_id' } };

  const db = getDb();
  try {
    if (kind === 'click') {
      const eventType = String(body.event_type || '');
      if (!CLICK_EVENTS.includes(eventType)) return { status: 400, body: { status: 'error', message: 'unknown event_type' } };
      const shopId = Number.isInteger(Number(body.shop_id)) && Number(body.shop_id) > 0 ? Number(body.shop_id) : null;
      await db.execute(
        'INSERT INTO cart_click_events (shop_id, domain, event_type, session_id, created_at) VALUES (?, ?, ?, ?, NOW())',
        [shopId, shop, eventType, sessionId]
      );
      return { status: 200, body: { status: 'success' } };
    }
    if (kind === 'session') {
      if (!sessionId) return { status: 400, body: { status: 'error', message: 'session_id is required' } };
      const pageType = body.page_type == null ? null : String(body.page_type).slice(0, 50);
      await db.execute(
        `INSERT INTO analytics_sessions (shop_domain, session_id, page_type)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE last_seen_at = NOW(), pageview_count = pageview_count + 1`,
        [shop, sessionId, pageType]
      );
      return { status: 200, body: { status: 'success' } };
    }
    return { status: 400, body: { status: 'error', message: 'unknown event kind' } };
  } catch (e) {
    console.error('[cart-drawer-events] DB error:', String(e?.message || e).slice(0, 200));
    return { status: 500, body: { status: 'error', message: 'Could not record the event.' } };
  }
}
