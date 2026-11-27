/* eslint-env node */
// Browser check for the BRIX Cart Drawer on the storefront
// (extensions/brix-storefront/assets/cart_drawer_inline.js + brix_cart_ui.css):
// Cart Image Banner placement and responsive images, empty-cart footer, the
// product row and the pricing summary at desktop and mobile widths.
// Run from the repo root: node tests/cart-drawer/drawer-ui-browser-check.mjs
// Every network call is mocked (cart.js, the BRIX PHP backend, images).
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const JS = fs.readFileSync(path.resolve('extensions/brix-storefront/assets/cart_drawer_inline.js'), 'utf8');
const CSS = fs.readFileSync(path.resolve('extensions/brix-storefront/assets/cart_drawer_inline.css'), 'utf8');
const UI_CSS = fs.readFileSync(path.resolve('extensions/brix-storefront/assets/brix_cart_ui.css'), 'utf8');
const shotDir = path.join(os.tmpdir(), 'brix-drawer-ui');
fs.mkdirSync(shotDir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

// Banner images: a wide desktop one and a squarer mobile one (different ratios so we can tell them apart).
const svg = (w, h, fill, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${fill}"/><text x="50%" y="55%" font-family="Arial" font-size="${Math.round(h / 5)}" fill="#fff" text-anchor="middle">${label}</text></svg>`;
const IMAGES = {
  '/desktop.svg': svg(1200, 300, '#1d4ed8', 'DESKTOP BANNER'),
  '/mobile.svg': svg(800, 400, '#be185d', 'MOBILE BANNER'),
  '/tee.svg': svg(200, 200, '#cbd5e1', ''),
};
const line = (key, title, variant, qty, unit, compare, id) => ({
  key, product_id: id, variant_id: id * 10, handle: `p${id}`, product_title: title, variant_title: variant,
  product_has_only_default_variant: !variant, quantity: qty, final_price: unit * 100, original_price: (compare || unit) * 100,
  final_line_price: unit * qty * 100, original_line_price: (compare || unit) * qty * 100, image: 'https://img.test/tee.svg', properties: {},
});
const CART = [
  line('k1', 'Boys Charcoal Grey Cotton Joggers', 'Grey / 8-9 Y', 1, 275, null, 1),
  line('k2', 'Kids Organic Cotton Hooded Sweatshirt with Kangaroo Pocket and Extra Long Name', null, 2, 899, 999, 2),
];

function config({ banner = {}, progress = null } = {}) {
  return {
    status: 'success',
    data: {
      cartStatus: '1', checkoutName: 'Checkout', checkoutFooterText: 'Shipping and taxes calculated at checkout',
      header_title: 'Your Cart',
      progress_status: progress ? 1 : 0,
      progress_data: progress ? JSON.stringify({ mode: 'amount', position: progress, showWhenEmpty: true, tiers: [{ id: 't1', minimumSpend: 5000, title: 'Free shipping', rewardType: 'free_shipping' }] }) : '{}',
      banner_enabled: banner.enabled === false ? 0 : 1,
      banner_desktop_src: banner.desktop === undefined ? 'https://img.test/desktop.svg' : banner.desktop,
      banner_mobile_src: banner.mobile === undefined ? 'https://img.test/mobile.svg' : banner.mobile,
      banner_placement: banner.placement || 'above_progress',
      banner_alt: 'Free shipping over ₹999',
      ...(banner.marginTop !== undefined ? { banner_margin_top: banner.marginTop, banner_margin_bottom: banner.marginBottom } : {}),
    },
  };
}

const page0 = (before = '') => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8">
  <style>body{margin:0;font-family:Arial,sans-serif} button{text-transform:uppercase;letter-spacing:2px;min-height:44px;padding:0 20px;border-radius:0} img{max-width:100%}</style>
  <link rel="stylesheet" href="https://cdn.test/cart_drawer_inline.css"><link rel="stylesheet" href="https://cdn.test/brix_cart_ui.css"></head>
  <body><header><a href="/cart" id="cart-icon-bubble">Cart</a></header><main><h1>Store</h1></main>
  <div id="cc-root" data-api="https://app.test" data-shop="demo.myshopify.com" data-currency="INR"${before.includes('data-fast-add') ? ' data-fast-add="true"' : ''}></div>
  <script>window.Shopify={shop:'demo.myshopify.com',routes:{root:'/'},currency:{active:'INR'}};</script>
  ${before}<script src="https://cdn.test/cart_drawer_inline.js"></script></body></html>`;

// Another app's fetch wrapper loaded before BRIX, like Snap Cart Drawer's
// w4theme.js on knitnknot.in: every /cart/add is queued and its answer passed
// on 500 ms late.
const SNAP_WRAPPER = `<script>(function(){var f=window.fetch,q=Promise.resolve();window.fetch=function(u,o){var s=typeof u==='string'?u:(u&&u.url)||'';var a=arguments,self=this;
  if(s.indexOf('/cart/add')<0)return f.apply(self,a);
  q=q.catch(function(){}).then(function(){return new Promise(function(ok,no){f.apply(self,a).then(function(r){setTimeout(function(){ok(r)},500)},no)})});return q;};})();</script>`;

const browser = await chromium.launch();

async function open({ width, cart = CART, cfg = config(), before = '', heldReads = false, path = '/' }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const net = { images: [], changes: [], nav: [], cartReads: [], adds: [], updates: [] };
  page.errors = [];
  page.on('pageerror', (e) => { page.errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  let currentCart = [...cart];
  let lastAddAt = 0;
  let readsSinceAdd = 0;
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data), headers: { 'Access-Control-Allow-Origin': '*' } });
    if (url.origin === 'https://cdn.test') {
      const body = { '/cart_drawer_inline.js': JS, '/cart_drawer_inline.css': CSS, '/brix_cart_ui.css': UI_CSS }[url.pathname];
      return route.fulfill({ contentType: url.pathname.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8', body });
    }
    if (url.origin === 'https://img.test') { net.images.push(url.pathname); return route.fulfill({ contentType: 'image/svg+xml', body: IMAGES[url.pathname] || '' }); }
    if (url.origin === 'https://app.test') {
      if (url.pathname === '/api/cart-drawer-storefront') return json(cfg);
      if (url.pathname === '/save_coupon.php') return json({ status: 'success', data: [] });
      return json({ status: 'success' });
    }
    if (url.origin === 'https://shop.test') {
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: page0(before) });
      // A product page (Fast Add's instant drawer reads the page's product).
      if (url.pathname === '/products/tee') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: page0('<!-- data-fast-add --><form action="/cart/add" id="pdp"><input type="hidden" name="id" value="77"><input type="number" name="quantity" value="1"><button type="submit" name="add" id="pdp-add">Add to cart</button></form>') });
      if (url.pathname === '/products/tee.js') return json({ id: 7, title: 'Pending Tee', handle: 'tee', featured_image: '//img.test/p.svg', variants: [{ id: 77, title: 'M', price: 49900, featured_image: null }, { id: 78, title: 'L', price: 49900 }] });
      if (url.pathname === '/cart/add.js') {
        // A slow add, like a busy store's (~1 s); id 'sold' = Shopify refuses (422).
        const body = req.postData() || '';
        net.adds.push(body);
        await new Promise((r) => setTimeout(r, 1000));
        if (body.includes('sold')) return route.fulfill({ status: 422, contentType: 'application/json', body: '{"status":422,"description":"All 2 Sold Tee are in your cart."}' });
        const first = cart[0];
        const line = { ...first, key: 'added:' + net.adds.length, id: 999, variant_id: 999, product_title: 'Added Tee', title: 'Added Tee', quantity: 1, final_line_price: first.final_price, original_line_price: first.original_price };
        currentCart = [...currentCart, line];
        lastAddAt = Date.now();
        readsSinceAdd = 0;
        return json(line);
      }
      if (url.pathname === '/cart.js') {
        net.cartReads.push(Date.now());
        // Like extrokids: the theme's own slow cart request right after an
        // add holds every later cart read (Shopify answers them in turn).
        if (heldReads && Date.now() - lastAddAt < 2500) {
          readsSinceAdd += 1;
          await new Promise((r) => setTimeout(r, readsSinceAdd === 1 ? 400 : 1500));
        }
        const total = currentCart.reduce((n, l) => n + l.final_line_price, 0);
        return json({ items: currentCart, item_count: currentCart.reduce((n, l) => n + l.quantity, 0), total_price: total, currency: 'INR' });
      }
      if (url.pathname === '/cart/update.js') {
        const body = JSON.parse(req.postData() || '{}');
        net.updates.push(body);
        const updates = body.updates || {};
        currentCart = currentCart.filter((l) => !(l.key in updates && Number(updates[l.key]) === 0));
        return json({ items: currentCart });
      }
      if (url.pathname === '/cart/change.js') {
        const body = JSON.parse(req.postData() || '{}');
        net.changes.push(body);
        currentCart = currentCart.flatMap((l) => (l.key !== body.id ? [l] : body.quantity > 0 ? [{ ...l, quantity: body.quantity, final_line_price: l.final_price * body.quantity, original_line_price: l.original_price * body.quantity }] : []));
        return json({ items: currentCart });
      }
      if (url.pathname.startsWith('/checkout')) { net.nav.push(url.pathname); return route.fulfill({ contentType: 'text/html', body: '<p>checkout</p>' }); }
      return route.fulfill({ status: 404, body: '' });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('https://shop.test' + path);
  await page.waitForFunction(() => typeof window.testCart === 'function');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.testCart());
  await page.waitForSelector('#cc-drawer', { timeout: 5000 });
  await page.waitForTimeout(700);
  page.net = net;
  return page;
}

// Geometry of the drawer: overflow, row parts, summary alignment, banner.
const measure = (page) => page.evaluate(() => {
  const r = (el) => (el ? el.getBoundingClientRect() : null);
  const overlap = (a, b) => a && b && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const inside = (a, box) => a.left >= box.left - 0.5 && a.right <= box.right + 0.5 && a.top >= box.top - 0.5 && a.bottom <= box.bottom + 0.5;
  const drawer = document.getElementById('cc-drawer');
  const body = document.getElementById('cc-drawer-body');
  const items = [...document.querySelectorAll('#cc-drawer .bxcd-item')].map((it) => {
    const box = r(it);
    const parts = Object.fromEntries(['media', 'title', 'remove', 'variant', 'price', 'qty', 'total'].map((k) => [k, r(it.querySelector(`.bxcd-item__${k}`))]));
    const title = it.querySelector('.bxcd-item__title');
    // The title's own text (its box includes padding reserved for the remove button).
    const titleText = (() => { if (!title) return null; const rg = document.createRange(); rg.selectNodeContents(title); return rg.getBoundingClientRect(); })();
    return {
      ok: Object.values(parts).filter(Boolean).every((p) => inside(p, box)),
      titleVsRemove: overlap(titleText, parts.remove),
      titleVsPrice: overlap(parts.title, parts.price), // visible box: a clamped title's hidden lines don't count
      qtyVsTotal: overlap(parts.qty, parts.total),
      priceVsTotal: overlap(parts.price, parts.total),
      removeTopRight: parts.remove ? box.right - parts.remove.right < 16 && parts.remove.top - box.top < 16 : false,
      titleClipped: title ? title.scrollHeight > title.clientHeight + 1 && getComputedStyle(title).webkitLineClamp === 'none' : false,
      titleLines: title ? Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)) : 0,
      media: parts.media ? Math.round(parts.media.width) : 0,
      qtyBtn: it.querySelector('.bxcd-qty') ? Math.round(r(it.querySelector('.bxcd-qty')).height) : 0,
      minusDisabled: it.querySelector('.bxcd-qty__btn') ? it.querySelector('.bxcd-qty__btn').disabled : null,
      totalNoWrap: parts.total ? parts.total.height < 40 : false,
    };
  });
  const shown = (el) => Boolean(el && el.getClientRects().length);
  const values = [...document.querySelectorAll('#cc-drawer .bxcd-summary__value')].filter(shown).map((v) => Math.round(r(v).right));
  const labels = [...document.querySelectorAll('#cc-drawer .bxcd-summary__label')].filter(shown).map((v) => Math.round(r(v).left));
  const img = document.querySelector('#cc-image-banner img');
  return {
    drawerOverflow: drawer.scrollWidth > drawer.clientWidth + 1,
    bodyOverflow: body.scrollWidth > body.clientWidth + 1,
    pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    items,
    summaryRows: labels.length,
    toggle: shown(document.querySelector('#cc-drawer .bxcd-summary__toggle')),
    note: shown(document.querySelector('#cc-drawer .cc-footer-note')),
    valuesAligned: values.length >= 2 && Math.max(...values) - Math.min(...values) <= 1,
    labelsAligned: labels.length >= 2 && Math.max(...labels) - Math.min(...labels) <= 1,
    banner: img ? {
      src: img.currentSrc, w: Math.round(img.getBoundingClientRect().width), h: Math.round(img.getBoundingClientRect().height),
      ratio: img.naturalWidth ? img.naturalWidth / img.naturalHeight : 0, bodyW: Math.round(body.clientWidth), alt: img.alt,
    } : null,
    footer: Boolean(document.getElementById('cc-drawer-footer')),
    checkout: Boolean(document.querySelector('#cc-checkout-wrap a, #cc-checkout-wrap button, #cc-swipe-track')),
    empty: Boolean([...document.querySelectorAll('#cc-drawer-body p')].find((p) => /cart is empty/i.test(p.textContent))),
  };
});

// Order of sections inside the body, top to bottom on screen.
const order = (page) => page.evaluate(() => {
  const pick = { banner: '#cc-image-banner', progress: '[data-cc-section="progress"]', items: '#cc-drawer .bxcd-items', empty: '#cc-drawer-body > div[style*="padding:40px 20px"]' };
  return Object.entries(pick)
    .map(([k, sel]) => [k, document.querySelector(sel)])
    .filter(([, el]) => el)
    .map(([k, el]) => [k, el.getBoundingClientRect().top])
    .sort((a, b) => a[1] - b[1])
    .map(([k]) => k)
    .join(' > ');
});

const allErrors = [];

/* 1. Responsive QA at desktop and mobile widths */
for (const width of [1440, 1280, 1024, 430, 390, 375]) {
  const page = await open({ width });
  const m = await measure(page);
  const mobile = width <= 480;
  const tag = `${width}px`;
  check(`${tag}: no horizontal scrolling (drawer, body, page)`, !m.drawerOverflow && !m.bodyOverflow && !m.pageOverflow, JSON.stringify({ d: m.drawerOverflow, b: m.bodyOverflow, p: m.pageOverflow }));
  check(`${tag}: every row part stays inside its card`, m.items.length === 2 && m.items.every((i) => i.ok));
  check(`${tag}: title never collides with remove, price, quantity or subtotal`, m.items.every((i) => !i.titleVsRemove && !i.titleVsPrice && !i.qtyVsTotal && !i.priceVsTotal), JSON.stringify(m.items.map((i) => [i.titleVsRemove, i.titleVsPrice, i.qtyVsTotal, i.priceVsTotal])));
  check(`${tag}: remove button top-right of each row`, m.items.every((i) => i.removeTopRight));
  check(`${tag}: long title wraps instead of being cut on one line`, m.items[1].titleLines >= 2 && !m.items[0].titleClipped, `lines ${m.items.map((i) => i.titleLines)}`);
  check(`${tag}: ${mobile ? 'mobile' : 'desktop'} layout (image ${mobile ? 64 : 76}px, quantity control ${mobile ? 36 : 34}px tall)`, m.items.every((i) => i.media === (mobile ? 64 : 76) && i.qtyBtn === (mobile ? 36 : 34)), JSON.stringify(m.items.map((i) => [i.media, i.qtyBtn])));
  check(`${tag}: subtotal on one line`, m.items.every((i) => i.totalNoWrap));
  if (mobile) {
    // Phones: only Total until "Details" is tapped, so the lines get the room.
    check(`${tag}: price breakdown and footer note folded behind Details`, m.toggle && m.summaryRows === 1 && !m.note, JSON.stringify({ toggle: m.toggle, rows: m.summaryRows, note: m.note }));
    await page.locator('#cc-drawer .bxcd-summary__toggle').click();
    const opened = await measure(page);
    check(`${tag}: Details opens the breakdown and the footer note`, opened.summaryRows >= 2 && opened.note, JSON.stringify({ rows: opened.summaryRows, note: opened.note }));
    check(`${tag}: pricing summary labels left-aligned, amounts right-aligned`, opened.labelsAligned && opened.valuesAligned);
  } else {
    check(`${tag}: full price breakdown and footer note, no Details toggle`, !m.toggle && m.summaryRows >= 2 && m.note, JSON.stringify({ toggle: m.toggle, rows: m.summaryRows, note: m.note }));
    check(`${tag}: pricing summary labels left-aligned, amounts right-aligned`, m.labelsAligned && m.valuesAligned);
  }
  check(`${tag}: banner fits the drawer, keeps its aspect ratio, ${mobile ? 'mobile' : 'desktop'} image`, Boolean(m.banner) && m.banner.w <= m.banner.bodyW && Math.abs(m.banner.w / m.banner.h - m.banner.ratio) < 0.02 && m.banner.src.endsWith(mobile ? '/mobile.svg' : '/desktop.svg'), JSON.stringify(m.banner));
  check(`${tag}: only the ${mobile ? 'mobile' : 'desktop'} banner image is downloaded`, page.net.images.includes(mobile ? '/mobile.svg' : '/desktop.svg') && !page.net.images.includes(mobile ? '/desktop.svg' : '/mobile.svg'), page.net.images.join(','));
  check(`${tag}: footer with checkout shown for a cart with items`, m.footer && m.checkout);
  await page.screenshot({ path: path.join(shotDir, `items-${width}.png`) });
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 2. Quantity selector + remove keep using the cart API */
{
  const page = await open({ width: 1280 });
  let m = await measure(page);
  check('quantity: minus disabled at 1, enabled at 2', m.items[0].minusDisabled === true && m.items[1].minusDisabled === false);
  await page.locator('#cc-drawer [data-item-key="k1"] [aria-label="Increase quantity"]').click();
  await page.waitForTimeout(500);
  await page.locator('#cc-drawer [data-item-key="k2"] [aria-label="Remove product"]').click();
  await page.waitForTimeout(500);
  m = await measure(page);
  check('quantity + and remove call /cart/change.js and redraw the drawer', JSON.stringify(page.net.changes) === '[{"id":"k1","quantity":2},{"id":"k2","quantity":0}]' && m.items.length === 1, JSON.stringify(page.net.changes));
  await page.locator('#cc-drawer [aria-label="Remove product"]').click();
  await page.waitForTimeout(600);
  m = await measure(page);
  check('removing the last product: empty state, no pricing summary, no checkout', m.empty && !m.footer && !m.checkout, JSON.stringify({ empty: m.empty, footer: m.footer, checkout: m.checkout }));
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 3. Empty cart */
for (const width of [1280, 390]) {
  const page = await open({ width, cart: [], cfg: config({ banner: { placement: 'above_products' } }) });
  const m = await measure(page);
  check(`empty cart (${width}px): empty state shown, no checkout footer, no checkout button, no totals`,
    m.empty && !m.footer && !m.checkout && (await page.locator('#cc-drawer .bxcd-summary').count()) === 0, JSON.stringify({ empty: m.empty, footer: m.footer, checkout: m.checkout }));
  check(`empty cart (${width}px): banner still shows above where products go`, (await order(page)) === 'banner > empty', await order(page));
  await page.screenshot({ path: path.join(shotDir, `empty-${width}.png`) });
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 4. Placement */
const expectations = [
  ['above_progress', 'top', 'banner > progress > items'],
  ['below_progress', 'top', 'progress > banner > items'],
  ['above_products', 'top', 'progress > banner > items'],
  ['below_products', 'top', 'progress > items > banner'],
  ['above_checkout', 'top', 'progress > items > banner'],
  ['above_progress', 'bottom', 'items > banner > progress'],
  ['below_progress', 'bottom', 'items > progress > banner'],
  ['above_checkout', 'bottom', 'items > progress > banner'],
  ['above_progress', null, 'banner > items'],
  ['below_products', null, 'items > banner'],
];
for (const [placement, progress, want] of expectations) {
  const page = await open({ width: 1280, cfg: config({ banner: { placement }, progress }) });
  const got = await order(page);
  check(`placement ${placement} with ${progress ? `progress bar at the ${progress}` : 'no progress bar'}: ${want}`, got === want, got);
  if (placement === 'above_progress' && progress === 'top') await page.screenshot({ path: path.join(shotDir, 'default-order.png') });
  if (placement === 'above_checkout') {
    const last = await page.evaluate(() => {
      const body = document.getElementById('cc-drawer-body');
      const kids = [...body.children].filter((c) => c.getBoundingClientRect().height > 0);
      kids.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      return kids[kids.length - 1].id;
    });
    check(`placement above_checkout (${progress ? 'with' : 'no'} bar): banner is the last thing before the checkout footer`, last === 'cc-image-banner', last);
  }
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 5. Banner off / no image / only one image */
{
  let page = await open({ width: 1280, cfg: config({ banner: { enabled: false } }) });
  check('banner off: nothing rendered', (await page.locator('#cc-image-banner').count()) === 0 && page.net.images.every((p) => p === '/tee.svg'));
  await page.context().close();
  page = await open({ width: 1280, cfg: config({ banner: { desktop: '', mobile: '' } }) });
  check('banner on but no image: nothing rendered', (await page.locator('#cc-image-banner').count()) === 0);
  await page.context().close();
  page = await open({ width: 390, cfg: config({ banner: { mobile: '' } }) });
  check('only a desktop image: phones use it', ((await measure(page)).banner?.src || '').endsWith('/desktop.svg'));
  await page.context().close();
  page = await open({ width: 1280, cfg: config({ banner: { desktop: '' } }) });
  check('only a mobile image: desktops use it', ((await measure(page)).banner?.src || '').endsWith('/mobile.svg'));
  check('banner image has the merchant\'s alt text', (await measure(page)).banner?.alt === 'Free shipping over ₹999');
  await page.context().close();
}

/* 5b. Space above / below the banner (Below Progress Bar: bar above, items below) */
const bannerGaps = (page) => page.evaluate(() => {
  const banner = document.getElementById('cc-image-banner').getBoundingClientRect();
  const bar = document.querySelector('#cc-drawer [data-cc-section="progress"]').getBoundingClientRect();
  const items = document.querySelector('#cc-drawer .bxcd-items').previousElementSibling.getBoundingClientRect();
  return { above: Math.round(banner.top - bar.bottom), below: Math.round(items.top - banner.bottom) };
});
for (const width of [1280, 390]) {
  for (const [top, bottom] of [[0, 0], [24, 6]]) {
    const page = await open({ width, cfg: config({ banner: { placement: 'below_progress', marginTop: top, marginBottom: bottom }, progress: 'top' }) });
    const gaps = await bannerGaps(page);
    check(`banner spacing ${top}/${bottom}px (${width}px): the gaps match`, gaps.above === top && gaps.below === bottom, JSON.stringify(gaps));
    await page.context().close();
  }
}

/* 5c. Phones: tight body and footer spacing */
{
  const page = await open({ width: 390 });
  const sp = await page.evaluate(() => {
    const cs = (el) => getComputedStyle(el);
    const body = cs(document.getElementById('cc-drawer-body'));
    const footer = cs(document.getElementById('cc-drawer-footer'));
    const header = cs(document.querySelector('#cc-drawer .cc-drawer-header'));
    return { headerTop: header.paddingTop, bodyTop: body.paddingTop, bodyBottom: body.paddingBottom, gap: body.rowGap, footerTop: footer.paddingTop };
  });
  check('phone: body and footer padding are tight', sp.headerTop === '10px' && sp.bodyTop === '10px' && sp.bodyBottom === '10px' && sp.gap === '8px' && sp.footerTop === '10px', JSON.stringify(sp));
  // An opened breakdown stays open when the drawer redraws (quantity change).
  await page.locator('#cc-drawer .bxcd-summary__toggle').click();
  await page.locator('#cc-drawer [data-item-key="k1"] [aria-label="Increase quantity"]').click();
  await page.waitForTimeout(600);
  const kept = await page.evaluate(() => ({
    open: Boolean(document.querySelector('#cc-drawer .bxcd-summary--open')),
    expanded: document.querySelector('#cc-drawer .bxcd-summary__toggle').getAttribute('aria-expanded'),
    note: Boolean(document.querySelector('#cc-drawer-footer.cc-summary-open .cc-footer-note')?.getClientRects().length),
  }));
  check('phone: an opened breakdown stays open after a redraw', kept.open && kept.expanded === 'true' && kept.note, JSON.stringify(kept));
  await page.context().close();
}

/* 5c-2. Phones: Cart Editor → Design → Phone layout sets the spacing and the fold */
{
  const cfg = config();
  cfg.data.checkout_button_style = JSON.stringify({ phoneLayout: {
    headerPadding: 6, bodyPadding: 4, sectionGap: 2, footerPadding: 6, foldSummary: false,
    itemPadding: 6, itemGap: 4, itemImageSize: 52, summaryRowGap: 2, summaryGap: 3, showItemsHeading: false, showFooterNote: false,
    itemTitleSize: 12.5, itemPriceSize: 11, itemTotalSize: 16,
  } });
  let page = await open({ width: 390, cfg });
  const sp = await page.evaluate(() => {
    const cs = (el) => getComputedStyle(el);
    const shown = (el) => Boolean(el && el.getClientRects().length);
    const body = cs(document.getElementById('cc-drawer-body'));
    return {
      header: cs(document.querySelector('#cc-drawer .cc-drawer-header')).paddingTop,
      body: body.paddingLeft, gap: body.rowGap,
      footer: cs(document.getElementById('cc-drawer-footer')).paddingTop,
      toggle: shown(document.querySelector('#cc-drawer .bxcd-summary__toggle')),
      rows: [...document.querySelectorAll('#cc-drawer .bxcd-summary__label')].filter(shown).length,
      note: shown(document.querySelector('#cc-drawer .cc-footer-note')),
      itemsHead: shown(document.querySelector('#cc-drawer .cc-items-head')),
      itemPad: cs(document.querySelector('#cc-drawer .bxcd-item')).paddingLeft,
      itemGap: cs(document.querySelector('#cc-drawer .bxcd-items')).rowGap,
      img: Math.round(document.querySelector('#cc-drawer .bxcd-item__media').getBoundingClientRect().width),
      sumRow: cs(document.querySelector('#cc-drawer .bxcd-summary')).rowGap,
      sumGap: cs(document.querySelector('#cc-drawer .bxcd-summary')).marginBottom,
      fonts: ['title', 'price', 'total'].map((k) => getComputedStyle(document.querySelector(`#cc-drawer .bxcd-item__${k}`)).fontSize).join(' '),
    };
  });
  check('phone layout: product name, price and line total sizes', sp.fonts === '12.5px 11px 16px', sp.fonts);
  check('phone layout: product rows, price rows, hidden items row', sp.itemPad === '6px' && sp.itemGap === '4px' && sp.img === 52 && sp.sumRow === '2px' && sp.sumGap === '3px' && !sp.itemsHead, JSON.stringify(sp));
  check('phone layout: merchant spacing applied', sp.header === '6px' && sp.body === '4px' && sp.gap === '2px' && sp.footer === '6px', JSON.stringify(sp));
  check('phone layout: fold off = full breakdown, no Details; shipping note hidden', !sp.toggle && sp.rows >= 2 && !sp.note, JSON.stringify(sp));
  await page.context().close();
  // Desktop ignores the phone spacing.
  page = await open({ width: 1280, cfg });
  const desk = await page.evaluate(() => getComputedStyle(document.getElementById('cc-drawer-footer')).paddingTop);
  check('phone layout: desktop keeps its own spacing', desk === '20px', desk);
  await page.context().close();
}

/* 5c-3. Phones: Phone layout's progress bar and top bar spacing */
{
  const cfg = config({ banner: { enabled: false }, progress: 'top' });
  cfg.data.countdown_status = 1;
  cfg.data.countdown_data = JSON.stringify({ enabled: true, label: 'Offer expires in', minutes: 10 });
  cfg.data.announcement_enabled = 1;
  cfg.data.announcement_text = 'Free shipping today';
  cfg.data.checkout_button_style = JSON.stringify({ phoneLayout: { announcementPadding: 2, countdownPadding: 3, progressPadding: 0, progressHeadingGap: 1, progressHeadingSize: 12, progressLabelGap: 0 } });
  const page = await open({ width: 390, cfg });
  const sp = await page.evaluate(() => {
    const cs = (el) => (el ? getComputedStyle(el) : null);
    const head = document.querySelector('#cc-drawer .cc-progress-head');
    return {
      ann: cs(document.getElementById('cc-announcement-bar'))?.paddingTop,
      countdown: cs(document.getElementById('cc-countdown-bar'))?.paddingTop,
      progress: cs(document.querySelector('#cc-drawer .cc-progress-section'))?.paddingTop,
      headGap: cs(head)?.marginBottom,
      headSize: cs(head?.querySelector('p'))?.fontSize,
      track: parseFloat(cs(document.querySelector('#cc-drawer .cc-ms-track'))?.marginBottom),
    };
  });
  check('phone layout: top bars and progress bar spacing applied', sp.ann === '2px' && sp.countdown === '3px' && sp.progress === '0px' && sp.headGap === '1px' && sp.headSize === '12px' && sp.track >= 38 && sp.track < 48, JSON.stringify(sp));
  await page.context().close();
}

/* 5c-4. Desktop + width: Design → Layout's desktop set and both drawer widths */
{
  const cfg = config({ banner: { enabled: false } });
  cfg.data.checkout_button_style = JSON.stringify({
    desktopLayout: { drawerWidth: 520, headerPadding: 8, bodyPadding: 6, sectionGap: 4, footerPadding: 9, itemPadding: 7, itemGap: 5, itemImageSize: 60,
      summaryRowGap: 3, summaryGap: 5, foldSummary: true, showItemsHeading: false, showFooterNote: false,
      itemTitleSize: 17, itemPriceSize: 15, itemTotalSize: 20 },
    phoneLayout: { drawerWidth: 85 },
  });
  let page = await open({ width: 1280, cfg });
  const shown = 'el && el.getClientRects().length';
  const d = await page.evaluate((shownExpr) => {
    const shown = new Function('el', `return Boolean(${shownExpr});`);
    const cs = (el) => getComputedStyle(el);
    const body = cs(document.getElementById('cc-drawer-body'));
    return {
      width: Math.round(document.getElementById('cc-drawer').getBoundingClientRect().width),
      header: cs(document.querySelector('#cc-drawer .cc-drawer-header')).paddingTop,
      body: body.paddingLeft, bodyBottom: body.paddingBottom, gap: body.rowGap,
      footer: cs(document.getElementById('cc-drawer-footer')).paddingTop,
      itemPad: cs(document.querySelector('#cc-drawer .bxcd-item')).paddingLeft,
      itemGap: cs(document.querySelector('#cc-drawer .bxcd-items')).rowGap,
      img: Math.round(document.querySelector('#cc-drawer .bxcd-item__media').getBoundingClientRect().width),
      sumRow: cs(document.querySelector('#cc-drawer .bxcd-summary')).rowGap,
      sumGap: cs(document.querySelector('#cc-drawer .bxcd-summary')).marginBottom,
      itemsHead: shown(document.querySelector('#cc-drawer .cc-items-head')),
      toggle: shown(document.querySelector('#cc-drawer .bxcd-summary__toggle')),
      rows: [...document.querySelectorAll('#cc-drawer .bxcd-summary__label')].filter(shown).length,
      fonts: ['title', 'price', 'total'].map((k) => getComputedStyle(document.querySelector(`#cc-drawer .bxcd-item__${k}`)).fontSize).join(' '),
    };
  }, shown);
  check('desktop layout: product name, price and line total sizes', d.fonts === '17px 15px 20px', d.fonts);
  check('desktop layout: width, header, body, footer spacing', d.width === 520 && d.header === '8px' && d.body === '6px' && d.bodyBottom === '30px' && d.gap === '4px' && d.footer === '9px', JSON.stringify(d));
  check('desktop layout: product rows, price rows, hidden items row', d.itemPad === '7px' && d.itemGap === '5px' && d.img === 60 && d.sumRow === '3px' && d.sumGap === '5px' && !d.itemsHead, JSON.stringify(d));
  await page.locator('#cc-drawer .bxcd-summary__toggle').click();
  const opened = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('#cc-drawer .bxcd-summary__label')].filter((el) => el.getClientRects().length).length,
    note: Boolean(document.querySelector('#cc-drawer .cc-footer-note')?.getClientRects().length),
  }));
  check('desktop layout: folded price details open on Details, note stays hidden', d.toggle && d.rows === 1 && opened.rows >= 2 && !opened.note, JSON.stringify({ d: { toggle: d.toggle, rows: d.rows }, opened }));
  await page.context().close();
  page = await open({ width: 390, cfg });
  const w = await page.evaluate(() => ({
    w: Math.round(document.getElementById('cc-drawer').getBoundingClientRect().width),
    right: Math.round(document.getElementById('cc-drawer').getBoundingClientRect().right),
    toggle: Boolean(document.querySelector('#cc-drawer .bxcd-summary__toggle')?.getClientRects().length),
    headerPad: getComputedStyle(document.querySelector('#cc-drawer .cc-drawer-header')).paddingTop,
    fonts: ['title', 'price', 'total'].map((k) => getComputedStyle(document.querySelector(`#cc-drawer .bxcd-item__${k}`)).fontSize).join(' '),
  }));
  check('phone layout: default product text sizes as before (13.5 / 13 / 14)', w.fonts === '13.5px 13px 14px', w.fonts);
  check('phone layout: drawer width 85% of the screen on the right; phone keeps its own spacing', w.w === Math.round(390 * 0.85) && w.right === 390 && w.toggle && w.headerPad === '10px', JSON.stringify(w));
  await page.context().close();
}

/* 5c-5. Free gift: pops in once, stays on top, no jump when the cart changes */
{
  const gift = { ...line('g1', 'Rubik Key Chain', null, 1, 0, 135, 9), properties: { _brixReward: 'true' }, original_price: 13500, original_line_price: 13500 };
  // Shopify lists the newest line first: the gift sits between the products.
  const page = await open({ width: 390, cart: [CART[0], gift, CART[1]], cfg: config({ banner: { enabled: false } }) });
  const look = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('#cc-drawer .bxcd-item')];
    const g = document.querySelector('#cc-drawer .bxcd-item--gift');
    return { first: rows[0] === g, anim: g ? g.style.animationName || '' : null };
  });
  const before = await look();
  await page.locator('#cc-drawer [data-item-key="k1"] [aria-label="Increase quantity"]').click();
  await page.waitForTimeout(600);
  const after = await look();
  check('free gift: pops in on first draw, drawn first', before.first && before.anim === 'cc-pop', JSON.stringify(before));
  check('free gift: no pop again and still first after a cart change', after.first && after.anim === '', JSON.stringify(after));
  await page.context().close();
}

/* 5d. Coupon section: a text card (no code) next to a real coupon */
{
  const cfg = config({ banner: { enabled: false } });
  cfg.data.coupon_status = 1;
  cfg.data.coupon_data = JSON.stringify({
    enabled: true, position: 'top', template: 'template2', sectionTitle: 'Unlock your savings',
    selectedCoupons: [
      { id: 'text:t1', textOnly: true, code: '', labelText: 'Free shipping <b>today</b>', description: 'No code needed', bgColor: '#4f46e5', textColor: '#ffffff', icon: 'shipping', borderRadius: 8, buttonText: '' },
      { id: 'gid://shopify/DiscountCodeNode/1', code: 'SAVE10', labelText: 'SAVE10', description: '10% off', bgColor: '#be185d', textColor: '#ffffff', icon: 'discount', borderRadius: 8, buttonText: 'Apply' },
    ],
  });
  const page = await open({ width: 1280, cfg });
  const cards = await page.$$eval('.cc-coupon-card', (els) => els.map((e) => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), buttons: [...e.querySelectorAll('button')].map((b) => b.getAttribute('onclick') || ''), bold: e.querySelectorAll('b').length })));
  check('coupon section: text card shows its heading and description', cards.length === 2 && cards[0].text.includes('Free shipping <b>today</b>') && cards[0].text.includes('No code needed') && cards[0].bold === 0, JSON.stringify(cards));
  check('coupon section: text card has no Apply/Copy button', cards[0] && cards[0].buttons.length === 0);
  check('coupon section: the real coupon still applies its own code', cards[1] && cards[1].buttons.length === 1 && cards[1].buttons[0].includes("ccApplyCoupon('SAVE10')"));
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 5e. Coupon card style: icon, subtitle font, Copied colours */
{
  const cfg = config({ banner: { enabled: false } });
  cfg.data.coupon_status = 1;
  const base = { bgColor: '#4f46e5', textColor: '#ffffff', borderRadius: 8, buttonText: 'Apply' };
  cfg.data.coupon_data = JSON.stringify({
    enabled: true, position: 'top', template: 'template3',
    selectedCoupons: [
      { ...base, id: 'c1', code: 'AAA', labelText: 'AAA', description: 'First', icon: 'gift', iconColor: '#ff0000', iconSize: 26, subFontSize: 15, subFontWeight: '800', subColor: '#00ff00', copiedBgColor: '#123456', copiedTextColor: '#fedcba' },
      { ...base, id: 'c2', code: 'BBB', labelText: 'BBB', description: 'Second', iconImage: 'https://img.test/tee.svg', iconSize: 20 },
      { ...base, id: 'c3', code: 'CCC', labelText: 'CCC', description: 'Third', iconShow: false },
    ],
  });
  const page = await open({ width: 1280, cfg });
  const cards = await page.$$eval('.cc-coupon-card', (els) => els.map((e) => {
    const svg = e.querySelector('svg'); const img = e.querySelector('img');
    const desc = [...e.querySelectorAll('div')].find((d) => /^(First|Second|Third)$/.test(d.textContent.trim()));
    const cs = desc && getComputedStyle(desc);
    return { fill: svg && svg.getAttribute('fill'), size: svg && svg.getAttribute('width'), img: img && img.getAttribute('src'), sub: cs ? [cs.fontSize, cs.fontWeight, cs.color] : null };
  }));
  check('coupon style: picked SVG icon in its colour and size', cards[0] && cards[0].fill === '#ff0000' && cards[0].size === '26', JSON.stringify(cards[0]));
  check('coupon style: subtitle font size / weight / colour', cards[0] && JSON.stringify(cards[0].sub) === JSON.stringify(['15px', '800', 'rgb(0, 255, 0)']), JSON.stringify(cards[0] && cards[0].sub));
  check('coupon style: own icon image', cards[1] && cards[1].img === 'https://img.test/tee.svg' && !cards[1].fill, JSON.stringify(cards[1]));
  check('coupon style: icon hidden', cards[2] && !cards[2].fill && !cards[2].img, JSON.stringify(cards[2]));
  await page.locator('.cc-coupon-card').first().locator('button').click();
  await page.waitForTimeout(300);
  const copied = await page.locator('.cc-coupon-card').first().locator('button').evaluate((b) => [b.textContent.trim(), getComputedStyle(b).backgroundColor, getComputedStyle(b).color]);
  check('coupon style: Copied state uses the merchant colours', copied[0].startsWith('Copied') && copied[1] === 'rgb(18, 52, 86)' && copied[2] === 'rgb(254, 220, 186)', JSON.stringify(copied));
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 6. Checkout still works */
{
  const page = await open({ width: 1280 });
  const btn = page.locator('#cc-checkout-wrap a, #cc-checkout-wrap button').first();
  await Promise.all([page.waitForURL('**/checkout**', { timeout: 5000 }).catch(() => null), btn.click()]);
  check('checkout button still goes to /checkout', page.net.nav.some((p) => p.startsWith('/checkout')), page.net.nav.join(','));
  allErrors.push(...page.errors);
  await page.context().close();
}

/* A theme that opens its cart by a <body> class (Halo, as on extrokids.com:
   body.cart-sidebar-show shows #halo-cart-sidebar by CSS). The native-drawer
   watcher used to take <body> itself for the drawer and hide it: white page
   after Add to cart. */
{
  const page = await open({ width: 1280 });
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(600);
  const brixOpen = () => page.evaluate(() => { const d = document.getElementById('cc-drawer'); if (!d) return false; const r = d.getBoundingClientRect(); return r.left < innerWidth - 10 && getComputedStyle(d).visibility !== 'hidden'; });
  check('halo theme: our drawer closed to start', !(await brixOpen()));
  await page.evaluate(() => {
    const st = document.createElement('style');
    st.textContent = '.halo-cart-sidebar{position:fixed;top:0;right:0;bottom:0;width:350px;background:#fff;visibility:hidden;z-index:101;transition:visibility 0s linear 0s} body.cart-sidebar-show .halo-cart-sidebar{visibility:visible;transition:visibility 0s linear .12s} body.menu-sidebar-show .halo-menu{visibility:visible}';
    document.head.appendChild(st);
    document.body.insertAdjacentHTML('beforeend', '<div id="halo-cart-sidebar" class="halo-sidebar halo-sidebar-right halo-cart-sidebar"><p>Theme cart</p><form action="/cart/add"><button>Add</button></form></div>');
  });
  // A menu sidebar opening must never open the cart.
  await page.evaluate(() => document.body.classList.add('menu-sidebar-show'));
  await page.waitForTimeout(800);
  check('halo theme: a menu sidebar class never opens our cart', !(await brixOpen()));
  await page.evaluate(() => document.body.classList.remove('menu-sidebar-show'));
  // The theme's Add to cart: its sidebar opens by the body class. It must not
  // show for even one frame (it used to flash, then ours opened: "opening,
  // closing and opening again").
  const flashes = await page.evaluate(() => new Promise((resolve) => {
    const side = document.getElementById('halo-cart-sidebar');
    let shown = 0;
    const t0 = performance.now();
    const tick = () => {
      if (getComputedStyle(side).visibility === 'visible' && getComputedStyle(side).display !== 'none') shown += 1;
      if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else resolve(shown);
    };
    document.body.classList.add('cart-sidebar-show');
    requestAnimationFrame(tick);
  }));
  check('halo theme: the theme sidebar never shows, not even for a frame', flashes === 0, `${flashes} frames`);
  const st = await page.evaluate(() => ({
    body: getComputedStyle(document.body).display,
    themeCart: getComputedStyle(document.getElementById('halo-cart-sidebar')).display + '/' + getComputedStyle(document.getElementById('halo-cart-sidebar')).visibility,
    bodyClassLeft: document.body.classList.contains('cart-sidebar-show'),
  }));
  check('halo theme: the page never goes white (body stays shown)', st.body !== 'none', JSON.stringify(st));
  check('halo theme: the theme cart is hidden and its body class cleared', /none|hidden/.test(st.themeCart) && !st.bodyClassLeft, JSON.stringify(st));
  check('halo theme: our drawer opens instead', await brixOpen());
  await page.screenshot({ path: path.join(shotDir, 'halo-theme-body-class.png') });
  allErrors.push(...page.errors);
  await page.context().close();
}

/* A theme drawer parked off the right edge (never display:none) that loses a
   loading class on page load (Standtron: <aside class="cart-drawer is-loading">).
   The watcher took that first change for an open: our drawer opened by itself.
   A drawer that really slides onto the screen must still open ours. */
{
  const parked = '<style>.cart-drawer{position:fixed;top:0;left:100%;width:380px;height:100vh;background:#fff;transition:transform .2s} .cart-drawer.shown-now{transform:translateX(-100%)}</style>' +
    '<aside class="cart-drawer is-loading" id="parked"><p>Theme cart</p></aside>';
  const page = await open({ width: 1280, before: parked });
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(600);
  const brixOpen = () => page.evaluate(() => { const d = document.getElementById('cc-drawer'); if (!d) return false; const r = d.getBoundingClientRect(); return r.left < innerWidth - 10 && getComputedStyle(d).visibility !== 'hidden'; });
  check('parked theme drawer: our drawer closed to start', !(await brixOpen()));
  await page.evaluate(() => document.getElementById('parked').classList.remove('is-loading'));
  await page.waitForTimeout(1000);
  check('parked theme drawer: losing its loading class never opens our cart', !(await brixOpen()));
  // One the theme adds later, seen for the first time off the screen.
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<aside class="cart-drawer is-loading" id="late"><p>Theme cart</p></aside>');
    setTimeout(() => document.getElementById('late').classList.remove('is-loading'), 50);
  });
  await page.waitForTimeout(1000);
  check('parked theme drawer: a late one losing its loading class never opens our cart', !(await brixOpen()));
  // The theme really opens one (a class we don't know, it slides on screen).
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<aside class="cart-drawer" id="slides"><p>Theme cart</p></aside>');
    requestAnimationFrame(() => document.getElementById('slides').classList.add('shown-now'));
  });
  await page.waitForTimeout(1200);
  check('parked theme drawer: one sliding onto the screen still opens ours', await brixOpen());
  allErrors.push(...page.errors);
  await page.context().close();
}

/* (BRIX Convert's Account → Font scenario is not here: that store-wide font setting is not part of this app.) */

/* Fast Add on a product page: the drawer opens at the tap with the product
   (from the page's product), Shopify's answer then gives the real line; a
   refusal takes it back out; closed before the answer, it stays closed. */
{
  const page = await open({ width: 1280, path: '/products/tee' });
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  const text = () => page.evaluate(() => document.getElementById('cc-drawer')?.textContent || '');
  const isOpen = () => page.evaluate(() => !!document.querySelector('#cc-overlay.active'));
  let t0 = Date.now();
  await page.click('#pdp-add');
  await page.waitForFunction(() => /Pending Tee/.test(document.getElementById('cc-drawer')?.textContent || '') && document.querySelector('#cc-overlay.active'), null, { timeout: 3000 });
  const shownMs = Date.now() - t0;
  check('instant: the drawer opens at the tap with the product, before Shopify answers', shownMs < 450 && page.net.adds.length === 1, `${shownMs} ms`);
  const row = await page.evaluate(() => { const r = document.querySelector('[data-item-key^="cc-pending"]'); return r && { remove: !!r.querySelector('.bxcd-item__remove'), stepper: !!r.querySelector('.bxcd-qty'), variant: (r.querySelector('.bxcd-item__variant') || {}).textContent, img: (r.querySelector('img') || {}).src }; });
  check('instant: the waiting line shows size and picture, no remove / stepper yet', row && !row.remove && !row.stepper && row.variant === 'M' && /img\.test\/p\.svg/.test(row.img), JSON.stringify(row));
  await page.waitForFunction(() => /Added Tee/.test(document.getElementById('cc-drawer')?.textContent || ''), null, { timeout: 4000 });
  await page.waitForTimeout(300);
  check('instant: Shopify\'s answer replaces it with the real line', !/Pending Tee/.test(await text()) && !(await page.$('[data-item-key^="cc-pending"]')));
  // Closed before Shopify answers: not brought back.
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  await page.click('#pdp-add');
  await page.waitForTimeout(250);
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(1600);
  check('instant: closed before the answer, it stays closed', !(await isOpen()) && page.net.adds.length === 2);
  // Refused by Shopify: the line goes, Shopify's message shows.
  await page.evaluate(() => document.getElementById('pdp').insertAdjacentHTML('beforeend', '<input type="hidden" name="sold" value="1">'));
  t0 = Date.now();
  await page.click('#pdp-add');
  await page.waitForTimeout(250);
  const during = await isOpen();
  await page.waitForTimeout(1600);
  const toast = await page.evaluate(() => (document.getElementById('cc-toast') || {}).textContent || '');
  check('instant: a refused add takes the line back out and says why', during && !(await page.$('[data-item-key^="cc-pending"]')) && /Sold Tee/.test(toast), JSON.stringify({ during, toast }));
  check('instant: no page errors', page.errors.length === 0, page.errors.join(' | '));
  await page.close();
}

/* Several renders after one add, the later cart reads held up behind the
   theme's slow cart request (extrokids): the first render with the item
   draws, it doesn't wait for the newest. */
{
  const page = await open({ width: 1280, heldReads: true });
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  const t0 = Date.now();
  await page.evaluate(() => {
    fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 1, quantity: 1 }) })
      .then(() => setTimeout(() => document.dispatchEvent(new CustomEvent('cart:updated')), 30));
  });
  await page.waitForFunction(() => /Added Tee/.test(document.getElementById('cc-drawer')?.textContent || ''), null, { timeout: 5000 });
  const ms = Date.now() - t0;
  check('held cart reads: the drawer shows the item from the first answer, not the newest render\'s', ms < 1900, `${ms} ms`);
  await page.waitForTimeout(2500);
  check('held cart reads: still open with the item after the late renders', /Added Tee/.test(await page.evaluate(() => document.getElementById('cc-drawer')?.textContent || '')) && await page.evaluate(() => !!document.querySelector('#cc-overlay.active')));
  check('held cart reads: no page errors', page.errors.length === 0, page.errors.join(' | '));
  await page.close();
}

/* Another app holds every add's answer back 500 ms (Snap Cart Drawer on
   knitnknot.in): the drawer still opens when Shopify answered, for the
   theme's own add and for BRIX's form add; a refused add opens nothing. */
{
  const page = await open({ width: 1280, before: SNAP_WRAPPER });
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  const isOpen = () => page.evaluate(() => !!document.getElementById('cc-overlay'));
  let t0 = Date.now();
  await page.evaluate(() => { fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 1, quantity: 1 }) }); });
  await page.waitForFunction(() => /Added Tee/.test(document.getElementById('cc-drawer')?.textContent || ''), null, { timeout: 4000 });
  check('held answer: the theme\'s add opens the drawer when Shopify answered, not 500 ms later', Date.now() - t0 < 1400, `${Date.now() - t0} ms`);
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(1200);
  check('held answer: closed by the shopper, the late answer doesn\'t bring it back', !(await isOpen()));
  await page.evaluate(() => document.querySelector('main').insertAdjacentHTML('beforeend', '<form action="/cart/add" method="post" id="pf2"><input type="hidden" name="id" value="77"><button type="submit" id="plain-add">Add to cart</button></form>'));
  const before = await page.evaluate(() => (document.getElementById('cc-root').textContent.match(/(\d+) ITEMS?/) || [])[1] || '0');
  t0 = Date.now();
  await page.click('#plain-add');
  await page.waitForFunction((n) => { const m = (document.getElementById('cc-drawer')?.textContent || '').match(/(\d+) ITEMS?/); return m && Number(m[1]) > Number(n); }, before, { timeout: 4000 }).catch(() => {});
  check('held answer: BRIX\'s own form add opens the drawer when Shopify answered', Date.now() - t0 < 1400 && await isOpen(), `${Date.now() - t0} ms`);
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(1200);
  await page.evaluate(() => { fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'sold', quantity: 1 }) }); });
  await page.waitForTimeout(2200);
  check('held answer: a refused add opens nothing', !(await isOpen()));
  check('held answer: no page errors', page.errors.length === 0, page.errors.join(' | '));
  await page.close();
}

/* Adding on a slow store, every theme (Fast Add off): the drawer opens as
   soon as Shopify answers (no extra wait, no cart read while the add is on
   its way), a click the theme refuses opens nothing (its own message shows),
   and a failed add opens nothing. */
{
  const page = await open({ width: 1280 });
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  const isOpen = () => page.evaluate(() => !!document.getElementById('cc-overlay'));
  page.net.cartReads.length = 0;
  const t0 = Date.now();
  await page.evaluate(() => { fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 1, quantity: 1 }) }); });
  await page.waitForTimeout(800);
  check('slow add: nothing drawn from the cart before Shopify answers', !(await isOpen()) && page.net.cartReads.length === 0, JSON.stringify(page.net.cartReads.map((t) => t - t0)));
  await page.waitForFunction(() => /Added Tee/.test(document.getElementById('cc-drawer')?.textContent || ''), null, { timeout: 3000 });
  check('slow add: the drawer opens with the item right after the answer (no extra wait)', Date.now() - t0 < 1700, `${Date.now() - t0} ms`);
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  // A theme that refuses (stock already in the cart): no add request at all.
  await page.evaluate(() => {
    document.querySelector('main').insertAdjacentHTML('beforeend', '<form action="/cart/add" id="pf"><input type="hidden" name="id" value="77"><button type="submit" name="add" id="theme-add" data-inventory-quantity="2">Add to cart</button></form>');
    window.__themeHandled = 0;
    document.getElementById('theme-add').addEventListener('click', (e) => { e.preventDefault(); window.__themeHandled += 1; document.body.insertAdjacentHTML('beforeend', '<p id="theme-error">You cannot add more of the items into the cart</p>'); });
  });
  await page.click('#theme-add');
  await page.waitForTimeout(2200);
  check('refused add: our drawer stays closed, the theme\'s message shows', !(await isOpen()) && (await page.$('#theme-error')) !== null);
  await page.evaluate(() => { fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'sold', quantity: 1 }) }); });
  await page.waitForTimeout(1800);
  check('failed add: nothing opens', !(await isOpen()));

  /* Fast Add (app embed setting, this theme only): BRIX answers the theme's
     Add to cart button itself, so the theme's slow handler never runs. */
  await page.evaluate(() => {
    document.getElementById('cc-root').dataset.fastAdd = 'true';
    document.getElementById('theme-error')?.remove();
    document.body.insertAdjacentHTML('beforeend', '<span class="cartCount" data-cart-count>0</span>');
  });
  const addsBefore = page.net.adds.length;
  const t1 = Date.now();
  await page.click('#theme-add');
  await page.waitForFunction(() => /Added Tee/.test(document.getElementById('cc-drawer')?.textContent || ''), null, { timeout: 3000 });
  const fast = await page.evaluate(() => ({ themeHandled: window.__themeHandled, counter: document.querySelector('.cartCount').textContent }));
  check('fast add: one add straight from the form, the theme\'s handler never runs', page.net.adds.length === addsBefore + 1 && /id=77|"id"/.test(page.net.adds.at(-1)) && fast.themeHandled === 1, JSON.stringify({ adds: page.net.adds.length - addsBefore, ...fast }));
  check('fast add: the drawer shows the item as soon as Shopify answers', Date.now() - t1 < 1400, `${Date.now() - t1} ms`);
  await page.waitForFunction(() => document.querySelector('.cartCount').textContent !== '0', null, { timeout: 3000 });
  check('fast add: the theme\'s cart counter follows', Number(await page.textContent('.cartCount')) > 0, await page.textContent('.cartCount'));
  // The theme's stock cap (data-inventory-quantity=2): the 2nd unit of 77 is fine, a 3rd is refused here.
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  await page.evaluate(() => { document.querySelector('#pf [name=id]').value = '999'; });
  await page.click('#theme-add');
  await page.waitForTimeout(1600);
  await page.evaluate(() => document.getElementById('cc-backdrop')?.click());
  await page.waitForTimeout(700);
  const addsAtCap = page.net.adds.length;
  await page.click('#theme-add');
  await page.waitForTimeout(600);
  const capToast = await page.evaluate(() => document.getElementById('cc-toast')?.style.display === 'block' ? document.getElementById('cc-toast').textContent : '');
  check('fast add: the theme\'s stock cap is kept (no add, a clear message)', page.net.adds.length === addsAtCap && /can't add more/.test(capToast), JSON.stringify({ capToast }));
  // Shopify refuses: its own message shows.
  await page.evaluate(() => { document.querySelector('#pf [name=id]').value = 'sold'; document.getElementById('theme-add').removeAttribute('data-inventory-quantity'); });
  await page.click('#theme-add');
  await page.waitForFunction(() => document.getElementById('cc-toast')?.textContent.includes('Sold Tee'), null, { timeout: 3000 });
  check('fast add: Shopify\'s refusal message shows', true);
  allErrors.push(...page.errors);
  await page.context().close();
}

// BRIX Packs: a pack of several lines (Fixed Combo, Mix & Match) is one card; a one-line pack and
// other products stay rows; the card's remove takes every line of that pack out in one update.
{
  const packProps = (group, name, quantity = '2') => ({ _brix_pack_id: '11', _brix_pack_quantity: quantity, _brix_pack_version: '1', _brix_pack_group: group, ...(name ? { _brix_pack_name: name } : {}) });
  const PACK_CART = [
    { ...line('p1', 'Botanical Grace Cotton Skirt Set | NAANAL', 'M', 1, 2655, 2950, 11), properties: packProps('g1', 'Skirt Set + Saree') },
    { ...line('p2', 'Liva Certified Maheshwari Silk Saree | NAANAL', null, 1, 989.1, 1099, 12), properties: packProps('g1', 'Skirt Set + Saree') },
    { ...line('s1', 'Boys Charcoal Grey Cotton Joggers', 'Grey / 8-9 Y', 3, 250, 275, 1), properties: packProps('g2', '', '3') },
    { ...line('o1', 'Old Pack Dupatta', 'Red', 1, 400, 400, 13), properties: packProps('g3', '') },
    { ...line('o2', 'Old Pack Kurta', 'L', 1, 900, 900, 14), properties: packProps('g3', '') },
    line('k1', 'Plain Tee', null, 1, 499, null, 15),
  ];
  for (const width of [375, 1200]) {
    const page = await open({ width, cart: PACK_CART });
    const view = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#cc-drawer .bxcd-pack')];
      const drawer = document.getElementById('cc-drawer');
      return {
        cards: cards.map((c) => c.innerText.replace(/\s+/g, ' ').trim()),
        rows: [...document.querySelectorAll('#cc-drawer .bxcd-item')].map((r) => r.querySelector('.bxcd-item__title').textContent),
        chip: document.querySelector('#cc-drawer .bxcd-item .bxcd-item__pack')?.textContent || '',
        overflow: drawer.scrollWidth > drawer.clientWidth + 1 || cards.some((c) => c.scrollWidth > c.clientWidth + 1),
      };
    });
    if (width === 375) await page.screenshot({ path: path.join(shotDir, 'pack-card-375.png'), fullPage: false });
    check(`pack card ${width}px: a two-product pack is one card with its name, both products, the saving and the pack price`,
      view.cards.length === 2 && /Skirt Set \+ Saree/.test(view.cards[0]) && /Botanical Grace/.test(view.cards[0]) && /Maheshwari Silk Saree/.test(view.cards[0]) && /You save ₹404\.90/.test(view.cards[0]) && /₹4,049\.00/.test(view.cards[0]) && /₹3,644\.10/.test(view.cards[0]),
      JSON.stringify(view.cards));
    check(`pack card ${width}px: a pack saved before names were sent reads "Pack of 2"`, /Pack of 2/.test(view.cards[1] || ''), view.cards[1]);
    check(`pack card ${width}px: a one-line pack and other products stay rows`, view.rows.length === 2 && view.rows.some((t) => /Joggers/.test(t)) && /Pack of 3/.test(view.chip), JSON.stringify(view));
    check(`pack card ${width}px: nothing overflows`, !view.overflow);
    if (width === 1200) {
      await page.locator('#cc-drawer .bxcd-pack').first().getByRole('button', { name: 'Remove pack' }).click();
      await page.waitForFunction(() => document.querySelectorAll('#cc-drawer .bxcd-pack').length === 1, null, { timeout: 4000 }).catch(() => {});
      const left = await page.evaluate(() => document.querySelectorAll('#cc-drawer .bxcd-pack').length);
      check('pack card: Remove pack takes every line of that pack out in one cart update', page.net.updates.length === 1 && JSON.stringify(page.net.updates[0]) === JSON.stringify({ updates: { p1: 0, p2: 0 } }) && left === 1, JSON.stringify({ updates: page.net.updates, left }));
    }
    allErrors.push(...page.errors);
    await page.context().close();
  }
}

check('no page errors', allErrors.length === 0, allErrors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed · screenshots in ${shotDir}`);
process.exit(failed.length ? 1 : 0);
