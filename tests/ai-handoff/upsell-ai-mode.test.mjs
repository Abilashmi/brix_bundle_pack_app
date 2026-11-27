// Run with: node --import ./tests/packs/register.mjs --test tests/ai-handoff/upsell-ai-mode.test.mjs
// Cart Editor → Upsell → AI Recommendations → Generate: the AI mode is saved
// with the rules (cart-config-writes.server.js saveUpsellAiMode). It used to
// live only in the editor's unsaved state, so after a refresh the editor and
// the storefront were back on Manual.
// In this app the drawer record is read straight from the database (not from a
// plan-trimmed storefront copy, as in BRIX Convert), so it can always be written
// back whole. An in-memory database stands in for MySQL.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setDbForTests } from '../../app/services/db.server.js';

let row; let writes; let failing;
beforeEach(() => { row = null; writes = []; failing = false; });

// persistCartDrawerRecord's INSERT parameters, in order.
const COLS = ['shop', 'cartStatus', 'progress_data', 'coupon_data', 'upsell_data', 'countdown_data', 'checkoutName',
  'checkoutFooterText', 'customCSS', 'checkout_button_style', 'progress_status', 'coupon_status', 'upsell_status',
  'countdown_status', 'watermark_enabled'];

setDbForTests({
  async execute(sql, params = []) {
    if (failing) throw new Error('connection lost');
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('SELECT * FROM cart_drawer WHERE shop = ?')) return [row && row.shop === params[0] ? [row] : []];
    if (q.startsWith('INSERT INTO cart_drawer (')) {
      const saved = Object.fromEntries(COLS.map((c, i) => [c, params[i]]));
      writes.push(saved);
      row = { ...row, ...saved };
      return [{ affectedRows: 1, insertId: 1 }];
    }
    throw new Error(`unexpected SQL: ${q.slice(0, 80)}`);
  },
});

const { saveUpsellAiMode } = await import('../../app/services/cart-config-writes.server.js');

const RULES = [{ id: 'ai-1', aiGenerated: true, triggerProductIds: ['gid://shopify/Product/1'], upsellProductIds: ['gid://shopify/Product/2'] }];
const RECORD = {
  id: 7, shop: 'demo.myshopify.com', cartStatus: 1, upsell_status: 1, progress_status: 1, watermark_enabled: 1,
  upsell_data: JSON.stringify({ enabled: true, useAI: false, limit: 3, title: 'You may also like' }),
  progress_data: JSON.stringify({ enabled: true, tiers: [] }),
  checkout_button_style: JSON.stringify({ backgroundColor: '#111111', mobileButtonType: 'swipe' }),
  checkoutName: 'Checkout · {price}',
};

test('generating on a paid plan saves AI mode (and the rules) in the drawer record, keeping the rest', async () => {
  row = { ...RECORD };
  assert.equal(await saveUpsellAiMode('demo.myshopify.com', 'growth', RULES), true);
  assert.equal(writes.length, 1);
  const up = JSON.parse(writes[0].upsell_data);
  assert.equal(up.useAI, true);
  assert.equal(up.upsellMode, 'ai');
  assert.deepEqual(up.manualRules, RULES);
  assert.equal(up.title, 'You may also like', 'the merchant\'s other upsell settings stay');
  assert.equal(writes[0].progress_data, RECORD.progress_data, 'other blobs written back unchanged');
  assert.equal(writes[0].checkout_button_style, RECORD.checkout_button_style);
  assert.equal(writes[0].checkoutName, RECORD.checkoutName);
  assert.equal(writes[0].cartStatus, 1);
});

test('Free plan: every plan publishes every drawer feature, so AI mode is saved too', async () => {
  row = { ...RECORD };
  assert.equal(await saveUpsellAiMode('demo.myshopify.com', 'free', RULES), true);
  assert.equal(writes.length, 1);
  assert.equal(JSON.parse(writes[0].upsell_data).useAI, true);
  assert.equal(writes[0].watermark_enabled, 1, 'Free keeps the watermark');
});

test('a drawer that is off is saved too, and stays off (the record read is exact, never a paused copy)', async () => {
  row = { ...RECORD, cartStatus: 0 };
  assert.equal(await saveUpsellAiMode('demo.myshopify.com', 'pro', RULES), true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].cartStatus, 0);
  assert.equal(JSON.parse(writes[0].upsell_data).useAI, true);
});

test('no drawer record yet, or the database failing: nothing written, never throws', async () => {
  assert.equal(await saveUpsellAiMode('new-shop.myshopify.com', 'pro', RULES), false);
  assert.equal(writes.length, 0);
  row = { ...RECORD };
  failing = true;
  assert.equal(await saveUpsellAiMode('demo.myshopify.com', 'pro', RULES), false);
});
