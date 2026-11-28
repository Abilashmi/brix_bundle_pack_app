// Real-browser check: an added Pack shows in the THEME's own cart when the BRIX cart drawer is off.
//   node tests/packs/theme-cart-browser-check.mjs
// Loads extensions/brix-storefront/assets/packs_widget.js straight from disk; the storefront page,
// /api/packs-storefront, /cart/add.js, /cart.js and the Section Rendering API are mocked. Pages
// imitate Dawn (cart drawer / popup notification / cart page), Horizon (Shopify standard cart events)
// and a theme the widget has no integration for.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const script = fs.readFileSync('extensions/brix-storefront/assets/packs_widget.js', 'utf8');
const API = 'http://api.test';
const tiers = [
  { quantity: 1, name: '', badge: '', discountType: 'none', discountValue: 0, subtotal: 80, discountAmount: 0, price: 80, savings: 0, effectiveUnitPrice: 80 },
  { quantity: 2, name: '', badge: '', discountType: 'percentage', discountValue: 5, subtotal: 160, discountAmount: 8, price: 152, savings: 8, effectiveUnitPrice: 76 },
];
const colors = { primary: '#008060', background: '#ffffff', cardBackground: '#ffffff', selectedCard: '#e6f4f1', border: '#dfe3e8', text: '#202223', price: '#202223', discount: '#008060', badge: '#fff4d6', button: '#008060', buttonText: '#ffffff' };
const pack = {
  id: 7, version: 4, variantId: '200', template: 'same_variant', packType: 'same_variant', variantScope: 'selected', allowedVariantIds: ['200'], productTitle: 'Tee', variantTitle: 'M',
  productImage: 'data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=', basePrice: 80, available: true, maxQuantity: null, tiers,
  customization: { content: { heading: 'Choose Your Pack', cta: 'Add Pack to Cart', buyNow: 'Buy Now' }, colors, images: { enabled: false } },
  variants: [{ id: '200', title: 'M', price: 80, availableForSale: true, maxQuantity: null }],
};
const packsBody = { success: true, packs: [pack], currency: { code: 'INR', locale: 'en-IN' }, checkoutDiscount: { verified: true, state: 'active' }, preview: false };

// Section HTML the mocked Section Rendering API returns (wrapped like Shopify does).
const SECTION_HTML = {
  'cart-drawer': '<div class="shopify-section"><div id="CartDrawer">Tee &times; 2</div></div>',
  'cart-icon-bubble': '<div class="shopify-section">Cart 2</div>',
  'cart-notification-product': '<div class="shopify-section"><div id="cart-notification-product-k0">Tee &times; 2</div></div>',
  'cart-notification-button': '<div class="shopify-section">View cart (2)</div>',
  'sections--9__cart-drawer': '<div class="shopify-section">Horizon cart</div>',
};
const sectionsFor = (ids) => Object.fromEntries(ids.map((id) => [id, SECTION_HTML[id] ?? null]));

// Dawn's pub/sub + a <cart-drawer> / <cart-notification> with Dawn's renderContents contract.
const DAWN_CORE = `<script>
  const PUB_SUB_EVENTS = { cartUpdate: 'cart-update' };
  function publish(name, data) { (window.__published = window.__published || []).push({ name, source: data.source, variant: data.productVariantId }); return Promise.resolve(); }
  function inner(html, selector) { return new DOMParser().parseFromString(html, 'text/html').querySelector(selector).innerHTML; }
  customElements.define('cart-drawer', class extends HTMLElement {
    getSectionsToRender() { return [{ id: 'cart-drawer', selector: '#CartDrawer' }, { id: 'cart-icon-bubble' }]; }
    renderContents(state) {
      this.productId = state.id;
      this.getSectionsToRender().forEach((s) => { const el = s.selector ? document.querySelector(s.selector) : document.getElementById(s.id); el.innerHTML = inner(state.sections[s.id], s.selector || '.shopify-section'); });
      window.__rendered = { id: state.id, key: state.key, sections: Object.keys(state.sections) };
      this.classList.add('active');
    }
  });
  customElements.define('cart-notification', class extends HTMLElement {
    getSectionsToRender() { return [{ id: 'cart-notification-product', selector: '[id="cart-notification-product-' + this.cartItemKey + '"]' }, { id: 'cart-notification-button' }, { id: 'cart-icon-bubble' }]; }
    renderContents(state) {
      this.cartItemKey = state.key;
      this.getSectionsToRender().forEach((s) => { document.getElementById(s.id).innerHTML = inner(state.sections[s.id], s.selector || '.shopify-section'); });
      window.__rendered = { id: state.id, key: state.key, sections: Object.keys(state.sections) };
      this.classList.add('active');
    }
  });
  customElements.define('product-form', class extends HTMLElement {
    constructor() { super(); this.cart = document.querySelector('cart-notification') || document.querySelector('cart-drawer'); }
  });
  window.routes = { cart_url: '/cart' };
</script>`;
const DAWN_ICON = '<header><a id="cart-icon-bubble" href="/cart">Cart 0</a></header>';
const DAWN_FORM = '<product-form><form action="/cart/add" method="post"><input type="hidden" name="id" value="200"></form></product-form>';

const THEMES = {
  dawnDrawer: `${DAWN_ICON}<cart-drawer class="drawer is-empty"><div id="CartDrawer">Your cart is empty</div></cart-drawer>${DAWN_FORM}${DAWN_CORE}`,
  dawnNotification: `${DAWN_ICON}<cart-notification><div id="cart-notification-product"></div><div id="cart-notification-button"></div></cart-notification>${DAWN_FORM}${DAWN_CORE}`,
  dawnPage: `${DAWN_ICON}${DAWN_FORM}${DAWN_CORE}`,
  horizon: `<header><cart-icon><a href="/cart">Cart</a></cart-icon></header>
    <cart-drawer-component auto-open><cart-items-component data-section-id="sections--9__cart-drawer"></cart-items-component></cart-drawer-component>
    <script>document.addEventListener('shopify:cart:lines-update', async (e) => {
      const r = await e.promise;
      window.__std = { action: e.action, lines: e.lines, fromWidget: e.target.matches && e.target.matches('[data-brix-packs-root]'), itemCount: r.detail.itemCount, cart: r.cart, sections: r.detail.sections ? Object.keys(r.detail.sections) : null };
    });</script>`,
  // No integration: a cart link that opens the theme's drawer from its own click handler.
  other: `<header><a id="cartlink" href="/cart">Cart (<span class="cart-count">0</span>)</a></header>
    <script>document.getElementById('cartlink').addEventListener('click', (e) => { e.preventDefault(); window.__cartOpened = (window.__cartOpened || 0) + 1; });</script>`,
  // Same, but the theme refreshes itself on one of the widget's cart events.
  otherReacts: `<header><a id="cartlink" href="/cart">Cart (<span class="cart-count">0</span>)</a></header>
    <script>document.addEventListener('cart:refresh', () => { document.querySelector('.cart-count').textContent = '2'; });</script>`,
  noCartButton: '<p>No header cart here</p>',
};

const BRIX = {
  none: '',
  on: '<div id="cc-root"></div><script>window.__brixCartDrawerActive = true;</script>',
  off: '<div id="cc-root"></div><script>window.__brixCartDrawerActive = false;</script>',
  // The embed is there but still loading its settings; it reports "off" a moment later.
  loadingThenOff: `<div id="cc-root"></div><script>setTimeout(() => { window.__brixCartDrawerActive = false; document.dispatchEvent(new CustomEvent('brix:drawer:ready', { detail: { active: false } })); }, 400);</script>`,
};

const browser = await chromium.launch();
async function open(theme, { brix = 'none', addSections = true, cartCount = 2 } = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await context.newPage();
  const calls = { add: [], sectionFetches: [], productLoads: 0 };
  await page.route('http://shop.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/cart/add.js') {
      const payload = JSON.parse(route.request().postData());
      calls.add.push(payload);
      const items = payload.items.map((item, i) => ({ ...item, key: `k${i}`, variant_id: item.id }));
      const answer = { items };
      if (addSections && payload.sections) answer.sections = sectionsFor(payload.sections);
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) });
    }
    if (url.pathname === '/cart.js') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ item_count: cartCount, items: [] }) });
    if (url.pathname === '/cart') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><h1>Cart page</h1></body></html>' });
    if (url.searchParams.has('sections')) {
      calls.sectionFetches.push(url.searchParams.get('sections'));
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(sectionsFor(url.searchParams.get('sections').split(','))) });
    }
    calls.productLoads += 1;
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body>${THEMES[theme]}<main></main>
      <div data-brix-packs-root data-shop="demo.myshopify.com" data-product-id="100" data-api="${API}"></div>
      ${BRIX[brix]}<script src="${API}/packs.js"></script></body></html>` });
  });
  await page.route(`${API}/packs.js`, (r) => r.fulfill({ contentType: 'application/javascript', body: script }));
  await page.route(`${API}/api/packs-storefront**`, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(packsBody) }));
  await page.goto('http://shop.test/products/tee');
  await page.waitForSelector('.brix-packs-widget');
  return { page, context, calls };
}

async function addPackOfTwo(page) {
  await page.locator('[role="radio"]').nth(1).click({ timeout: 10000 });
  await page.locator('.brix-packs-add').click();
}

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(true); console.log('  ✓', name); } catch (e) { results.push(false); console.log('  ✗', name, '\n     ', String(e.message).split('\n')[0]); }
};
const quiet = (page, ms) => page.waitForTimeout(ms);

console.log('\nBRIX Packs — the theme\'s own cart when the BRIX cart drawer is off');

await check('Dawn cart drawer: the add renders the theme\'s drawer + cart icon and opens it (no refresh)', async () => {
  const { page, context, calls } = await open('dawnDrawer');
  await addPackOfTwo(page);
  await page.waitForFunction(() => window.__rendered);
  assert.deepEqual(calls.add[0].sections, ['cart-drawer', 'cart-icon-bubble']);
  assert.equal(calls.add[0].sections_url, '/products/tee');
  assert.equal(calls.add[0].items[0].quantity, 2);
  assert.equal(calls.add[0].items[0].properties._brix_pack_id, '7');
  const rendered = await page.evaluate(() => window.__rendered);
  assert.equal(rendered.id, 200);
  assert.deepEqual(rendered.sections, ['cart-drawer', 'cart-icon-bubble']);
  assert.equal((await page.locator('#CartDrawer').textContent()).trim(), 'Tee × 2');
  assert.equal((await page.locator('#cart-icon-bubble').textContent()).trim(), 'Cart 2');
  assert.equal(await page.locator('cart-drawer').evaluate((n) => n.classList.contains('is-empty')), false);
  assert.equal(await page.locator('cart-drawer').evaluate((n) => n.classList.contains('active')), true);
  assert.deepEqual(await page.evaluate(() => window.__published), [{ name: 'cart-update', source: 'brix-packs', variant: 200 }]);
  assert.equal(calls.sectionFetches.length, 0);
  await quiet(page, 1200);
  assert.equal(calls.productLoads, 1, 'no page reload');
  await context.close();
});

await check('Dawn popup notification: renders with the added line\'s key', async () => {
  const { page, context } = await open('dawnNotification');
  await addPackOfTwo(page);
  await page.waitForFunction(() => window.__rendered);
  const rendered = await page.evaluate(() => window.__rendered);
  assert.equal(rendered.key, 'k0');
  assert.deepEqual(rendered.sections, ['cart-notification-product', 'cart-notification-button', 'cart-icon-bubble']);
  assert.equal((await page.locator('#cart-notification-button').textContent()).trim(), 'View cart (2)');
  await context.close();
});

await check('Dawn: sections missing from the add answer -> fetched from the Section Rendering API, then rendered', async () => {
  const { page, context, calls } = await open('dawnDrawer', { addSections: false });
  await addPackOfTwo(page);
  await page.waitForFunction(() => window.__rendered);
  assert.deepEqual(calls.sectionFetches, ['cart-drawer,cart-icon-bubble']);
  assert.equal((await page.locator('#CartDrawer').textContent()).trim(), 'Tee × 2');
  await context.close();
});

await check('Dawn set to "cart page": goes to the cart page, like Dawn\'s own Add to cart', async () => {
  const { page, context, calls } = await open('dawnPage');
  await addPackOfTwo(page);
  await page.waitForURL('http://shop.test/cart', { timeout: 5000 });
  assert.equal(calls.add.length, 1);
  assert.equal(calls.add[0].sections, undefined);
  await context.close();
});

await check('Horizon: a shopify:cart:lines-update event from the widget with the new cart count and the drawer section', async () => {
  const { page, context, calls } = await open('horizon', { cartCount: 5 });
  await addPackOfTwo(page);
  await page.waitForFunction(() => window.__std);
  const std = await page.evaluate(() => window.__std);
  assert.equal(std.action, 'add');
  assert.deepEqual(std.lines, [{ merchandiseId: 'gid://shopify/ProductVariant/200', quantity: 2 }]);
  assert.equal(std.fromWidget, true);
  assert.equal(std.itemCount, 5);
  assert.equal(std.cart, null);
  assert.deepEqual(std.sections, ['sections--9__cart-drawer']);
  assert.deepEqual(calls.add[0].sections, ['sections--9__cart-drawer']);
  await quiet(page, 1200);
  assert.equal(calls.productLoads, 1, 'no page reload');
  await context.close();
});

await check('other theme that ignores the cart events: reloads once and opens the theme\'s cart from its cart button', async () => {
  const { page, context, calls } = await open('other');
  await addPackOfTwo(page);
  await page.waitForFunction(() => window.__cartOpened === 1, null, { timeout: 8000 });
  assert.equal(calls.productLoads, 2);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('brix-packs:open-cart')), null);
  await quiet(page, 1200);
  assert.equal(calls.productLoads, 2, 'only one reload');
  assert.equal(await page.evaluate(() => window.__cartOpened), 1, 'opened once');
  await context.close();
});

await check('other theme that refreshes itself on the cart events: no reload', async () => {
  const { page, context, calls } = await open('otherReacts');
  await addPackOfTwo(page);
  await page.waitForFunction(() => document.querySelector('.brix-packs-msg'));
  await quiet(page, 1500);
  assert.equal(calls.productLoads, 1);
  assert.equal((await page.locator('.cart-count').textContent()), '2');
  await context.close();
});

await check('theme with no cart button: the page is left alone', async () => {
  const { page, context, calls } = await open('noCartButton');
  await addPackOfTwo(page);
  await page.waitForFunction(() => document.querySelector('.brix-packs-msg'));
  await quiet(page, 1500);
  assert.equal(calls.productLoads, 1);
  assert.match(await page.locator('.brix-packs-msg').innerText(), /Added to your cart/);
  await context.close();
});

await check('BRIX cart drawer ON: the theme\'s cart is not touched (no sections asked, no render, no reload)', async () => {
  const { page, context, calls } = await open('dawnDrawer', { brix: 'on' });
  await addPackOfTwo(page);
  await page.waitForFunction(() => document.querySelector('.brix-packs-msg'));
  await quiet(page, 1500);
  assert.equal(calls.add[0].sections, undefined);
  assert.equal(await page.evaluate(() => window.__rendered), undefined);
  assert.equal(calls.productLoads, 1);
  await context.close();
});

await check('BRIX cart drawer embed on the page but switched OFF: the theme\'s drawer shows the Pack', async () => {
  const { page, context } = await open('dawnDrawer', { brix: 'off' });
  await addPackOfTwo(page);
  await page.waitForFunction(() => window.__rendered);
  await context.close();
});

await check('BRIX cart drawer still loading, then reports OFF: waits for it, then the theme\'s drawer shows the Pack', async () => {
  const { page, context } = await open('dawnDrawer', { brix: 'loadingThenOff' });
  await addPackOfTwo(page);
  await page.waitForFunction(() => window.__rendered, null, { timeout: 5000 });
  await context.close();
});

await browser.close();
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
