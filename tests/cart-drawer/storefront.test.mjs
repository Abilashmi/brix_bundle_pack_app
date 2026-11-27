// Run with: node --import ./tests/packs/register.mjs --test tests/cart-drawer/storefront.test.mjs
// The cart drawer's server side in this app (it replaced BRIX Convert's PHP endpoints):
//   cart-drawer-record.server.js     the cart_drawer record: read, merge, plan rules, save
//   cart-drawer-storefront.server.js what the storefront drawer reads (settings, banner images)
//                                    and writes (taps, visitor sessions)
// An in-memory database stands in for MySQL; no network, store or database is touched.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setDbForTests } from '../../app/services/db.server.js';

// The order-cap lookup imports the Shopify app config, which needs these to load (never used here).
process.env.SHOPIFY_API_KEY = 'test-key';
process.env.SHOPIFY_API_SECRET = process.env.SHOPIFY_API_SECRET || 'test-secret';
process.env.SHOPIFY_APP_URL = process.env.SHOPIFY_APP_URL || 'https://app.example';

const SHOP = 'demo.myshopify.com';
let db;
beforeEach(() => {
  db = { cartDrawer: null, config: null, upsell: null, sql: [], inserts: [], failing: false };
});

const CONFIG_COLUMNS = [
  'announcement_bold', 'announcement_italic', 'announcement_text_align', 'announcement_messages', 'announcement_auto_rotate',
  'announcement_interval', 'announcement_show_arrows', 'banner_enabled', 'banner_desktop_image', 'banner_mobile_image',
  'banner_placement', 'banner_alt', 'banner_margin_top', 'banner_margin_bottom',
];
const RECORD_COLS = ['shop', 'cartStatus', 'progress_data', 'coupon_data', 'upsell_data', 'countdown_data', 'checkoutName',
  'checkoutFooterText', 'customCSS', 'checkout_button_style', 'progress_status', 'coupon_status', 'upsell_status',
  'countdown_status', 'watermark_enabled'];

setDbForTests({
  async execute(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    db.sql.push(q);
    if (db.failing) throw new Error('ER_SOMETHING: secret table detail');
    if (q.startsWith('SELECT COLUMN_NAME FROM information_schema.COLUMNS')) {
      // Every column is already there (the normal state): no ALTER may follow.
      return [params[0] === 'cart_drawer_config' ? CONFIG_COLUMNS.map((c) => ({ COLUMN_NAME: c })) : []];
    }
    if (q.startsWith('SELECT cd.*,')) {
      const row = db.cartDrawer && db.cartDrawer.shop === params[0] ? { ...db.cartDrawer, ...(db.config || {}) } : null;
      return [row ? [row] : []];
    }
    if (q.startsWith('SELECT is_enabled, manual_rules FROM upsell_widget_settings')) return [db.upsell ? [db.upsell] : []];
    if (q.startsWith('SELECT * FROM cart_drawer WHERE shop = ?')) return [db.cartDrawer && db.cartDrawer.shop === params[0] ? [db.cartDrawer] : []];
    if (q.startsWith('INSERT INTO cart_drawer (')) {
      const saved = Object.fromEntries(RECORD_COLS.map((c, i) => [c, params[i]]));
      db.cartDrawer = { ...(db.cartDrawer || {}), ...saved };
      return [{ affectedRows: 1, insertId: 1 }];
    }
    const img = /^SELECT (banner_desktop_image|banner_mobile_image) AS img FROM cart_drawer_config/.exec(q);
    if (img) return [db.config && db.config[img[1]] !== undefined ? [{ img: db.config[img[1]] }] : []];
    if (q.startsWith('INSERT INTO cart_click_events') || q.startsWith('INSERT INTO analytics_sessions')) {
      db.inserts.push({ q, params });
      return [{ affectedRows: 1, insertId: 1 }];
    }
    throw new Error(`unexpected SQL: ${q.slice(0, 90)}`);
  },
});

const record = await import('../../app/services/cart-drawer-record.server.js');
const storefront = await import('../../app/services/cart-drawer-storefront.server.js');
const plan = (key) => ({ getPlan: async () => key, isPaused: async () => false });
const getConfig = (opts = {}) => storefront.getCartDrawerStorefrontResponse(SHOP, { appUrl: 'https://app.example', ...plan('growth'), ...opts });

// ── cart_drawer record ──────────────────────────────────────────────────────

test('flags: the values old records and the editor send all become 0 / 1', () => {
  const f = record.normalizeFlag;
  assert.deepEqual([f(1), f('1'), f(true), f('true'), f('active'), f('Enabled'), f('yes')], [1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual([f(0), f('0'), f(false), f('inactive'), f('no'), f('junk')], [0, 0, 0, 0, 0, 0]);
  assert.equal(f(null, 1), 1);
  assert.equal(f('', 0), 0);
});

test('plan rules: a plan that cannot publish a feature gets it switched off, flags and blobs alike', () => {
  const locked = new Set(['progress_bar', 'ai_cart_upsell', 'custom_css', 'mobile_swipe_checkout', 'open_countdown']);
  const can = (_plan, feature) => !locked.has(feature);
  const input = {
    progress_status: 1, upsell_status: 1, customCSS: '.x{}',
    progress_data: JSON.stringify({ enabled: true, confetti: true }),
    upsell_data: JSON.stringify({ enabled: true, limit: 3 }),
    checkout_button_style: JSON.stringify({ mobileButtonType: 'swipe', fontSize: 15 }),
    coupon_data: JSON.stringify({ selectedCoupons: [{ code: 'A', timerEnabled: true }, 'legacy'] }),
  };
  const out = record.applyPlanGating(input, 'free', can);
  assert.equal(out.progress_status, 0);
  assert.equal(JSON.parse(out.progress_data).enabled, false);
  assert.equal(out.upsell_status, 0);
  assert.equal(JSON.parse(out.upsell_data).enabled, false);
  assert.equal(JSON.parse(out.upsell_data).limit, 3, 'the rest of the blob is kept');
  assert.equal(out.customCSS, null);
  assert.equal(JSON.parse(out.checkout_button_style).mobileButtonType, 'standard');
  assert.deepEqual(JSON.parse(out.coupon_data).selectedCoupons, [{ code: 'A', timerEnabled: false }, 'legacy']);
  assert.equal(input.progress_status, 1, 'the input is never changed');

  const confettiOnly = record.applyPlanGating(input, 'x', (_p, feature) => feature !== 'confetti');
  assert.deepEqual(JSON.parse(confettiOnly.progress_data), { enabled: true, confetti: false, enableConfetti: false });

  const all = record.applyPlanGating(input, 'growth', () => true);
  assert.deepEqual(all, input, 'nothing changes on a plan with every feature');
});

test('save: JSON objects are stored as text, camelCase names work, the Free plan keeps the watermark', async () => {
  const r = await record.persistCartDrawerRecord(SHOP, {
    cartStatus: 'active', progressData: { enabled: true }, upsell_data: '{"limit":2}', watermark_enabled: 0, checkoutName: 'Pay {price}',
  }, { planKey: 'free' });
  assert.deepEqual(r, { ok: true });
  assert.equal(db.cartDrawer.cartStatus, 1);
  assert.equal(db.cartDrawer.progress_data, '{"enabled":true}');
  assert.equal(db.cartDrawer.upsell_data, '{"limit":2}');
  assert.equal(db.cartDrawer.watermark_enabled, 1, 'Free cannot remove the watermark');
  assert.equal(db.cartDrawer.checkoutName, 'Pay {price}');
  await record.persistCartDrawerRecord(SHOP, { cartStatus: 1, watermark_enabled: 0 }, { planKey: 'growth' });
  assert.equal(db.cartDrawer.watermark_enabled, 0, 'a paid plan can');
});

test('save: a database error is reported, never thrown, and never leaks SQL', async () => {
  db.failing = true;
  const r = await record.persistCartDrawerRecord(SHOP, { cartStatus: 1 }, { planKey: 'growth' });
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.error, /ER_|secret/);
});

test('the Cart Editor save merges its fields over the stored record', async () => {
  db.cartDrawer = { shop: SHOP, cartStatus: 1, coupon_data: '{"title":"keep"}', customCSS: '.keep{}', watermark_enabled: 1 };
  const r = await record.saveDrawerRecordFromEditor(SHOP, { cartStatus: 0, progress_data: '{"enabled":false}', ignored: 'x' });
  assert.equal(r.ok, true);
  assert.equal(db.cartDrawer.cartStatus, 0);
  assert.equal(db.cartDrawer.progress_data, '{"enabled":false}');
  assert.equal(db.cartDrawer.coupon_data, '{"title":"keep"}', 'a field it did not send keeps its value');
  assert.equal(db.cartDrawer.ignored, undefined, 'unknown fields are not stored');
});

test('drawer on/off: the record decides; no record = on (the Cart Editor default)', async () => {
  assert.equal(await record.fetchDrawerEnabled(SHOP), true);
  db.cartDrawer = { shop: SHOP, cartStatus: 0 };
  assert.equal(await record.fetchDrawerEnabled(SHOP), false);
});

// ── storefront settings ──────────────────────────────────────────────────────

test('a shop that never saved the Cart Editor: 200 with "no data" (the drawer then uses its defaults)', async () => {
  const r = await getConfig();
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'error');
  assert.ok(!db.sql.some((q) => q.startsWith('ALTER')), 'no ALTER when every column exists');
});

test('settings: the record joined with the Cart Editor columns, upsell rules merged in, never Shiprocket', async () => {
  db.cartDrawer = { id: 3, shop: SHOP, cartStatus: 1, upsell_status: 0, upsell_data: JSON.stringify({ enabled: false, limit: 4, manualRules: [{ id: 'old' }] }) };
  db.config = { header_title: 'Bag', announcement_enabled: 1 };
  db.upsell = { is_enabled: 1, manual_rules: JSON.stringify([{ id: 'r1' }]) };
  const { status, body } = await getConfig();
  assert.equal(status, 200);
  assert.equal(body.status, 'success');
  const d = body.data;
  assert.equal(d.header_title, 'Bag');
  assert.equal(d.cartStatus, 1);
  assert.equal(d.upsell_status, 1);
  assert.deepEqual(JSON.parse(d.upsell_data), { enabled: true, limit: 4, manualRules: [{ id: 'r1' }] });
  assert.equal(d.shiprocket_enabled, 0);
});

test('settings: an upsell row with no rules keeps the blob\'s own rules', async () => {
  db.cartDrawer = { shop: SHOP, cartStatus: 1, upsell_data: JSON.stringify({ manualRules: [{ id: 'own' }] }) };
  db.upsell = { is_enabled: 0, manual_rules: '[]' };
  const d = (await getConfig()).body.data;
  assert.deepEqual(JSON.parse(d.upsell_data), { manualRules: [{ id: 'own' }], enabled: false });
  assert.equal(d.upsell_status, 0);
});

test('settings: the watermark follows the plan (Free shows it, paid plans never)', async () => {
  db.cartDrawer = { shop: SHOP, cartStatus: 1 };
  assert.equal((await getConfig(plan('free'))).body.data.showWatermark, true);
  assert.equal((await getConfig(plan('lite'))).body.data.showWatermark, false);
});

test('settings: past the monthly order cap the drawer is off for shoppers', async () => {
  db.cartDrawer = { shop: SHOP, cartStatus: 1 };
  const r = await getConfig({ getPlan: async () => 'free', isPaused: async () => true });
  assert.equal(r.body.data.cartStatus, 0);
});

test('settings: uploaded banner images are links (hash-versioned), never the image data', async () => {
  const dataUrl = `data:image/png;base64,${Buffer.from('fake-png').toString('base64')}`;
  db.cartDrawer = { shop: SHOP, cartStatus: 1 };
  db.config = {
    banner_enabled: 1, banner_desktop_image: dataUrl, banner_mobile_image: 'https://cdn.shopify.com/m.png',
    banner_placement: 'nowhere', banner_margin_top: 99, banner_margin_bottom: null, banner_alt: 'x'.repeat(200),
  };
  const raw = JSON.stringify((await getConfig()).body);
  assert.doesNotMatch(raw, /data:image|ZmFrZS1wbmc/, 'no image data in the settings');
  const d = JSON.parse(raw).data;
  const v = crypto.createHash('md5').update(dataUrl).digest('hex').slice(0, 12);
  assert.equal(d.banner_desktop_src, `https://app.example/api/cart-banner-image?shop=${SHOP}&slot=desktop&v=${v}`);
  assert.equal(d.banner_mobile_src, 'https://cdn.shopify.com/m.png');
  assert.equal(d.banner_placement, 'above_progress');
  assert.equal(d.banner_margin_top, 40);
  assert.equal(d.banner_margin_bottom, 12);
  assert.equal(d.banner_alt.length, 160);
  assert.ok(!('banner_desktop_image' in d) && !('banner_mobile_image' in d));
});

test('settings: a database error is a 500 with a plain message', async () => {
  db.failing = true;
  const r = await getConfig();
  assert.equal(r.status, 500);
  assert.doesNotMatch(JSON.stringify(r.body), /ER_|secret/);
});

// ── banner images ────────────────────────────────────────────────────────────

test('banner image: an uploaded picture is served as an image, cached long only for its current hash', async () => {
  const dataUrl = `data:image/webp;base64,${Buffer.from('pixels').toString('base64')}`;
  db.config = { banner_desktop_image: dataUrl, banner_mobile_image: 'https://cdn.shopify.com/m.png' };
  const v = crypto.createHash('md5').update(dataUrl).digest('hex').slice(0, 12);
  const img = await storefront.getCartBannerImage(SHOP, 'desktop', v);
  assert.equal(img.contentType, 'image/webp');
  assert.equal(img.bytes.toString(), 'pixels');
  assert.equal(img.current, true);
  assert.equal((await storefront.getCartBannerImage(SHOP, 'desktop', 'stale')).current, false);
  assert.deepEqual(await storefront.getCartBannerImage(SHOP, 'mobile'), { redirect: 'https://cdn.shopify.com/m.png' });
});

test('banner image: bad requests and missing or unsafe images are refused', async () => {
  assert.deepEqual(await storefront.getCartBannerImage('evil.com', 'desktop'), { status: 400 });
  assert.deepEqual(await storefront.getCartBannerImage(SHOP, 'tablet'), { status: 400 });
  assert.deepEqual(await storefront.getCartBannerImage(SHOP, 'desktop'), { status: 404 });
  db.config = { banner_desktop_image: 'data:text/html;base64,PHNjcmlwdD4=', banner_mobile_image: 'http://insecure.test/a.png' };
  assert.deepEqual(await storefront.getCartBannerImage(SHOP, 'desktop'), { status: 404 });
  assert.deepEqual(await storefront.getCartBannerImage(SHOP, 'mobile'), { status: 404 });
});

// ── storefront events ────────────────────────────────────────────────────────

test('events: a Checkout tap and a page view are recorded', async () => {
  const click = await storefront.recordCartDrawerEvent('click', { domain: SHOP, event_type: 'checkout_click', session_id: 'sess_abc-1', shop_id: 3 });
  assert.equal(click.status, 200);
  assert.deepEqual(db.inserts[0].params, [3, SHOP, 'checkout_click', 'sess_abc-1']);
  const view = await storefront.recordCartDrawerEvent('session', { domain: SHOP.toUpperCase(), session_id: 'sess_abc-1', page_type: 'product'.repeat(20) });
  assert.equal(view.status, 200);
  assert.match(db.inserts[1].q, /ON DUPLICATE KEY UPDATE last_seen_at = NOW\(\), pageview_count = pageview_count \+ 1/);
  assert.equal(db.inserts[1].params[0], SHOP);
  assert.equal(db.inserts[1].params[2].length, 50);
});

test('events: anything else is refused before the database', async () => {
  const bad = [
    ['click', { domain: 'evil.com', event_type: 'checkout_click' }],
    ['click', { domain: SHOP, event_type: 'drop_table' }],
    ['click', { domain: SHOP, event_type: 'coupon_click', session_id: "x'; --" }],
    ['session', { domain: SHOP }],
    ['other', { domain: SHOP, session_id: 'a' }],
  ];
  for (const [kind, body] of bad) {
    assert.equal((await storefront.recordCartDrawerEvent(kind, body)).status, 400, JSON.stringify(body));
  }
  assert.equal(db.inserts.length, 0);
});
