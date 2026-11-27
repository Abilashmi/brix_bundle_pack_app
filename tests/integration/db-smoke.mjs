// Real-database smoke test. Runs the app's own Packs, order-ingest and analytics code
// against the LOCAL brix_bundle_packs database, using a throwaway shop name, and deletes
// everything it wrote. Refuses to run against any database not named brix_bundle_packs*.
//   npm run test:db        (needs local MySQL/MariaDB with db/mysql/schema.sql applied)
import assert from 'node:assert/strict';

const database = process.env.MYSQL_DATABASE || 'brix_bundle_packs';
if (!/^brix_bundle_packs/.test(database)) {
  console.error(`Refusing to run against "${database}". Set MYSQL_DATABASE to a brix_bundle_packs* database.`);
  process.exit(2);
}
process.env.MYSQL_DATABASE = database;

const { getDb } = await import('../../app/services/db.server.js');
const packs = await import('../../app/services/packs.server.js');
const { upsertOrderFromPayload } = await import('../../app/services/order-ingest.server.js');
const { applyOrderDelta, reconcileShop } = await import('../../app/services/analytics-aggregator.server.js');
const { countBillableOrder } = await import('../../app/services/billable-orders.server.js');
const { ensurePlanTables } = await import('../../app/services/plan-schema.server.js');
const overview = await import('../../app/services/overview.server.js');
const fbtConfig = await import('../../app/services/fbt-config.server.js');
const { getFbtStorefrontResponse } = await import('../../app/services/fbt-storefront.server.js');
// The cart drawer's order-cap lookup loads the Shopify app config; dummy values (never used).
process.env.SHOPIFY_API_KEY = process.env.SHOPIFY_API_KEY || 'smoke-key';
process.env.SHOPIFY_API_SECRET = process.env.SHOPIFY_API_SECRET || 'smoke-secret';
process.env.SHOPIFY_APP_URL = process.env.SHOPIFY_APP_URL || 'https://app.smoke.test';
const cartRecord = await import('../../app/services/cart-drawer-record.server.js');
const cartWrites = await import('../../app/services/cart-config-writes.server.js');
const cartStorefront = await import('../../app/services/cart-drawer-storefront.server.js');

const db = getDb();
const shop = `smoke-${Date.now().toString(36)}.myshopify.test`;
const other = `other-${Date.now().toString(36)}.myshopify.test`;
const nobody = `nobody-${Date.now().toString(36)}.myshopify.test`; // never written to
// The storefront endpoints accept only *.myshopify.com names: a clearly fake one, deleted afterwards.
const cartShop = `brix-smoke-${Date.now().toString(36)}.myshopify.com`;
const SMOKE_SHOPS = [shop, other, cartShop];
const TABLES = ['brix_packs', 'brix_packs_shop_state', 'combo_templates', 'combo_analytics', 'store_orders',
  'store_order_line_items', 'analytics_daily_rollup', 'shops', 'fbt_widget_settings', 'fbt_rules',
  'cart_drawer_config', 'progress_bar_settings', 'progress_bar_tiers', 'upsell_widget_settings', 'coupon_slider_settings',
  'analytics_sessions'];
// Tables keyed by another column name.
const OTHER_KEYED = [['cart_drawer', 'shop'], ['cart_click_events', 'domain']];

let passed = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok    ${name}`); }
  catch (e) { failures.push(name); console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n')[0]}`); }
}
async function cleanup() {
  for (const t of TABLES) {
    await db.execute(`DELETE FROM ${t} WHERE shop_domain IN (?, ?, ?)`, SMOKE_SHOPS).catch(() => {});
  }
  await db.execute('DELETE FROM fbt_widget WHERE shopDomain IN (?, ?, ?)', SMOKE_SHOPS).catch(() => {});
  for (const [t, col] of OTHER_KEYED) {
    await db.execute(`DELETE FROM ${t} WHERE ${col} IN (?, ?, ?)`, SMOKE_SHOPS).catch(() => {});
  }
}

const base = (over = {}) => ({
  productId: '100', variantId: '200', productTitle: 'Tee', variantTitle: 'M', productImage: '', basePrice: 80,
  status: 'draft', template: 'same_variant',
  tiers: [{ name: '', quantity: 1, discountType: 'none', discountValue: 0, badge: '' },
          { name: '', quantity: 3, discountType: 'percentage', discountValue: 10, badge: 'Best' }],
  customization: {}, ...over,
});

console.log(`Database: ${database}   shop: ${shop}`);
try {
  await check('plan tables ensure (ALTER/CREATE on shops etc.) is idempotent', async () => {
    await db.execute('INSERT INTO shops (shop_domain) VALUES (?)', [shop]);
    await ensurePlanTables(db);
    const [rows] = await db.execute('SELECT plan_key, billing_interval FROM shops WHERE shop_domain = ?', [shop]);
    assert.equal(rows[0].plan_key, 'free');
    assert.equal(rows[0].billing_interval, 'monthly');
  });

  let pack;
  await check('Packs: save + read back (ids numeric, defaults merged)', async () => {
    pack = await packs.savePack(shop, base({ productId: 'gid://shopify/Product/100', variantId: 'gid://shopify/ProductVariant/200' }));
    assert.equal(pack.productId, '100');
    assert.equal(pack.variantId, '200');
    const again = await packs.getPack(shop, pack.id);
    assert.equal(again.id, pack.id);
    assert.equal(again.version, 1);
  });
  await check('Packs: update bumps version and keeps data', async () => {
    const updated = await packs.savePack(shop, base({ id: pack.id, productTitle: 'Renamed' }));
    assert.equal(updated.version, 2);
    assert.equal(updated.productTitle, 'Renamed');
  });
  await check('Packs: duplicate product+variant is refused (409)', async () => {
    await assert.rejects(() => packs.savePack(shop, base()), (e) => e.code === 'duplicate' && e.status === 409);
  });
  await check('Packs: another shop can have the same product+variant', async () => {
    const p = await packs.savePack(other, base());
    assert.ok(p.id);
  });
  await check('Packs: shop isolation (other shop cannot read or delete)', async () => {
    assert.equal(await packs.getPack(other, pack.id), null);
    assert.equal(await packs.deletePack(other, pack.id), false);
    assert.ok(await packs.getPack(shop, pack.id));
  });
  await check('Packs: draft is not on the storefront; active is, matched exactly', async () => {
    assert.equal((await packs.listActivePacksForProduct(shop, '100')).length, 0);
    await packs.setPackStatus(shop, pack.id, 'active');
    assert.equal((await packs.listActivePacksForProduct(shop, '100')).length, 1);
    assert.equal((await packs.listActivePacksForProduct(shop, '1100')).length, 0);
  });
  await check('Packs: list only returns this shop', async () => {
    const list = await packs.listPacks(shop);
    assert.ok(list.length >= 1 && list.every((p) => p.shop === shop));
  });
  await check('Packs: storefront discount state upsert', async () => {
    await packs.saveStorefrontDiscountState(shop, { verified: true, state: 'ok', message: 'fine' }, [{ id: pack.id, version: 2 }]);
    const [rows] = await db.execute('SELECT discount_verified, discount_state FROM brix_packs_shop_state WHERE shop_domain = ?', [shop]);
    assert.equal(Number(rows[0].discount_verified), 1);
    assert.equal(rows[0].discount_state, 'ok');
  });
  await check('Packs: delete removes it', async () => {
    assert.equal(await packs.deletePack(shop, pack.id), true);
    assert.equal(await packs.getPack(shop, pack.id), null);
  });

  await check('Combo templates: insert / read by shop / handle / delete', async () => {
    const [r] = await db.execute(
      `INSERT INTO combo_templates (shop_domain, name, page_handle, customization_data) VALUES (?, ?, ?, ?)`,
      [shop, 'Smoke combo', 'smoke-combo', JSON.stringify({ a: 1 })]);
    assert.ok(r.insertId > 0);
    const [rows] = await db.execute('SELECT * FROM combo_templates WHERE id = ? AND shop_domain = ?', [r.insertId, shop]);
    assert.equal(rows[0].name, 'Smoke combo');
    const [none] = await db.execute('SELECT id FROM combo_templates WHERE id = ? AND shop_domain = ?', [r.insertId, other]);
    assert.equal(none.length, 0);
    const [del] = await db.execute('DELETE FROM combo_templates WHERE id = ? AND shop_domain = ?', [r.insertId, shop]);
    assert.equal(del.affectedRows, 1);
  });

  const payload = {
    id: 9990001, order_number: 1001, created_at: new Date().toISOString(), financial_status: 'paid',
    currency: 'INR', total_price: '250.00', current_total_price: '250.00', subtotal_price: '230.00',
    total_discounts: '20.00', total_tax: '0.00', test: false,
    line_items: [{ id: 1, product_id: 100, variant_id: 200, title: 'Tee', quantity: 2, price: '125.00', total_discount: '0.00' }],
  };
  await check('Orders: ingest writes order + line items, is idempotent', async () => {
    await upsertOrderFromPayload(db, shop, payload, { financialStatusOverride: 'paid' });
    await upsertOrderFromPayload(db, shop, payload, { financialStatusOverride: 'paid' });
    const [o] = await db.execute('SELECT total_price, financial_status FROM store_orders WHERE shop_domain = ?', [shop]);
    const [l] = await db.execute('SELECT quantity, line_revenue FROM store_order_line_items WHERE shop_domain = ?', [shop]);
    assert.equal(o.length, 1);
    assert.equal(Number(o[0].total_price), 250);
    assert.equal(l.length, 1);
    assert.equal(Number(l[0].line_revenue), 250);
  });
  await check('Orders: billable counted once, rollup delta applied, cancel reverses it', async () => {
    const dateStr = new Date().toISOString().slice(0, 10);
    assert.equal(await countBillableOrder(db, shop, payload, dateStr), true);
    assert.equal(await countBillableOrder(db, shop, payload, dateStr), false); // second time: no-op
    await applyOrderDelta(shop, dateStr, 250, 1, 0);
    let [r] = await db.execute('SELECT revenue, order_count, billable_order_count FROM analytics_daily_rollup WHERE shop_domain = ? AND date = ?', [shop, dateStr]);
    assert.equal(Number(r[0].revenue), 250);
    assert.equal(Number(r[0].order_count), 1);
    assert.equal(Number(r[0].billable_order_count), 1);
    await applyOrderDelta(shop, dateStr, -250, -1, -1);
    [r] = await db.execute('SELECT revenue, order_count, billable_order_count FROM analytics_daily_rollup WHERE shop_domain = ? AND date = ?', [shop, dateStr]);
    assert.equal(Number(r[0].revenue), 0);
    assert.equal(Number(r[0].order_count), 0);
    assert.equal(Number(r[0].billable_order_count), 0);
  });
  await check('Analytics: reconcile recomputes the rollup from store_orders', async () => {
    await db.execute('UPDATE store_orders SET revenue_counted = 1 WHERE shop_domain = ?', [shop]);
    await reconcileShop(shop, { days: 3 });
    const dateStr = new Date().toISOString().slice(0, 10);
    const [r] = await db.execute('SELECT revenue, order_count FROM analytics_daily_rollup WHERE shop_domain = ? AND date = ?', [shop, dateStr]);
    assert.equal(Number(r[0].revenue), 250);
    assert.equal(Number(r[0].order_count), 1);
  });
  await check('Combo analytics: view/click/order events insert and aggregate', async () => {
    for (const type of ['view', 'view', 'click']) {
      await db.execute('INSERT INTO combo_analytics (shop_domain, template_id, event_type) VALUES (?, ?, ?)', [shop, 1, type]);
    }
    await db.execute("INSERT INTO combo_analytics (shop_domain, template_id, event_type, revenue) VALUES (?, ?, 'order', ?)", [shop, 1, 250]);
    const [v] = await db.execute("SELECT COUNT(*) AS n FROM combo_analytics WHERE shop_domain = ? AND event_type = 'view'", [shop]);
    const [rev] = await db.execute("SELECT COALESCE(SUM(revenue), 0) AS total FROM combo_analytics WHERE shop_domain = ? AND event_type = 'order'", [shop]);
    assert.equal(Number(v[0].n), 2);
    assert.equal(Number(rev[0].total), 250);
  });
  await check('Overview: combo stats (templates, views, clicks, per template, names)', async () => {
    const [t] = await db.execute('INSERT INTO combo_templates (shop_domain, name, is_active) VALUES (?, ?, 1)', [shop, 'Overview combo']);
    const tid = t.insertId;
    for (const type of ['view', 'view', 'view', 'click']) {
      await db.execute('INSERT INTO combo_analytics (shop_domain, template_id, event_type) VALUES (?, ?, ?)', [shop, tid, type]);
    }
    await db.execute("INSERT INTO combo_analytics (shop_domain, template_id, event_type, discount_code) VALUES (?, ?, 'discount_applied', 'SAVE10')", [shop, tid]);
    const stats = await overview.getBundleStats(shop, 30);
    assert.equal(stats.templates.total, 1);
    assert.equal(stats.templates.active, 1);
    assert.deepEqual(stats.perTemplate[String(tid)], { views: 3, clicks: 1 });
    assert.equal(stats.names[String(tid)], 'Overview combo');
    assert.ok(stats.views >= 3 && stats.clicks >= 1);
    assert.ok(stats.daily.length >= 1);
    assert.deepEqual(stats.discountCodes.map((c) => c.code), ['SAVE10']);
    assert.equal(stats.recent[0].name, 'Overview combo');
    const empty = await overview.getBundleStats(nobody, 30);
    assert.equal(empty.templates.total, 0, 'another shop sees none of it');
    assert.equal(empty.views, 0);
  });
  await check('Overview: pack stats (counts, titles, discount state)', async () => {
    const p = await packs.savePack(shop, base({ productId: '555', variantId: '666', productTitle: 'Overview tee' }));
    await packs.setPackStatus(shop, p.id, 'active');
    await packs.saveStorefrontDiscountState(shop, { verified: false, state: 'missing', message: 'Function not installed' }, []);
    const stats = await overview.getPacksStats(shop);
    assert.equal(stats.packs.total, 1);
    assert.equal(stats.packs.active, 1);
    assert.equal(stats.packs.draft, 0);
    assert.equal(stats.titles[String(p.id)], 'Overview tee');
    assert.equal(stats.discount.verified, false);
    assert.equal(stats.discount.state, 'missing');
    const none = await overview.getPacksStats(nobody);
    assert.equal(none.packs.total, 0);
    assert.equal(none.discount, null);
  });
  await check('FBT: column helpers are idempotent', async () => {
    await fbtConfig.ensureFbtOfferColumns(db);
    await fbtConfig.ensureFbtOfferColumns(db);
    await fbtConfig.ensureFbtRulesSourceColumn(db);
    await fbtConfig.ensureFbtAiInstructionColumns(db);
    await fbtConfig.ensureFbtInteractionColumn(db);
  });
  await check('FBT: save settings + a rule writes settings, rule and the storefront record', async () => {
    const saved = await fbtConfig.saveFbtWidgetSettings(shop, 'free', {
      is_enabled: 1, selected_template: 'fbt2', layout: 'grid', bg_color: '#f9fafb', interaction_type: 'quickAdd',
      rules: [{ name: 'Tee + socks', trigger_scope: 'specific_products', trigger_products: [{ id: 'gid://shopify/Product/1' }], fbt_products: [{ id: 'gid://shopify/Product/2' }] }],
    });
    assert.equal(Number(saved.is_enabled), 1);
    assert.equal(saved.selected_template, 'fbt2');
    assert.equal(saved.interaction_type, 'quickAdd');
    assert.equal(saved.rules.length, 1);
    const [legacy] = await db.execute('SELECT selectedTemp FROM fbt_widget WHERE shopDomain = ?', [shop]);
    assert.equal(legacy[0].selectedTemp, 'fbt2');
  });
  await check('FBT: storefront payload (enabled, rules fall back to fbt_rules, no data for another shop)', async () => {
    const res = await getFbtStorefrontResponse(shop);
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'success');
    assert.equal(res.body.data.selectedTemp, 'fbt2');
    assert.equal(res.body.data.isEnabled, true);
    assert.equal(res.body.data.condition.length, 1);
    assert.equal(res.body.data.condition[0].displayScope, 'specific_products');
    const none = await getFbtStorefrontResponse(nobody);
    assert.equal(none.body.status, 'error');
  });
  await check('FBT: stats (rules, mode, offer)', async () => {
    await db.execute('UPDATE fbt_widget_settings SET offer_enabled = 1, offer_state = ?, offer_message = ? WHERE shop_domain = ?', ['show_only', 'shown only', shop]);
    const st = await overview.getFbtStats(shop);
    assert.equal(st.configured, true);
    assert.equal(st.enabled, true);
    assert.equal(st.rules.total, 1);
    assert.equal(st.rules.manual, 1);
    assert.equal(st.offer.enabled, true);
    assert.equal(st.offer.state, 'show_only');
    const empty = await overview.getFbtStats(nobody);
    assert.equal(empty.configured, false);
    assert.equal(empty.rules.total, 0);
  });

  // ── Cart drawer (Cart Editor) ──
  await check('Cart drawer: the countdown save alone creates a cart_drawer_config row (every other column has a default)', async () => {
    const ct = await cartWrites.saveCountdownTimerSettings(other, 'growth', { enabled: 1, minutes: 20, label: 'Hurry' });
    assert.equal(ct.enabled, true);
    assert.equal(ct.minutes, 20);
    const [[row]] = await db.execute('SELECT header_title, banner_placement, announcement_interval FROM cart_drawer_config WHERE shop_domain = ?', [other]);
    assert.equal(row.header_title, 'Your Cart');
    assert.equal(row.banner_placement, 'above_progress');
    assert.equal(Number(row.announcement_interval), 4);
  });
  await check('Cart drawer: editor save of the record, read back exactly; the on/off switch', async () => {
    const r = await cartRecord.saveDrawerRecordFromEditor(shop, {
      cartStatus: 1, progress_status: 1, progress_data: JSON.stringify({ enabled: true, tiers: [] }),
      coupon_status: 1, coupon_data: JSON.stringify({ enabled: true, sectionTitle: 'Save more' }),
      upsell_data: JSON.stringify({ enabled: true, limit: 3 }), checkoutName: 'Checkout · {price}',
      checkout_button_style: JSON.stringify({ backgroundColor: '#111111', fontSize: 16 }), watermark_enabled: 0,
    });
    assert.equal(r.ok, true);
    const rec = await cartRecord.fetchCartDrawerRecord(shop);
    assert.equal(Number(rec.cartStatus), 1);
    assert.equal(JSON.parse(rec.coupon_data).sectionTitle, 'Save more');
    assert.equal(rec.checkoutName, 'Checkout · {price}');
    assert.equal(Number(rec.watermark_enabled), 1, 'no shops row = Free plan, which keeps the watermark');
    assert.ok(rec.progress_updated_at, 'timestamps set');
    assert.equal((await cartRecord.persistCartDrawerRecord(shop, { ...rec, cartStatus: 0 })).ok, true);
    assert.equal(await cartRecord.fetchDrawerEnabled(shop), false);
    assert.equal(JSON.parse((await cartRecord.fetchCartDrawerRecord(shop)).coupon_data).sectionTitle, 'Save more', 'the switch keeps the rest');
    await cartRecord.persistCartDrawerRecord(shop, { ...rec, cartStatus: 1 });
  });
  const banner = `data:image/png;base64,${Buffer.from('smoke-banner-bytes').toString('base64')}`;
  await check('Cart drawer: Cart Editor columns (announcements, header, image banner) save and merge', async () => {
    const saved = await cartWrites.saveCartDrawerConfig(shop, 'growth', {
      announcement_enabled: 1, announcement_messages: ['Free shipping', 'Sale ends Sunday'], header_title: 'Your bag',
      banner_enabled: 1, banner_desktop_image: banner, banner_placement: 'below_products', banner_margin_top: 8,
    });
    assert.equal(saved.announcement_text, 'Free shipping');
    assert.deepEqual(JSON.parse(saved.announcement_messages), ['Free shipping', 'Sale ends Sunday']);
    const again = await cartWrites.saveCartDrawerConfig(shop, 'growth', { header_text_color: '#222222' });
    assert.equal(again.header_title, 'Your bag', 'a field left out keeps its value');
    assert.equal(again.banner_desktop_image, banner);
  });
  await check('Cart drawer: progress bar with a free gift tier; Home stats read it and the discount state', async () => {
    const pb = await cartWrites.saveProgressBarSettings(shop, 'growth', {
      is_enabled: 1, mode: 'amount',
      tiers: [{ min_value: 999, description: 'Free mug', reward_type: 'product', products: ['gid://shopify/Product/11'],
        reward_pricing: 'free', reward_variants: { 'gid://shopify/Product/11': 'gid://shopify/ProductVariant/111' }, reward_note: 'On us' }],
    });
    assert.equal(pb.tiers.length, 1);
    assert.deepEqual(pb.tiers[0].reward_products, ['gid://shopify/Product/11']);
    assert.deepEqual(pb.tiers[0].reward_variants, { 'gid://shopify/Product/11': 'gid://shopify/ProductVariant/111' });
    assert.equal(pb.tiers[0].reward_pricing, 'free');
    await cartWrites.saveGiftDiscountState(shop, { state: 'not_deployed', message: 'Not installed yet.' });
    const st = await overview.getCartDrawerStats(shop);
    assert.equal(st.configured, true);
    assert.equal(st.enabled, true);
    assert.equal(st.sections.progressBar, true);
    assert.equal(st.sections.coupons, true);
    assert.equal(st.sections.announcement, true);
    assert.equal(st.sections.banner, true);
    assert.equal(st.freeGifts.tiers, 1);
    assert.equal(st.freeGifts.state, 'not_deployed');
    const none = await overview.getCartDrawerStats(nobody);
    assert.equal(none.configured, false);
  });
  await check('Cart drawer: upsell rules, AI mode saved into the record, coupon section', async () => {
    const up = await cartWrites.saveUpsellWidgetSettings(shop, 'growth', { is_enabled: 1, manualRules: [{ id: 'm1', upsellProductIds: ['gid://shopify/Product/12'] }], price_color: '#ff5733' });
    assert.equal(up.manual_rules.length, 1);
    assert.equal(up.price_color, '#ff5733');
    assert.equal(await cartWrites.saveUpsellAiMode(shop, 'growth', [{ id: 'ai1', aiGenerated: true }]), true);
    assert.equal(JSON.parse((await cartRecord.fetchCartDrawerRecord(shop)).upsell_data).useAI, true);
    const cs = await cartWrites.saveCouponSliderSettings(shop, 'growth', { title_text: 'Coupons', selectedCoupons: [{ id: 'text:1', textOnly: true }] });
    assert.equal(cs.title_text, 'Coupons');
    assert.equal(cs.selected_coupons.length, 1);
  });
  await check('Cart drawer: storefront settings (real plan and order-cap lookups), banner link, image served', async () => {
    const res = await cartStorefront.getCartDrawerStorefrontResponse(shop, { appUrl: 'https://app.smoke.test' });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'success');
    const d = res.body.data;
    assert.equal(Number(d.cartStatus), 1);
    assert.equal(d.header_title, 'Your bag');
    assert.equal(Number(d.announcement_enabled), 1);
    assert.equal(d.upsell_status, 1);
    assert.deepEqual(JSON.parse(d.upsell_data).manualRules, [{ id: 'm1', upsellProductIds: ['gid://shopify/Product/12'] }]);
    assert.equal(d.banner_placement, 'below_products');
    assert.match(d.banner_desktop_src, /^https:\/\/app\.smoke\.test\/api\/cart-banner-image\?shop=.+&slot=desktop&v=[0-9a-f]{12}$/);
    assert.ok(!JSON.stringify(res.body).includes('data:image'), 'no image data in the settings');
    assert.equal(d.showWatermark, true);
    assert.equal(d.shiprocket_enabled, 0);
    // The picture itself, as /api/cart-banner-image serves it (that needs a *.myshopify.com name).
    await cartWrites.saveCartDrawerConfig(cartShop, 'growth', { banner_enabled: 1, banner_desktop_image: banner });
    const v = new URL(d.banner_desktop_src).searchParams.get('v');
    const img = await cartStorefront.getCartBannerImage(cartShop, 'desktop', v);
    assert.equal(img.bytes.toString(), 'smoke-banner-bytes');
    assert.equal(img.current, true, 'the same image has the same version');
    assert.equal((await cartStorefront.getCartDrawerStorefrontResponse(nobody)).body.status, 'error');
  });
  await check('Cart drawer: storefront taps and visitor sessions are recorded; Home counts the taps', async () => {
    for (const event_type of ['checkout_click', 'checkout_click', 'coupon_click']) {
      assert.equal((await cartStorefront.recordCartDrawerEvent('click', { domain: cartShop, event_type, session_id: 'sess_smoke' })).status, 200);
    }
    await cartStorefront.recordCartDrawerEvent('session', { domain: cartShop, session_id: 'sess_smoke', page_type: 'product' });
    await cartStorefront.recordCartDrawerEvent('session', { domain: cartShop, session_id: 'sess_smoke', page_type: 'cart' });
    const [[s]] = await db.execute('SELECT pageview_count FROM analytics_sessions WHERE shop_domain = ? AND session_id = ?', [cartShop, 'sess_smoke']);
    assert.equal(Number(s.pageview_count), 2);
    const st = await overview.getCartDrawerStats(cartShop);
    assert.deepEqual(st.clicks, { checkout: 2, coupon: 1 });
  });
} finally {
  await cleanup();
  const left = [];
  for (const t of TABLES) {
    const [r] = await db.execute(`SELECT COUNT(*) AS n FROM ${t} WHERE shop_domain IN (?, ?, ?)`, SMOKE_SHOPS);
    if (Number(r[0].n)) left.push(`${t}:${r[0].n}`);
  }
  for (const [t, col] of OTHER_KEYED) {
    const [r] = await db.execute(`SELECT COUNT(*) AS n FROM ${t} WHERE ${col} IN (?, ?, ?)`, SMOKE_SHOPS);
    if (Number(r[0].n)) left.push(`${t}:${r[0].n}`);
  }
  console.log(left.length ? `Cleanup left rows: ${left.join(', ')}` : 'Cleanup: no smoke-test rows left.');
}
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
