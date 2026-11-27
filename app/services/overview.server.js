// Numbers for the Home and Analytics pages that come from this app's own database:
// combo templates, Packs, and the storefront events combo pages record (views, clicks).
// Nothing here is estimated: an empty table gives zeros and empty lists.
import { getDb } from './db.server';
import { ensureGiftDiscountColumns } from './cart-config-writes.server';

const n = (value) => Number(value) || 0;

// Combo templates, plus storefront activity in the last `days` days.
export async function getBundleStats(shop, days = 30) {
  const db = getDb();
  const window = 'created_at >= (NOW() - INTERVAL ? DAY)';

  const [[counts]] = await db.execute(
    'SELECT COUNT(*) AS total, COALESCE(SUM(is_active = 1), 0) AS active FROM combo_templates WHERE shop_domain = ?',
    [shop]
  );
  const [recent] = await db.execute(
    'SELECT id, name, is_active, updated_at FROM combo_templates WHERE shop_domain = ? ORDER BY updated_at DESC LIMIT 4',
    [shop]
  );
  const [names] = await db.execute('SELECT id, name FROM combo_templates WHERE shop_domain = ?', [shop]);
  const [events] = await db.execute(
    `SELECT COALESCE(SUM(event_type = 'view'), 0) AS views, COALESCE(SUM(event_type = 'click'), 0) AS clicks
       FROM combo_analytics WHERE shop_domain = ? AND ${window}`,
    [shop, days]
  );
  const [daily] = await db.execute(
    `SELECT DATE(created_at) AS d, COALESCE(SUM(event_type = 'view'), 0) AS views, COALESCE(SUM(event_type = 'click'), 0) AS clicks
       FROM combo_analytics WHERE shop_domain = ? AND ${window} GROUP BY DATE(created_at) ORDER BY d`,
    [shop, days]
  );
  const [perTemplate] = await db.execute(
    `SELECT template_id, COALESCE(SUM(event_type = 'view'), 0) AS views, COALESCE(SUM(event_type = 'click'), 0) AS clicks
       FROM combo_analytics WHERE shop_domain = ? AND ${window} AND template_id IS NOT NULL GROUP BY template_id`,
    [shop, days]
  );
  const [codes] = await db.execute(
    `SELECT discount_code AS code, COUNT(*) AS uses, COALESCE(SUM(revenue), 0) AS revenue
       FROM combo_analytics WHERE shop_domain = ? AND ${window} AND event_type = 'discount_applied' AND discount_code IS NOT NULL
      GROUP BY discount_code ORDER BY uses DESC LIMIT 10`,
    [shop, days]
  );

  return {
    templates: { total: n(counts?.total), active: n(counts?.active) },
    recent: recent.map((row) => ({ id: row.id, name: row.name || 'Untitled', active: n(row.is_active) === 1, updatedAt: row.updated_at })),
    names: Object.fromEntries(names.map((row) => [String(row.id), row.name || 'Untitled'])),
    views: n(events[0]?.views),
    clicks: n(events[0]?.clicks),
    daily: daily.map((row) => ({ date: String(row.d).slice(0, 10), views: n(row.views), clicks: n(row.clicks) })),
    perTemplate: Object.fromEntries(perTemplate.map((row) => [String(row.template_id), { views: n(row.views), clicks: n(row.clicks) }])),
    discountCodes: codes.map((row) => ({ code: row.code, uses: n(row.uses), revenue: n(row.revenue) })),
  };
}

// Packs and the last checkout-discount verification the app recorded for the shop.
export async function getPacksStats(shop) {
  const db = getDb();
  const [[counts]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'draft'), 0) AS draft
       FROM brix_packs WHERE shop_domain = ?`,
    [shop]
  );
  const [recent] = await db.execute(
    'SELECT id, product_title, variant_title, status, updated_at FROM brix_packs WHERE shop_domain = ? ORDER BY updated_at DESC LIMIT 4',
    [shop]
  );
  const [titles] = await db.execute('SELECT id, product_title FROM brix_packs WHERE shop_domain = ?', [shop]);
  const [state] = await db.execute(
    'SELECT discount_verified, discount_state, discount_message, checked_at FROM brix_packs_shop_state WHERE shop_domain = ? LIMIT 1',
    [shop]
  );
  const row = state[0];
  return {
    packs: { total: n(counts?.total), active: n(counts?.active), draft: n(counts?.draft) },
    recent: recent.map((r) => ({ id: r.id, title: r.product_title, variant: r.variant_title, status: r.status, updatedAt: r.updated_at })),
    titles: Object.fromEntries(titles.map((r) => [String(r.id), r.product_title])),
    discount: row
      ? { verified: n(row.discount_verified) === 1, state: row.discount_state, message: row.discount_message, checkedAt: row.checked_at }
      : null,
  };
}

// Cart drawer (Cart Editor): the on/off switch, which sections are on, free gifts and their
// checkout discount (last sync result), and taps the storefront drawer recorded.
export async function getCartDrawerStats(shop, days = 30) {
  const db = getDb();
  await ensureGiftDiscountColumns(db);
  const [[record]] = await db.execute(
    'SELECT cartStatus, coupon_status, countdown_status FROM cart_drawer WHERE shop = ? LIMIT 1', [shop]
  );
  const [[config]] = await db.execute(
    'SELECT announcement_enabled, banner_enabled FROM cart_drawer_config WHERE shop_domain = ? LIMIT 1', [shop]
  );
  const [[progress]] = await db.execute(
    'SELECT id, is_enabled, gift_discount_state, gift_discount_message FROM progress_bar_settings WHERE shop_domain = ? LIMIT 1', [shop]
  );
  const [[upsell]] = await db.execute('SELECT is_enabled FROM upsell_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]);
  const [[gifts]] = progress
    ? await db.execute(
      `SELECT COUNT(*) AS n FROM progress_bar_tiers
        WHERE settings_id = ? AND is_active = 1 AND reward_pricing = 'free' AND reward_products IS NOT NULL AND reward_products <> '[]'`,
      [progress.id]
    )
    : [[{ n: 0 }]];
  const [[clicks]] = await db.execute(
    `SELECT COALESCE(SUM(event_type = 'checkout_click'), 0) AS checkout, COALESCE(SUM(event_type = 'coupon_click'), 0) AS coupon
       FROM cart_click_events WHERE domain = ? AND created_at >= (NOW() - INTERVAL ? DAY)`,
    [shop, days]
  );
  const on = (v) => n(v) === 1;
  const progressOn = Boolean(progress) && on(progress.is_enabled);
  return {
    configured: Boolean(record),
    // No saved record yet = the Cart Editor's default (on) once the app embed is enabled.
    enabled: record ? on(record.cartStatus) : true,
    sections: {
      progressBar: progressOn,
      upsell: Boolean(upsell) && on(upsell.is_enabled),
      coupons: Boolean(record) && on(record.coupon_status),
      announcement: Boolean(config) && on(config.announcement_enabled),
      countdown: Boolean(record) && on(record.countdown_status),
      banner: Boolean(config) && on(config.banner_enabled),
    },
    freeGifts: {
      tiers: progressOn ? n(gifts?.n) : 0,
      state: progress?.gift_discount_state || null,
      message: progress?.gift_discount_message || '',
    },
    clicks: { checkout: n(clicks?.checkout), coupon: n(clicks?.coupon) },
  };
}

// FBT (Frequently Bought Together): widget switch, mode, rules and the "buy all together" offer.
export async function getFbtStats(shop) {
  const db = getDb();
  const [settingsRows] = await db.execute(
    'SELECT is_enabled, mode, offer_enabled, offer_state, offer_message FROM fbt_widget_settings WHERE shop_domain = ? LIMIT 1',
    [shop]
  );
  const [[counts]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(source = 'manual'), 0) AS manual, COALESCE(SUM(source = 'ai'), 0) AS ai
       FROM fbt_rules WHERE shop_domain = ? AND is_active = 1`,
    [shop]
  );
  const [recent] = await db.execute(
    `SELECT id, name, source FROM fbt_rules WHERE shop_domain = ? AND is_active = 1 ORDER BY updated_at DESC, id DESC LIMIT 4`,
    [shop]
  );
  const s = settingsRows[0];
  return {
    configured: Boolean(s),
    enabled: s ? n(s.is_enabled) === 1 : false,
    mode: s && s.mode === 'ai' ? 'ai' : 'manual',
    rules: { total: n(counts?.total), manual: n(counts?.manual), ai: n(counts?.ai) },
    recent: recent.map((r) => ({ id: r.id, name: r.name || 'Rule', source: r.source })),
    offer: s ? { enabled: n(s.offer_enabled) === 1, state: s.offer_state || null, message: s.offer_message || '' } : { enabled: false, state: null, message: '' },
  };
}
