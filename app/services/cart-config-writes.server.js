// Cart Editor save functions, one per settings table the editor writes. The
// editor's HTTP routes (api.cart-drawer-config.jsx, api.progress-bar.jsx,
// api.upsell-settings.jsx, api.coupon-slider-settings.jsx, api.countdown-timer.jsx)
// are thin wrappers around these.
//
// Extracted from BRIX Convert's cart-config-writes.server.js, which also held
// FBT's save functions: those live in fbt-config.server.js here. The AI pairing
// engine behind "AI Recommendations" is FBT's (computeAiPairingRules), imported
// from there so the two can never drift apart.
//
// The one behavior every function here enforces: a field omitted from `patch`
// falls back to the EXISTING DB row, never a hardcoded default, so a caller
// that changes one field never resets the rest of that section.
import { getDb } from './db.server';
import { getShopPlan } from './plan-permissions.server';
import { canPublishFeature } from '../config/plans';
import { shapeAiUpsellRules } from '../utils/fbt-ai.shared';
import { computeAiPairingRules } from './fbt-config.server';
import { fetchCartDrawerRecord, persistCartDrawerRecord } from './cart-drawer-record.server';
import { cleanBannerImage, cleanBannerPlacement, cleanBannerSpacing, DEFAULT_BANNER_PLACEMENT, BANNER_SPACING_DEFAULT } from '../utils/cart-banner.shared';

function flag(v, d = 1) {
  if (v == null) return d;
  return (v === true || v === 1 || v === '1') ? 1 : 0;
}

// v: incoming value (may be undefined/null meaning "not supplied").
// exVal: value already in the DB row (may itself be null/undefined for a
// brand-new shop with no row yet, in which case def is used).
function pick(v, exVal, def) {
  if (v !== undefined && v !== null) return v;
  if (exVal !== undefined && exVal !== null) return exVal;
  return def;
}

function pickFlag(v, exVal, def) {
  if (v !== undefined && v !== null) return flag(v, def);
  if (exVal !== undefined && exVal !== null) return flag(exVal, def);
  return def;
}

// Adds only the columns that are genuinely missing, and issues no
// ALTER TABLE at all when they're all already there.
//
// This matters much more than it looks. `ALTER TABLE ... ADD COLUMN IF NOT
// EXISTS` still has to take an exclusive METADATA LOCK on the table even
// when it changes nothing — and MySQL's lock_wait_timeout defaults to
// 31536000 seconds (a year), so if any other connection is holding even a
// shared lock on that table (an in-flight query, an open transaction), the
// ALTER waits essentially forever. Worse, once an ALTER is queued waiting
// for that lock, every later query on the same table queues behind it, so
// one stuck ALTER freezes the table for every request.
//
// (In BRIX Convert this hung the FBT admin page's Save right after an AI
// Coverage Run, which leaves connections holding locks on fbt_rules.)
//
// Reading information_schema instead takes no lock on the table itself, so
// the normal path is now one cheap SELECT and zero ALTERs, forever.
const ensuredColumnGroups = new Set();
export async function ensureColumns(db, cacheKey, table, defs) {
  if (ensuredColumnGroups.has(cacheKey)) return;
  const [rows] = await db.execute(
    'SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table]
  );
  const existing = new Set(
    (rows || []).map((r) => String(r.COLUMN_NAME ?? r.column_name ?? '').toLowerCase())
  );
  const missing = defs.filter((d) => !existing.has(d.name.toLowerCase()));
  if (missing.length) {
    await db.execute(
      `ALTER TABLE \`${table}\` ${missing.map((d) => `ADD COLUMN ${d.ddl}`).join(', ')}`
    );
  }
  ensuredColumnGroups.add(cacheKey);
}

async function ensureAnnouncementStyleColumns(db) {
  await ensureColumns(db, 'cart_drawer_config.announcement_style', 'cart_drawer_config', [
    { name: 'announcement_bold', ddl: '`announcement_bold` TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'announcement_italic', ddl: '`announcement_italic` TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'announcement_text_align', ddl: "`announcement_text_align` VARCHAR(10) NOT NULL DEFAULT 'center'" },
  ]);
}

// Rotating announcement bar: several messages (JSON array; announcement_text
// stays the first one for older readers), auto-rotate, seconds per message,
// side arrows.
export const ANNOUNCEMENT_MAX_MESSAGES = 10;
async function ensureAnnouncementRotationColumns(db) {
  await ensureColumns(db, 'cart_drawer_config.announcement_rotation', 'cart_drawer_config', [
    { name: 'announcement_messages', ddl: '`announcement_messages` TEXT NULL' },
    { name: 'announcement_auto_rotate', ddl: '`announcement_auto_rotate` TINYINT(1) NOT NULL DEFAULT 1' },
    { name: 'announcement_interval', ddl: '`announcement_interval` TINYINT UNSIGNED NOT NULL DEFAULT 4' },
    { name: 'announcement_show_arrows', ddl: '`announcement_show_arrows` TINYINT(1) NOT NULL DEFAULT 1' },
  ]);
}

// Both announcement column groups (the storefront config reads them all).
export async function ensureAnnouncementColumns(db) {
  await ensureAnnouncementStyleColumns(db);
  await ensureAnnouncementRotationColumns(db);
}

// Messages from a patch: an array of strings (trimmed, max 500 chars each,
// empties dropped, max ANNOUNCEMENT_MAX_MESSAGES) as JSON, or null when none.
function cleanAnnouncementMessages(v) {
  let list = v;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = [list]; } }
  if (!Array.isArray(list)) return null;
  const clean = list
    .map((m) => String(m ?? '').trim().slice(0, 500))
    .filter(Boolean)
    .slice(0, ANNOUNCEMENT_MAX_MESSAGES);
  return clean.length ? JSON.stringify(clean) : null;
}

function cleanAnnouncementInterval(v, def) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.max(2, Math.min(15, n)) : def;
}

// Self-heals the countdown_* columns onto cart_drawer_config the same way
// ensureAnnouncementStyleColumns does — the Cart Drawer's countdown timer had
// no backend at all before this (see plan Phase 2); this is the first write
// path for it, so the schema can't depend on a hand-run migration.
// A milestone's reward product is either given away free (BRIX makes it free at
// checkout via the free gift discount Function) or added at its regular price.
// Self-heals the column like the ones above. Existing tiers default to 'regular' so
// nothing that was already live silently becomes free; 'free' is always an explicit choice.
export async function ensureRewardPricingColumn(db) {
  await ensureColumns(db, 'progress_bar_tiers.reward_pricing', 'progress_bar_tiers', [
    { name: 'reward_pricing', ddl: "`reward_pricing` VARCHAR(10) NOT NULL DEFAULT 'regular'" },
  ]);
}

// A reward product's chosen variant ({ productGid: variantGid }; a product
// not in it gets its first in-stock variant) and the merchant's own text for
// the gift row's badge (empty = the drawer's FREE / REWARD).
export const REWARD_BADGE_MAX = 30;
export async function ensureRewardVariantColumns(db) {
  await ensureColumns(db, 'progress_bar_tiers.reward_variants', 'progress_bar_tiers', [
    { name: 'reward_variants', ddl: '`reward_variants` TEXT NULL' },
    { name: 'reward_badge_label', ddl: '`reward_badge_label` VARCHAR(30) NULL' },
  ]);
}

// { productGid: variantGid } with Shopify GIDs only, limited to the tier's
// own products; JSON or null.
function cleanRewardVariants(v, products) {
  let map = v;
  if (typeof map === 'string') { try { map = JSON.parse(map); } catch { map = null; } }
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const allowed = new Set((products || []).map(String));
  const out = {};
  for (const [pid, vid] of Object.entries(map)) {
    if (!allowed.has(String(pid))) continue;
    if (/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(String(vid || ''))) out[pid] = String(vid);
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

// The line under a free gift's title in the drawer ('' = the default text).
export const REWARD_NOTE_MAX = 80;
export async function ensureRewardNoteColumn(db) {
  await ensureColumns(db, 'progress_bar_tiers.reward_note', 'progress_bar_tiers', [
    { name: 'reward_note', ddl: '`reward_note` VARCHAR(80) NULL' },
  ]);
}
function cleanRewardNote(v) {
  const s = String(v ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, REWARD_NOTE_MAX);
  return s || null;
}

function cleanRewardBadge(v) {
  const s = String(v ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, REWARD_BADGE_MAX);
  return s || null;
}

export async function ensureCountdownTimerColumns(db) {
  await ensureColumns(db, 'cart_drawer_config.countdown', 'cart_drawer_config', [
    { name: 'countdown_enabled', ddl: '`countdown_enabled` TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'countdown_mode', ddl: "`countdown_mode` VARCHAR(10) NOT NULL DEFAULT 'session'" },
    { name: 'countdown_hours', ddl: '`countdown_hours` INT NOT NULL DEFAULT 0' },
    { name: 'countdown_minutes', ddl: '`countdown_minutes` INT NOT NULL DEFAULT 15' },
    { name: 'countdown_label', ddl: "`countdown_label` VARCHAR(255) NOT NULL DEFAULT 'Offer expires in'" },
    { name: 'countdown_expired_label', ddl: "`countdown_expired_label` VARCHAR(255) NOT NULL DEFAULT 'Offer expired!'" },
    { name: 'countdown_bg_color', ddl: "`countdown_bg_color` VARCHAR(20) NOT NULL DEFAULT '#fef2f2'" },
    { name: 'countdown_text_color', ddl: "`countdown_text_color` VARCHAR(20) NOT NULL DEFAULT '#991b1b'" },
    { name: 'countdown_accent_color', ddl: "`countdown_accent_color` VARCHAR(20) NOT NULL DEFAULT '#dc2626'" },
    { name: 'countdown_show_on_products', ddl: '`countdown_show_on_products` TINYINT(1) NOT NULL DEFAULT 1' },
    { name: 'countdown_show_on_coupons', ddl: '`countdown_show_on_coupons` TINYINT(1) NOT NULL DEFAULT 1' },
    { name: 'countdown_coupon_code', ddl: '`countdown_coupon_code` VARCHAR(100) NULL' },
    { name: 'countdown_coupon_mode', ddl: "`countdown_coupon_mode` VARCHAR(10) NOT NULL DEFAULT 'manual'" },
  ]);
}

// Cart Image Banner (Cart Editor "Image Banner" section). Images are https
// URLs or browser-compressed data URLs, so MEDIUMTEXT; the storefront never
// receives the data itself (save_cart_drawer.php hands it a cart_banner_image.php URL).
export async function ensureBannerColumns(db) {
  await ensureColumns(db, 'cart_drawer_config.banner', 'cart_drawer_config', [
    { name: 'banner_enabled', ddl: '`banner_enabled` TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'banner_desktop_image', ddl: '`banner_desktop_image` MEDIUMTEXT NULL' },
    { name: 'banner_mobile_image', ddl: '`banner_mobile_image` MEDIUMTEXT NULL' },
    { name: 'banner_placement', ddl: "`banner_placement` VARCHAR(20) NOT NULL DEFAULT 'above_progress'" },
    { name: 'banner_alt', ddl: '`banner_alt` VARCHAR(160) NULL' },
    { name: 'banner_margin_top', ddl: '`banner_margin_top` TINYINT UNSIGNED NOT NULL DEFAULT 12' },
    { name: 'banner_margin_bottom', ddl: '`banner_margin_bottom` TINYINT UNSIGNED NOT NULL DEFAULT 12' },
  ]);
}

// A banner image from a patch: undefined = not supplied (keep what's stored),
// '' / null = remove it, anything else must be a valid image or it's dropped.
function pickBannerImage(v, exVal) {
  if (v === undefined) return exVal ?? null;
  if (v === null || v === '') return null;
  return cleanBannerImage(v) ?? exVal ?? null;
}

// ── Cart Drawer Config (design/general/header/announcements/emptyCart/checkoutButton/customCSS) ──

export async function saveCartDrawerConfig(shop, planKey, patch) {
  const db = getDb();
  await ensureAnnouncementStyleColumns(db);
  await ensureAnnouncementRotationColumns(db);
  await ensureBannerColumns(db);

  const [exRows] = await db.execute(
    'SELECT * FROM cart_drawer_config WHERE shop_domain = ? LIMIT 1', [shop]
  );
  const ex = exRows[0] || {};

  // announcement_text is always the first message. A caller sending only the
  // text (the AI's update_announcement_bar) changes the first message and
  // keeps the rest.
  let announcementMessages;
  let announcementText;
  if (patch.announcement_messages !== undefined) {
    announcementMessages = cleanAnnouncementMessages(patch.announcement_messages);
    announcementText = announcementMessages ? JSON.parse(announcementMessages)[0] : pick(patch.announcement_text, null, null);
  } else {
    announcementText = pick(patch.announcement_text, ex.announcement_text, null);
    const stored = ex.announcement_messages ? (JSON.parse(cleanAnnouncementMessages(ex.announcement_messages) || '[]')) : [];
    if (patch.announcement_text !== undefined && stored.length) {
      stored[0] = String(announcementText ?? '').trim();
      announcementMessages = cleanAnnouncementMessages(stored);
    } else {
      announcementMessages = ex.announcement_messages ?? null;
    }
  }

  // Custom CSS is 'locked' on Free — always forced to null on save when not
  // publishable, regardless of what's already stored (matches the original
  // route's enforcement: Free shops can never have a persisted custom_css).
  const customCssAllowed = canPublishFeature(planKey, 'custom_css');
  const customCss = customCssAllowed ? pick(patch.custom_css, ex.custom_css, null) : null;

  await db.execute(`
    INSERT INTO cart_drawer_config (
      shop_domain, is_enabled,
      checkout_button_text, checkout_footer_text,
      checkout_button_bg_color, checkout_button_text_color, checkout_button_border_radius,
      custom_css,
      announcement_enabled, announcement_text, announcement_bg_color,
      announcement_text_color, announcement_font_size, announcement_bold, announcement_italic, announcement_text_align,
      announcement_messages, announcement_auto_rotate, announcement_interval, announcement_show_arrows,
      open_on_add, open_on_icon_click, position,
      header_title, header_close_style, header_bg_color, header_text_color, header_border_bottom,
      design_width, design_border_radius, design_shadow, design_animation,
      empty_cart_message, empty_cart_show_continue_shopping, empty_cart_show_recommendations,
      banner_enabled, banner_desktop_image, banner_mobile_image, banner_placement, banner_alt,
      banner_margin_top, banner_margin_bottom
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE
      is_enabled                        = VALUES(is_enabled),
      checkout_button_text              = VALUES(checkout_button_text),
      checkout_footer_text              = VALUES(checkout_footer_text),
      checkout_button_bg_color          = VALUES(checkout_button_bg_color),
      checkout_button_text_color        = VALUES(checkout_button_text_color),
      checkout_button_border_radius     = VALUES(checkout_button_border_radius),
      custom_css                        = VALUES(custom_css),
      announcement_enabled              = VALUES(announcement_enabled),
      announcement_text                 = VALUES(announcement_text),
      announcement_bg_color             = VALUES(announcement_bg_color),
      announcement_text_color           = VALUES(announcement_text_color),
      announcement_font_size            = VALUES(announcement_font_size),
      announcement_bold                 = VALUES(announcement_bold),
      announcement_italic               = VALUES(announcement_italic),
      announcement_text_align           = VALUES(announcement_text_align),
      announcement_messages             = VALUES(announcement_messages),
      announcement_auto_rotate          = VALUES(announcement_auto_rotate),
      announcement_interval             = VALUES(announcement_interval),
      announcement_show_arrows          = VALUES(announcement_show_arrows),
      open_on_add                      = VALUES(open_on_add),
      open_on_icon_click                = VALUES(open_on_icon_click),
      position                          = VALUES(position),
      header_title                      = VALUES(header_title),
      header_close_style                = VALUES(header_close_style),
      header_bg_color                   = VALUES(header_bg_color),
      header_text_color                 = VALUES(header_text_color),
      header_border_bottom              = VALUES(header_border_bottom),
      design_width                      = VALUES(design_width),
      design_border_radius              = VALUES(design_border_radius),
      design_shadow                     = VALUES(design_shadow),
      design_animation                  = VALUES(design_animation),
      empty_cart_message                = VALUES(empty_cart_message),
      empty_cart_show_continue_shopping = VALUES(empty_cart_show_continue_shopping),
      empty_cart_show_recommendations   = VALUES(empty_cart_show_recommendations),
      banner_enabled                    = VALUES(banner_enabled),
      banner_desktop_image              = VALUES(banner_desktop_image),
      banner_mobile_image               = VALUES(banner_mobile_image),
      banner_placement                  = VALUES(banner_placement),
      banner_alt                        = VALUES(banner_alt),
      banner_margin_top                 = VALUES(banner_margin_top),
      banner_margin_bottom              = VALUES(banner_margin_bottom),
      updated_at                        = CURRENT_TIMESTAMP(3)
  `, [
    shop,
    pickFlag(patch.is_enabled, ex.is_enabled, 1),
    pick(patch.checkout_button_text, ex.checkout_button_text, 'Checkout Now'),
    pick(patch.checkout_footer_text, ex.checkout_footer_text, 'Shipping and taxes calculated at checkout'),
    pick(patch.checkout_button_bg_color, ex.checkout_button_bg_color, '#111827'),
    pick(patch.checkout_button_text_color, ex.checkout_button_text_color, '#ffffff'),
    pick(patch.checkout_button_border_radius, ex.checkout_button_border_radius, 4),
    customCss,
    pickFlag(patch.announcement_enabled, ex.announcement_enabled, 0),
    announcementText,
    pick(patch.announcement_bg_color, ex.announcement_bg_color, '#111827'),
    pick(patch.announcement_text_color, ex.announcement_text_color, '#ffffff'),
    pick(patch.announcement_font_size, ex.announcement_font_size, 13),
    pickFlag(patch.announcement_bold, ex.announcement_bold, 0),
    pickFlag(patch.announcement_italic, ex.announcement_italic, 0),
    pick(patch.announcement_text_align, ex.announcement_text_align, 'center'),
    announcementMessages,
    pickFlag(patch.announcement_auto_rotate, ex.announcement_auto_rotate, 1),
    cleanAnnouncementInterval(patch.announcement_interval, cleanAnnouncementInterval(ex.announcement_interval, 4)),
    pickFlag(patch.announcement_show_arrows, ex.announcement_show_arrows, 1),
    pickFlag(patch.open_on_add, ex.open_on_add, 1),
    pickFlag(patch.open_on_icon_click, ex.open_on_icon_click, 1),
    pick(patch.position, ex.position, 'right'),
    pick(patch.header_title, ex.header_title, 'Your Cart'),
    pick(patch.header_close_style, ex.header_close_style, 'icon'),
    pick(patch.header_bg_color, ex.header_bg_color, '#ffffff'),
    pick(patch.header_text_color, ex.header_text_color, '#1a1a1a'),
    pickFlag(patch.header_border_bottom, ex.header_border_bottom, 1),
    pick(patch.design_width, ex.design_width, 'normal'),
    pick(patch.design_border_radius, ex.design_border_radius, 8),
    pickFlag(patch.design_shadow, ex.design_shadow, 1),
    pick(patch.design_animation, ex.design_animation, 'slide'),
    pick(patch.empty_cart_message, ex.empty_cart_message, 'Your cart is empty'),
    pickFlag(patch.empty_cart_show_continue_shopping, ex.empty_cart_show_continue_shopping, 1),
    pickFlag(patch.empty_cart_show_recommendations, ex.empty_cart_show_recommendations, 1),
    pickFlag(patch.banner_enabled, ex.banner_enabled, 0),
    pickBannerImage(patch.banner_desktop_image, ex.banner_desktop_image),
    pickBannerImage(patch.banner_mobile_image, ex.banner_mobile_image),
    cleanBannerPlacement(pick(patch.banner_placement, ex.banner_placement, DEFAULT_BANNER_PLACEMENT)),
    patch.banner_alt !== undefined ? (String(patch.banner_alt || '').trim().slice(0, 160) || null) : (ex.banner_alt ?? null),
    // Missing or junk keeps what's stored (the default for a new row).
    cleanBannerSpacing(patch.banner_margin_top, cleanBannerSpacing(ex.banner_margin_top, BANNER_SPACING_DEFAULT)),
    cleanBannerSpacing(patch.banner_margin_bottom, cleanBannerSpacing(ex.banner_margin_bottom, BANNER_SPACING_DEFAULT)),
  ]);

  const [rows] = await db.execute(
    'SELECT * FROM cart_drawer_config WHERE shop_domain = ? LIMIT 1', [shop]
  );
  return rows[0] || null;
}

// ── Progress Bar ──

export async function fetchProgressBar(db, shop) {
  const [rows] = await db.execute(
    'SELECT * FROM progress_bar_settings WHERE shop_domain = ? LIMIT 1', [shop]
  );
  const settings = rows[0] || null;
  if (!settings) return null;
  const [tierRows] = await db.execute(
    'SELECT * FROM progress_bar_tiers WHERE settings_id = ? AND is_active = 1 ORDER BY sort_order ASC',
    [settings.id]
  );
  settings.tiers = tierRows.map((t) => ({
    ...t,
    reward_products: t.reward_products
      ? (typeof t.reward_products === 'string'
          ? (() => { try { return JSON.parse(t.reward_products); } catch { return []; } })()
          : t.reward_products)
      : [],
    reward_variants: t.reward_variants
      ? (typeof t.reward_variants === 'string'
          ? (() => { try { return JSON.parse(t.reward_variants) || {}; } catch { return {}; } })()
          : t.reward_variants)
      : {},
  }));
  return settings;
}

// The free gift checkout discount's last sync result (reward-gift-shopify.server.js
// syncRewardGiftDiscount: state not_needed | active | not_deployed | inactive | failed),
// kept so Home can show whether free gifts are really free at checkout.
export async function ensureGiftDiscountColumns(db) {
  await ensureColumns(db, 'progress_bar_settings.gift_discount', 'progress_bar_settings', [
    { name: 'gift_discount_state', ddl: '`gift_discount_state` VARCHAR(16) NULL' },
    { name: 'gift_discount_message', ddl: '`gift_discount_message` VARCHAR(255) NULL' },
  ]);
}

export async function saveGiftDiscountState(shop, result) {
  if (!result) return;
  const db = getDb();
  await ensureGiftDiscountColumns(db);
  await db.execute(
    'UPDATE progress_bar_settings SET gift_discount_state = ?, gift_discount_message = ? WHERE shop_domain = ?',
    [String(result.state || '').slice(0, 16) || null, String(result.message || '').slice(0, 255) || null, shop]
  );
}

// `patch.tiers` must be OMITTED (not an empty array) to preserve the existing
// tier ladder — only ever pass it from a caller that explicitly means to
// replace every tier (the manual editor's full save, or the AI's
// update_progress_bar_tiers tool). update_progress_bar / set_progress_bar_goal
// must never pass `tiers` at all.
export async function saveProgressBarSettings(shop, planKey, patch) {
  const db = getDb();
  await ensureRewardPricingColumn(db);
  await ensureRewardVariantColumns(db);
  await ensureRewardNoteColumn(db);
  const ex = (await fetchProgressBar(db, shop)) || {};

  const progressBarAllowed = canPublishFeature(planKey, 'progress_bar');
  const confettiAllowed = canPublishFeature(planKey, 'confetti');

  const isEnabled = progressBarAllowed ? pickFlag(patch.is_enabled, ex.is_enabled, 0) : 0;
  const enableConfetti = confettiAllowed ? pickFlag(patch.enable_confetti, ex.enable_confetti, 1) : 0;

  await db.execute(`
    INSERT INTO progress_bar_settings
      (shop_domain, is_enabled, mode, show_on_empty, bar_background_color,
       bar_foreground_color, icon_color, border_radius, placement,
       completion_text, completion_text_color, enable_confetti)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE
      is_enabled            = VALUES(is_enabled),
      mode                  = VALUES(mode),
      show_on_empty         = VALUES(show_on_empty),
      bar_background_color  = VALUES(bar_background_color),
      bar_foreground_color  = VALUES(bar_foreground_color),
      icon_color            = VALUES(icon_color),
      border_radius         = VALUES(border_radius),
      placement             = VALUES(placement),
      completion_text       = VALUES(completion_text),
      completion_text_color = VALUES(completion_text_color),
      enable_confetti       = VALUES(enable_confetti),
      updated_at            = CURRENT_TIMESTAMP(3)
  `, [
    shop,
    isEnabled,
    pick(patch.mode, ex.mode, 'amount'),
    pickFlag(patch.show_on_empty, ex.show_on_empty, 1),
    pick(patch.bar_background_color, ex.bar_background_color, '#e5e7eb'),
    pick(patch.bar_foreground_color, ex.bar_foreground_color, '#10b981'),
    pick(patch.icon_color, ex.icon_color, '#2563eb'),
    pick(patch.border_radius, ex.border_radius, 8),
    pick(patch.placement, ex.placement, 'top'),
    pick(patch.completion_text, ex.completion_text, "You've unlocked free shipping!"),
    pick(patch.completion_text_color, ex.completion_text_color, '#10b981'),
    enableConfetti,
  ]);

  if (Array.isArray(patch.tiers)) {
    const [idRows] = await db.execute(
      'SELECT id FROM progress_bar_settings WHERE shop_domain = ?', [shop]
    );
    const settingsId = idRows[0]?.id;
    if (settingsId) {
      await db.execute('DELETE FROM progress_bar_tiers WHERE settings_id = ?', [settingsId]);
      for (let i = 0; i < patch.tiers.length; i++) {
        const t = patch.tiers[i];
        const products = t.products?.length ? JSON.stringify(t.products) : null;
        await db.execute(`
          INSERT INTO progress_bar_tiers
            (shop_domain, settings_id, min_value, min_quantity, description,
             reward_type, icon_type, icon_preset, icon_custom_svg, reward_products, reward_pricing,
             reward_variants, reward_badge_label, reward_note, is_active, sort_order)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)
        `, [
          shop, settingsId,
          t.min_value ?? t.minValue ?? 0,
          t.min_quantity ?? t.minQuantity ?? 0,
          t.description ?? 'Milestone',
          t.reward_type || t.rewardType || 'free_shipping',
          t.icon_type ?? t.iconType ?? 'preset',
          t.icon_preset ?? t.iconPreset ?? 'gift',
          t.icon_custom_svg ?? t.iconCustomSvg ?? null,
          products,
          (t.reward_pricing ?? t.rewardPricing) === 'free' ? 'free' : 'regular',
          // A caller that doesn't send these (the AI's tier tools) keeps what
          // the tier in the same place had.
          cleanRewardVariants(t.reward_variants ?? t.rewardVariants ?? ex.tiers?.[i]?.reward_variants, t.products),
          cleanRewardBadge(t.reward_badge_label !== undefined || t.rewardBadgeLabel !== undefined
            ? (t.reward_badge_label ?? t.rewardBadgeLabel)
            : ex.tiers?.[i]?.reward_badge_label),
          cleanRewardNote(t.reward_note !== undefined || t.rewardNote !== undefined
            ? (t.reward_note ?? t.rewardNote)
            : ex.tiers?.[i]?.reward_note),
          i,
        ]);
      }
    }
  }

  // Upserts only the first/primary tier (by sort_order) in place — used by
  // set_progress_bar_goal / the old enableGoalBar convenience path. Mutually
  // exclusive with patch.tiers in practice (callers pass one or the other).
  if (patch.goalAmount !== undefined && patch.goalAmount !== null && patch.goalAmount > 0 && !Array.isArray(patch.tiers)) {
    const [idRows] = await db.execute('SELECT id FROM progress_bar_settings WHERE shop_domain = ?', [shop]);
    const settingsId = idRows[0]?.id;
    if (settingsId) {
      const [existingTierRows] = await db.execute(
        'SELECT id, reward_type, icon_preset, reward_pricing FROM progress_bar_tiers WHERE settings_id = ? ORDER BY sort_order ASC LIMIT 1', [settingsId]
      );
      const existingTier = existingTierRows[0];
      const tierId = existingTier?.id;
      // A caller changing only the goal amount (e.g. set_progress_bar_goal
      // with no rewardType) must not reset an already-configured reward —
      // fall back to the existing tier's own value, same as every other
      // field in this function, before falling back to a hardcoded default.
      const rewardType = patch.rewardType ?? existingTier?.reward_type ?? 'free_shipping';
      const iconPreset = patch.iconPreset ?? existingTier?.icon_preset ?? 'shipping';
      // `patch.rewardProducts` omitted = keep the tier's Reward Products as they
      // are; an array (including an empty one) replaces them.
      const setProducts = Array.isArray(patch.rewardProducts);
      const productsJson = setProducts && patch.rewardProducts.length ? JSON.stringify(patch.rewardProducts) : null;
      // `patch.rewardPricing` omitted = keep the tier's existing pricing choice.
      const rewardPricing = patch.rewardPricing === 'regular' ? 'regular' : patch.rewardPricing === 'free' ? 'free' : (existingTier?.reward_pricing ?? 'regular');
      if (tierId) {
        await db.execute(`
          UPDATE progress_bar_tiers
          SET min_value = ?, reward_type = ?, icon_preset = ?, reward_pricing = ?, ${setProducts ? 'reward_products = ?, ' : ''}updated_at = CURRENT_TIMESTAMP(3)
          WHERE id = ?
        `, [patch.goalAmount, rewardType, iconPreset, rewardPricing, ...(setProducts ? [productsJson] : []), tierId]);
      } else {
        await db.execute(`
          INSERT INTO progress_bar_tiers
            (shop_domain, settings_id, min_value, reward_type, icon_preset, reward_products, reward_pricing, is_active, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0)
        `, [shop, settingsId, patch.goalAmount, rewardType, iconPreset, productsJson, rewardPricing]);
      }
    }
  }

  return fetchProgressBar(db, shop);
}

// ── Upsell Widget Settings ──

function parseManualRules(row) {
  if (!row) return row;
  try {
    row.manual_rules = row.manual_rules ? JSON.parse(row.manual_rules) : [];
  } catch {
    row.manual_rules = [];
  }
  return row;
}

// `patch.manualRules` must be OMITTED (not an empty array) to preserve
// existing rules — the original route's bug (writing NULL whenever
// manualRules wasn't sent) is fixed here by falling back to the existing
// JSON column rather than to null.
// The upsell row's own colours: Add button (or follow the checkout button,
// the default and what every drawer did before), product title, price.
async function ensureUpsellColorColumns(db) {
  await ensureColumns(db, 'upsell_widget_settings.colors', 'upsell_widget_settings', [
    { name: 'button_follow_checkout', ddl: '`button_follow_checkout` TINYINT(1) NOT NULL DEFAULT 1' },
    { name: 'product_title_color', ddl: '`product_title_color` VARCHAR(20) NULL' },
    { name: 'price_color', ddl: '`price_color` VARCHAR(20) NULL' },
  ]);
}

export async function saveUpsellWidgetSettings(shop, planKey, patch) {
  const db = getDb();
  await ensureUpsellColorColumns(db);
  const [exRows] = await db.execute(
    'SELECT * FROM upsell_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]
  );
  const ex = parseManualRules(exRows[0] || {}) || {};

  const manualRules = Array.isArray(patch.manualRules)
    ? JSON.stringify(patch.manualRules)
    : (Array.isArray(ex.manual_rules) ? JSON.stringify(ex.manual_rules) : null);

  await db.execute(`
    INSERT INTO upsell_widget_settings
      (shop_domain, is_enabled, title, title_color, title_font_weight,
       show_on_empty_cart, layout, button_text, button_bg_color, button_text_color,
       button_border_radius, show_price, position, display_limit, active_template, manual_rules,
       button_follow_checkout, product_title_color, price_color)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE
      button_follow_checkout = VALUES(button_follow_checkout),
      product_title_color = VALUES(product_title_color),
      price_color         = VALUES(price_color),
      is_enabled          = VALUES(is_enabled),
      title               = VALUES(title),
      title_color         = VALUES(title_color),
      title_font_weight   = VALUES(title_font_weight),
      show_on_empty_cart  = VALUES(show_on_empty_cart),
      layout              = VALUES(layout),
      button_text         = VALUES(button_text),
      button_bg_color     = VALUES(button_bg_color),
      button_text_color   = VALUES(button_text_color),
      button_border_radius= VALUES(button_border_radius),
      show_price          = VALUES(show_price),
      position            = VALUES(position),
      display_limit       = VALUES(display_limit),
      active_template     = VALUES(active_template),
      manual_rules        = VALUES(manual_rules),
      updated_at          = CURRENT_TIMESTAMP(3)
  `, [
    shop,
    pickFlag(patch.is_enabled, ex.is_enabled, 0),
    pick(patch.title, ex.title, 'Recommended for you'),
    pick(patch.title_color, ex.title_color, '#111827'),
    pick(patch.title_font_weight, ex.title_font_weight, 700),
    pickFlag(patch.show_on_empty_cart, ex.show_on_empty_cart, 0),
    pick(patch.layout, ex.layout, 'grid'),
    pick(patch.button_text, ex.button_text, 'Add to Cart'),
    pick(patch.button_bg_color, ex.button_bg_color, '#111827'),
    pick(patch.button_text_color, ex.button_text_color, '#ffffff'),
    pick(patch.button_border_radius, ex.button_border_radius, 6),
    pickFlag(patch.show_price, ex.show_price, 1),
    pick(patch.position, ex.position, 'bottom'),
    pick(patch.display_limit, ex.display_limit, 3),
    pick(patch.active_template ?? patch.layout, ex.active_template, 'grid'),
    manualRules,
    pickFlag(patch.button_follow_checkout, ex.button_follow_checkout, 1),
    pick(patch.product_title_color, ex.product_title_color, null),
    pick(patch.price_color, ex.price_color, null),
  ]);

  const [rows] = await db.execute(
    'SELECT * FROM upsell_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]
  );
  return parseManualRules(rows[0] || null);
}

// ── Coupon Slider (already-safe reference implementation, extracted as-is) ──

function parseSelectedCoupons(row) {
  if (!row) return row;
  try {
    row.selected_coupons = row.selected_coupons ? JSON.parse(row.selected_coupons) : [];
  } catch {
    row.selected_coupons = [];
  }
  return row;
}

export async function saveCouponSliderSettings(shop, planKey, patch) {
  const db = getDb();
  const [exRows] = await db.execute(
    'SELECT * FROM coupon_slider_settings WHERE shop_domain = ? LIMIT 1', [shop]
  );
  const ex = exRows[0] || {};

  const countdownAllowed = canPublishFeature(planKey, 'open_countdown');
  const couponLockPublishable = canPublishFeature(planKey, 'coupon_lock_pro');

  const selectedCouponsArr = Array.isArray(patch.selectedCoupons)
    ? (countdownAllowed ? patch.selectedCoupons : patch.selectedCoupons.map((c) => ({ ...c, timerEnabled: false })))
    : null;
  const selectedCoupons = selectedCouponsArr ? JSON.stringify(selectedCouponsArr) : (ex.selected_coupons ?? null);

  await db.execute(`
    INSERT INTO coupon_slider_settings
      (shop_domain, is_enabled, selected_template, title_text, title_color,
       title_font_size, title_font_weight, title_alignment, section_bg_color,
       card_bg_color, card_border_color, card_border_width, card_border_radius,
       card_shadow, auto_slide, slide_interval, position, layout, selected_coupons)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE
      is_enabled        = VALUES(is_enabled),
      selected_template = VALUES(selected_template),
      title_text        = VALUES(title_text),
      title_color       = VALUES(title_color),
      title_font_size   = VALUES(title_font_size),
      title_font_weight = VALUES(title_font_weight),
      title_alignment   = VALUES(title_alignment),
      section_bg_color  = VALUES(section_bg_color),
      card_bg_color     = VALUES(card_bg_color),
      card_border_color = VALUES(card_border_color),
      card_border_width = VALUES(card_border_width),
      card_border_radius= VALUES(card_border_radius),
      card_shadow       = VALUES(card_shadow),
      auto_slide        = VALUES(auto_slide),
      slide_interval    = VALUES(slide_interval),
      position          = VALUES(position),
      layout            = VALUES(layout),
      selected_coupons  = VALUES(selected_coupons),
      updated_at        = CURRENT_TIMESTAMP(3)
  `, [
    shop,
    couponLockPublishable ? pickFlag(patch.is_enabled, ex.is_enabled, 0) : 0,
    pick(patch.selected_template ?? patch.template, ex.selected_template, 'template1'),
    pick(patch.title_text ?? patch.sectionTitle, ex.title_text, 'Apply Coupon'),
    pick(patch.title_color ?? patch.titleColor, ex.title_color, '#1e293b'),
    pick(patch.title_font_size ?? patch.titleFontSize, ex.title_font_size, 14),
    pick(patch.title_font_weight, ex.title_font_weight, 700),
    pick(patch.title_alignment ?? patch.titleTextAlign, ex.title_alignment, 'left'),
    pick(patch.section_bg_color, ex.section_bg_color, '#ffffff'),
    pick(patch.card_bg_color, ex.card_bg_color, '#ffffff'),
    pick(patch.card_border_color, ex.card_border_color, '#e5e7eb'),
    pick(patch.card_border_width, ex.card_border_width, 1),
    pick(patch.card_border_radius, ex.card_border_radius, 8),
    pickFlag(patch.card_shadow, ex.card_shadow, 0),
    pickFlag(patch.auto_slide, ex.auto_slide, 0),
    pick(patch.slide_interval, ex.slide_interval, 5),
    pick(patch.position, ex.position, 'above_cart'),
    pick(patch.layout, ex.layout, 'grid'),
    selectedCoupons,
  ]);

  const [rows] = await db.execute(
    'SELECT * FROM coupon_slider_settings WHERE shop_domain = ? LIMIT 1', [shop]
  );
  return parseSelectedCoupons(rows[0] || null);
}

// The Upsell widget's own "AI Recommendations" — was previously a bare LLM
// call (api.upsell-ai-suggestions.jsx) that asked a model to freely pick a
// flat count of "good upsells" from up to 100 catalog products with zero
// grounding in real purchase behavior, and applied every pick as a blanket
// triggerType:'all' rule — shown on every cart regardless of what's actually
// in it, never genuinely "matching" the product the shopper just added. Now
// reuses the exact same real engine as FBT's AI Coverage Run
// (computeAiPairingRules) and produces one rule per catalog product, so the
// storefront (renderUpsellSectionAsync in cart_drawer_inline.js, which
// already only matches a rule when its triggerProductIds is in the cart)
// actually shows a genuinely-paired product for whatever was added — the
// exact "like FBT" behavior asked for.
//
// upsell_widget_settings.manual_rules is a single undifferentiated JSON
// array with no source column (unlike fbt_rules) — AI-generated rules are
// tagged aiGenerated:true on the rule object itself so a later regenerate
// can replace only those, never a merchant's own hand-built rules.
export async function generateAiUpsellRules(admin, shop, planKey, countPerProduct) {
  const db = getDb();

  const { rules, covered, totalProducts, productsSkipped, truncated } = await computeAiPairingRules(admin, shop, countPerProduct);

  const aiRules = shapeAiUpsellRules(rules);

  const [exRows] = await db.execute('SELECT manual_rules FROM upsell_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]);
  let existingRules = [];
  try { existingRules = exRows[0]?.manual_rules ? JSON.parse(exRows[0].manual_rules) : []; } catch { existingRules = []; }
  const keptManualRules = (Array.isArray(existingRules) ? existingRules : []).filter((r) => !r?.aiGenerated);
  const nextManualRules = [...keptManualRules, ...aiRules];

  const settings = await saveUpsellWidgetSettings(shop, planKey, { manualRules: nextManualRules });
  const modeSaved = await saveUpsellAiMode(shop, planKey, nextManualRules);

  return { totalProducts, productsCovered: covered, productsSkipped, truncated, rules: aiRules, settings, modeSaved };
}

// Generating AI recommendations means the upsell runs in AI mode. The mode
// lives only in the drawer's own blob (cart_drawer.upsell_data `useAI`: what
// the storefront and the Cart Editor's reload read), which only the editor's
// Save used to write, and the editor marks the page saved after a generate,
// so the mode fell back to Manual on refresh and on the storefront. Returns
// whether it was saved (else the editor keeps Save lit, and its Save stores
// the mode). Never throws: the rules are already saved.
// The record is read straight from the database (cart-drawer-record.server.js),
// not from a plan-trimmed storefront copy, so writing it back changes nothing
// else. A shop with no record yet gets one from the editor's own Save.
export async function saveUpsellAiMode(shop, planKey, manualRules) {
  try {
    const existing = await fetchCartDrawerRecord(shop);
    if (!existing) return false;
    let up = existing.upsell_data;
    if (typeof up === 'string') { try { up = JSON.parse(up || '{}'); } catch { up = {}; } }
    if (!up || typeof up !== 'object' || Array.isArray(up)) up = {};
    const result = await persistCartDrawerRecord(shop, { ...existing, upsell_data: JSON.stringify({ ...up, useAI: true, upsellMode: 'ai', manualRules }) }, { planKey });
    return Boolean(result?.ok);
  } catch (e) {
    console.warn('[upsell-ai] could not save AI mode:', String(e?.message || e).slice(0, 200));
    return false;
  }
}

// ── Countdown Timer (cart drawer's own — distinct from the Product Widget's
// separately-shipped countdown, which lives on cart_drawer.countdown_data) ──

function shapeCountdownRow(row) {
  if (!row) return null;
  return {
    enabled: !!row.countdown_enabled,
    mode: row.countdown_mode,
    hours: row.countdown_hours,
    minutes: row.countdown_minutes,
    label: row.countdown_label,
    expiredLabel: row.countdown_expired_label,
    bgColor: row.countdown_bg_color,
    textColor: row.countdown_text_color,
    accentColor: row.countdown_accent_color,
    showOnProducts: !!row.countdown_show_on_products,
    showOnCoupons: !!row.countdown_show_on_coupons,
    couponCode: row.countdown_coupon_code,
    couponMode: row.countdown_coupon_mode,
  };
}

export async function saveCountdownTimerSettings(shop, planKey, patch) {
  const db = getDb();
  await ensureCountdownTimerColumns(db);

  const [exRows] = await db.execute(
    'SELECT countdown_enabled, countdown_mode, countdown_hours, countdown_minutes, countdown_label, countdown_expired_label, countdown_bg_color, countdown_text_color, countdown_accent_color, countdown_show_on_products, countdown_show_on_coupons, countdown_coupon_code, countdown_coupon_mode FROM cart_drawer_config WHERE shop_domain = ? LIMIT 1',
    [shop]
  );
  const ex = exRows[0] || {};

  // Countdown timer shares no existing plan-gate key of its own — treated as
  // part of the base cart-editor surface (unlike progress_bar/custom_css,
  // which are explicit FEATURES entries). Revisit if a dedicated gate is
  // introduced later.
  await db.execute(`
    INSERT INTO cart_drawer_config (
      shop_domain, countdown_enabled, countdown_mode, countdown_hours, countdown_minutes,
      countdown_label, countdown_expired_label, countdown_bg_color, countdown_text_color,
      countdown_accent_color, countdown_show_on_products, countdown_show_on_coupons,
      countdown_coupon_code, countdown_coupon_mode
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE
      countdown_enabled           = VALUES(countdown_enabled),
      countdown_mode               = VALUES(countdown_mode),
      countdown_hours               = VALUES(countdown_hours),
      countdown_minutes             = VALUES(countdown_minutes),
      countdown_label               = VALUES(countdown_label),
      countdown_expired_label       = VALUES(countdown_expired_label),
      countdown_bg_color            = VALUES(countdown_bg_color),
      countdown_text_color          = VALUES(countdown_text_color),
      countdown_accent_color        = VALUES(countdown_accent_color),
      countdown_show_on_products    = VALUES(countdown_show_on_products),
      countdown_show_on_coupons     = VALUES(countdown_show_on_coupons),
      countdown_coupon_code         = VALUES(countdown_coupon_code),
      countdown_coupon_mode         = VALUES(countdown_coupon_mode),
      updated_at                    = CURRENT_TIMESTAMP(3)
  `, [
    shop,
    pickFlag(patch.enabled, ex.countdown_enabled, 0),
    pick(patch.mode, ex.countdown_mode, 'session'),
    pick(patch.hours, ex.countdown_hours, 0),
    pick(patch.minutes, ex.countdown_minutes, 15),
    pick(patch.label, ex.countdown_label, 'Offer expires in'),
    pick(patch.expiredLabel, ex.countdown_expired_label, 'Offer expired!'),
    pick(patch.bgColor, ex.countdown_bg_color, '#fef2f2'),
    pick(patch.textColor, ex.countdown_text_color, '#991b1b'),
    pick(patch.accentColor, ex.countdown_accent_color, '#dc2626'),
    pickFlag(patch.showOnProducts, ex.countdown_show_on_products, 1),
    pickFlag(patch.showOnCoupons, ex.countdown_show_on_coupons, 1),
    pick(patch.couponCode, ex.countdown_coupon_code, null),
    pick(patch.couponMode, ex.countdown_coupon_mode, 'manual'),
  ]);

  const [rows] = await db.execute(
    'SELECT countdown_enabled, countdown_mode, countdown_hours, countdown_minutes, countdown_label, countdown_expired_label, countdown_bg_color, countdown_text_color, countdown_accent_color, countdown_show_on_products, countdown_show_on_coupons, countdown_coupon_code, countdown_coupon_mode FROM cart_drawer_config WHERE shop_domain = ? LIMIT 1',
    [shop]
  );
  return shapeCountdownRow(rows[0]);
}

export { pick, pickFlag, flag, getShopPlan };
