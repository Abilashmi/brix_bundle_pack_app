/*
 * BRIX Packs storefront widget.
 *
 * Stores load it from the theme extension (blocks/Packs.liquid -> asset_url);
 * the admin preview and tests load it from the Node app's /packs.js
 * (app/routes/packs[.]js.jsx). Plain browser JavaScript — no imports, no JSX.
 * The admin's PackPreview also imports this file and mounts it through
 * window.BrixPacksWidget.mount, so the builder preview IS the storefront UI.
 *
 * Data source: `data-endpoint` on the root. On stores that is
 * php_backend/packs_storefront.php via the app proxy, which returns stored
 * Packs WITHOUT prices (pricing:'client'); they are priced here from the
 * product page's live Liquid variant data (see priceOnPage). Without
 * `data-endpoint` it uses the Node /api/packs-storefront, which returns
 * Packs already priced from the Shopify Admin API.
 *
 * Flow: fetch Pack data -> pick the Pack for the variant currently selected
 * on the product page -> the shopper picks a pack size (horizontal pack
 * cards), then one REAL Shopify variant per item, through one of three
 * templates (customization.design.preset):
 *   slots       Horizontal Select    one slot per item, a dropdown per Shopify option
 *   quick_add   Quick Add Picker     grid of variant cards with a top-right "+"
 *   image_slots Image Variant Select packs as rows; per item its photo and a
 *               dropdown per Shopify option side by side, like slots — an
 *               option whose values have their own variant photos gets a
 *               photo dropdown. Nothing is pre-selected.
 * Option names/values come from Shopify (never assumed to be Size/Color); a
 * combination that isn't a real variant is never swapped for another one.
 * Add to cart sends one line per real variant with the units picked, marked
 * with _brix_pack_* properties; the discount itself is applied by the BRIX
 * Packs Shopify Function at checkout (extensions/brix-packs-discount). The
 * widget never claims a discount the server hasn't verified (checkoutDiscount).
 *
 * All CSS is prefixed `.brix-packs-` so it can't touch theme or cart drawer UI.
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var CART_EVENTS = ['cart:item-added', 'cart:updated', 'cart:add', 'cart:refresh', 'on:cart:add', 'shopify:cart:added', 'theme:cart:open', 'cart:open'];
  var HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var scriptEl = document.currentScript;

  /* i18n-shim:begin (copy of app/i18n/storefront.shared.js I18N_SHIM) */
  // Shopper-language text: window.BrixI18n comes from brix_i18n_<lang>.js,
  // which the app embed loads first on a page in a language BRIX has. Without
  // it the English written at the call site shows (it equals app/i18n/en.json).
  function bxFill(en, vars) {
    var v = vars || {};
    return String(en).replace(/\{(\w+), plural,((?:[^{}]|\{[^{}]*\})*)\}/g, function (m, name, body) {
      var n = Number(v[name]);
      var pick = body.match(new RegExp('=' + n + '\\s*\\{([^{}]*)\\}')) || (n === 1 && body.match(/\bone\s*\{([^{}]*)\}/)) || body.match(/\bother\s*\{([^{}]*)\}/);
      return pick ? pick[1].replace(/#/g, String(n)) : '';
    }).replace(/\{(\w+)\}/g, function (m, name) {
      return v[name] === undefined || v[name] === null ? '' : String(v[name]);
    });
  }
  function bxT(key, en, vars) {
    var i18n = window.BrixI18n;
    return i18n ? i18n.t(key, en, vars) : bxFill(en, vars);
  }
  // Text the merchant can edit: their own words stay; blank or still the
  // English default shows in the shopper's language.
  function bxText(saved, key, en, vars) {
    var i18n = window.BrixI18n;
    if (i18n) return i18n.text(saved, key, en, vars);
    var s = saved === undefined || saved === null ? '' : String(saved);
    return s.replace(/^\s+|\s+$/g, '') ? s : bxFill(en, vars);
  }
  function bxDir() {
    return window.BrixI18n && window.BrixI18n.dir === 'rtl' ? 'rtl' : 'ltr';
  }
  /* i18n-shim:end */

  // ── helpers ────────────────────────────────────────────────────────────────

  function el(tag, props, children) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (key) {
      var value = props[key];
      if (value === undefined || value === null || value === false) return;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : String(value));
    });
    (children || []).forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function icon(kind) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var path = document.createElementNS(SVG_NS, 'path');
    var shapes = {
      plus: 'M10 4v12M4 10h12',
      image: 'M3 5.5A1.5 1.5 0 0 1 4.5 4h11A1.5 1.5 0 0 1 17 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5zM3 13l4-4 3.5 3.5L13 10l4 4M12.5 7.5h.01',
    };
    path.setAttribute('d', shapes[kind]);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', kind === 'plus' ? '2.2' : '1.4');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function shallow(source, extra) {
    var copy = {};
    Object.keys(source || {}).forEach(function (key) { copy[key] = source[key]; });
    Object.keys(extra || {}).forEach(function (key) { copy[key] = extra[key]; });
    return copy;
  }

  function numericId(value) {
    var match = /(\d+)$/.exec(String(value == null ? '' : value));
    return match ? match[1] : null;
  }

  function hasStockCap(variant) {
    return variant.maxQuantity !== null && variant.maxQuantity !== undefined && isFinite(Number(variant.maxQuantity));
  }

  function forSale(variant) {
    return variant.availableForSale !== false;
  }

  // Same rounding rules as calculateTierFromPrices in app/utils/packs.shared.js
  // (integer minor units). Used only to display totals; the checkout discount
  // is computed independently by the Shopify Function.
  function calc(prices, tier, decimals) {
    var factor = Math.pow(10, decimals);
    var subtotal = 0;
    prices.forEach(function (price) { subtotal += Math.round(Number(price) * factor); });
    var discount = 0;
    if (tier.discountType === 'percentage') discount = Math.round(subtotal * Number(tier.discountValue) / 100);
    else if (tier.discountType === 'fixed') discount = Math.round(Number(tier.discountValue) * factor);
    // Set pack price: the discount is whatever brings the pack down to it (none when it already costs less).
    else if (tier.discountType === 'set') discount = subtotal - Math.round(Number(tier.discountValue) * factor);
    discount = Math.min(Math.max(discount, 0), subtotal);
    return { subtotal: subtotal / factor, savings: discount / factor, price: (subtotal - discount) / factor };
  }

  // Live product data rendered by Packs.liquid. Prices are in the shopper's
  // presentment currency, in Liquid's x100 minor units.
  function readPageProduct() {
    var node = document.querySelector('script[data-brix-packs-product]');
    if (!node) return null;
    try { return JSON.parse(node.textContent); } catch (e) { return null; }
  }

  // One flat variant list for a Pack that draws from several products: two synthetic options, Product and
  // Variant, so the slot pickers work unchanged. Mirrors flattenPackProducts in app/utils/packs.shared.js.
  //   products: [{ productId, title, image, variants: [...] }], main product first.
  function flattenPackProducts(products) {
    var used = {};
    var rows = [];
    (products || []).forEach(function (product) {
      var base = String(product.title || 'Product');
      used[base] = (used[base] || 0) + 1;
      var label = used[base] > 1 ? base + ' (' + used[base] + ')' : base;
      (product.variants || []).forEach(function (variant) {
        var title = variant.title && variant.title !== DEFAULT_OPTION_VALUE ? String(variant.title) : 'Standard';
        rows.push(shallow(variant, { id: String(variant.id), productId: product.productId, productTitle: product.title, image: variant.image || product.image || '', options: [label, title] }));
      });
    });
    return { productOptions: ['Product', 'Variant'], variants: rows };
  }

  // A product from /products/<handle>.js (prices in minor units) in the shape Packs.liquid renders,
  // so the page product and the other products of a Pack go through the same code.
  function fromProductJs(json) {
    if (!json || !Array.isArray(json.variants)) return null;
    var image = json.featured_image && typeof json.featured_image === 'object' ? json.featured_image.src : json.featured_image;
    return {
      title: json.title,
      image: image || '',
      options: (json.options || []).map(function (option) { return option && typeof option === 'object' ? option.name : option; }),
      variants: json.variants.map(function (variant) {
        var own = variant.featured_image && typeof variant.featured_image === 'object' ? variant.featured_image.src : '';
        return {
          id: variant.id, title: variant.title, price: variant.price, available: variant.available,
          inventoryManagement: variant.inventory_management, inventoryPolicy: variant.inventory_policy, inventoryQuantity: variant.inventory_quantity,
          image: own || '', options: Array.isArray(variant.options) ? variant.options : [variant.option1, variant.option2, variant.option3].filter(Boolean),
        };
      }),
    };
  }

  // A product's variants as the widget uses them: price in major units, stock cap, option values.
  function shapeCatalog(product) {
    var byId = {};
    var order = [];
    (product.variants || []).forEach(function (variant) {
      var price = Number(variant.price) / 100;
      var stock = Number(variant.inventoryQuantity);
      var id = String(variant.id);
      order.push(id);
      byId[id] = {
        id: id,
        title: variant.title,
        price: isFinite(price) && price >= 0 ? price : null,
        availableForSale: Boolean(variant.available),
        maxQuantity: variant.inventoryManagement === 'shopify' && variant.inventoryPolicy === 'deny' && stock > 0 ? stock : null,
        inventoryQuantity: isFinite(stock) ? stock : null,
        image: variant.image || '',
        // Option values in product-option order (Liquid's variant.options).
        options: Array.isArray(variant.options) ? variant.options.map(String) : [],
      };
    });
    return { title: product.title, image: product.image || '', options: Array.isArray(product.options) ? product.options : null, byId: byId, order: order };
  }

  // The variants of a catalog a Pack covers (scope 'all', or the allowed ids), in the product's own order.
  function coveredVariants(catalog, scope, allowedIds) {
    var allowed = (allowedIds || []).map(numericId);
    return catalog.order.map(function (id) { return catalog.byId[id]; }).filter(function (variant) {
      return variant.price !== null && (scope === 'all' || allowed.indexOf(variant.id) >= 0);
    });
  }

  // Price stored Packs (pricing:'client') from live variants, mirroring hydratePacks in
  // app/services/packs-shopify.server.js. The page's own product comes from Packs.liquid; the Pack's
  // other products (its main product on an extra page it is shown on, and its extra products) come
  // from `fetched` ({ productId: /products/<handle>.js data }). A Pack whose anchor variant can't be
  // found is dropped, never priced from a cache; an extra product that couldn't be loaded is left out.
  function priceOnPage(data, product, pageProductId, fetched) {
    fetched = fetched || {};
    var shopCode = product.shopCurrency;
    var code = product.currency || shopCode;
    var rate = 1;
    if (code !== shopCode) {
      // Fixed tier discounts are stored in the shop currency.
      var parsed = parseFloat(window.Shopify && window.Shopify.currency && window.Shopify.currency.rate);
      if (isFinite(parsed) && parsed > 0) rate = parsed; else code = shopCode; // makeMoney then hides amounts
    }
    var decimals = 2;
    try { decimals = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits; } catch (e) { /* keep default */ }

    var pageCatalog = shapeCatalog(product);
    function catalogFor(id) {
      if (String(id) === String(pageProductId)) return pageCatalog;
      return fetched[String(id)] ? shapeCatalog(fetched[String(id)]) : null;
    }

    var packs = [];
    (data.packs || []).forEach(function (pack) {
      // Packs from an older cached response have no productId: they belong to this page's product.
      // A Pack used on many products (shared) sells this page's product, every variant.
      var shared = pack.shared === true;
      var mainId = shared ? String(pageProductId) : (pack.productId ? String(pack.productId) : String(pageProductId));
      var main = catalogFor(mainId);
      if (!main) return;
      var saved = shared ? null : main.byId[numericId(pack.variantId)];
      if (!shared && (!saved || saved.price === null)) return;
      // Every variant the Pack covers, in the product's own order.
      var variants = coveredVariants(main, shared ? 'all' : pack.variantScope, pack.allowedVariantIds);
      if (shared) {
        if (!variants.length) return;
        saved = variants.filter(forSale)[0] || variants[0];
      }
      if (!variants.length) variants = [saved];
      // Price from an in-stock variant when the saved one has sold out
      // (a Pack saved before its first variant ran out).
      var anchor = forSale(saved) ? saved : (variants.filter(forSale)[0] || saved);
      var productOptions = main.options;
      if (pack.packType === 'mix_match' && pack.extraProducts && pack.extraProducts.length) {
        var products = [{ productId: mainId, title: main.title || pack.productTitle, image: main.image, variants: variants }];
        pack.extraProducts.forEach(function (item) {
          var catalog = catalogFor(item.productId);
          if (!catalog) return;
          var list = coveredVariants(catalog, item.variantScope, item.allowedVariantIds);
          if (list.length) products.push({ productId: String(item.productId), title: catalog.title || item.title, image: catalog.image, variants: list });
        });
        if (products.length > 1) {
          var flat = flattenPackProducts(products);
          variants = flat.variants;
          productOptions = flat.productOptions;
        }
      }
      var tiers = (pack.tiers || []).map(function (tier) {
        var t = shallow(tier);
        if (t.discountType === 'fixed' || t.discountType === 'set') t.discountValue = Number(t.discountValue) * rate;
        var prices = [];
        if (pack.packType === 'combo') {
          // Fixed Combo: this product (one) + the tier's items at their live prices. An item that
          // can't be found (unpublished, gone) makes the pack unavailable; never priced from a guess.
          prices.push(anchor.price);
          t.comboItems = [];
          (tier.items || []).forEach(function (item) {
            var catalog = catalogFor(item.productId);
            var v;
            if (item.pick === true) {
              // The shopper chooses this product's variant (a blouse's size): every priced variant,
              // shown at the cheapest in-stock one until a size is chosen.
              var choices = catalog ? coveredVariants(catalog, 'all', []) : [];
              if (!choices.length) { t.comboMissing = true; return; }
              var image = catalog.image || item.image || '';
              var list = choices.map(function (choice) { return shallow(choice, { productTitle: catalog.title || item.title, image: choice.image || image }); });
              var open = list.filter(forSale);
              v = (open.length ? open : list).reduce(function (best, choice) { return choice.price < best.price ? choice : best; });
              var names = catalog.options && catalog.options.length === 1 ? catalog.options[0] : null;
              t.comboItems.push({ variant: v, variants: list, pick: true, productId: String(item.productId), optionName: names ? String(typeof names === 'string' ? names : names.name || '') : '', quantity: Number(item.quantity) || 1, title: catalog.title || item.title || '', variantTitle: '' });
              for (var r = 0; r < (Number(item.quantity) || 1); r += 1) prices.push(v.price);
              return;
            }
            v = catalog && catalog.byId[numericId(item.variantId)];
            if (!v || v.price === null) { t.comboMissing = true; return; }
            t.comboItems.push({ variant: shallow(v, { productTitle: catalog.title || item.title, image: v.image || catalog.image || item.image || '' }), quantity: Number(item.quantity) || 1, title: catalog.title || item.title || '', variantTitle: item.variantTitle || '' });
            for (var q = 0; q < (Number(item.quantity) || 1); q += 1) prices.push(v.price);
          });
        } else {
          for (var i = 0; i < t.quantity; i += 1) prices.push(anchor.price);
        }
        var priced = calc(prices, t, decimals);
        t.subtotal = priced.subtotal;
        t.savings = priced.savings;
        t.discountAmount = priced.savings;
        t.price = priced.price;
        t.effectiveUnitPrice = t.quantity > 0 ? Math.round((priced.price / t.quantity) * Math.pow(10, decimals)) / Math.pow(10, decimals) : 0;
        return t;
      });
      // A set pack price that saves nothing on this product: that pack isn't offered here.
      tiers = tiers.filter(function (t) { return t.discountType !== 'set' || t.savings > 0; });
      if (!tiers.length) return;
      var copy = shallow(pack);
      if (shared) { copy.productId = String(pageProductId); copy.variantId = String(saved.id); copy.variantScope = 'all'; copy.allowedVariantIds = []; }
      copy.basePrice = anchor.price;
      copy.tiers = tiers;
      copy.variants = variants;
      copy.productOptions = productOptions;
      copy.available = variants.some(forSale);
      copy.maxQuantity = anchor.maxQuantity;
      copy.productTitle = main.title || pack.productTitle;
      copy.variantTitle = anchor.title;
      copy.productImage = main.image || pack.productImage;
      packs.push(copy);
    });

    var priced = shallow(data);
    priced.packs = packs;
    priced.currency = { code: code, locale: document.documentElement.lang || undefined };
    return priced;
  }

  function makeMoney(currency, preferredLocale) {
    var shopCode = currency.code;
    var active = (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || shopCode;
    var rate = 1;
    var hidden = false;
    if (active !== shopCode) {
      var parsed = parseFloat(window.Shopify && window.Shopify.currency && window.Shopify.currency.rate);
      if (isFinite(parsed) && parsed > 0) rate = parsed; else hidden = true;
    }
    var locale = preferredLocale || document.documentElement.lang || currency.locale || undefined;
    var fmt = null;
    var shopDecimals = 2;
    try { shopDecimals = new Intl.NumberFormat('en', { style: 'currency', currency: shopCode }).resolvedOptions().maximumFractionDigits; } catch (e) { /* keep default */ }
    try { fmt = new Intl.NumberFormat(locale, { style: 'currency', currency: active }); } catch (e) { fmt = null; }
    // Account → Price display → "Hide decimals in prices" (window.__brixWholePrices).
    var whole = null;
    try { whole = new Intl.NumberFormat(locale, { style: 'currency', currency: active, minimumFractionDigits: 0, maximumFractionDigits: 0 }); } catch (e) { whole = null; }
    function format(value) {
      var amount = Number(value) * rate;
      if (window.__brixWholePrices === true) return whole ? whole.format(Math.round(amount)) : active + ' ' + Math.round(amount);
      return fmt ? fmt.format(amount) : active + ' ' + amount.toFixed(2);
    }
    return {
      hidden: hidden,
      decimals: shopDecimals,
      // Shown in another currency than the shop's.
      converted: active !== shopCode,
      format: format,
      // Button prices: "₹2,798" for a whole amount.
      short: function (value) {
        var amount = Number(value) * rate;
        if (whole && Math.round(amount * 100) % 100 === 0) return whole.format(Math.round(amount));
        return format(value);
      },
      // The number without the currency sign (customization.price.symbol = 'hide').
      plain: function (value) {
        var amount = Number(value) * rate;
        var whole_ = window.__brixWholePrices === true;
        var f = whole_ ? whole : fmt;
        try {
          if (f && f.formatToParts) {
            return f.formatToParts(whole_ ? Math.round(amount) : amount)
              .filter(function (part) { return part.type !== 'currency' && !(part.type === 'literal' && /^\s*$/.test(part.value)); })
              .map(function (part) { return part.value; }).join('').trim();
          }
        } catch (e) { /* fall through to the full format */ }
        return whole_ ? String(Math.round(amount)) : amount.toFixed(shopDecimals);
      },
    };
  }

  function percentLabel(subtotal, savings) {
    var pct = subtotal > 0 ? Math.round((savings / subtotal) * 1000) / 10 : 0;
    return pct + '%';
  }

  function storeRoot() {
    return (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
  }

  // Dev only: a free ngrok tunnel answers browser requests with its "You are about to visit" page
  // (no CORS headers, so the Pack never loads) unless they carry this header, which the app's CORS
  // allows. Other hosts get no extra header, so their requests stay free of a CORS preflight.
  function withTunnelHeader(url, headers) {
    try {
      if (/(^|\.)ngrok(-free)?\.(app|dev|io)$/i.test(new URL(url, window.location.href).hostname)) headers['ngrok-skip-browser-warning'] = '1';
    } catch (e) { /* not a URL: no extra header */ }
    return headers;
  }

  function cartAddUrl() {
    return storeRoot() + 'cart/add.js';
  }

  // ── the theme's own cart (BRIX cart drawer off) ──────────────────────────────
  // A Pack is added with our own /cart/add.js call, so the theme's add-to-cart code never runs and
  // its cart drawer / cart count only showed the Pack after a page refresh. The BRIX cart drawer
  // (app embed) watches every /cart/add itself and opens on its own. When it is off or not enabled,
  // the theme's own cart is refreshed and opened the way that theme does it:
  //   1. Dawn and Dawn-based themes (<cart-drawer> / <cart-notification> with renderContents): the
  //      add asks for the theme's cart sections and hands the answer to renderContents, exactly like
  //      Dawn's product form (it re-renders the drawer / popup and the cart icon, and opens it).
  //      Dawn set to "cart page": go to the cart page, as Dawn's product form does.
  //   2. Horizon and other themes on Shopify's standard events (<cart-drawer-component>,
  //      <cart-items-component>): a shopify:cart:lines-update event with the new cart count.
  //   3. Any other theme: the usual cart events (CART_EVENTS) already went out. If nothing on the
  //      page reacted (no cart opened, no cart count changed) and the theme has a cart button, the
  //      page reloads and that button is clicked once, so the theme's own cart opens with the Pack.

  // true / false once the BRIX cart drawer knows whether it is on; null when its embed isn't on the page.
  function brixDrawerState() {
    var known = window.__brixCartDrawerActive;
    if (known === true || known === false) return Promise.resolve(known);
    if (!document.getElementById('cc-root')) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var done = false;
      function finish() { if (done) return; done = true; resolve(window.__brixCartDrawerActive === true); }
      document.addEventListener('brix:drawer:ready', finish);
      setTimeout(finish, 2500);
    });
  }

  // Dawn's product form uses <cart-notification> first, else <cart-drawer>.
  function dawnCart() {
    var nodes = document.querySelectorAll('cart-notification, cart-drawer');
    for (var i = 0; i < nodes.length; i += 1) {
      if (typeof nodes[i].renderContents === 'function' && typeof nodes[i].getSectionsToRender === 'function') return nodes[i];
    }
    return null;
  }

  function dawnSectionIds(cart) {
    try {
      return cart.getSectionsToRender().map(function (section) { return section && section.id ? String(section.id) : ''; }).filter(Boolean);
    } catch (e) { return []; }
  }

  // Dawn-family theme set to "cart page": Dawn's <product-form> keeps the cart element it found in
  // `this.cart` and, with none, goes to window.routes.cart_url after an add. Same decision here.
  function dawnCartPageUrl() {
    var form = document.querySelector('product-form');
    var url = window.routes && window.routes.cart_url;
    if (!form || !('cart' in form) || form.cart || typeof url !== 'string' || !url) return '';
    return url;
  }

  function standardEventsTheme() {
    return Boolean(document.querySelector('cart-drawer-component, cart-items-component'));
  }

  // The theme sections to render with the add (Shopify allows 5 per request).
  function themeCartSections() {
    var ids = [];
    var dawn = dawnCart();
    if (dawn) ids = ids.concat(dawnSectionIds(dawn));
    Array.prototype.forEach.call(document.querySelectorAll('cart-items-component[data-section-id]'), function (node) {
      ids.push(node.getAttribute('data-section-id'));
    });
    return ids.filter(function (id, i) { return id && ids.indexOf(id) === i; }).slice(0, 5);
  }

  function fetchSections(ids) {
    var url = window.location.pathname + '?sections=' + encodeURIComponent(ids.join(','));
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (response) { return response.ok ? response.json() : null; });
  }

  function hasSections(sections, ids) {
    return Boolean(sections) && ids.length > 0 && ids.every(function (id) { return typeof sections[id] === 'string'; });
  }

  // Resolves true when Dawn's cart showed the Pack, false when it couldn't (the caller falls back).
  function refreshDawnCart(cart, added) {
    var ids = dawnSectionIds(cart);
    if (!ids.length) return Promise.resolve(false);
    var ready = hasSections(added && added.sections, ids) ? Promise.resolve(added.sections) : fetchSections(ids);
    return ready.then(function (sections) {
      if (!hasSections(sections, ids)) return false;
      var first = (added && added.items && added.items[0]) || {};
      var state = {};
      Object.keys(first).forEach(function (key) { state[key] = first[key]; });
      state.sections = sections;
      // Dawn's other cart listeners (cart page items, quantity rules) hear about it like a theme add.
      if (typeof PUB_SUB_EVENTS !== 'undefined' && PUB_SUB_EVENTS && PUB_SUB_EVENTS.cartUpdate && typeof publish === 'function') {
        try { publish(PUB_SUB_EVENTS.cartUpdate, { source: 'brix-packs', productVariantId: first.variant_id || first.id, cartData: added }); } catch (e) { /* a theme subscriber threw */ }
      }
      cart.renderContents(state);
      if (cart.classList.contains('is-empty')) cart.classList.remove('is-empty');
      return true;
    }).catch(function () { return false; });
  }

  function cartCount() {
    return fetch(storeRoot() + 'cart.js', { headers: { Accept: 'application/json' } })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (cart) { return cart && typeof cart.item_count === 'number' ? cart.item_count : null; })
      .catch(function () { return null; });
  }

  // Shopify's standard cart event, as Horizon's product form sends it. Sent from the widget (an
  // element), so listeners that look for a surrounding dialog get a real target.
  function refreshStandardCart(origin, lines, added, count) {
    var event = new Event('shopify:cart:lines-update', { bubbles: true, cancelable: true });
    event.action = 'add';
    event.context = 'product';
    event.lines = lines.map(function (line) { return { merchandiseId: 'gid://shopify/ProductVariant/' + line.id, quantity: line.quantity }; });
    event.promise = Promise.resolve({
      cart: null,
      detail: { items: added && added.items, source: 'brix-packs', sourceId: 'brix-packs', itemCount: count, sections: (added && added.sections) || undefined, didError: false },
    });
    (origin && origin.isConnected ? origin : document).dispatchEvent(event);
  }

  var CART_OPENERS = ['#cart-icon-bubble', '.header__icon--cart', '[data-cart-drawer-toggle]', '[data-drawer-toggle*="cart"]', '.js-drawer-open-cart', '.js-cart-toggle',
    '.site-header__cart', '.header__cart', '[aria-controls*="cart" i]', 'header a[href$="/cart"]', 'a[href$="/cart"]'];
  var CART_COUNTS = '.cart-count-bubble, [data-cart-count], .cart-count, #CartCount, .cart-counter, .cart__count, .header__cart-count, .site-header__cart-count, .js-cart-count, [data-header-cart-count], .cart-item-count, [data-cart-item-count]';

  // The theme's visible cart button (header cart icon / link), never one of BRIX's.
  function cartOpener() {
    for (var i = 0; i < CART_OPENERS.length; i += 1) {
      var nodes;
      try { nodes = document.querySelectorAll(CART_OPENERS[i]); } catch (e) { continue; } // selector not supported here
      for (var j = 0; j < nodes.length; j += 1) {
        var node = nodes[j];
        if (node.closest('#cc-root, [data-brix-packs-root], .brix-packs-widget')) continue;
        if (!node.getClientRects().length) continue;
        return node;
      }
    }
    return null;
  }

  function scrollLocked() {
    try {
      var body = window.getComputedStyle(document.body);
      var html = window.getComputedStyle(document.documentElement);
      return body.overflowY === 'hidden' || body.overflowY === 'clip' || html.overflowY === 'hidden' || html.overflowY === 'clip' || body.position === 'fixed';
    } catch (e) { return false; }
  }

  // What shows the cart on the page now: cart counts + the cart button's text, and the scroll lock
  // drawers put on the page while open.
  function cartLook() {
    var opener = cartOpener();
    var counts = Array.prototype.map.call(document.querySelectorAll(CART_COUNTS), function (node) { return node.textContent; }).join('|');
    return { text: (counts + '|' + (opener ? opener.textContent : '')).replace(/\s+/g, ' '), locked: scrollLocked() };
  }

  var REOPEN_KEY = 'brix-packs:open-cart';

  function refreshOtherTheme(before) {
    setTimeout(function () {
      var after = cartLook();
      if ((before && !before.locked && after.locked) || (before && after.text !== before.text)) return; // the theme's cart (or a cart app) reacted
      if (!cartOpener()) return; // no cart button to open after a reload: leave the page as it is
      try { window.sessionStorage.setItem(REOPEN_KEY, String(Date.now())); } catch (e) { window.location.assign(storeRoot() + 'cart'); return; }
      window.location.reload();
    }, 800);
  }

  // After refreshOtherTheme's reload: open the theme's cart once, now rendered with the Pack in it.
  function reopenCartAfterReload() {
    var at = 0;
    try {
      at = Number(window.sessionStorage.getItem(REOPEN_KEY)) || 0;
      if (at) window.sessionStorage.removeItem(REOPEN_KEY);
    } catch (e) { return; }
    if (!at || Date.now() - at > 30000) return;
    function open() { var node = cartOpener(); if (node) node.click(); }
    // After the theme's own scripts have set up their cart button.
    if (document.readyState === 'complete') setTimeout(open, 300);
    else window.addEventListener('load', function () { setTimeout(open, 300); });
  }

  // Shows an added Pack in the theme's own cart when the BRIX cart drawer doesn't (see above).
  function showInThemeCart(origin, lines, added, before) {
    return brixDrawerState()
      .then(function (brixOn) {
        if (brixOn) return null; // the BRIX cart drawer opens on its own
        var dawn = dawnCart();
        return (dawn ? refreshDawnCart(dawn, added) : Promise.resolve(false)).then(function (shown) {
          if (shown) return null;
          if (!dawn && dawnCartPageUrl()) { window.location.assign(dawnCartPageUrl()); return null; }
          if (!dawn && standardEventsTheme()) {
            return cartCount().then(function (count) {
              if (count === null) refreshOtherTheme(before);
              else refreshStandardCart(origin, lines, added, count);
            });
          }
          refreshOtherTheme(before);
          return null;
        });
      })
      .catch(function () { /* the Pack is in the cart; only showing it in the theme's cart failed */ });
  }

  function token() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function buyNowOn(pack) {
    var content = (pack && pack.customization && pack.customization.content) || {};
    return Boolean(pack) && content.showBuyNow !== false;
  }

  // content.matchThemeButtons: the Pack's buttons copy the look of the theme's own buttons
  // (Add to cart = the form's add button; Buy Now = the theme's Buy it now / payment button):
  // colors, border, corner radius, text size, weight, case and font. Read with getComputedStyle,
  // which also works while the theme's buttons are hidden. A look that can't be read (the
  // theme has no such button) leaves the merchant's own settings in place.
  function matchThemeButtons(pack) {
    var content = (pack && pack.customization && pack.customization.content) || {};
    return Boolean(pack) && content.matchThemeButtons === true;
  }

  function readButtonLook(node) {
    if (!node || !window.getComputedStyle) return null;
    var s = window.getComputedStyle(node);
    function color(value) { return !value || value === 'rgba(0, 0, 0, 0)' || value === 'transparent' ? 'transparent' : value; }
    var border = parseFloat(s.borderTopWidth) || 0;
    return {
      bg: color(s.backgroundColor), text: s.color, border: border > 0 ? color(s.borderTopColor) : color(s.backgroundColor), borderWidth: border,
      radius: s.borderTopLeftRadius, size: s.fontSize, weight: s.fontWeight, transform: s.textTransform, spacing: s.letterSpacing, family: s.fontFamily,
      padY: parseFloat(s.paddingTop) || 0,
    };
  }

  function applyThemeButtonLook(section) {
    var form = productForm();
    if (!form) return;
    var formId = form.getAttribute('id');
    var candidates = Array.prototype.slice.call(form.querySelectorAll('[name="add"], button[type="submit"], input[type="submit"]'));
    if (formId) candidates = candidates.concat(Array.prototype.slice.call(document.querySelectorAll('[type="submit"][form="' + formId + '"]')));
    var addButton = null;
    for (var i = 0; i < candidates.length; i += 1) {
      if (candidates[i].closest('.shopify-payment-button, [data-shopify="payment-button"]') || section.contains(candidates[i])) continue;
      addButton = candidates[i];
      break;
    }
    var buyButton = form.querySelector('.shopify-payment-button__button, .shopify-payment-button button, [data-shopify="payment-button"] button');
    var add = readButtonLook(addButton);
    var buy = readButtonLook(buyButton);
    var base = add || buy;
    if (!base) return;
    function set(name, value) { if (value !== undefined && value !== null && value !== '') section.style.setProperty(name, value); }
    // Shared shape and type come from the Add to cart button (else the Buy it now button).
    set('--brix-packs-btn-radius', base.radius);
    set('--brix-packs-btn-bw', base.borderWidth + 'px');
    set('--brix-packs-btn-size', base.size);
    set('--brix-packs-btn-weight', base.weight);
    set('--brix-packs-btn-case', base.transform);
    set('--brix-packs-btn-spacing', base.spacing);
    set('--brix-packs-btn-font', base.family);
    if (base.padY) set('--brix-packs-btn-py', base.padY + 'px');
    if (add) {
      set('--brix-packs-button', add.bg); set('--brix-packs-button-text', add.text); set('--brix-packs-add-border', add.border);
    }
    var b = buy || add;
    set('--brix-packs-buy-bg', b.bg); set('--brix-packs-buy-text', b.text); set('--brix-packs-buy-border', b.border);
  }

  // Keep the theme's own buy buttons (Add to cart, Buy it now, Shiprocket / GoKwik buttons,
  // quantity, variant picker) visible beside the Pack instead of hiding them.
  function themeButtonsOn(pack) {
    var content = (pack && pack.customization && pack.customization.content) || {};
    return Boolean(pack) && content.showThemeButtons === true;
  }

  // With the theme's buttons kept, its Add to cart adds the Pack the shopper selected
  // (its quantity, variants and discount) instead of one plain item; off = a plain add.
  function themeAddsPackOn(pack) {
    var content = (pack && pack.customization && pack.customization.content) || {};
    return themeButtonsOn(pack) && content.themeAddsPack !== false;
  }

  // "Theme's buttons under the Pack": the theme's Add to cart adds the Pack, so the
  // widget draws no buttons of its own.
  function underThemeOn(pack) {
    return themeAddsPackOn(pack);
  }

  // content.buttonMode 'theme' (default for new Packs): the Pack's Add to cart / Buy Now are drawn
  // from the theme's own buttons. We never move or trust a copied button's listeners: the theme's
  // buttons stay where they are (hidden while a Pack shows, so nothing is doubled), a shell with the
  // same classes and a snapshot of its computed look is drawn inside the Pack, and OUR click handler
  // adds the Pack (every variant, with the _brix_pack_* properties) through /cart/add.js and tells
  // the theme's cart with the usual cart events. A Pack saved before buttonMode existed follows
  // matchThemeButtons (look only) as it did. No usable theme button = BRIX's own button + a warning.
  function themeModeOn(pack) {
    var content = (pack && pack.customization && pack.customization.content) || {};
    if (!pack || themeButtonsOn(pack)) return false; // the theme's own buttons are kept visible: no second copy
    return content.buttonMode ? content.buttonMode === 'theme' : content.matchThemeButtons === true;
  }

  // The theme's Add to cart: a submit button of the product form (or one tied to it by
  // form="id"), never a payment button or one of ours.
  // Other widgets' buttons are never the theme's Add to cart (Silverline: the Frequently Bought
  // Together box sits inside the Shiprocket form that productForm() finds, and its untyped
  // "Add" buttons were taken for Add to cart).
  var NOT_THEME_ADD = '.shopify-payment-button, [data-shopify="payment-button"], ps-fbt-widget, ps-coupon-slider, .shiprocket-headless';
  function findThemeAdd() {
    var form = productForm();
    if (!form) return null;
    var formId = form.getAttribute('id');
    var list = function (nodes) { return Array.prototype.slice.call(nodes); };
    // Real submit buttons first; an untyped <button> (Debut) only when there is none.
    var candidates = list(form.querySelectorAll('[name="add"], button[type="submit"], input[type="submit"]'));
    if (formId) candidates = candidates.concat(list(document.querySelectorAll('[type="submit"][form="' + formId + '"]')));
    // A submit tied by form="id" to another /cart/add form holding the selected variant
    // (Silverline: <button type="submit" form="pdp-form"> outside pdp-form).
    var variant = currentVariantId();
    candidates = candidates.concat(list(document.querySelectorAll('[type="submit"][form]')).filter(function (node) {
      var owner = node.form;
      var idInput = owner && owner !== form && /\/cart\/add/.test(owner.getAttribute('action') || '') && owner.querySelector('[name="id"]');
      return Boolean(idInput && idInput.value && variant && numericId(idInput.value) === variant);
    }));
    candidates = candidates.concat(list(form.querySelectorAll('button:not([type])')));
    for (var i = 0; i < candidates.length; i += 1) {
      var node = candidates[i];
      if (root.contains(node) || node.closest(NOT_THEME_ADD)) continue;
      return node;
    }
    return null;
  }

  // The theme's Buy it now, only when it is a plain text button we can draw faithfully. Branded
  // wallet buttons (Shop Pay, PayPal, Google Pay) are Shopify-hosted and can't buy a Pack.
  function findThemeBuy() {
    var form = productForm();
    if (!form) return null;
    var nodes = form.querySelectorAll('.shopify-payment-button__button--unbranded');
    for (var i = 0; i < nodes.length; i += 1) if (!root.contains(nodes[i])) return nodes[i];
    return null;
  }

  function themeLabel(source, fallback) {
    var text = String(source.value || source.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 40 || /sold out|unavailable|out of stock/i.test(text)) return fallback;
    return text;
  }

  var THEME_LOOK_PROPS = ['backgroundColor', 'color', 'borderTopColor', 'borderTopWidth', 'borderTopStyle', 'borderTopLeftRadius', 'fontSize', 'fontWeight', 'fontFamily', 'textTransform', 'letterSpacing', 'lineHeight', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'boxShadow', 'minHeight'];

  // Same classes as the theme's button (so its hover and focus styles apply), no other attributes
  // (so no theme script or delegated listener recognises it), our own click handler.
  function themeProxy(source, kind, label, disabled, onclick) {
    var node = document.createElement('button');
    node.className = String(source.className || '').replace(/\s+/g, ' ').trim() + ' brix-packs-themebtn brix-packs-themebtn--' + kind;
    node.type = 'button';
    node.setAttribute('data-fk', kind === 'add' ? 'add-to-cart' : 'buy-now');
    node.setAttribute('data-brix-theme-button', kind);
    node.textContent = label;
    if (disabled) { node.disabled = true; node.setAttribute('aria-disabled', 'true'); }
    node.addEventListener('click', function (event) { event.preventDefault(); event.stopPropagation(); if (!node.disabled) onclick(); });
    node._brixSource = source;
    return node;
  }

  // After the shell is in the page: where the theme's CSS is scoped to its own product form the
  // shell would lose it, so any look that differs from the real button is copied across.
  function syncThemeLook(node) {
    var source = node._brixSource;
    if (!source || !window.getComputedStyle) return;
    var a = window.getComputedStyle(node);
    var b = window.getComputedStyle(source);
    THEME_LOOK_PROPS.forEach(function (prop) { if (a[prop] !== b[prop]) node.style[prop] = b[prop]; });
  }

  function hideVariantsOn(pack) {
    var content = (pack && pack.customization && pack.customization.content) || {};
    return Boolean(pack) && content.hideVariants === true;
  }

  // ── item selection (mirrors app/utils/packs.shared.js — keep in sync) ───────

  var DEFAULT_OPTION_VALUE = 'Default Title';

  // normalizeOptionData: option names from Shopify -> [{ name, values }] for
  // the values these variants use; each variant gains `optionValues`. Without
  // real options ("Default Title") there is nothing to choose; without option
  // data but several variants, one "Variant" option of their titles is used.
  function normalizeOptionData(productOptions, variants) {
    var list = Array.isArray(variants) ? variants : [];
    var raw = Array.isArray(productOptions) ? productOptions : [];
    var names = raw.map(function (option) { return option && typeof option === 'object' ? option.name : option; }).filter(function (name) { return typeof name === 'string' && name; });
    var valueOrder = raw.map(function (option) { return option && Array.isArray(option.values) ? option.values.map(String) : []; });
    var usable = names.length > 0 && list.length > 0 && list.every(function (variant) { return Array.isArray(variant.options) && variant.options.length >= names.length; });
    if (!usable) {
      var titled = list.map(function (variant) { return shallow(variant, { optionValues: list.length > 1 ? [String(variant.title)] : [] }); });
      return { options: list.length > 1 ? [{ name: 'Variant', values: titled.map(function (variant) { return variant.optionValues[0]; }) }] : [], variants: titled };
    }
    var shaped = list.map(function (variant) { return shallow(variant, { optionValues: variant.options.slice(0, names.length).map(String) }); });
    if (names.length === 1 && shaped.every(function (variant) { return variant.optionValues[0] === DEFAULT_OPTION_VALUE; })) {
      return { options: [], variants: shaped.map(function (variant) { return shallow(variant, { optionValues: [] }); }) };
    }
    var options = names.map(function (name, index) {
      var used = [];
      shaped.forEach(function (variant) { if (used.indexOf(variant.optionValues[index]) < 0) used.push(variant.optionValues[index]); });
      var preferred = valueOrder[index] || [];
      var values = preferred.filter(function (value) { return used.indexOf(value) >= 0; }).concat(used.filter(function (value) { return preferred.indexOf(value) < 0; }));
      return { name: name, values: values };
    });
    return { options: options, variants: shaped };
  }

  function emptySelection(options) {
    return options.map(function (option) { return option.values.length === 1 ? option.values[0] : ''; });
  }

  // Exact match only — never a "closest" variant.
  function resolveVariant(variants, options, values) {
    if (options.length === 0) return variants.length === 1 ? variants[0] : null;
    if (!Array.isArray(values) || values.length !== options.length || values.some(function (value) { return !value; })) return null;
    for (var i = 0; i < variants.length; i += 1) {
      var match = true;
      for (var j = 0; j < values.length; j += 1) if (variants[i].optionValues[j] !== values[j]) { match = false; break; }
      if (match) return variants[i];
    }
    return null;
  }

  // Choices for option `index`, filtered by the options chosen before it.
  function optionChoices(variants, options, values, index) {
    return options[index].values.map(function (value) {
      var matching = variants.filter(function (variant) {
        if (variant.optionValues[index] !== value) return false;
        for (var j = 0; j < index; j += 1) if (values[j] && variant.optionValues[j] !== values[j]) return false;
        return true;
      });
      return { value: value, exists: matching.length > 0, available: matching.some(forSale) };
    });
  }

  function selectionStatus(variants, options, values) {
    var missing = options.filter(function (option, index) { return !(values && values[index]); }).map(function (option) { return option.name; });
    if (missing.length) return { variant: null, problem: 'incomplete', missing: missing };
    var variant = resolveVariant(variants, options, values);
    if (!variant) return { variant: null, problem: 'unavailable', missing: missing };
    if (!forSale(variant)) return { variant: variant, problem: 'sold_out', missing: missing };
    return { variant: variant, problem: null, missing: missing };
  }

  // Whether option `index` is shown with photos in the Image Variant Select:
  // any of its values has a variant photo. Each value then shows the photo of
  // its variant that best matches the item's other choices; a product
  // without variant photos keeps plain dropdowns.
  function optionHasImages(variants, index) {
    for (var i = 0; i < variants.length; i += 1) if (variants[i].image && variants[i].optionValues[index]) return true;
    return false;
  }

  // Options the minimal templates draw as photo chips / tiles: each value always
  // shows the same variant photo and the values don't all share one photo (so
  // Color, whose values have their own photos, but not Size, when every variant
  // has a photo of its color).
  function photoOptionFlags(variants, options) {
    return options.map(function (option, index) {
      if (option.values.length < 2) return false;
      var byValue = {};
      var distinct = [];
      for (var i = 0; i < variants.length; i += 1) {
        var value = variants[i].optionValues[index];
        var image = variants[i].image || '';
        if (!image) return false;
        if (byValue[value] === undefined) byValue[value] = image;
        else if (byValue[value] !== image) return false;
        if (distinct.indexOf(image) < 0) distinct.push(image);
      }
      return distinct.length > 1;
    });
  }

  // Same Variant Packs: one variant for every item. Mix & Match: any variant
  // per item, repeats allowed. (No separate merchant setting exists.)
  function packSelectionRules(pack) {
    return { sameVariant: !pack || pack.packType !== 'mix_match', allowDuplicates: true };
  }

  // Every template gives every item of the chosen pack its own selection
  // (Buy 2 -> 1 x S + 1 x M, or 2 x S), whatever the Pack type, and nothing is
  // pre-selected. The checkout discount allows any of the Pack's variants per
  // line, so a Same Variant Pack mixed this way still gets its discount.
  function widgetSelectionRules(pack) {
    var rules = packSelectionRules(pack);
    rules.sameVariant = false;
    return rules;
  }

  function pickBlockReason(picks, variant, rules) {
    if (!forSale(variant)) return 'sold_out';
    if (picks.length >= rules.quantity) return 'full';
    var already = picks.filter(function (id) { return String(id) === String(variant.id); }).length;
    if (already > 0 && rules.allowDuplicates === false) return 'duplicate';
    if (hasStockCap(variant) && already + 1 > Number(variant.maxQuantity)) return 'stock';
    return null;
  }

  function groupCartItems(variantIds) {
    var lines = [];
    variantIds.forEach(function (id) {
      for (var i = 0; i < lines.length; i += 1) if (lines[i].id === String(id)) { lines[i].quantity += 1; return; }
      lines.push({ id: String(id), quantity: 1 });
    });
    return lines;
  }

  // Templates; saved Packs that still use a removed layout map to the closest
  // one (LEGACY_DESIGN_MAP in app/utils/packs.shared.js — this file reads raw
  // saved settings from PHP, so it maps them itself).
  var LEGACY_LAYOUTS = { classic: 'slots', highlight: 'slots', premium: 'slots', tabs: 'slots', stacked: 'slots', visual: 'image_slots' };
  function layoutOf(design) {
    if (['slots', 'quick_add', 'image_slots', 'rail', 'list', 'ladder', 'stack', 'offer_rows'].indexOf(design) >= 0) return design;
    return LEGACY_LAYOUTS[design] || 'slots';
  }

  // ── styles ─────────────────────────────────────────────────────────────────

  var CSS = [
    '.brix-packs-widget{box-sizing:border-box;min-width:0;margin:var(--brix-packs-section) 0;padding:var(--brix-packs-pad);background:var(--brix-packs-bg);color:var(--brix-packs-text);border:var(--brix-packs-bw) var(--brix-packs-bs) var(--brix-packs-border);border-radius:var(--brix-packs-radius);font-family:inherit;line-height:1.35;text-align:left}',
    '.brix-packs-widget.is-shadow{box-shadow:0 2px 10px rgba(0,0,0,.14)}',
    '.brix-packs-widget *{box-sizing:border-box}',
    '.brix-packs-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',
    '.brix-packs-head{text-align:var(--brix-packs-align)}',
    '.brix-packs-heading{margin:0 0 4px;font-size:var(--brix-packs-h);font-weight:var(--brix-packs-weight);color:var(--brix-packs-text);line-height:1.2}',
    '.brix-packs-sub{margin:0 0 6px;font-size:var(--brix-packs-desc);opacity:.75}',
    '.brix-packs-preview{margin:6px 0 10px;padding:8px 10px;background:#fff4d6;color:#5c4400;border:1px solid #e1b955;border-radius:6px;font-size:12px}',
    '.brix-packs-badge{display:inline-block;padding:2px 8px;background:var(--brix-packs-badge);color:var(--brix-packs-badge-text,var(--brix-packs-text));border-radius:999px;font-size:var(--brix-packs-badge-size,11px);font-weight:var(--brix-packs-badge-weight,700);letter-spacing:.2px;text-transform:var(--brix-packs-badge-case,uppercase);line-height:1.4}',
    /* ── Badge styles (customization.badge.style) and corner (badge.position). */
    '.brix-packs-widget[data-badge-style="square"] .brix-packs-badge{border-radius:3px}',
    '.brix-packs-widget[data-badge-style="outline"] .brix-packs-badge{background:transparent;border:1.5px solid currentColor}',
    '.brix-packs-widget[data-badge-style="ribbon"] .brix-packs-badge{border-radius:0;padding:3px 16px 3px 9px;clip-path:polygon(0 0,100% 0,calc(100% - 8px) 50%,100% 100%,0 100%)}',
    '.brix-packs-widget[data-badge-style="tag"] .brix-packs-badge{border-radius:3px 0 0 3px;padding:3px 14px 3px 9px;clip-path:polygon(0 0,calc(100% - 9px) 0,100% 50%,calc(100% - 9px) 100%,0 100%)}',
    '.brix-packs-widget[data-badge-style="seal"] .brix-packs-badge{padding:5px 14px;border-radius:999px;transform:rotate(-6deg);box-shadow:0 2px 6px rgba(0,0,0,.25);white-space:nowrap}',
    '.brix-packs-widget[data-badge-style="seal"] .brix-packs-badge::before{content:"\\2726";margin-right:5px;font-size:.85em}',
    '.brix-packs-widget[data-badge-style="seal"] .brix-packs-badge::after{content:"\\2726";margin-left:5px;font-size:.7em}',
    '.brix-packs-widget[data-badge-pos="top_right"] .brix-packs-card .brix-packs-badge{left:auto;right:34px}',
    '.brix-packs-widget[data-badge-pos="inline"] .brix-packs-card .brix-packs-badge{position:static;align-self:flex-start;margin-bottom:2px}',
    '.brix-packs-widget[data-badge-pos="top_left"] .brix-packs-tier .brix-packs-badge,.brix-packs-widget[data-badge-pos="top_right"] .brix-packs-tier .brix-packs-badge{position:absolute;top:-9px;z-index:1}',
    '.brix-packs-widget[data-badge-pos="top_left"] .brix-packs-tier .brix-packs-badge{left:14px}',
    '.brix-packs-widget[data-badge-pos="top_right"] .brix-packs-tier .brix-packs-badge{right:14px}',
    '.brix-packs-save{display:block;font-size:var(--brix-packs-desc);font-weight:600;color:var(--brix-packs-discount)}',
    /* ── Savings as a filled chip (customization.savings.style). */
    '.brix-packs-widget[data-save-style="chip"] .brix-packs-save{display:inline-block;align-self:flex-start;width:fit-content;padding:2px 9px;border-radius:999px;background:var(--brix-packs-chip-bg);color:var(--brix-packs-chip-text);font-size:calc(var(--brix-packs-desc) - 1px);font-weight:700;text-transform:uppercase;letter-spacing:.02em}',
    '.brix-packs-was{font-size:var(--brix-packs-desc);opacity:var(--brix-packs-was-opacity,.55);color:var(--brix-packs-was-color,inherit);text-decoration:line-through}',
    '.brix-packs-widget .brix-packs-card-price strong,.brix-packs-widget .brix-packs-price strong,.brix-packs-widget .brix-packs-total-price strong{font-weight:var(--brix-packs-price-weight,600)}',
    /* ── Pack cards: always one horizontal row; scrolls sideways when there isn't room. */
    // Cards share the row and wrap when it is too narrow — never a scrollbar.
    '.brix-packs-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:var(--brix-packs-gap);margin:4px 0 0;padding:12px 0 4px}',
    '.brix-packs-card{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;margin:0;padding:12px 12px 10px;background:var(--brix-packs-card);color:var(--brix-packs-text);border:var(--brix-packs-bw) var(--brix-packs-bs) var(--brix-packs-border);border-radius:var(--brix-packs-radius);font:inherit;text-align:left;cursor:pointer;transition:border-color .15s,box-shadow .15s,background .15s}',
    '.brix-packs-card:hover:not([disabled]){border-color:var(--brix-packs-primary)}',
    '.brix-packs-card:focus-visible{outline:2px solid var(--brix-packs-primary);outline-offset:2px}',
    '.brix-packs-card[aria-checked="true"]{background:var(--brix-packs-selected);border-color:var(--brix-packs-primary);box-shadow:inset 0 0 0 1px var(--brix-packs-primary)}',
    '.brix-packs-card[disabled]{opacity:.5;cursor:not-allowed}',
    '.brix-packs-card .brix-packs-badge{position:absolute;top:-10px;left:10px;max-width:calc(100% - 12px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--brix-packs-badge-size,10px)}',
    '.brix-packs-card-check{position:absolute;top:10px;right:10px;width:18px;height:18px;border:2px solid var(--brix-packs-border);border-radius:50%;background:var(--brix-packs-card)}',
    '.brix-packs-card[aria-checked="true"] .brix-packs-card-check{border-color:var(--brix-packs-primary);background:var(--brix-packs-primary)}',
    '.brix-packs-card[aria-checked="true"] .brix-packs-card-check::after{content:"";position:absolute;left:4px;top:1px;width:5px;height:9px;border:solid var(--brix-packs-button-text);border-width:0 2px 2px 0;transform:rotate(45deg)}',
    '.brix-packs-card-name{padding-right:24px;font-size:var(--brix-packs-title);font-weight:var(--brix-packs-weight);line-height:1.2;overflow-wrap:anywhere}',
    '.brix-packs-card-count{font-size:var(--brix-packs-desc);opacity:.7}',
    '.brix-packs-card-price{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px;margin-top:6px;color:var(--brix-packs-price)}',
    '.brix-packs-card-price strong{font-size:var(--brix-packs-priceSize);font-weight:var(--brix-packs-weight);line-height:1.15}',
    '.brix-packs-card-note{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em}',
    /* ── Selection area shared by all templates. */
    '.brix-packs-body{display:flex;flex-direction:column;gap:12px;margin-top:14px}',
    '.brix-packs-progress{display:flex;flex-direction:column;gap:6px;outline:none}',
    '.brix-packs-progress-row{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 10px}',
    '.brix-packs-progress-title{font-size:var(--brix-packs-title);font-weight:var(--brix-packs-weight)}',
    '.brix-packs-progress-count{font-size:var(--brix-packs-desc);font-weight:600;font-variant-numeric:tabular-nums}',
    '.brix-packs-bar{height:4px;border-radius:999px;background:var(--brix-packs-border);overflow:hidden}',
    '.brix-packs-bar span{display:block;height:100%;border-radius:inherit;background:var(--brix-packs-primary);transition:width .2s}',
    '.brix-packs-state{font-size:var(--brix-packs-desc);font-weight:600;overflow-wrap:anywhere}',
    '.brix-packs-state[data-tone="done"]{color:var(--brix-packs-discount)}',
    '.brix-packs-state[data-tone="todo"]{font-weight:500;opacity:.65}',
    '.brix-packs-state[data-tone="problem"]{color:#b42318}',
    '.brix-packs-label{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;opacity:.6}',
    '.brix-packs-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px}',
    '.brix-packs-field{display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.brix-packs-field-label{font-size:12px;font-weight:600;opacity:.8}',
    '.brix-packs-field-value{display:flex;align-items:center;min-height:40px;padding:0 10px;font-size:14px;font-weight:600;background:var(--brix-packs-bg);border:1px dashed var(--brix-packs-border);border-radius:calc(var(--brix-packs-radius) / 1.5)}',
    '.brix-packs-select{position:relative;display:block}',
    '.brix-packs-select::after{content:"";position:absolute;top:50%;right:13px;width:7px;height:7px;margin-top:-6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);opacity:.6;pointer-events:none}',
    '.brix-packs-widget select{-webkit-appearance:none;-moz-appearance:none;appearance:none;width:100%;min-height:40px;margin:0;padding:8px 32px 8px 10px;font:inherit;font-size:14px;color:var(--brix-packs-text);background:var(--brix-packs-card);border:1px solid var(--brix-packs-border);border-radius:calc(var(--brix-packs-radius) / 1.5);cursor:pointer}',
    '.brix-packs-widget select:hover{border-color:var(--brix-packs-primary)}',
    '.brix-packs-widget select:focus-visible{outline:2px solid var(--brix-packs-primary);outline-offset:1px}',
    '.brix-packs-widget select[aria-invalid="true"]{border-color:#b42318;box-shadow:inset 0 0 0 1px #b42318}',
    '.brix-packs-problem{margin:0;font-size:12px;font-weight:600;color:#b42318}',
    '.brix-packs-problem::before{content:"! ";font-weight:800}',
    '.brix-packs-noimg{display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:#9aa0a6;background:#f3f3f4}',
    '.brix-packs-noimg svg{width:40%;max-width:44px;height:auto}',
    /* ── Template 1 · Horizontal Select: one compact slot per item. */
    '.brix-packs-slots{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;list-style:none}',
    '.brix-packs-slot{display:flex;align-items:flex-start;gap:12px;padding:10px 12px;background:var(--brix-packs-card);border:var(--brix-packs-bw) var(--brix-packs-bs) var(--brix-packs-border);border-radius:var(--brix-packs-radius)}',
    '.brix-packs-slot[data-state="done"]{border-color:var(--brix-packs-primary)}',
    '.brix-packs-slot[data-state="problem"]{border-color:#b42318}',
    '.brix-packs-thumb{flex-shrink:0;width:56px;height:56px;overflow:hidden;border-radius:calc(var(--brix-packs-radius) / 1.5);background:#f3f3f4;border:1px solid rgba(0,0,0,.06)}',
    '.brix-packs-thumb img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-slots[data-size="small"] .brix-packs-thumb{width:44px;height:44px}.brix-packs-slots[data-size="large"] .brix-packs-thumb{width:76px;height:76px}',
    '.brix-packs-slot-main{flex:1;display:flex;flex-direction:column;gap:8px;min-width:0}',
    '.brix-packs-slot-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 10px}',
    /* ── Template 3 · Image Variant Select: packs as rows; the chosen row opens
       per item its photo and a dropdown per option, side by side (a photo
       dropdown when the option's values have their own variant photos). */
    '.brix-packs-stack{margin-top:4px;background:var(--brix-packs-card);border:var(--brix-packs-bw) var(--brix-packs-bs) var(--brix-packs-border);border-radius:var(--brix-packs-radius)}',
    '.brix-packs-stack-item:first-child{border-radius:var(--brix-packs-radius) var(--brix-packs-radius) 0 0}.brix-packs-stack-item:last-child{border-radius:0 0 var(--brix-packs-radius) var(--brix-packs-radius)}.brix-packs-stack-item:only-child{border-radius:var(--brix-packs-radius)}',
    '.brix-packs-stack-item + .brix-packs-stack-item{border-top:var(--brix-packs-bw) var(--brix-packs-bs) var(--brix-packs-border)}',
    '.brix-packs-stack-item[data-selected="1"]{background:var(--brix-packs-selected);box-shadow:inset 3px 0 0 var(--brix-packs-primary)}',
    '.brix-packs-tier{position:relative;display:grid;grid-template-columns:auto 1fr auto;column-gap:16px;align-items:center;width:100%;margin:0;padding:var(--brix-packs-card-pad);background:transparent;color:var(--brix-packs-text);border:0;border-radius:inherit;font:inherit;text-align:left;cursor:pointer}',
    '.brix-packs-tier[data-image="1"]{grid-template-columns:auto auto 1fr auto}',
    '.brix-packs-tier:focus-visible{outline:2px solid var(--brix-packs-primary);outline-offset:-2px}',
    '.brix-packs-tier[disabled]{opacity:.5;cursor:not-allowed}',
    '.brix-packs-radio{width:18px;height:18px;border:2px solid var(--brix-packs-border);border-radius:50%;display:inline-block;position:relative}',
    '.brix-packs-tier[aria-checked="true"] .brix-packs-radio{border-color:var(--brix-packs-primary)}',
    '.brix-packs-tier[aria-checked="true"] .brix-packs-radio::after{content:"";position:absolute;inset:3px;border-radius:50%;background:var(--brix-packs-primary)}',
    '.brix-packs-img{display:block;object-fit:cover;border-radius:calc(var(--brix-packs-radius) / 2);max-width:100%;background:#f3f3f4}',
    '.brix-packs-img[data-size="small"]{width:48px;height:48px}.brix-packs-img[data-size="medium"]{width:72px;height:72px}.brix-packs-img[data-size="large"]{width:104px;height:104px}',
    '.brix-packs-content{min-width:0}',
    '.brix-packs-title{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:var(--brix-packs-title);font-weight:var(--brix-packs-weight)}',
    '.brix-packs-meta{display:block;font-size:var(--brix-packs-desc);opacity:.75}',
    '.brix-packs-price{text-align:right;color:var(--brix-packs-price)}',
    '.brix-packs-price strong{display:block;font-size:var(--brix-packs-priceSize);font-weight:var(--brix-packs-weight)}',
    '.brix-packs-price .brix-packs-was{display:block}',
    '.brix-packs-expand{padding:0 var(--brix-packs-card-pad) var(--brix-packs-card-pad)}',
    '.brix-packs-islots{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}',
    '.brix-packs-islot{display:flex;align-items:flex-start;gap:12px;padding:10px 12px;background:var(--brix-packs-card);border:1px solid var(--brix-packs-border);border-radius:calc(var(--brix-packs-radius) / 1.5)}',
    '.brix-packs-islot[data-state="done"]{border-color:var(--brix-packs-primary)}',
    '.brix-packs-islot[data-state="problem"]{border-color:#b42318}',
    // Fixed Combo: what else is in the pack.
    '.brix-packs-includes{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin-top:8px;font-size:13px;color:var(--brix-packs-text)}',
    '.brix-packs-includes-title{font-weight:700;margin-right:2px}',
    '.brix-packs-include{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:3px 10px 3px 3px;border:1px solid var(--brix-packs-border);border-radius:999px;background:var(--brix-packs-card)}',
    '.brix-packs-include img{width:26px;height:26px;flex-shrink:0;border-radius:50%;object-fit:cover;background:#f3f3f4}',
    '.brix-packs-include span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.brix-packs-include-pick{display:flex;flex-direction:column;align-items:flex-start;gap:6px;flex-basis:100%;min-width:0}',
    '.brix-packs-include-pick .brix-packs-chips{margin-left:4px}',
    '.brix-packs-islot-photo{flex-shrink:0;width:64px;height:64px;overflow:hidden;border-radius:calc(var(--brix-packs-radius) / 1.5);background:#f3f3f4;border:1px solid rgba(0,0,0,.06)}',
    '.brix-packs-islot-photo img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-islot-name{font-size:14px;font-weight:600;overflow-wrap:anywhere}',
    '.brix-packs-pdd{position:relative}',
    '.brix-packs-pdd-trigger{display:flex;align-items:center;gap:8px;width:100%;min-height:40px;margin:0;padding:4px 10px 4px 5px;font:inherit;font-size:14px;color:var(--brix-packs-text);background:var(--brix-packs-card);border:1px solid var(--brix-packs-border);border-radius:calc(var(--brix-packs-radius) / 1.5);text-align:left;cursor:pointer}',
    '.brix-packs-pdd-trigger[data-empty="1"]{padding-left:10px}',
    '.brix-packs-pdd-trigger:hover,.brix-packs-pdd-trigger[aria-expanded="true"]{border-color:var(--brix-packs-primary)}',
    '.brix-packs-pdd-trigger:focus-visible{outline:2px solid var(--brix-packs-primary);outline-offset:1px}',
    '.brix-packs-pdd-trigger[aria-invalid="true"]{border-color:#b42318;box-shadow:inset 0 0 0 1px #b42318}',
    '.brix-packs-pdd-thumb{flex-shrink:0;display:block;width:30px;height:30px;overflow:hidden;border-radius:calc(var(--brix-packs-radius) / 2.5);background:#f3f3f4}',
    '.brix-packs-pdd-thumb img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-pdd-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.brix-packs-pdd-caret{flex-shrink:0;width:7px;height:7px;margin:-4px 3px 0 0;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);opacity:.6}',
    '.brix-packs-pdd-list{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 4px);max-height:264px;overflow:auto;margin:0;padding:4px;list-style:none;background:var(--brix-packs-card);color:var(--brix-packs-text);border:1px solid var(--brix-packs-border);border-radius:calc(var(--brix-packs-radius) / 1.5);box-shadow:0 8px 24px rgba(0,0,0,.14)}',
    '.brix-packs-pdd-option{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px;font-size:14px;cursor:pointer}',
    '.brix-packs-pdd-option .brix-packs-pdd-thumb{width:36px;height:36px}',
    '.brix-packs-pdd-option .brix-packs-pdd-value{white-space:normal;overflow-wrap:anywhere}',
    '.brix-packs-pdd-option:hover,.brix-packs-pdd-option:focus{background:var(--brix-packs-selected);outline:none}',
    '.brix-packs-pdd-option[aria-selected="true"]{box-shadow:inset 3px 0 0 var(--brix-packs-primary);font-weight:600}',
    '.brix-packs-pdd-option[aria-disabled="true"]{opacity:.5;cursor:not-allowed}',
    '.brix-packs-pdd-note{font-size:11px;font-weight:600;text-transform:uppercase;opacity:.75;white-space:nowrap}',
    /* ── Template 2 · Quick Add Picker: variant cards with a top-right "+". */
    // A scroll box of about two rows; the third row peeks in so it's clear the list scrolls.
    '.brix-packs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:var(--brix-packs-gap);max-height:min(470px,70vh);margin:0;padding:3px 6px 3px 3px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;list-style:none}',
    '.brix-packs-vcard{position:relative;display:flex;flex-direction:column;gap:2px;min-width:0;padding:6px 6px 10px;background:var(--brix-packs-card);border:var(--brix-packs-bw) var(--brix-packs-bs) var(--brix-packs-border);border-radius:var(--brix-packs-radius);transition:border-color .15s,box-shadow .15s}',
    '.brix-packs-vcard[data-selected="1"]{background:var(--brix-packs-selected);border-color:var(--brix-packs-primary);box-shadow:inset 0 0 0 1px var(--brix-packs-primary)}',
    '.brix-packs-vcard-media{position:relative;aspect-ratio:1/1;margin-bottom:6px;overflow:hidden;border-radius:calc(var(--brix-packs-radius) / 1.5);background:#f3f3f4}',
    '.brix-packs-vcard-media img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-vcard[data-soldout="1"] .brix-packs-vcard-media{opacity:.45}',
    '.brix-packs-vcard-name{padding:0 4px;font-size:var(--brix-packs-desc);font-weight:600;line-height:1.3;overflow-wrap:anywhere}',
    '.brix-packs-vcard-price{padding:0 4px;font-size:var(--brix-packs-desc);color:var(--brix-packs-price);opacity:.85}',
    '.brix-packs-vcard-note{padding:0 4px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;opacity:.75}',
    '.brix-packs-vcard-tag{position:absolute;bottom:6px;left:6px;padding:2px 7px;border-radius:999px;background:var(--brix-packs-primary);color:var(--brix-packs-button-text);font-size:11px;font-weight:700;box-shadow:0 1px 3px rgba(0,0,0,.18)}',
    '.brix-packs-qadd{position:absolute;top:12px;right:12px;width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;margin:0;padding:0;background:var(--brix-packs-card);color:var(--brix-packs-text);border:1px solid var(--brix-packs-border);border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.16);font:inherit;cursor:pointer;transition:background .15s,color .15s,border-color .15s}',
    '.brix-packs-qadd svg{width:16px;height:16px}',
    '.brix-packs-qadd:hover:not([aria-disabled="true"]){background:var(--brix-packs-primary);color:var(--brix-packs-button-text);border-color:var(--brix-packs-primary)}',
    '.brix-packs-step{position:absolute;top:12px;right:12px;display:inline-flex;align-items:center;height:34px;background:var(--brix-packs-primary);color:var(--brix-packs-button-text);border-radius:999px;box-shadow:0 1px 4px rgba(0,0,0,.2)}',
    '.brix-packs-step-btn{width:32px;height:34px;margin:0;padding:0;background:transparent;color:inherit;border:0;border-radius:999px;font:inherit;font-size:18px;font-weight:600;line-height:1;cursor:pointer}',
    '.brix-packs-step-count{min-width:14px;font-size:13px;font-weight:700;text-align:center}',
    '.brix-packs-qadd[aria-disabled="true"],.brix-packs-step-btn[aria-disabled="true"]{opacity:.4;cursor:not-allowed;box-shadow:none}',
    '.brix-packs-qadd:focus-visible,.brix-packs-step-btn:focus-visible,.brix-packs-chip-x:focus-visible{outline:2px solid var(--brix-packs-primary);outline-offset:2px}',
    '.brix-packs-picked{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}',
    '.brix-packs-chip{display:inline-flex;align-items:center;gap:2px;max-width:100%;padding:3px 3px 3px 10px;background:var(--brix-packs-card);border:1px solid var(--brix-packs-border);border-radius:999px;font-size:12px;font-weight:600}',
    '.brix-packs-chip.is-empty{padding:3px 10px;border-style:dashed;font-weight:500;opacity:.6}',
    '.brix-packs-chip-x{width:24px;height:24px;margin:0;padding:0;background:transparent;color:inherit;border:0;border-radius:50%;font:inherit;font-size:16px;line-height:1;cursor:pointer}',
    '.brix-packs-chip-x:hover{background:var(--brix-packs-selected)}',
    /* ── Total, messages, buttons. */
    '.brix-packs-total{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 10px;margin-top:14px;padding-top:12px;border-top:1px solid var(--brix-packs-border)}',
    '.brix-packs-total-label{font-size:var(--brix-packs-desc);font-weight:600}',
    '.brix-packs-total-price{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:0 8px;color:var(--brix-packs-price)}',
    '.brix-packs-total-price strong{font-size:var(--brix-packs-priceSize);font-weight:var(--brix-packs-weight)}',
    '.brix-packs-hint{margin:6px 0 0;font-size:var(--brix-packs-desc);opacity:.8}',
    '.brix-packs-promo{margin:12px 0 0;font-size:var(--brix-packs-desc);opacity:.8;text-align:var(--brix-packs-align)}',
    '.brix-packs-msg{margin:12px 0 0;padding:8px 10px;border-radius:6px;font-size:13px}',
    '.brix-packs-msg[data-type="error"]{background:#fde7e7;color:#8a1f1f;border:1px solid #f0b3b3}',
    '.brix-packs-msg[data-type="success"]{background:#e3f5ea;color:#14532d;border:1px solid #a7d7b8}',
    '.brix-packs-msg[data-type="info"]{background:#eef3fb;color:#1f3b6e;border:1px solid #c5d3ec}',
    '.brix-packs-add,.brix-packs-buy{display:block;width:100%;padding:var(--brix-packs-btn-py) 16px;border-radius:var(--brix-packs-btn-radius);font:inherit;font-size:var(--brix-packs-btn-size);font-weight:var(--brix-packs-btn-weight);text-transform:var(--brix-packs-btn-case);letter-spacing:var(--brix-packs-btn-spacing);cursor:pointer;transition:filter .15s}',
    '.brix-packs-add{margin-top:var(--brix-packs-btn-gap);background:var(--brix-packs-button);color:var(--brix-packs-button-text);border:var(--brix-packs-btn-bw) solid var(--brix-packs-add-border)}',
    '.brix-packs-buy{background:var(--brix-packs-buy-bg);color:var(--brix-packs-buy-text);border:var(--brix-packs-btn-bw) solid var(--brix-packs-buy-border)}',
    '.brix-packs-add,.brix-packs-buy{font-family:var(--brix-packs-btn-font,inherit)}',
    '.brix-packs-add:hover:not([disabled]),.brix-packs-buy:hover:not([disabled]){filter:brightness(.92)}',
    '.brix-packs-add:focus-visible,.brix-packs-buy:focus-visible{outline:2px solid var(--brix-packs-primary);outline-offset:2px}',
    '.brix-packs-add[disabled],.brix-packs-buy[disabled]{opacity:.55;cursor:not-allowed}',
    '.brix-packs-actions{display:flex;flex-direction:var(--brix-packs-btn-dir);gap:10px;margin-top:var(--brix-packs-btn-gap)}',
    '.brix-packs-actions .brix-packs-add,.brix-packs-actions .brix-packs-buy{margin-top:0;flex:1 1 0}',
    // The button area: Add to Cart / Buy Now (side by side or stacked).
    '.brix-packs-themebtn{display:block;width:100%;box-sizing:border-box;cursor:pointer;margin-top:var(--brix-packs-btn-gap)}',
    '.brix-packs-themebtn[disabled]{opacity:.55;cursor:not-allowed}',
    '.brix-packs-actions .brix-packs-themebtn,.brix-packs-actions-col>.brix-packs-themebtn{margin-top:0}',
    '.brix-packs-actions .brix-packs-themebtn{flex:1 1 0;width:auto}',
    '.brix-packs-actions-col{display:flex;flex-direction:column;gap:10px;margin-top:var(--brix-packs-btn-gap)}',
    '.brix-packs-actions-col>.brix-packs-add,.brix-packs-actions-col>.brix-packs-buy,.brix-packs-actions-col>.brix-packs-actions{margin-top:0}',
    /* ── Minimal templates (rail, list, ladder, stack, offer_rows): option chips. */
    '.brix-packs-chiprows{display:flex;flex-direction:column;gap:10px;min-width:0}',
    '.brix-packs-chiprow{display:flex;flex-direction:column;gap:6px;min-width:0}',
    '.brix-packs-chiprow-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12px;opacity:.85}',
    '.brix-packs-chiprow-head b{font-weight:600}',
    '.brix-packs-chips{display:flex;flex-wrap:wrap;gap:6px}',
    '.brix-packs-chipbtn{min-width:38px;height:32px;margin:0;padding:0 10px;font:inherit;font-size:13px;font-weight:500;color:var(--brix-packs-text);background:var(--brix-packs-card);border:1px solid var(--brix-packs-border);border-radius:calc(var(--brix-packs-radius) / 1.4);cursor:pointer;transition:border-color .15s,background .15s}',
    '.brix-packs-chipbtn:hover:not([disabled]){border-color:var(--brix-packs-primary)}',
    '.brix-packs-chipbtn[aria-pressed="true"]{background:var(--brix-packs-primary);border-color:var(--brix-packs-primary);color:var(--brix-packs-button-text)}',
    '.brix-packs-chipbtn[disabled]{opacity:.4;text-decoration:line-through;cursor:not-allowed}',
    '.brix-packs-chipbtn.has-img{width:34px;min-width:34px;height:34px;padding:2px;border-radius:50%;overflow:hidden}',
    '.brix-packs-chipbtn.has-img img{display:block;width:100%;height:100%;object-fit:cover;border-radius:50%}',
    '.brix-packs-chipbtn.has-img[aria-pressed="true"]{background:var(--brix-packs-card);box-shadow:0 0 0 2px var(--brix-packs-primary)}',
    '.brix-packs-chipbtn:focus-visible,.brix-packs-rail button:focus-visible,.brix-packs-circle:focus-visible,.brix-packs-lrow:focus-visible,.brix-packs-ltile:focus-visible,.brix-packs-cell-x:focus-visible{outline:2px solid var(--brix-packs-primary);outline-offset:2px}',
    /* ── Quantity Rail. */
    '.brix-packs-rail{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px;margin-top:12px;padding:4px;background:var(--brix-packs-selected);border-radius:var(--brix-packs-radius)}',
    '.brix-packs-rail button{position:relative;display:flex;flex-direction:column;align-items:center;gap:1px;min-width:0;margin:0;padding:9px 2px 8px;font:inherit;color:var(--brix-packs-text);background:transparent;border:0;border-radius:calc(var(--brix-packs-radius) - 3px);cursor:pointer;opacity:.7}',
    '.brix-packs-rail button[aria-checked="true"]{background:var(--brix-packs-card);box-shadow:0 1px 3px rgba(0,0,0,.14);opacity:1}',
    '.brix-packs-rail button[disabled]{opacity:.35;cursor:not-allowed}',
    '.brix-packs-rail b{font-size:calc(var(--brix-packs-title) + 1px);font-weight:700;line-height:1.2}',
    '.brix-packs-rail small{font-size:11px;white-space:nowrap}',
    '.brix-packs-rail button[aria-checked="true"] small{color:var(--brix-packs-discount);font-weight:600}',
    '.brix-packs-rail .brix-packs-badge{position:absolute;top:-10px;left:50%;transform:translateX(-50%);max-width:calc(100% + 8px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--brix-packs-badge-size,9px)}',
    '.brix-packs-railprice{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;margin-top:14px;color:var(--brix-packs-price)}',
    '.brix-packs-railprice strong{font-size:calc(var(--brix-packs-priceSize) + 6px);font-weight:var(--brix-packs-price-weight,700);line-height:1.1}',
    '.brix-packs-railprice .brix-packs-each{flex-basis:100%;font-size:12px;opacity:.7}',
    '.brix-packs-railitems{display:flex;flex-direction:column;gap:10px;margin-top:14px}',
    '.brix-packs-railhead{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12px}',
    '.brix-packs-railhead b{font-size:13px;font-weight:600}',
    '.brix-packs-railhead span{opacity:.7}',
    '.brix-packs-circles{display:flex;flex-wrap:wrap;gap:10px;margin:0;padding:0;list-style:none}',
    '.brix-packs-circle{display:flex;flex-direction:column;align-items:center;gap:4px;width:60px;margin:0;padding:0;font:inherit;color:var(--brix-packs-text);background:transparent;border:0;cursor:pointer}',
    '.brix-packs-circle-img{display:flex;align-items:center;justify-content:center;width:52px;height:52px;overflow:hidden;border-radius:50%;background:var(--brix-packs-selected);border:2px solid transparent;font-size:20px;opacity:.9}',
    '.brix-packs-circle-img img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-circle[aria-pressed="true"] .brix-packs-circle-img{border-color:var(--brix-packs-primary)}',
    '.brix-packs-circle[data-state="problem"] .brix-packs-circle-img{border-color:#b42318}',
    '.brix-packs-circle-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;opacity:.75}',
    '.brix-packs-circle[aria-pressed="true"] .brix-packs-circle-name{font-weight:600;opacity:1}',
    '.brix-packs-picker{display:flex;flex-direction:column;gap:8px;padding:12px;background:var(--brix-packs-selected);border-radius:var(--brix-packs-radius)}',
    /* ── Price List and Offer Rows: packs as rows. */
    '.brix-packs-list{display:flex;flex-direction:column;margin-top:10px;border-top:1px solid var(--brix-packs-border)}',
    '.brix-packs-list>.brix-packs-litem,.brix-packs-list>.brix-packs-band{border-bottom:1px solid var(--brix-packs-border)}',
    '.brix-packs-list>.brix-packs-band{margin:6px 0}',
    '.brix-packs-orows{display:flex;flex-direction:column;gap:var(--brix-packs-gap);margin-top:12px}',
    '.brix-packs-litem{position:relative;min-width:0}',
    '.brix-packs-lrow{display:grid;grid-template-columns:20px minmax(0,1fr) auto;column-gap:12px;align-items:center;width:100%;margin:0;padding:var(--brix-packs-card-pad) 2px;font:inherit;color:var(--brix-packs-text);text-align:left;background:transparent;border:0;cursor:pointer}',
    '.brix-packs-lrow[disabled]{opacity:.5;cursor:not-allowed}',
    '.brix-packs-lrow .brix-packs-radio{width:20px;height:20px}',
    '.brix-packs-lrow[aria-checked="true"] .brix-packs-radio{border-color:var(--brix-packs-primary)}',
    '.brix-packs-lrow[aria-checked="true"] .brix-packs-radio::after{content:"";position:absolute;inset:3px;border-radius:50%;background:var(--brix-packs-primary)}',
    '.brix-packs-lname{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.brix-packs-ltitle{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:var(--brix-packs-title);font-weight:var(--brix-packs-weight);line-height:1.25}',
    '.brix-packs-lsub{font-size:var(--brix-packs-desc);opacity:.7}',
    '.brix-packs-lprice{display:flex;flex-direction:column;align-items:flex-end;text-align:right;color:var(--brix-packs-price)}',
    '.brix-packs-lprice strong{font-size:var(--brix-packs-priceSize);font-weight:var(--brix-packs-price-weight,600);white-space:nowrap}',
    '.brix-packs-lprice .brix-packs-was{white-space:nowrap}',
    '.brix-packs-lprice .brix-packs-save{font-size:12px}',
    '.brix-packs-llines{display:flex;flex-direction:column;gap:10px;padding:0 2px var(--brix-packs-card-pad) 34px}',
    '.brix-packs-lline{display:grid;grid-template-columns:18px minmax(0,1fr);gap:8px;align-items:start}',
    '.brix-packs-lnum{padding-top:6px;font-size:12px;font-variant-numeric:tabular-nums;opacity:.6}',
    '.brix-packs-lline .brix-packs-chiprows{flex-direction:row;flex-wrap:wrap;gap:8px 14px}',
    '.brix-packs-lline .brix-packs-chipbtn{min-width:30px;height:28px;padding:0 8px;font-size:12px}',
    '.brix-packs-lline .brix-packs-chipbtn.has-img{width:28px;min-width:28px;height:28px;padding:2px}',
    '.brix-packs-lline .brix-packs-problem{grid-column:2}',
    '.brix-packs-orows .brix-packs-litem{background:var(--brix-packs-card);border:var(--brix-packs-bw) var(--brix-packs-bs) var(--brix-packs-border);border-radius:var(--brix-packs-radius)}',
    '.brix-packs-orows .brix-packs-litem[data-selected="1"]{background:var(--brix-packs-selected);border-color:var(--brix-packs-primary)}',
    '.brix-packs-orows .brix-packs-lrow{padding:var(--brix-packs-card-pad);grid-template-columns:24px minmax(0,1fr) auto}',
    '.brix-packs-orows .brix-packs-lrow .brix-packs-radio{width:24px;height:24px}',
    '.brix-packs-orows .brix-packs-lrow[aria-checked="true"] .brix-packs-radio::after{inset:4px}',
    '.brix-packs-orows .brix-packs-ltitle{font-size:calc(var(--brix-packs-title) + 2px);font-weight:700}',
    '.brix-packs-orows .brix-packs-lsub{color:var(--brix-packs-discount);opacity:.85}',
    '.brix-packs-orows .brix-packs-lprice strong{font-size:calc(var(--brix-packs-priceSize) + 1px);font-weight:var(--brix-packs-price-weight,700)}',
    '.brix-packs-orows .brix-packs-llines{padding-left:calc(var(--brix-packs-card-pad) + 36px);padding-right:var(--brix-packs-card-pad)}',
    '.brix-packs-off{display:inline-block;padding:1px 7px;font-size:11px;font-weight:600;line-height:1.5;letter-spacing:.02em;border:1.5px solid currentColor;border-radius:6px;white-space:nowrap}',
    '.brix-packs-orows .brix-packs-litem>.brix-packs-badge{position:absolute;top:-11px;right:18px;z-index:2;max-width:calc(100% - 36px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.brix-packs-widget[data-layout="offer_rows"] .brix-packs-heading,.brix-packs-widget[data-layout="offer_rows"] .brix-packs-promo{display:flex;align-items:center;gap:12px;text-align:center}',
    '.brix-packs-widget[data-layout="offer_rows"] .brix-packs-heading::before,.brix-packs-widget[data-layout="offer_rows"] .brix-packs-heading::after,.brix-packs-widget[data-layout="offer_rows"] .brix-packs-promo::before,.brix-packs-widget[data-layout="offer_rows"] .brix-packs-promo::after{content:"";flex:1 1 0;min-width:12px;border-top:1px solid var(--brix-packs-border)}',
    '.brix-packs-widget[data-layout="offer_rows"] .brix-packs-promo{opacity:1;font-weight:600}',
    /* ── Savings Ladder. */
    '.brix-packs-ladder{position:relative;margin-top:14px;padding:0 12px}',
    '.brix-packs-ladder-track{position:absolute;left:24px;right:24px;top:12px;height:2px;background:var(--brix-packs-border)}',
    '.brix-packs-ladder-track span{position:absolute;left:0;top:0;bottom:0;background:var(--brix-packs-primary);transition:width .3s}',
    '.brix-packs-ladder-nodes{position:relative;display:flex;justify-content:space-between;margin:0;padding:0;list-style:none}',
    '.brix-packs-ladder-node{display:flex;flex-direction:column;align-items:center;gap:4px;width:24px}',
    '.brix-packs-ladder-dot{display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;font-size:11px;font-weight:700;color:var(--brix-packs-text);background:var(--brix-packs-card);border:2px solid var(--brix-packs-border);transition:background .2s,border-color .2s}',
    '.brix-packs-ladder-node[data-hit="1"] .brix-packs-ladder-dot{color:var(--brix-packs-button-text);background:var(--brix-packs-primary);border-color:var(--brix-packs-primary)}',
    '.brix-packs-ladder-node small{font-size:11px;white-space:nowrap;opacity:.7}',
    '.brix-packs-ladder-node[data-hit="1"] small{color:var(--brix-packs-discount);font-weight:600;opacity:1}',
    '.brix-packs-nudge{margin:12px 0 0;font-size:var(--brix-packs-desc);text-align:center}',
    '.brix-packs-nudge b{color:var(--brix-packs-discount)}',
    '.brix-packs-tray{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:8px;margin:12px 0 0;padding:0;list-style:none}',
    '.brix-packs-cell{position:relative;display:flex;align-items:center;justify-content:center;aspect-ratio:1/1;max-width:100%;overflow:hidden;border:1.5px dashed var(--brix-packs-border);border-radius:var(--brix-packs-radius);font-size:18px;opacity:.75}',
    '.brix-packs-cell[data-full="1"]{border-style:solid;border-width:1px;background:var(--brix-packs-selected);opacity:1}',
    '.brix-packs-cell img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-cell-name{position:absolute;left:0;right:0;bottom:0;padding:2px 3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;font-weight:600;text-align:center;background:rgba(255,255,255,.88);color:#202223}',
    '.brix-packs-cell-x{position:absolute;top:3px;right:3px;width:22px;height:22px;margin:0;padding:0;font:inherit;font-size:14px;line-height:1;color:#202223;background:#fff;border:0;border-radius:50%;box-shadow:0 1px 3px rgba(0,0,0,.2);cursor:pointer}',
    '.brix-packs-lnext{display:flex;flex-direction:column;gap:8px;margin-top:12px}',
    '.brix-packs-ltiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:8px}',
    '.brix-packs-ltile{position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0;margin:0;padding:6px 4px 8px;font:inherit;color:var(--brix-packs-text);background:var(--brix-packs-card);border:1px solid var(--brix-packs-border);border-radius:var(--brix-packs-radius);cursor:pointer}',
    '.brix-packs-ltile:hover:not([disabled]){border-color:var(--brix-packs-primary)}',
    '.brix-packs-ltile[disabled]{opacity:.4;cursor:not-allowed}',
    '.brix-packs-ltile-img{display:block;width:100%;aspect-ratio:1/1;overflow:hidden;border-radius:calc(var(--brix-packs-radius) / 1.5);background:#f3f3f4}',
    '.brix-packs-ltile-img img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-ltile-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}',
    '.brix-packs-ltile-plus{position:absolute;top:8px;right:8px;display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:var(--brix-packs-primary);color:var(--brix-packs-button-text)}',
    '.brix-packs-ltile-plus svg{width:12px;height:12px}',
    /* ── Stack Cards: that many product photos stacked on each card. */
    '.brix-packs-widget[data-layout="stack"] .brix-packs-cards{padding-top:14px}',
    '.brix-packs-widget[data-layout="stack"] .brix-packs-card{align-items:center;text-align:center;padding:16px 6px 12px}',
    '.brix-packs-widget[data-layout="stack"] .brix-packs-card-check{display:none}',
    '.brix-packs-widget[data-layout="stack"] .brix-packs-card-name{padding-right:0}',
    '.brix-packs-widget[data-layout="stack"] .brix-packs-card .brix-packs-badge{left:50%;transform:translateX(-50%)}',
    '.brix-packs-widget[data-layout="stack"] .brix-packs-card-price{justify-content:center}',
    '.brix-packs-sphotos{display:flex;justify-content:center;height:58px;margin-bottom:8px}',
    '.brix-packs-sphotos>*{flex-shrink:0;width:44px;height:58px;overflow:hidden;border-radius:calc(var(--brix-packs-radius) / 1.5);background:#f3f3f4;border:2px solid var(--brix-packs-card);transition:transform .25s}',
    '.brix-packs-sphotos>*+*{margin-left:-24px}',
    '.brix-packs-sphotos img{display:block;width:100%;height:100%;object-fit:cover}',
    '.brix-packs-card[aria-checked="true"] .brix-packs-sphotos>:first-child:not(:only-child){transform:rotate(-6deg)}',
    '.brix-packs-card[aria-checked="true"] .brix-packs-sphotos>:last-child:not(:only-child){transform:rotate(6deg)}',
    '.brix-packs-each{font-size:12px;opacity:.7}',
    /* ── Offer band (customization.band): moving text on a strip round a pack. */
    '.brix-packs-band{position:relative;min-width:0;padding:var(--brix-packs-band-w,18px);background:var(--brix-packs-band-bg,#13312b);border-radius:calc(var(--brix-packs-radius) + var(--brix-packs-band-w,18px));box-shadow:0 6px 18px rgba(0,0,0,.18)}',
    '.brix-packs-band>.brix-packs-band-svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}',
    '.brix-packs-band>.brix-packs-litem,.brix-packs-band>.brix-packs-card,.brix-packs-band>.brix-packs-stack-item{position:relative;z-index:1;background:var(--brix-packs-card);border-radius:var(--brix-packs-radius)}',
    '.brix-packs-list .brix-packs-band>.brix-packs-litem .brix-packs-lrow{padding-left:10px;padding-right:10px}',
    '.brix-packs-band>.brix-packs-litem>.brix-packs-badge,.brix-packs-band>.brix-packs-card>.brix-packs-badge{top:calc(var(--brix-packs-band-real,18px) * -.5 - 10px)}',
    // Pack cards side by side: a thinner strip, and two cards a row on narrow screens so a banded card has room.
    '.brix-packs-cards.has-band{grid-template-columns:repeat(auto-fit,minmax(124px,1fr))}',
    '.brix-packs-cards>.brix-packs-band{display:flex;padding:min(var(--brix-packs-band-w,18px),14px)}',
    '.brix-packs-cards>.brix-packs-band>.brix-packs-card{flex:1;min-width:0}',
    '@media (max-width:480px){.brix-packs-card .brix-packs-badge{left:6px;padding:2px 6px;letter-spacing:0}.brix-packs-card{padding:10px 10px 8px}.brix-packs-card-check{top:8px;right:8px}.brix-packs-tier,.brix-packs-tier[data-image="1"]{column-gap:10px}.brix-packs-img[data-size]{width:52px;height:52px}.brix-packs-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.brix-packs-slot{padding:10px}.brix-packs-islot{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:8px 10px;padding:10px}.brix-packs-islot .brix-packs-slot-main{display:contents}.brix-packs-islot .brix-packs-fields,.brix-packs-islot .brix-packs-problem,.brix-packs-islot-name{grid-column:1/-1}.brix-packs-islot .brix-packs-fields{grid-template-columns:repeat(auto-fit,minmax(96px,1fr))}.brix-packs-islot-photo{width:36px;height:36px}}',
  ].join('\n');

  function injectStyle() {
    var existing = document.getElementById('brix-packs-style');
    if (existing) { if (existing.textContent !== CSS) existing.textContent = CSS; return; }
    var style = el('style', { id: 'brix-packs-style' });
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function applyCustomization(section, custom) {
    var colors = custom.colors || {};
    function color(key, fallback) { return HEX.test(colors[key] || '') ? colors[key] : fallback; }
    function px(value, fallback) { var n = Number(value); return (isFinite(n) ? n : fallback) + 'px'; }
    var borders = custom.borders || {};
    var type = custom.typography || {};
    var space = custom.spacing || {};
    var vars = {
      '--brix-packs-primary': color('primary', '#008060'), '--brix-packs-bg': color('background', '#ffffff'), '--brix-packs-card': color('cardBackground', '#ffffff'),
      '--brix-packs-selected': color('selectedCard', '#e6f4f1'), '--brix-packs-border': color('border', '#dfe3e8'), '--brix-packs-text': color('text', '#202223'),
      '--brix-packs-price': color('price', '#202223'), '--brix-packs-discount': color('discount', '#008060'), '--brix-packs-badge': color('badge', '#fff4d6'),
      '--brix-packs-button': color('button', '#008060'), '--brix-packs-button-text': color('buttonText', '#ffffff'),
      '--brix-packs-radius': px(borders.radius, 8), '--brix-packs-bw': px(borders.width, 1),
      '--brix-packs-bs': ['solid', 'dashed', 'dotted'].indexOf(borders.style) >= 0 ? borders.style : 'solid',
      '--brix-packs-h': px(type.headingSize, 20), '--brix-packs-title': px(type.packTitleSize, 15), '--brix-packs-priceSize': px(type.priceSize, 18), '--brix-packs-desc': px(type.descriptionSize, 13),
      '--brix-packs-weight': [400, 500, 600, 700].indexOf(Number(type.fontWeight)) >= 0 ? String(Number(type.fontWeight)) : '600',
      '--brix-packs-align': ['left', 'center', 'right'].indexOf(type.alignment) >= 0 ? type.alignment : 'left',
      '--brix-packs-pad': px(space.cardPadding, 16), '--brix-packs-card-pad': px(space.cardPadding, 16), '--brix-packs-gap': px(space.cardGap, 10),
      '--brix-packs-section': px(space.sectionSpacing, 20), '--brix-packs-btn-gap': px(space.buttonSpacing, 16),
    };
    var buttonVars = buttonStyleVars(custom, color, px);
    Object.keys(buttonVars).forEach(function (name) { vars[name] = buttonVars[name]; });
    Object.keys(vars).forEach(function (name) { section.style.setProperty(name, vars[name]); });
    if (borders.shadow) section.classList.add('is-shadow');

    // Badge: style, corner, text color, size, case, weight (customization.badge).
    var badge = custom.badge || {};
    var badgeStyles = ['pill', 'square', 'outline', 'ribbon', 'tag', 'seal'];
    var badgePositions = ['top_left', 'top_right', 'inline'];
    section.setAttribute('data-badge-style', badgeStyles.indexOf(badge.style) >= 0 ? badge.style : 'pill');
    if (badgePositions.indexOf(badge.position) >= 0) section.setAttribute('data-badge-pos', badge.position);
    if (HEX.test(badge.textColor || '')) section.style.setProperty('--brix-packs-badge-text', badge.textColor);
    if (Number(badge.size) > 0) section.style.setProperty('--brix-packs-badge-size', Number(badge.size) + 'px');
    if ([400, 500, 600, 700, 800].indexOf(Number(badge.fontWeight)) >= 0) section.style.setProperty('--brix-packs-badge-weight', String(Number(badge.fontWeight)));
    if (badge.uppercase === false) section.style.setProperty('--brix-packs-badge-case', 'none');

    // Savings drawn as a filled chip.
    var savings = custom.savings || {};
    if (savings.style === 'chip') {
      section.setAttribute('data-save-style', 'chip');
      section.style.setProperty('--brix-packs-chip-bg', HEX.test(savings.chipBackground || '') ? savings.chipBackground : '#008060');
      section.style.setProperty('--brix-packs-chip-text', HEX.test(savings.chipText || '') ? savings.chipText : '#ffffff');
    }

    // Offer band colors and strip width (customization.band).
    var band = custom.band || {};
    if (HEX.test(band.background || '')) section.style.setProperty('--brix-packs-band-bg', band.background);
    if (HEX.test(band.textColor || '')) section.style.setProperty('--brix-packs-band-text', band.textColor);
    if (Number(band.thickness) >= 12 && Number(band.thickness) <= 28) section.style.setProperty('--brix-packs-band-w', Number(band.thickness) + 'px');

    // Amounts: weight, and a color for the struck-through price.
    var price = custom.price || {};
    section.style.setProperty('--brix-packs-price-weight', [400, 500, 600, 700, 800].indexOf(Number(price.weight)) >= 0 ? String(Number(price.weight)) : 'var(--brix-packs-weight)');
    if (HEX.test(price.wasColor || '')) { section.style.setProperty('--brix-packs-was-color', price.wasColor); section.style.setProperty('--brix-packs-was-opacity', '1'); }
  }

  // Add to Cart + Buy Now styling (customization.buttons). Packs saved before
  // that group existed fall back to their old look — Buy Now an outline in the
  // button color on the card background — same as mergeCustomization's
  // legacyButtonColors in app/utils/packs.shared.js.
  function buttonStyleVars(custom, color, px) {
    var b = custom.buttons || {};
    var button = color('button', '#008060');
    function bColor(key, fallback) { return HEX.test(b[key] || '') ? b[key] : fallback; }
    var reversed = b.order === 'buy_first';
    var dir = b.layout === 'stacked' ? (reversed ? 'column-reverse' : 'column') : (reversed ? 'row-reverse' : 'row');
    var weight = [400, 500, 600, 700].indexOf(Number(b.fontWeight)) >= 0 ? String(Number(b.fontWeight)) : '700';
    return {
      '--brix-packs-add-border': bColor('addBorder', button),
      '--brix-packs-buy-bg': bColor('buyNowBackground', color('cardBackground', '#ffffff')),
      '--brix-packs-buy-text': bColor('buyNowText', button),
      '--brix-packs-buy-border': bColor('buyNowBorder', button),
      '--brix-packs-btn-radius': px(b.radius, Number((custom.borders || {}).radius) >= 0 ? Number(custom.borders.radius) : 8),
      '--brix-packs-btn-bw': px(b.borderWidth, 2),
      '--brix-packs-btn-py': px(b.paddingY, 13),
      '--brix-packs-btn-size': b.fontSize === undefined ? 'inherit' : px(b.fontSize, 15),
      '--brix-packs-btn-weight': weight,
      '--brix-packs-btn-case': b.uppercase ? 'uppercase' : 'none',
      '--brix-packs-btn-spacing': b.uppercase ? '.04em' : 'normal',
      '--brix-packs-btn-dir': dir,
    };
  }

  // ── one widget instance ────────────────────────────────────────────────────
  //
  // opts.adminPreview: rendered in the BRIX admin — add to cart / Buy Now only
  // describe what they would send instead of calling Shopify.

  var instances = 0;

  function createWidget(root, opts) {
    opts = opts || {};
    var adminPreview = Boolean(opts.adminPreview);
    var uid = 'brix-packs-' + (instances += 1);
    // slots: per item slot, the chosen value of every option ('' = not chosen);
    //   Same Variant Packs keep one slot that stands for every item.
    // picks: variant ids chosen in the Quick Add Picker, one per item.
    // open: a pack card was chosen; the Quick Add Picker shows its grid only then.
    // openPicker: '<slot>-<option index>' of the open Image Variant Select photo dropdown, or null.
    // activeSlot: the item circle the Quantity Rail is picking options for.
    // ladderSel: the Savings Ladder's chosen values for its next item; ladderMatch: the
    //   items added are exactly one pack size (state.tierIndex is then that pack).
    // bands: the offer bands drawn by mountBands; bandRaf / bandWatch: their animation and resize watcher.
    var state = { data: null, pack: null, tierIndex: 0, slots: [], picks: [], comboPicks: {}, busy: false, message: null, redirecting: false, open: false, openPicker: null, activeSlot: 0, ladderSel: [], ladderMatch: false, bands: [], bandSpeed: 0, bandRaf: 0, bandWatch: null };

    // A click anywhere outside the open dropdown closes it.
    function onDocumentClick(event) {
      if (state.openPicker === null) return;
      var open = root.querySelector('.brix-packs-pdd[data-open="1"]');
      if (open && open.contains(event.target)) return;
      state.openPicker = null;
      render();
    }
    document.addEventListener('click', onDocumentClick);
    var themeVariant = null; // the variant selected on the product page (storefront)
    var money = null;
    var cache = { pack: null, model: null };

    // The Pack's variants + Shopify options, normalised once per Pack object.
    function model(pack) {
      if (cache.pack === pack) return cache.model;
      var list = pack.variants && pack.variants.length ? pack.variants : [{ id: numericId(pack.variantId) || String(pack.variantId), title: pack.variantTitle || '', price: pack.basePrice, availableForSale: pack.available !== false, maxQuantity: pack.maxQuantity, image: '', options: [] }];
      // Sold-out variants are left out of the choices; the Pack still sells its
      // in-stock ones. Only when every variant is sold out is the Pack shown sold out.
      var inStock = list.filter(forSale);
      if (inStock.length) list = inStock;
      var normalized = normalizeOptionData(pack.productOptions, list.map(function (variant) { return shallow(variant, { id: String(variant.id) }); }));
      var imageOptions = normalized.options.map(function (option, index) { return optionHasImages(normalized.variants, index); });
      cache = { pack: pack, model: { options: normalized.options, variants: normalized.variants, rules: widgetSelectionRules(pack), imageOptions: imageOptions, photoOptions: photoOptionFlags(normalized.variants, normalized.options) } };
      return cache.model;
    }

    function variantById(m, id) {
      for (var i = 0; i < m.variants.length; i += 1) if (m.variants[i].id === String(id)) return m.variants[i];
      return null;
    }

    // The theme's selected variant when it's one of the Pack's (and for sale),
    // else the first variant that is for sale.
    function defaultVariant(m) {
      var sellable = m.variants.filter(forSale);
      for (var i = 0; i < sellable.length; i += 1) if (sellable[i].id === themeVariant) return sellable[i];
      return sellable[0] || m.variants[0] || null;
    }

    // A Fixed Combo has nothing to build up item by item, so the Savings Ladder shows it as a Price List.
    function layoutFor(pack) {
      var custom = pack.customization || {};
      var layout = layoutOf(custom.design && custom.design.preset);
      return layout === 'ladder' && isCombo(pack) ? 'list' : layout;
    }

    // A single-variant product's only variant is called "Default Title" by Shopify.
    function variantName(pack, variant) {
      if (!variant) return '';
      if (variant.optionValues && variant.optionValues.length) return variant.optionValues.join(' / ');
      return !variant.title || variant.title === DEFAULT_OPTION_VALUE ? (pack.productTitle || '') : variant.title;
    }

    // Fixed Combo: the pack's other items, as a small list with pictures.
    function comboIncludes(tier) {
      return el('div', { class: 'brix-packs-includes' }, [
        el('span', { class: 'brix-packs-includes-title', text: bxT('storefront.packs.includes', 'Includes') }),
      ].concat(((tier && tier.comboItems) || []).map(function (item) {
        var chosen = item.pick ? comboChosen(item) : null;
        var image = (chosen && chosen.image) || (item.variant && item.variant.image);
        var line = el('span', { class: 'brix-packs-include' }, [
          image ? el('img', { src: image, alt: '', loading: 'lazy' }) : null,
          el('span', { text: (item.quantity > 1 ? item.quantity + ' \u00d7 ' : '') + item.title + (item.variantTitle ? ' (' + item.variantTitle + ')' : '') }),
        ]);
        if (!item.pick) return line;
        // The shopper picks this product's size / colour here.
        var label = item.optionName ? item.title + ' ' + item.optionName : item.title;
        return el('div', { class: 'brix-packs-include-pick' }, [
          line,
          el('div', { class: 'brix-packs-chips', role: 'group', 'aria-label': label }, item.variants.map(function (choice, position) {
            var on = Boolean(chosen) && String(chosen.id) === String(choice.id);
            var name = choice.title && choice.title !== DEFAULT_OPTION_VALUE ? choice.title : item.title;
            var sold = !forSale(choice);
            return el('button', {
              type: 'button', class: 'brix-packs-chipbtn', 'aria-pressed': on ? 'true' : 'false', 'data-fk': 'cp-' + item.productId + '-' + position, disabled: sold,
              title: name + (sold ? ' \u2014 ' + bxT('storefront.drawer.sold_out', 'Sold out') : ''), 'aria-label': label + ' ' + name + (sold ? ' (' + bxT('storefront.drawer.sold_out', 'Sold out') + ')' : ''),
              onclick: function () { state.comboPicks[item.productId] = String(choice.id); state.message = null; render(); },
            }, [name]);
          })),
        ]);
      })));
    }

    function tierName(tier) {
      return tier.name || bxT('storefront.packs.buy_n', 'Buy {count}', { count: tier.quantity });
    }

    function itemsText(count) {
      return bxT('storefront.packs.items', '{count, plural, one {# item} other {# items}}', { count: count });
    }

    // A Same Variant Pack in the Quick Add Picker starts on the shopper's
    // current variant; elsewhere the shopper chooses every item themselves.
    function seedsFromTheme(pack) {
      return model(pack).rules.sameVariant;
    }

    function seed(pack) {
      state.slots = [];
      state.picks = [];
      var m = model(pack);
      if (!seedsFromTheme(pack)) return;
      var variant = defaultVariant(m);
      if (!variant) return;
      state.slots = [variant.optionValues.slice()];
      state.picks = [variant.id];
    }

    // Keep one slot per item (one for Same Variant) and at most one pick per item.
    function syncSelections(pack) {
      var tier = pack.tiers[state.tierIndex];
      if (!tier) return;
      var m = model(pack);
      var count = m.rules.sameVariant ? 1 : tier.quantity;
      var slots = [];
      for (var i = 0; i < count; i += 1) {
        var existing = state.slots[i];
        slots.push(existing && existing.length === m.options.length ? existing : emptySelection(m.options));
      }
      state.slots = slots;
      if (m.rules.sameVariant) {
        var first = state.picks[0];
        state.picks = [];
        if (first) for (var j = 0; j < tier.quantity; j += 1) state.picks.push(first);
      } else if (state.picks.length > tier.quantity && layoutFor(pack) !== 'ladder') {
        state.picks = state.picks.slice(0, tier.quantity);
      }
    }

    // One entry per item in the chosen Pack: { variant, problem } where problem
    // is null | 'incomplete' | 'unavailable' | 'sold_out' | 'stock'.
    // content.hideVariants: no item / option pickers, for every Pack type. Every item of the
    // Pack is the variant selected on the product page (a Mix & Match Pack then holds the
    // same variant in each slot, since the shopper can no longer pick different ones).
    function hideVariantsFor(pack) {
      var content = (pack.customization && pack.customization.content) || {};
      return content.hideVariants === true;
    }

    // Fixed Combo: this product's item (the one thing the shopper picks) + the tier's fixed items.
    function isCombo(pack) { return Boolean(pack) && pack.packType === 'combo'; }
    function comboMainItem(pack) {
      var m = model(pack);
      if (hideVariantsFor(pack)) {
        var chosen = defaultVariant(m);
        return chosen ? { variant: chosen, problem: forSale(chosen) ? null : 'sold_out', missing: [] } : { variant: null, problem: 'incomplete', missing: [] };
      }
      if (layoutFor(pack) === 'quick_add') {
        var picked = state.picks[0] ? variantById(m, state.picks[0]) : null;
        return picked ? { variant: picked, problem: forSale(picked) ? null : 'sold_out', missing: [] } : { variant: null, problem: 'incomplete', missing: [] };
      }
      return selectionStatus(m.variants, m.options, state.slots[0]);
    }
    // A shopper-chooses combo product's chosen variant (kept per product, so it stays when the shopper switches packs).
    function comboChosen(item) {
      var id = state.comboPicks[item.productId];
      if (!id) return null;
      for (var i = 0; i < (item.variants || []).length; i += 1) if (String(item.variants[i].id) === String(id)) return item.variants[i];
      return null;
    }
    function comboFixedItems(tier) {
      var out = [];
      ((tier && tier.comboItems) || []).forEach(function (item) {
        if (item.pick) {
          var chosen = comboChosen(item);
          for (var p = 0; p < item.quantity; p += 1) {
            out.push(chosen
              ? { variant: chosen, problem: forSale(chosen) ? null : 'sold_out', missing: [], fixed: true, comboItem: item }
              : { variant: null, priceFrom: item.variant, problem: 'incomplete', missing: [], fixed: true, comboItem: item });
          }
          return;
        }
        for (var q = 0; q < item.quantity; q += 1) out.push({ variant: item.variant, problem: forSale(item.variant) ? null : 'sold_out', missing: [], fixed: true });
      });
      return out;
    }
    // The tier the pickers draw for a combo: just this product's one item.
    function pickTier(pack, tier) { return isCombo(pack) && tier ? shallow(tier, { quantity: 1 }) : tier; }
    function pickItems(pack, items) { return isCombo(pack) ? items.slice(0, 1) : items; }
    // "Kurta + Dupatta (Red) + 2 × Palazzo"
    function comboText(pack, tier) {
      var parts = [pack.productTitle || bxT('storefront.packs.this_item', 'This item')];
      ((tier && tier.comboItems) || []).forEach(function (item) {
        var name = item.title + (item.variantTitle ? ' (' + item.variantTitle + ')' : '');
        parts.push(item.quantity > 1 ? item.quantity + ' \u00d7 ' + name : name);
      });
      return parts.join(' + ');
    }

    function itemsFor(pack, tier) {
      var m = model(pack);
      var items = [];
      var i;
      if (isCombo(pack)) {
        items = [comboMainItem(pack)].concat(comboFixedItems(tier));
      } else if (hideVariantsFor(pack)) {
        var chosen = defaultVariant(m);
        var hiddenStatus = chosen ? { variant: chosen, problem: forSale(chosen) ? null : 'sold_out', missing: [] } : { variant: null, problem: 'incomplete', missing: [] };
        for (i = 0; i < tier.quantity; i += 1) items.push(hiddenStatus);
      } else if (layoutFor(pack) === 'quick_add' || layoutFor(pack) === 'ladder') {
        for (i = 0; i < tier.quantity; i += 1) {
          var picked = state.picks[i] ? variantById(m, state.picks[i]) : null;
          items.push(picked ? { variant: picked, problem: forSale(picked) ? null : 'sold_out', missing: [] } : { variant: null, problem: 'incomplete', missing: [] });
        }
      } else if (m.rules.sameVariant) {
        var status = selectionStatus(m.variants, m.options, state.slots[0]);
        for (i = 0; i < tier.quantity; i += 1) items.push(status);
      } else {
        for (i = 0; i < tier.quantity; i += 1) items.push(selectionStatus(m.variants, m.options, state.slots[i]));
      }
      // The Pack has no stock of its own: each unit comes out of its variant's
      // Shopify inventory, so a variant can't be picked more often than it has.
      var counts = {};
      return items.map(function (item) {
        if (!item.variant || item.problem) return item;
        counts[item.variant.id] = (counts[item.variant.id] || 0) + 1;
        if (hasStockCap(item.variant) && counts[item.variant.id] > Number(item.variant.maxQuantity)) return { variant: item.variant, problem: 'stock', missing: [] };
        return item;
      });
    }

    function readyCount(items) {
      return items.filter(function (item) { return item.variant && !item.problem; }).length;
    }

    // Unit price for items not picked yet: the Same Variant Pack's chosen
    // variant, else the Pack's anchor price.
    function fallbackPrice(pack) {
      var m = model(pack);
      if (m.rules.sameVariant) {
        var variant = layoutFor(pack) === 'quick_add' ? (state.picks[0] && variantById(m, state.picks[0])) : selectionStatus(m.variants, m.options, state.slots[0] || []).variant;
        variant = variant || defaultVariant(m);
        if (variant && variant.price !== null && variant.price !== undefined) return Number(variant.price);
      }
      // Items not picked yet are priced like the variant selected on the page.
      var onPage = themeVariant ? variantById(m, themeVariant) : null;
      if (onPage && forSale(onPage) && onPage.price !== null && onPage.price !== undefined) return Number(onPage.price);
      return Number(pack.basePrice) || 0;
    }

    function shownTier(pack, tier, index) {
      var unit = fallbackPrice(pack);
      var prices = [];
      if (index === state.tierIndex) {
        itemsFor(pack, tier).forEach(function (item) { var v = item.variant || item.priceFrom; prices.push(v && v.price !== null && v.price !== undefined ? Number(v.price) : unit); });
      } else if (isCombo(pack)) {
        prices.push(unit);
        ((tier.comboItems) || []).forEach(function (item) { for (var q = 0; q < item.quantity; q += 1) prices.push(Number(item.variant.price) || 0); });
      } else {
        for (var i = 0; i < tier.quantity; i += 1) prices.push(unit);
      }
      return calc(prices, tier, money.decimals);
    }

    // A pack size is offered only if the Pack's variants can supply it.
    // A combo whose added products can't be bought here (gone, unpublished, a variant replaced).
    function comboUnpriced(pack, tier) {
      return isCombo(pack) && Boolean(tier) && Boolean(tier.comboMissing || ((tier.items || []).length && !tier.comboItems));
    }
    // Why a pack can't be chosen: sold out, a combo product missing ("Unavailable", never "Low stock"), else not enough stock.
    function disabledText(pack, tier) {
      if (pack.available === false) return bxT('storefront.drawer.sold_out', 'Sold out');
      if (comboUnpriced(pack, tier)) return bxT('storefront.packs.unavailable', 'Unavailable');
      return bxT('storefront.packs.low_stock', 'Low stock');
    }
    function tierDisabled(pack, tier) {
      if (pack.available === false) return true;
      if (isCombo(pack)) {
        // Items never priced on this page (comboItems unset) = not offered, never sold short.
        if (!tier || tier.comboMissing || ((tier.items || []).length && !tier.comboItems)) return true;
        if (!model(pack).variants.some(forSale)) return true;
        return ((tier.comboItems) || []).some(function (item) {
          if (item.pick) return !(item.variants || []).some(function (choice) { return forSale(choice) && (!hasStockCap(choice) || Number(choice.maxQuantity) >= item.quantity); });
          return !forSale(item.variant) || (hasStockCap(item.variant) && Number(item.variant.maxQuantity) < item.quantity);
        });
      }
      var m = model(pack);
      var sellable = m.variants.filter(forSale);
      if (!sellable.length) return true;
      var capacity = 0;
      for (var i = 0; i < sellable.length; i += 1) {
        if (!hasStockCap(sellable[i])) return false;
        var max = Number(sellable[i].maxQuantity);
        capacity = m.rules.sameVariant ? Math.max(capacity, max) : capacity + max;
      }
      return capacity < tier.quantity;
    }

    // Best photo for a slot: the resolved variant's, else the first variant
    // matching what's chosen so far that has one, else the product photo.
    function slotImage(pack, values, status) {
      if (status.variant && status.variant.image) return status.variant.image;
      var m = model(pack);
      for (var i = 0; i < m.variants.length; i += 1) {
        var variant = m.variants[i];
        if (!variant.image) continue;
        var matches = true;
        for (var j = 0; j < m.options.length; j += 1) if (values && values[j] && variant.optionValues[j] !== values[j]) { matches = false; break; }
        if (matches && values && values.some(function (value, index) { return value && m.options[index].values.length > 1; })) return variant.image;
      }
      return pack.productImage || (m.variants.length === 1 ? m.variants[0].image : '') || '';
    }

    function photo(src, alt) {
      if (src) return el('img', { src: src, alt: alt || '', loading: 'lazy', decoding: 'async' });
      return el('span', { class: 'brix-packs-noimg', role: alt ? 'img' : null, 'aria-label': alt || null }, [icon('image')]);
    }

    function problemText(pack, item, m) {
      var name = variantName(pack, item.variant);
      if (item.problem === 'unavailable') {
        var last = m.options[m.options.length - 1];
        return bxT('storefront.packs.combo_unavailable', 'This combination isn\u2019t available. Choose a different {option}.', { option: last ? last.name : bxT('storefront.packs.option', 'option') });
      }
      if (item.problem === 'sold_out') return bxT('storefront.packs.sold_out_choose', '{name} is sold out. Choose another option.', { name: name });
      if (item.problem === 'stock') {
        return m.rules.sameVariant
          ? bxT('storefront.packs.stock_smaller', 'Only {count} of {name} left in stock. Choose another option or a smaller pack.', { count: item.variant.maxQuantity, name: name })
          : bxT('storefront.packs.stock_other', 'Only {count} of {name} left in stock. Choose another option.', { count: item.variant.maxQuantity, name: name });
      }
      return '';
    }

    function slotTone(item) {
      if (item.variant && !item.problem) return 'done';
      return item.problem === 'incomplete' ? 'todo' : 'problem';
    }

    // Only says something when the shopper still has to act; a chosen item is
    // shown by the slot's own done state, not a repeated "\u2713 name" label.
    function stateTag(pack, item) {
      var tone = slotTone(item);
      var text;
      if (tone === 'done') return null;
      if (item.problem === 'incomplete') text = item.missing.length ? bxT('storefront.packs.choose_x', 'Choose {name}', { name: item.missing.join(', ').toLowerCase() }) : bxT('storefront.packs.not_chosen', 'Not chosen');
      else text = bxT('storefront.packs.needs_change', 'Needs a change');
      return el('span', { class: 'brix-packs-state', 'data-tone': tone, text: text });
    }

    // For a Same Variant Pack the one slot speaks for every unit: show its worst problem.
    function slotItem(m, items, slot) {
      if (!m.rules.sameVariant) return items[slot];
      for (var i = 0; i < items.length; i += 1) if (items[i].problem && items[i].problem !== 'incomplete') return items[i];
      return items[0];
    }

    function slotLabel(m, tier, slot) {
      if (!m.rules.sameVariant) return bxT('storefront.packs.item_n', 'Item {n}', { n: slot + 1 });
      return tier.quantity > 1 ? bxT('storefront.packs.all_n_items', 'All {count} items', { count: tier.quantity }) : bxT('storefront.packs.your_item', 'Your item');
    }

    // One <select> per Shopify option; an option with a single value is shown, not asked.
    function optionField(pack, slot, index, slotText, item, msgId) {
      var m = model(pack);
      var option = m.options[index];
      var values = state.slots[slot];
      var current = values[index] || '';
      if (option.values.length === 1) {
        return el('div', { class: 'brix-packs-field' }, [
          el('span', { class: 'brix-packs-field-label', text: option.name }),
          el('span', { class: 'brix-packs-field-value', text: option.values[0] }),
        ]);
      }
      var id = uid + '-s' + slot + '-o' + index;
      var choices = optionChoices(m.variants, m.options, values, index);
      var invalid = Boolean(current) && (item.problem === 'unavailable' || item.problem === 'sold_out' || item.problem === 'stock') && index === lastChosenIndex(values);
      var select = el('select', {
        id: id, 'data-fk': 'o-' + slot + '-' + index, 'aria-invalid': invalid ? 'true' : null, 'aria-describedby': invalid ? msgId : null,
        onchange: function (event) { chooseOption(slot, index, event.target.value); },
      }, [el('option', { value: '', disabled: true, selected: !current, text: bxT('storefront.packs.select_x', 'Select {name}', { name: option.name }) })].concat(choices.map(function (choice) {
        var note = choice.available ? '' : ' \u2014 ' + (choice.exists ? bxT('storefront.drawer.sold_out', 'Sold out') : bxT('storefront.packs.unavailable', 'Unavailable'));
        return el('option', { value: choice.value, selected: choice.value === current, disabled: !choice.available, text: choice.value + note });
      })));
      return el('div', { class: 'brix-packs-field' }, [
        el('label', { class: 'brix-packs-field-label', for: id }, [el('span', { class: 'brix-packs-sr', text: slotText + ' ' }), option.name]),
        el('span', { class: 'brix-packs-select' }, [select]),
      ]);
    }

    function lastChosenIndex(values) {
      for (var i = values.length - 1; i >= 0; i -= 1) if (values[i]) return i;
      return -1;
    }

    function fieldsFor(pack, slot, slotText, item, msgId) {
      var m = model(pack);
      if (!m.options.length) return null;
      return el('div', { class: 'brix-packs-fields' }, m.options.map(function (option, index) { return optionField(pack, slot, index, slotText, item, msgId); }));
    }

    function progress(title, done, total, countText) {
      return el('div', { class: 'brix-packs-progress', tabindex: '-1', 'data-fk': 'progress' }, [
        el('div', { class: 'brix-packs-progress-row' }, [
          el('span', { class: 'brix-packs-progress-title', text: title }),
          el('span', { class: 'brix-packs-progress-count', 'aria-live': 'polite', text: countText || bxT('storefront.packs.n_of_total_selected', '{done} / {total} selected', { done: done, total: total }) }),
        ]),
        el('div', { class: 'brix-packs-bar', role: 'progressbar', 'aria-label': bxT('storefront.packs.items_selected', 'Items selected'), 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(done) }, [
          el('span', { style: 'width:' + (total ? Math.round((done / total) * 100) : 0) + '%' }),
        ]),
      ]);
    }

    function progressTitle(m, tier) {
      if (!m.rules.sameVariant) return tierName(tier) + ' \u2014 ' + bxT('storefront.packs.choose_x', 'Choose {name}', { name: itemsText(tier.quantity) });
      return tierName(tier) + ' \u2014 ' + (tier.quantity > 1 ? bxT('storefront.packs.n_same', '{count} of the same item', { count: tier.quantity }) : bxT('storefront.packs.choose_your_item', 'Choose your item'));
    }

    // Template 1 · Horizontal Select: a compact slot per item.
    function renderSlots(pack, tier, items, custom) {
      var m = model(pack);
      var images = custom.images || {};
      var showImages = images.enabled !== false;
      var list = el('ol', { class: 'brix-packs-slots', 'data-size': images.size || 'medium' });
      var count = m.rules.sameVariant ? 1 : tier.quantity;
      for (var slot = 0; slot < count; slot += 1) {
        var item = slotItem(m, items, slot);
        var label = slotLabel(m, tier, slot);
        var msgId = uid + '-m' + slot;
        var problem = problemText(pack, item, m);
        var tone = slotTone(item);
        list.appendChild(el('li', { class: 'brix-packs-slot', 'data-state': tone }, [
          showImages ? el('span', { class: 'brix-packs-thumb' }, [photo(slotImage(pack, state.slots[slot], item), '')]) : null,
          el('div', { class: 'brix-packs-slot-main' }, [
            el('div', { class: 'brix-packs-slot-head' }, [el('span', { class: 'brix-packs-label', text: label }), stateTag(pack, item)]),
            fieldsFor(pack, slot, label, item, msgId),
            problem ? el('p', { class: 'brix-packs-problem', id: msgId, text: problem }) : null,
          ]),
        ]));
      }
      return list;
    }

    // Template 3 · Image Variant Select: per item (one for a Same Variant
    // Pack) its photo and one dropdown per Shopify option, side by side like
    // the Horizontal Select. An option whose values have their own variant
    // photos (usually Color) gets a photo dropdown; one without (usually
    // Size) the plain one. Nothing is pre-selected.
    function renderImageSlots(pack, tier, items) {
      var m = model(pack);
      var list = el('ol', { class: 'brix-packs-islots' });
      var count = m.rules.sameVariant ? 1 : tier.quantity;
      for (var slot = 0; slot < count; slot += 1) {
        var item = slotItem(m, items, slot);
        var label = slotLabel(m, tier, slot);
        var msgId = uid + '-m' + slot;
        var problem = problemText(pack, item, m);
        var src = slotImage(pack, state.slots[slot], item);
        var fields = m.options.length ? el('div', { class: 'brix-packs-fields' }, m.options.map(photoOrPlainField(pack, slot, label, item, msgId))) : null;
        list.appendChild(el('li', { class: 'brix-packs-islot', 'data-state': slotTone(item) }, [
          src ? el('span', { class: 'brix-packs-islot-photo' }, [photo(src, '')]) : null,
          el('div', { class: 'brix-packs-slot-main' }, [
            el('div', { class: 'brix-packs-slot-head' }, [el('span', { class: 'brix-packs-label', text: label }), stateTag(pack, item)]),
            fields || el('span', { class: 'brix-packs-islot-name', text: variantName(pack, item.variant) }),
            problem ? el('p', { class: 'brix-packs-problem', id: msgId, text: problem }) : null,
          ]),
        ]));
      }
      return list;
    }

    function photoOrPlainField(pack, slot, label, item, msgId) {
      var m = model(pack);
      return function (option, index) {
        var photos = m.imageOptions[index] && option.values.length > 1;
        return (photos ? photoOptionField : optionField)(pack, slot, index, label, item, msgId);
      };
    }

    // Like optionField, but every value is listed with its variant photo.
    // Values cascade from the options before it in the same way.
    function photoOptionField(pack, slot, index, slotText, item, msgId) {
      var m = model(pack);
      var option = m.options[index];
      var values = state.slots[slot];
      var current = values[index] || '';
      var key = slot + '-' + index;
      var open = state.openPicker === key;
      var choices = optionChoices(m.variants, m.options, values, index);
      var invalid = Boolean(current) && (item.problem === 'unavailable' || item.problem === 'sold_out' || item.problem === 'stock') && index === lastChosenIndex(values);
      function thumb(value) { return el('span', { class: 'brix-packs-pdd-thumb' }, [photo(valueImage(m, values, index, value), '')]); }
      function focusTrigger() {
        var node = root.querySelector('[data-fk="pdd-' + key + '"]');
        if (node) node.focus();
      }
      function close() { state.openPicker = null; render(); focusTrigger(); }
      function pick(value) { state.openPicker = null; chooseOption(slot, index, value); focusTrigger(); }
      var trigger = el('button', {
        type: 'button', class: 'brix-packs-pdd-trigger', 'data-fk': 'pdd-' + key, 'data-empty': current ? null : '1',
        'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-label': slotText + ' ' + option.name + ': ' + (current || bxT('storefront.packs.not_chosen_lower', 'not chosen')),
        'aria-invalid': invalid ? 'true' : null, 'aria-describedby': invalid ? msgId : null,
        onclick: function (event) { event.stopPropagation(); state.openPicker = open ? null : key; render(); },
        onkeydown: function (event) { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); state.openPicker = key; render(); } },
      }, [
        current ? thumb(current) : null,
        el('span', { class: 'brix-packs-pdd-value', text: current || bxT('storefront.packs.select_x', 'Select {name}', { name: option.name }) }),
        el('span', { class: 'brix-packs-pdd-caret', 'aria-hidden': 'true' }),
      ]);
      var children = [trigger];
      if (open) {
        children.push(el('ul', { class: 'brix-packs-pdd-list', role: 'listbox', 'aria-label': slotText + ' ' + option.name }, choices.map(function (choice, position) {
          var note = choice.available ? '' : (choice.exists ? bxT('storefront.drawer.sold_out', 'Sold out') : bxT('storefront.packs.unavailable', 'Unavailable'));
          return el('li', {
            role: 'option', class: 'brix-packs-pdd-option', tabindex: '-1', 'data-value': choice.value,
            'aria-selected': choice.value === current ? 'true' : 'false', 'aria-disabled': note ? 'true' : null,
            onclick: function (event) { event.stopPropagation(); if (!note) pick(choice.value); },
            onkeydown: function (event) {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!note) pick(choice.value); return; }
              if (event.key === 'Escape') { event.preventDefault(); close(); return; }
              if (event.key === 'Tab') { state.openPicker = null; render(); return; }
              var step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              var next = event.currentTarget.parentNode.children[(position + step + choices.length) % choices.length];
              if (next) next.focus();
            },
          }, [
            thumb(choice.value),
            el('span', { class: 'brix-packs-pdd-value', text: choice.value }),
            note ? el('span', { class: 'brix-packs-pdd-note', text: note }) : null,
          ]);
        })));
      }
      return el('div', { class: 'brix-packs-field' }, [
        el('span', { class: 'brix-packs-field-label' }, [el('span', { class: 'brix-packs-sr', text: slotText + ' ' }), option.name]),
        el('div', { class: 'brix-packs-pdd', 'data-open': open ? '1' : null }, children),
      ]);
    }

    // Photo for one option value: the variant with that value that best
    // matches the item's other choices, else any variant with that value.
    function valueImage(m, values, index, value) {
      var fallback = '';
      for (var i = 0; i < m.variants.length; i += 1) {
        var variant = m.variants[i];
        if (!variant.image || variant.optionValues[index] !== value) continue;
        var matches = true;
        for (var j = 0; j < m.options.length; j += 1) if (j !== index && values && values[j] && variant.optionValues[j] !== values[j]) { matches = false; break; }
        if (matches) return variant.image;
        if (!fallback) fallback = variant.image;
      }
      return fallback;
    }

    function blockText(reason, pack, variant) {
      var name = variantName(pack, variant);
      if (reason === 'full') return bxT('storefront.packs.full', 'Your pack is full. Remove an item to choose a different one.');
      if (reason === 'duplicate') return bxT('storefront.packs.duplicate', '{name} is already in your pack. Each item must be different.', { name: name });
      if (reason === 'stock') return bxT('storefront.packs.stock', 'Only {count} of {name} left in stock.', { count: variant.maxQuantity, name: name });
      if (reason === 'sold_out') return bxT('error.item_sold_out', '{title} is sold out.', { title: name });
      return '';
    }

    function sameBlockReason(variant, tier) {
      if (!forSale(variant)) return 'sold_out';
      if (hasStockCap(variant) && Number(variant.maxQuantity) < tier.quantity) return 'stock';
      return null;
    }

    function countOf(id) {
      return state.picks.filter(function (pick) { return pick === id; }).length;
    }

    // Template 2 · Quick Add Picker: the Pack's variants as photo cards.
    function renderQuickAdd(pack, tier, items) {
      var m = model(pack);
      var same = m.rules.sameVariant;
      var ordered = m.variants.filter(forSale).concat(m.variants.filter(function (variant) { return !forSale(variant); }));
      var grid = el('ul', { class: 'brix-packs-grid', 'aria-label': bxT('storefront.packs.choose_items', 'Choose items') });
      ordered.forEach(function (variant) {
        var count = countOf(variant.id);
        var name = variantName(pack, variant);
        var reason = same ? sameBlockReason(variant, tier) : pickBlockReason(state.picks, variant, { quantity: tier.quantity, allowDuplicates: m.rules.allowDuplicates });
        var why = reason ? blockText(reason, pack, variant) : '';
        var control;
        if (count > 0) {
          control = el('div', { class: 'brix-packs-step', role: 'group', 'aria-label': bxT('storefront.packs.in_pack', '{name} in your pack', { name: name }) }, [
            el('button', { type: 'button', class: 'brix-packs-step-btn', 'data-fk': 'rm-' + variant.id, 'aria-label': same ? bxT('storefront.packs.remove_from_pack', 'Remove {name} from your pack', { name: name }) : bxT('storefront.packs.remove_one', 'Remove one {name}', { name: name }), onclick: function () { removePick(variant.id); } }, ['\u2212']),
            el('span', { class: 'brix-packs-step-count', 'aria-hidden': 'true', text: String(count) }),
            same ? null : el('button', { type: 'button', class: 'brix-packs-step-btn', 'data-fk': 'add-' + variant.id, 'aria-label': bxT('storefront.packs.add_another', 'Add another {name}', { name: name }) + (why ? ' (' + why + ')' : ''), 'aria-disabled': reason ? 'true' : null, title: why || null, onclick: function () { addPick(variant); } }, ['+']),
          ]);
        } else {
          var label = same ? (tier.quantity > 1 ? bxT('storefront.packs.choose_for_all', 'Choose {name} for all {count} items', { name: name, count: tier.quantity }) : bxT('storefront.packs.choose_x', 'Choose {name}', { name: name }))
            : bxT('storefront.packs.add_to_pack', 'Add {name} to your pack', { name: name });
          control = el('button', { type: 'button', class: 'brix-packs-qadd', 'data-fk': 'add-' + variant.id, 'aria-label': label + (why ? ' (' + why + ')' : ''), 'aria-disabled': reason ? 'true' : null, title: why || null, onclick: function () { addPick(variant); } }, [icon('plus')]);
        }
        var note = !forSale(variant) ? bxT('storefront.drawer.sold_out', 'Sold out') : (hasStockCap(variant) && Number(variant.maxQuantity) <= 5 ? bxT('storefront.packs.only_n_left', 'Only {count} left', { count: variant.maxQuantity }) : null);
        grid.appendChild(el('li', { class: 'brix-packs-vcard', 'data-selected': count ? '1' : null, 'data-soldout': forSale(variant) ? null : '1', 'data-variant-id': variant.id }, [
          el('div', { class: 'brix-packs-vcard-media' }, [
            photo(variant.image || pack.productImage, ''),
            count ? el('span', { class: 'brix-packs-vcard-tag', text: '\u2713 ' + (same ? '\u00d7' + count : count > 1 ? '\u00d7' + count : bxT('storefront.packs.added', 'Added')) }) : null,
          ]),
          control,
          el('span', { class: 'brix-packs-vcard-name', text: name }),
          money.hidden ? null : el('span', { class: 'brix-packs-vcard-price', text: money.format(variant.price) }),
          note ? el('span', { class: 'brix-packs-vcard-note', text: note }) : null,
        ]));
      });
      var chips;
      if (same) {
        chips = items[0] && items[0].variant
          ? [el('li', { class: 'brix-packs-chip' }, [el('span', { text: variantName(pack, items[0].variant) + ' \u00d7 ' + tier.quantity }), el('button', { type: 'button', class: 'brix-packs-chip-x', 'data-fk': 'chip-0', 'aria-label': bxT('storefront.packs.remove_from_pack', 'Remove {name} from your pack', { name: variantName(pack, items[0].variant) }), onclick: function () { state.picks = []; state.message = null; render(); } }, ['\u00d7'])])]
          : [el('li', { class: 'brix-packs-chip is-empty', text: bxT('storefront.packs.nothing_chosen', 'Nothing chosen yet') })];
      } else {
        chips = items.map(function (item, index) {
          if (!item.variant) return el('li', { class: 'brix-packs-chip is-empty', text: bxT('storefront.packs.item_n', 'Item {n}', { n: index + 1 }) });
          var name = variantName(pack, item.variant);
          return el('li', { class: 'brix-packs-chip' }, [
            el('span', { text: (index + 1) + '. ' + name }),
            el('button', { type: 'button', class: 'brix-packs-chip-x', 'data-fk': 'chip-' + index, 'aria-label': bxT('storefront.packs.remove_item_n', 'Remove item {n}, {name}', { n: index + 1, name: name }), onclick: function () { removeAt(index); } }, ['\u00d7']),
          ]);
        });
      }
      return [grid, el('ol', { class: 'brix-packs-picked', 'aria-label': bxT('storefront.packs.your_pack', 'Your pack') }, chips)];
    }

    // ── Minimal templates (Quantity Rail, Price List, Savings Ladder, Offer Rows) ──
    // Items are picked with chips: one row of chips per Shopify option (a round
    // photo chip when the option's values have their own variant photos).

    function chipFields(pack, slot, slotText, compact) {
      var m = model(pack);
      var values = state.slots[slot] || emptySelection(m.options);
      return el('div', { class: 'brix-packs-chiprows' }, m.options.map(function (option, index) {
        if (option.values.length === 1) return null;
        var choices = optionChoices(m.variants, m.options, values, index);
        return el('div', { class: 'brix-packs-chiprow', role: 'group', 'aria-label': slotText + ' ' + option.name }, [
          compact ? null : el('div', { class: 'brix-packs-chiprow-head' }, [el('span', { text: option.name }), el('b', { text: values[index] || bxT('storefront.packs.choose', 'Choose') })]),
          el('div', { class: 'brix-packs-chips' }, choices.map(function (choice, position) {
            var on = values[index] === choice.value;
            var img = m.photoOptions[index] ? valueImage(m, values, index, choice.value) : '';
            var note = choice.available ? '' : (choice.exists ? bxT('storefront.drawer.sold_out', 'Sold out') : bxT('storefront.packs.unavailable', 'Unavailable'));
            return el('button', {
              type: 'button', class: 'brix-packs-chipbtn' + (img ? ' has-img' : ''), 'aria-pressed': on ? 'true' : 'false', 'data-fk': 'c-' + slot + '-' + index + '-' + position,
              disabled: !choice.available, title: choice.value + (note ? ' \u2014 ' + note : ''), 'aria-label': option.name + ' ' + choice.value + (note ? ' (' + note + ')' : ''),
              onclick: function () { chooseOption(slot, index, choice.value); },
            }, img ? [el('img', { src: img, alt: '', loading: 'lazy', decoding: 'async' })] : [choice.value]);
          })),
        ]);
      }));
    }

    // The props every pack choice shares (a radio in a radiogroup).
    function tierRadio(pack, t, index, cls, selected, disabled) {
      return {
        type: 'button', class: cls, role: 'radio', 'aria-checked': selected ? 'true' : 'false', 'data-index': index, 'data-fk': 'tier-' + index,
        disabled: disabled, title: disabled ? (pack.available === false ? bxT('storefront.drawer.sold_out', 'Sold out') : bxT('storefront.packs.not_enough_stock', 'Not enough stock for this pack')) : null, tabindex: index === state.tierIndex ? '0' : '-1',
        onclick: function () { selectTier(index, false); },
        onkeydown: function (event) { onTierKey(event, index); },
      };
    }

    function percentOf(shown) {
      return shown.subtotal > 0 && shown.savings > 0 ? Math.round((shown.savings / shown.subtotal) * 100) : 0;
    }

    // Template · Quantity Rail: a segmented bar of pack sizes, the chosen pack's
    // price, and one circle per item; the chosen circle's option chips below.
    function renderRail(pack, tier, ctx) {
      var m = model(pack);
      var nodes = [];
      var bar = el('div', { class: 'brix-packs-rail', role: 'radiogroup', 'aria-label': ctx.label });
      pack.tiers.forEach(function (t, index) {
        var shown = ctx.shown(t, index);
        var pct = percentOf(shown);
        var props = tierRadio(pack, t, index, '', index === state.tierIndex, tierDisabled(pack, t));
        props['aria-label'] = tierName(t) + (pct ? ', ' + bxT('storefront.packs.save_pct', 'Save {pct}%', { pct: pct }) : '');
        bar.appendChild(el('button', props, [
          t.badge ? el('span', { class: 'brix-packs-badge', text: t.badge }) : null,
          el('b', { text: isCombo(pack) ? tierName(t) : String(t.quantity) }),
          el('small', { text: pct ? bxT('storefront.packs.save_pct', 'Save {pct}%', { pct: pct }) : (isCombo(pack) ? comboText(pack, t) : itemsText(t.quantity)) }),
        ]));
      });
      nodes.push(bar);
      if (!tier) return nodes;
      var shownNow = ctx.shown(tier, state.tierIndex);
      if (!money.hidden) {
        nodes.push(el('div', { class: 'brix-packs-railprice' }, [
          el('strong', { text: ctx.priceText(shownNow.price) }),
          ctx.showWas && shownNow.savings > 0 ? el('span', { class: 'brix-packs-was', text: ctx.numberText(shownNow.subtotal) }) : null,
          ctx.saveTextFor(shownNow) ? el('span', { class: 'brix-packs-save', text: ctx.saveTextFor(shownNow) }) : null,
          tier.quantity > 1 && !isCombo(pack) ? el('span', { class: 'brix-packs-each', text: bxT('storefront.packs.each', '{price} each', { price: money.format(shownNow.price / tier.quantity) }) }) : null,
        ]));
      }
      var includes = isCombo(pack) && tier.comboItems && tier.comboItems.length ? comboIncludes(tier) : null;
      if (ctx.noPicking) { if (includes) nodes.push(includes); return nodes; }
      // A Fixed Combo's shopper picks only this product's item; the rest are listed.
      var items = pickItems(pack, itemsFor(pack, tier));
      var left = items.length - readyCount(items);
      if (state.activeSlot >= items.length) state.activeSlot = 0;
      var circles = el('ol', { class: 'brix-packs-circles' });
      items.forEach(function (item, slot) {
        var src = slotImage(pack, state.slots[slot], item);
        var done = item.variant && !item.problem;
        circles.appendChild(el('li', null, [el('button', {
          type: 'button', class: 'brix-packs-circle', 'data-fk': 'circle-' + slot, 'data-state': slotTone(item), 'aria-pressed': slot === state.activeSlot ? 'true' : 'false',
          'aria-label': bxT('storefront.packs.item_n', 'Item {n}', { n: slot + 1 }) + (done ? ', ' + variantName(pack, item.variant) : ''),
          onclick: function () { state.activeSlot = slot; render(); },
        }, [
          el('span', { class: 'brix-packs-circle-img' }, [done || state.slots[slot].some(Boolean) ? photo(src, '') : '+']),
          el('span', { class: 'brix-packs-circle-name', text: done ? variantName(pack, item.variant) : bxT('storefront.packs.item_n', 'Item {n}', { n: slot + 1 }) }),
        ])]));
      });
      var active = items[state.activeSlot];
      var activeLabel = bxT('storefront.packs.item_n', 'Item {n}', { n: state.activeSlot + 1 });
      var problem = active ? problemText(pack, active, m) : '';
      nodes.push(el('div', { class: 'brix-packs-railitems', role: 'group', 'aria-label': bxT('storefront.packs.choose_your_items', 'Choose your items') }, [
        includes,
        el('div', { class: 'brix-packs-railhead' }, [
          el('b', { text: bxT('storefront.packs.your_items', 'Your items') }),
          el('span', { 'aria-live': 'polite', text: left ? bxT('storefront.packs.n_left', '{count} left to choose', { count: left }) : bxT('storefront.packs.all_set', 'All set') }),
        ]),
        circles,
        el('div', { class: 'brix-packs-picker' }, [
          chipFields(pack, state.activeSlot, activeLabel, false),
          problem ? el('p', { class: 'brix-packs-problem', text: problem }) : null,
        ]),
      ]));
      return nodes;
    }

    // Templates · Price List (plain rows) and Offer Rows (boxed rows with a % OFF tag).
    // The chosen row opens one line per item with that item's option chips.
    function renderRows(pack, ctx, offer) {
      var m = model(pack);
      var list = el('div', { class: offer ? 'brix-packs-orows' : 'brix-packs-list', role: 'radiogroup', 'aria-label': ctx.label });
      pack.tiers.forEach(function (t, index) {
        var shown = ctx.shown(t, index);
        var selected = index === state.tierIndex;
        var disabled = tierDisabled(pack, t);
        var pct = percentOf(shown);
        var save = ctx.saveTextFor(shown);
        var soldText = disabledText(pack, t);
        var sub = disabled ? soldText
          : isCombo(pack) ? comboText(pack, t)
          : offer ? (save || itemsText(t.quantity))
          : (t.quantity > 1 && !money.hidden ? bxT('storefront.packs.each', '{price} each', { price: money.format(shown.price / t.quantity) }) : itemsText(t.quantity));
        var row = el('button', tierRadio(pack, t, index, 'brix-packs-lrow', selected, disabled), [
          el('span', { class: 'brix-packs-radio', 'aria-hidden': 'true' }),
          el('span', { class: 'brix-packs-lname' }, [
            el('span', { class: 'brix-packs-ltitle' }, [
              tierName(t),
              offer && pct ? el('span', { class: 'brix-packs-off', text: bxT('storefront.packs.pct_off', '{pct}% OFF', { pct: pct }) }) : null,
              !offer && t.badge ? el('span', { class: 'brix-packs-badge', text: t.badge }) : null,
            ]),
            el('span', { class: 'brix-packs-lsub', text: sub }),
          ]),
          money.hidden || comboUnpriced(pack, t) ? null : el('span', { class: 'brix-packs-lprice' }, [
            el('strong', { text: ctx.priceText(shown.price) }),
            offer
              ? (ctx.showWas && shown.savings > 0 ? el('span', { class: 'brix-packs-was', text: ctx.numberText(shown.subtotal) }) : null)
              : (save ? el('span', { class: 'brix-packs-save', text: save }) : null),
          ]),
        ]);
        var item = el('div', { class: 'brix-packs-litem', 'data-selected': selected ? '1' : null }, [offer && t.badge ? el('span', { class: 'brix-packs-badge', text: t.badge }) : null, row]);
        var includes = selected && isCombo(pack) && t.comboItems && t.comboItems.length ? comboIncludes(t) : null;
        if (selected && (!ctx.noPicking || includes)) {
          var lines = el('div', { class: 'brix-packs-llines', role: 'group', 'aria-label': bxT('storefront.packs.choose_your_items', 'Choose your items') });
          (ctx.noPicking ? [] : pickItems(pack, itemsFor(pack, t))).forEach(function (entry, slot) {
            var label = bxT('storefront.packs.item_n', 'Item {n}', { n: slot + 1 });
            var problem = problemText(pack, entry, m);
            lines.appendChild(el('div', { class: 'brix-packs-lline', 'data-state': slotTone(entry) }, [
              el('span', { class: 'brix-packs-lnum', 'aria-hidden': 'true', text: String(slot + 1) }),
              chipFields(pack, slot, label, true),
              problem ? el('p', { class: 'brix-packs-problem', text: problem }) : null,
            ]));
          });
          if (includes) lines.appendChild(includes);
          item.appendChild(lines);
        }
        list.appendChild(bandWrap(item, ctx.bandOn(t, index, selected)));
      });
      return [list];
    }

    // Template · Savings Ladder: no pack to choose first. The shopper adds items
    // to a tray; the pack is the tier whose quantity equals the items added.
    function ladderMax(pack) {
      var max = 0;
      pack.tiers.forEach(function (t) { if (!tierDisabled(pack, t)) max = Math.max(max, Number(t.quantity) || 0); });
      return max;
    }
    function ladderSync(pack) {
      state.ladderMatch = false;
      for (var i = 0; i < pack.tiers.length; i += 1) {
        if (Number(pack.tiers[i].quantity) === state.picks.length && !tierDisabled(pack, pack.tiers[i])) { state.tierIndex = i; state.ladderMatch = true; return; }
      }
    }
    // The option whose values are shown as add tiles: the one with variant photos, else the last.
    function ladderTileOption(m) {
      for (var i = 0; i < m.options.length; i += 1) if (m.photoOptions[i]) return i;
      return m.options.length - 1;
    }
    function ladderVariantFor(m, values) {
      for (var i = 0; i < m.variants.length; i += 1) {
        var variant = m.variants[i];
        var match = true;
        for (var j = 0; j < m.options.length; j += 1) if (values[j] && variant.optionValues[j] !== values[j]) { match = false; break; }
        if (match) return variant;
      }
      return null;
    }
    function ladderAdd(pack, values) {
      var m = model(pack);
      for (var i = 0; i < m.options.length; i += 1) {
        if (!values[i]) { state.message = { type: 'info', text: bxT('storefront.packs.choose_first', 'Choose {name} first.', { name: m.options[i].name.toLowerCase() }) }; render(); return; }
      }
      var variant = m.options.length ? resolveVariant(m.variants, m.options, values) : m.variants[0];
      if (!variant) { state.message = { type: 'info', text: bxT('storefront.packs.combo_unavailable', 'This combination isn\u2019t available. Choose a different {option}.', { option: m.options[m.options.length - 1].name }) }; render(); return; }
      addPick(variant);
    }
    function renderLadder(pack, ctx) {
      var m = model(pack);
      var nodes = [];
      var max = ladderMax(pack);
      var count = state.picks.length;
      var tiers = pack.tiers.filter(function (t) { return !tierDisabled(pack, t); });
      var hits = tiers.filter(function (t) { return count >= Number(t.quantity); }).length;
      var fill = tiers.length > 1 && hits > 0 ? ((hits - 1) / (tiers.length - 1)) * 100 : 0;
      nodes.push(el('div', { class: 'brix-packs-ladder', 'aria-hidden': 'true' }, [
        el('div', { class: 'brix-packs-ladder-track' }, [el('span', { style: 'width:' + fill + '%' })]),
        el('ol', { class: 'brix-packs-ladder-nodes' }, tiers.map(function (t) {
          var pct = percentOf(ctx.shown(t, -1));
          return el('li', { class: 'brix-packs-ladder-node', 'data-hit': count >= Number(t.quantity) ? '1' : null }, [
            el('span', { class: 'brix-packs-ladder-dot', text: String(t.quantity) }),
            el('small', { text: pct ? '\u2212' + pct + '%' : bxT('storefront.packs.full_price', 'Full price') }),
          ]);
        })),
      ]));
      var next = null;
      tiers.forEach(function (t) { if (!next && Number(t.quantity) > count) next = t; });
      var nudge;
      if (!count) nudge = [bxT('storefront.packs.add_to_start', 'Add an item to start your pack')];
      else if (next) {
        var nextPct = percentOf(ctx.shown(next, -1));
        nudge = nextPct
          ? [bxT('storefront.packs.add_more_save', 'Add {count} more to save {pct}%', { count: next.quantity - count, pct: nextPct })]
          : [bxT('storefront.packs.add_more_for', 'Add {count} more for {name}', { count: next.quantity - count, name: tierName(next) })];
      } else nudge = [el('b', { text: bxT('storefront.packs.top_saving', 'Top saving unlocked') })];
      nodes.push(el('p', { class: 'brix-packs-nudge', role: 'status', 'aria-live': 'polite' }, nudge));

      var tray = el('ol', { class: 'brix-packs-tray', 'aria-label': bxT('storefront.packs.n_of_total_selected', '{done} / {total} selected', { done: count, total: max }) });
      for (var i = 0; i < max; i += 1) {
        (function (index) {
          var variant = state.picks[index] ? variantById(m, state.picks[index]) : null;
          if (!variant) { tray.appendChild(el('li', { class: 'brix-packs-cell', 'aria-hidden': 'true' }, ['+'])); return; }
          var name = variantName(pack, variant);
          tray.appendChild(el('li', { class: 'brix-packs-cell', 'data-full': '1' }, [
            photo(variant.image || pack.productImage, name),
            el('span', { class: 'brix-packs-cell-name', text: name }),
            el('button', { type: 'button', class: 'brix-packs-cell-x', 'data-fk': 'cell-' + index, 'aria-label': bxT('storefront.packs.remove_item_n', 'Remove item {n}, {name}', { n: index + 1, name: name }), onclick: function () { removeAt(index); } }, ['\u00d7']),
          ]));
        })(i);
      }
      nodes.push(tray);

      if (!state.ladderSel || state.ladderSel.length !== m.options.length) state.ladderSel = emptySelection(m.options);
      var full = count >= max;
      var chooser = el('div', { class: 'brix-packs-lnext', role: 'group', 'aria-label': bxT('storefront.packs.next_item', 'Next item') });
      if (!m.options.length) {
        var only = m.variants[0];
        chooser.appendChild(el('div', { class: 'brix-packs-ltiles' }, [el('button', { type: 'button', class: 'brix-packs-ltile', 'data-fk': 'tile-0', disabled: full || !only || !forSale(only), onclick: function () { ladderAdd(pack, []); } }, [
          el('span', { class: 'brix-packs-ltile-plus', 'aria-hidden': 'true' }, [icon('plus')]),
          el('span', { class: 'brix-packs-ltile-img' }, [photo(pack.productImage || (only && only.image), '')]),
          el('span', { class: 'brix-packs-ltile-name', text: bxT('storefront.packs.add_one', 'Add one') }),
        ])]));
      } else {
        var tileAt = ladderTileOption(m);
        m.options.forEach(function (option, index) {
          if (index === tileAt || option.values.length === 1) return;
          chooser.appendChild(el('div', { class: 'brix-packs-chiprow', role: 'group', 'aria-label': option.name }, [
            el('div', { class: 'brix-packs-chiprow-head' }, [el('span', { text: option.name }), el('b', { text: state.ladderSel[index] || bxT('storefront.packs.choose', 'Choose') })]),
            el('div', { class: 'brix-packs-chips' }, option.values.map(function (value, position) {
              return el('button', { type: 'button', class: 'brix-packs-chipbtn', 'aria-pressed': state.ladderSel[index] === value ? 'true' : 'false', 'data-fk': 'lc-' + index + '-' + position, onclick: function () { state.ladderSel[index] = value; state.message = null; render(); } }, [value]);
            })),
          ]));
        });
        var tileOption = m.options[tileAt];
        chooser.appendChild(el('div', { class: 'brix-packs-chiprow-head' }, [el('span', { text: tileOption.name })]));
        chooser.appendChild(el('div', { class: 'brix-packs-ltiles' }, tileOption.values.map(function (value, position) {
          var values = state.ladderSel.slice();
          values[tileAt] = value;
          var known = ladderVariantFor(m, values);
          var sellable = false;
          m.variants.forEach(function (variant) {
            var match = true;
            for (var j = 0; j < m.options.length; j += 1) if (values[j] && variant.optionValues[j] !== values[j]) { match = false; break; }
            if (match && forSale(variant)) sellable = true;
          });
          var img = valueImage(m, values, tileAt, value) || (known && known.image) || pack.productImage;
          return el('button', {
            type: 'button', class: 'brix-packs-ltile', 'data-fk': 'tile-' + position, disabled: full || !sellable,
            'aria-label': bxT('storefront.packs.add_x', 'Add {name}', { name: value }) + (sellable ? '' : ' (' + bxT('storefront.drawer.sold_out', 'Sold out') + ')'),
            onclick: function () { ladderAdd(pack, values); },
          }, [
            el('span', { class: 'brix-packs-ltile-plus', 'aria-hidden': 'true' }, [icon('plus')]),
            el('span', { class: 'brix-packs-ltile-img' }, [photo(img, '')]),
            el('span', { class: 'brix-packs-ltile-name', text: value }),
          ]);
        })));
      }
      nodes.push(chooser);

      if (count && !money.hidden) {
        var tier = state.ladderMatch ? pack.tiers[state.tierIndex] : null;
        var prices = state.picks.map(function (id) { var v = variantById(m, id); return v && v.price !== null && v.price !== undefined ? Number(v.price) : fallbackPrice(pack); });
        var shownNow = tier ? calc(prices, tier, money.decimals) : calc(prices, { discountType: 'none' }, money.decimals);
        nodes.push(el('div', { class: 'brix-packs-total' }, [
          el('span', { class: 'brix-packs-total-label', text: (tier ? tierName(tier) + ' \u00b7 ' : '') + itemsText(count) }),
          el('span', { class: 'brix-packs-total-price' }, [
            ctx.showWas && shownNow.savings > 0 ? el('span', { class: 'brix-packs-was', text: ctx.numberText(shownNow.subtotal) }) : null,
            el('strong', { text: ctx.priceText(shownNow.price) }),
          ]),
        ]));
      }
      return nodes;
    }

    // ── Offer band (customization.band) ──────────────────────────────────────

    function bandWrap(node, on) {
      if (!on) return node;
      var svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'brix-packs-band-svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      var wrap = el('div', { class: 'brix-packs-band' });
      wrap.appendChild(svg);
      wrap.appendChild(node);
      return wrap;
    }

    // Draw each band's text along a rounded rectangle through the middle of its
    // strip. Two copies of the text, each exactly one lap long, follow each other
    // round, so the loop never shows a seam.
    function mountBands() {
      state.bands = [];
      var section = root.querySelector('.brix-packs-widget');
      if (!section || !state.pack) return;
      var cfg = (state.pack.customization && state.pack.customization.band) || {};
      var label = bxText(typeof cfg.text === 'string' ? cfg.text.trim() : '', 'storefront.packs.band', 'Limited time offer');
      var size = Number(cfg.textSize) >= 8 && Number(cfg.textSize) <= 16 ? Number(cfg.textSize) : 10;
      var thick = Number(cfg.thickness) >= 12 && Number(cfg.thickness) <= 28 ? Number(cfg.thickness) : 18;
      var radius = parseFloat(getComputedStyle(section).getPropertyValue('--brix-packs-radius')) || 8;
      Array.prototype.forEach.call(section.querySelectorAll('.brix-packs-band'), function (band, at) {
        var svg = band.firstChild;
        var w = band.offsetWidth;
        var h = band.offsetHeight;
        if (!w || !h || !svg) return;
        // The strip is the band's padding (thinner round side-by-side cards than the setting).
        var strip = parseFloat(getComputedStyle(band).paddingTop) || thick;
        band.style.setProperty('--brix-packs-band-real', strip + 'px');
        var fontSize = Math.min(size, Math.round(strip * 0.62));
        var mid = strip / 2;
        var r = Math.max(2, Math.min(radius + mid, (h - strip) / 2, (w - strip) / 2));
        var x0 = mid; var y0 = mid; var x1 = w - mid; var y1 = h - mid;
        var d = 'M' + (x0 + r) + ',' + y0 + ' H' + (x1 - r) + ' A' + r + ',' + r + ' 0 0 1 ' + x1 + ',' + (y0 + r)
          + ' V' + (y1 - r) + ' A' + r + ',' + r + ' 0 0 1 ' + (x1 - r) + ',' + y1
          + ' H' + (x0 + r) + ' A' + r + ',' + r + ' 0 0 1 ' + x0 + ',' + (y1 - r)
          + ' V' + (y0 + r) + ' A' + r + ',' + r + ' 0 0 1 ' + (x0 + r) + ',' + y0 + ' Z';
        var lap = 2 * (x1 - x0 - 2 * r) + 2 * (y1 - y0 - 2 * r) + 2 * Math.PI * r;
        var unit = label.toUpperCase() + '\u2002\u00b7\u2002';
        var copies = Math.max(1, Math.round(lap / (unit.length * fontSize * 0.68)));
        var text = new Array(copies + 1).join(unit);
        var id = uid + '-band' + at;
        svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        svg.textContent = '';
        var path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('id', id);
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        svg.appendChild(path);
        var node = document.createElementNS(SVG_NS, 'text');
        node.setAttribute('font-size', String(fontSize));
        node.setAttribute('font-weight', '700');
        node.setAttribute('letter-spacing', '1');
        node.setAttribute('dominant-baseline', 'central');
        node.style.fill = 'var(--brix-packs-band-text,#ffffff)';
        var parts = [0, lap].map(function (offset) {
          var tp = document.createElementNS(SVG_NS, 'textPath');
          tp.setAttribute('href', '#' + id);
          tp.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + id);
          tp.setAttribute('startOffset', String(offset));
          tp.setAttribute('textLength', lap.toFixed(1));
          tp.setAttribute('lengthAdjust', 'spacing');
          tp.textContent = text;
          node.appendChild(tp);
          return tp;
        });
        svg.appendChild(node);
        state.bands.push({ a: parts[0], b: parts[1], lap: lap });
      });
      var speed = Number(cfg.speed);
      state.bandSpeed = isFinite(speed) && speed >= 0 && speed <= 80 ? speed : 30;
      var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (state.bands.length && state.bandSpeed > 0 && !still && !state.bandRaf && typeof requestAnimationFrame === 'function') state.bandRaf = requestAnimationFrame(bandTick);
      if (!state.bandWatch && typeof ResizeObserver === 'function') {
        var lastWidth = root.offsetWidth;
        state.bandWatch = new ResizeObserver(function () { if (root.offsetWidth !== lastWidth) { lastWidth = root.offsetWidth; mountBands(); } });
        state.bandWatch.observe(root);
      }
    }
    function bandTick(time) {
      if (!state.bands.length || !state.bandSpeed) { state.bandRaf = 0; return; }
      var moved = (time * state.bandSpeed) / 1000;
      state.bands.forEach(function (band) {
        var offset = -(moved % band.lap);
        band.a.setAttribute('startOffset', offset.toFixed(1));
        band.b.setAttribute('startOffset', (offset + band.lap).toFixed(1));
      });
      state.bandRaf = requestAnimationFrame(bandTick);
    }

    function render() {
      var active = document.activeElement;
      var focusKey = active && root.contains(active) ? active.getAttribute('data-fk') : null;
      var oldGrid = root.querySelector('.brix-packs-grid');
      var gridScroll = oldGrid ? oldGrid.scrollTop : 0; // kept so tapping + doesn't jump the list to the top
      root.textContent = '';
      var pack = state.pack;
      if (!pack || !state.data) return;
      var custom = pack.customization || {};
      var content = custom.content || {};
      var savingsCfg = custom.savings || {};
      var saveWord = bxText(savingsCfg.label && String(savingsCfg.label).trim(), 'storefront.packs.save', 'Save');
      // Amount style (customization.price): the merchant's own words around the price,
      // an optional number without the currency sign, and the struck-through price on/off.
      var priceCfg = custom.price || {};
      var hideSymbol = priceCfg.symbol === 'hide' && typeof money.plain === 'function';
      var pricePrefix = typeof priceCfg.prefix === 'string' ? priceCfg.prefix : '';
      var priceSuffix = typeof priceCfg.suffix === 'string' ? priceCfg.suffix : '';
      var showWas = priceCfg.showWas !== false;
      function numberText(value) { return hideSymbol ? money.plain(value) : money.format(value); }
      function priceText(value) { return (pricePrefix ? pricePrefix + ' ' : '') + numberText(value) + (priceSuffix ? ' ' + priceSuffix : ''); }
      // Amount tags a merchant can use in button text: {price} the Pack's total, {was} the total
      // before the discount, {saving}, {each} per item, {quantity} items, {pack} the offer's name.
      function labelWithTags(text, pack, tier) {
        var value = String(text == null ? '' : text);
        if (!tier || value.indexOf('{') < 0) return value;
        var totals = shownTier(pack, tier, state.tierIndex);
        var values = { price: numberText(totals.price), was: numberText(totals.subtotal), saving: numberText(totals.savings), each: numberText(tier.quantity ? totals.price / tier.quantity : totals.price), quantity: String(tier.quantity), pack: tierName(tier) };
        return value.replace(/{(price|was|saving|each|quantity|pack)}/g, function (match, key) { return values[key]; });
      }
      // Texts left at the Pack's English defaults follow the shopper's language ('' = none).
      var heading = content.heading ? bxText(content.heading, 'storefront.packs.heading', 'Choose Your Pack') : '';
      var subheading = content.subheading ? bxText(content.subheading, 'storefront.packs.subheading', 'Buy more and save more.') : '';
      var design = (custom.design && custom.design.preset) || 'slots';
      var layout = layoutFor(pack);
      var m = model(pack);
      var tier = pack.tiers[state.tierIndex];

      var section = el('section', { class: 'brix-packs-widget', dir: bxDir(), 'data-template': pack.template, 'data-design': design, 'data-layout': layout, 'data-mode': m.rules.sameVariant ? 'same' : 'mix', 'aria-label': heading || bxT('storefront.packs.packs', 'Packs') });
      applyCustomization(section, custom);
      if (!adminPreview && (matchThemeButtons(pack) || themeModeOn(pack))) applyThemeButtonLook(section);
      // Colors the merchant chose on top of the theme's look ('' = the theme's own).
      var themeColors = themeModeOn(pack) ? {
        add: { backgroundColor: content.themeAddBg, color: content.themeAddText, borderColor: content.themeAddBorder },
        buy: { backgroundColor: content.themeBuyBg, color: content.themeBuyText, borderColor: content.themeBuyBorder },
      } : null;
      if (themeColors) {
        [['--brix-packs-button', themeColors.add.backgroundColor], ['--brix-packs-button-text', themeColors.add.color], ['--brix-packs-add-border', themeColors.add.borderColor], ['--brix-packs-buy-bg', themeColors.buy.backgroundColor], ['--brix-packs-buy-text', themeColors.buy.color], ['--brix-packs-buy-border', themeColors.buy.borderColor]].forEach(function (pair) { if (pair[1]) section.style.setProperty(pair[0], pair[1]); });
      }

      section.appendChild(el('div', { class: 'brix-packs-head' }, [
        heading ? el('h2', { class: 'brix-packs-heading', text: heading }) : null,
        subheading ? el('p', { class: 'brix-packs-sub', text: subheading }) : null,
      ]));

      var discount = state.data.checkoutDiscount;
      if (state.data.preview && discount && !discount.verified) {
        section.appendChild(el('div', { class: 'brix-packs-preview', role: 'status', text: 'Preview only \u2014 ' + (discount.message || 'the checkout discount is not active') + ' Shoppers do not see this widget until it is, and this discount will not be applied at checkout.' }));
      }

      function saveTextFor(shown) {
        if (savingsCfg.visible === false || !(shown.savings > 0)) return null;
        if (savingsCfg.mode === 'save_percent' || money.hidden) return saveWord + ' ' + percentLabel(shown.subtotal, shown.savings);
        return saveWord + ' ' + money.format(shown.savings);
      }

      // Pack cards — one horizontal row of radio buttons. Image Variant Select
      // lists the packs as rows instead; the chosen row opens its item dropdowns.
      var rows = layout === 'image_slots';
      var cards = el('div', { class: rows ? 'brix-packs-stack' : 'brix-packs-cards', role: 'radiogroup', 'aria-label': heading || bxT('storefront.packs.choose_pack', 'Choose a pack') });
      // Quick Add Picker: nothing is chosen (and no grid shown) until the shopper picks a pack.
      // content.hideVariants: a Same Variant Pack shows just its offer cards; every item is
      // the variant selected on the product page (no item / option pickers). Mix & Match
      // Packs always need their pickers.
      var hideVars = hideVariantsFor(pack);
      var closed = layout === 'quick_add' && !state.open && !hideVars;
      var images = custom.images || {};
      var rowImage = rows && images.enabled !== false && pack.productImage ? pack.productImage : '';
      // Offer band: which packs get the moving-text strip (customization.band.target).
      var bandCfg = custom.band || {};
      function bandOn(t, index, selected) {
        if (bandCfg.enabled !== true || layout === 'rail' || layout === 'ladder') return false;
        if (bandCfg.target === 'all') return true;
        if (bandCfg.target === 'selected') return selected;
        return Boolean(t.badge && String(t.badge).trim());
      }
      // Something to pick: an option with two or more values (one-value options, e.g. "Free size", are pre-picked).
      var hasChoices = m.options.some(function (option) { return option.values.length > 1; });
      var minimal = layout === 'rail' || layout === 'list' || layout === 'ladder' || layout === 'offer_rows';
      var items, done, ready;
      if (minimal) {
        // Quantity Rail, Price List, Savings Ladder, Offer Rows: their own pack choice
        // and item pickers. Items are picked only when the product has options to pick.
        if (layout === 'ladder') { ladderSync(pack); tier = pack.tiers[state.tierIndex]; }
        var ctx = {
          label: heading || bxT('storefront.packs.choose_pack', 'Choose a pack'), shown: function (t, index) { return shownTier(pack, t, index); },
          priceText: priceText, numberText: numberText, showWas: showWas, saveTextFor: saveTextFor, noPicking: hideVars || !hasChoices, bandOn: bandOn,
        };
        var parts = layout === 'rail' ? renderRail(pack, tier, ctx) : layout === 'ladder' ? renderLadder(pack, ctx) : renderRows(pack, ctx, layout === 'offer_rows');
        parts.forEach(function (node) { section.appendChild(node); });
        items = tier ? itemsFor(pack, tier) : [];
        done = readyCount(items);
        ready = Boolean(tier) && items.length > 0 && done === items.length && (layout !== 'ladder' || state.ladderMatch);
        if (tier && !ready && layout !== 'ladder' && !tierDisabled(pack, tier)) section.appendChild(el('p', { class: 'brix-packs-hint', role: 'status', text: hintText(m, tier, items) }));
      } else {
      // Stack Cards: each card shows its quantity of product photos (at most 4).
      var stackSrc = layout === 'stack' ? (pack.productImage || (defaultVariant(m) && defaultVariant(m).image) || '') : '';
      pack.tiers.forEach(function (t, index) {
        var shown = shownTier(pack, t, index);
        var selected = !closed && index === state.tierIndex;
        var disabled = tierDisabled(pack, t);
        var save = saveTextFor(shown);
        var tierProps = {
          type: 'button', class: rows ? 'brix-packs-tier' : 'brix-packs-card', role: 'radio', 'aria-checked': selected ? 'true' : 'false', 'data-index': index, 'data-fk': 'tier-' + index,
          disabled: disabled, title: disabled ? (pack.available === false ? bxT('storefront.drawer.sold_out', 'Sold out') : bxT('storefront.packs.not_enough_stock', 'Not enough stock for this pack')) : null, tabindex: index === state.tierIndex ? '0' : '-1',
          onclick: function () { selectTier(index, false); },
          onkeydown: function (event) { onTierKey(event, index); },
        };
        if (rows) {
          var meta = isCombo(pack) ? comboText(pack, t) : itemsText(t.quantity) + (!money.hidden && shown.savings > 0 ? ' \u00b7 ' + bxT('storefront.packs.each', '{price} each', { price: money.format(shown.price / t.quantity) }) : '');
          var row = el('div', { class: 'brix-packs-stack-item', 'data-selected': selected ? '1' : null }, [
            el('button', shallow(tierProps, { 'data-image': rowImage ? '1' : null }), [
              el('span', { class: 'brix-packs-radio', 'aria-hidden': 'true' }),
              rowImage ? el('img', { class: 'brix-packs-img', src: rowImage, alt: '', loading: 'lazy', 'data-size': images.size || 'medium' }) : null,
              el('span', { class: 'brix-packs-content' }, [
                el('span', { class: 'brix-packs-title' }, [tierName(t), t.badge ? el('span', { class: 'brix-packs-badge', text: t.badge }) : null]),
                el('span', { class: 'brix-packs-meta', text: disabled ? disabledText(pack, t) : meta }),
              ]),
              el('span', { class: 'brix-packs-price' }, [
                !money.hidden && showWas && shown.savings > 0 ? el('span', { class: 'brix-packs-was', text: numberText(shown.subtotal) }) : null,
                money.hidden ? null : el('strong', { text: priceText(shown.price) }),
                save ? el('span', { class: 'brix-packs-save', text: save }) : null,
              ]),
            ]),
          ]);
          var comboList = isCombo(pack) && t.comboItems && t.comboItems.length ? comboIncludes(t) : null;
          if (selected && (!hideVars || comboList)) row.appendChild(el('div', { class: 'brix-packs-expand', role: 'group', 'aria-label': bxT('storefront.packs.choose_your_items', 'Choose your items') }, [hideVars ? null : renderImageSlots(pack, pickTier(pack, t), pickItems(pack, itemsFor(pack, t))), comboList]));
          cards.appendChild(bandWrap(row, bandOn(t, index, selected)));
          return;
        }
        var stackPhotos = null;
        if (layout === 'stack') {
          stackPhotos = el('span', { class: 'brix-packs-sphotos', 'aria-hidden': 'true' });
          var stackList = [];
          if (isCombo(pack)) {
            stackList.push(stackSrc);
            (t.comboItems || []).forEach(function (item) { for (var q = 0; q < item.quantity; q += 1) stackList.push((item.variant && item.variant.image) || ''); });
          } else {
            for (var k = 0; k < (Number(t.quantity) || 1); k += 1) stackList.push(stackSrc);
          }
          stackList.slice(0, 4).forEach(function (src) { stackPhotos.appendChild(el('span', null, [photo(src, '')])); });
        }
        cards.appendChild(bandWrap(el('button', tierProps, [
          t.badge ? el('span', { class: 'brix-packs-badge', text: t.badge }) : null,
          el('span', { class: 'brix-packs-card-check', 'aria-hidden': 'true' }),
          stackPhotos,
          el('span', { class: 'brix-packs-card-name', text: tierName(t) }),
          el('span', { class: 'brix-packs-card-count', text: isCombo(pack) ? comboText(pack, t) : itemsText(t.quantity) }),
          money.hidden ? null : el('span', { class: 'brix-packs-card-price' }, [
            el('strong', { text: priceText(shown.price) }),
            showWas && shown.savings > 0 ? el('span', { class: 'brix-packs-was', text: numberText(shown.subtotal) }) : null,
          ]),
          layout === 'stack' && !money.hidden && t.quantity > 1 && !isCombo(pack) ? el('span', { class: 'brix-packs-each', text: bxT('storefront.packs.each', '{price} each', { price: money.format(shown.price / t.quantity) }) }) : null,
          save ? el('span', { class: 'brix-packs-save', text: save }) : null,
          disabled ? el('span', { class: 'brix-packs-card-note', text: disabledText(pack, t) }) : null,
        ]), bandOn(t, index, selected)));
      });
      if (cards.querySelector('.brix-packs-band')) cards.classList.add('has-band');
      section.appendChild(cards);

      items = tier ? itemsFor(pack, tier) : [];
      done = readyCount(items);
      ready = !closed && Boolean(tier) && items.length > 0 && done === items.length;
      if (tier && closed) {
        section.appendChild(el('p', { class: 'brix-packs-hint', role: 'status', text: bxT('storefront.packs.choose_pack_first', 'Choose a pack to pick your items.') }));
      } else if (tier && (hideVars || (layout === 'stack' && !hasChoices))) {
        // Offer cards only; a hint appears just when the page's variant can't be bought.
        if (!ready && !tierDisabled(pack, tier)) section.appendChild(el('p', { class: 'brix-packs-hint', role: 'status', text: hintText(m, tier, items) }));
      } else if (tier && rows) {
        // The chosen row already shows the price and the item dropdowns.
        if (!ready && !tierDisabled(pack, tier)) section.appendChild(el('p', { class: 'brix-packs-hint', role: 'status', text: hintText(m, tier, items) }));
      } else if (tier) {
        var body = el('div', { class: 'brix-packs-body', 'aria-label': bxT('storefront.packs.choose_your_items', 'Choose your items'), role: 'group' });
        // Fixed Combo: the shopper picks only this product; the pack's other items are listed.
        var pTier = pickTier(pack, tier);
        var pItems = pickItems(pack, items);
        var pDone = readyCount(pItems);
        if (layout === 'quick_add') {
          body.appendChild(progress(m.rules.sameVariant ? progressTitle(m, pTier) : bxT('storefront.packs.choose_x', 'Choose {name}', { name: itemsText(pTier.quantity) }), pDone, pTier.quantity, bxT('storefront.packs.selected_n', 'Selected: {done} / {total}', { done: pDone, total: pTier.quantity })));
          renderQuickAdd(pack, pTier, pItems).forEach(function (node) { body.appendChild(node); });
        } else {
          body.appendChild(progress(isCombo(pack) ? tierName(tier) + ' \u2014 ' + bxT('storefront.packs.choose_your_item', 'Choose your item') : progressTitle(m, tier), pDone, pTier.quantity));
          body.appendChild(renderSlots(pack, pTier, pItems, custom));
        }
        if (isCombo(pack) && tier.comboItems && tier.comboItems.length) body.appendChild(comboIncludes(tier));
        section.appendChild(body);

        var shownCurrent = shownTier(pack, tier, state.tierIndex);
        section.appendChild(el('div', { class: 'brix-packs-total' }, [
          el('span', { class: 'brix-packs-total-label', text: tierName(tier) + ' \u00b7 ' + (isCombo(pack) ? comboText(pack, tier) : itemsText(tier.quantity)) }),
          money.hidden ? null : el('span', { class: 'brix-packs-total-price' }, [
            showWas && shownCurrent.savings > 0 ? el('span', { class: 'brix-packs-was', text: numberText(shownCurrent.subtotal) }) : null,
            el('strong', { text: priceText(shownCurrent.price) }),
          ]),
        ]));
        if (!ready && !tierDisabled(pack, tier)) section.appendChild(el('p', { class: 'brix-packs-hint', role: 'status', text: hintText(m, tier, items) }));
      }

      }

      if (content.promoText) section.appendChild(el('p', { class: 'brix-packs-promo', text: content.promoText }));
      if (state.message) section.appendChild(el('div', { class: 'brix-packs-msg', role: state.message.type === 'error' ? 'alert' : 'status', 'data-type': state.message.type, text: state.message.text }));

      var addDisabled = Boolean(state.busy) || !tier || tierDisabled(pack, tier) || !ready;
      var addButton = el('button', { type: 'button', class: 'brix-packs-add', 'data-fk': 'add-to-cart', disabled: addDisabled, onclick: function () { addToCart(false); }, text: state.busy === 'add' ? bxT('storefront.packs.adding', 'Adding\u2026') : (pack.available === false ? bxT('storefront.drawer.sold_out', 'Sold out') : labelWithTags(themeModeOn(pack) && content.themeAddLabel ? content.themeAddLabel : bxText(content.cta, 'storefront.packs.cta', 'Add Pack to Cart'), pack, tier)) });
      // Which buttons show (content.showAddToCart / showBuyNow). Buy Now checks out only this
      // Pack; the shopper's cart is left as it was. With every button switched off, Add to Cart
      // stays so a Pack is never unbuyable.
      var available = pack.available !== false;
      var under = underThemeOn(pack);
      var wantBuy = !under && buyNowOn(pack) && available;
      var wantAdd = !under && (content.showAddToCart !== false || !wantBuy);
      var buyButton = wantBuy ? el('button', { type: 'button', class: 'brix-packs-buy', 'data-fk': 'buy-now', disabled: addDisabled, onclick: function () { addToCart(true); }, text: state.busy === 'buy' ? bxT('storefront.packs.going_checkout', 'Going to checkout\u2026') : labelWithTags(themeModeOn(pack) && content.themeBuyLabel ? content.themeBuyLabel : bxText(content.buyNow, 'storefront.packs.buy_now', 'Buy Now'), pack, tier) }) : null;
      // Theme buttons mode: swap in shells of the theme's own buttons (see themeModeOn). Whatever
      // can't be drawn from a real theme button keeps BRIX's own working button, and the theme
      // editor says so.
      var themed = [];
      var themeNote = '';
      if (!adminPreview && themeModeOn(pack)) {
        var themeAdd = wantAdd ? findThemeAdd() : null;
        var themeBuy = wantBuy ? findThemeBuy() : null;
        if (themeAdd) {
          addButton = themeProxy(themeAdd, 'add', state.busy === 'add' ? bxT('storefront.packs.adding', 'Adding…') : (pack.available === false ? bxT('storefront.drawer.sold_out', 'Sold out') : (content.themeAddLabel ? labelWithTags(content.themeAddLabel, pack, tier) : themeLabel(themeAdd, labelWithTags(bxText(content.cta, 'storefront.packs.cta', 'Add Pack to Cart'), pack, tier)))), addDisabled, function () { addToCart(false); });
          themed.push(addButton);
        } else if (wantAdd) themeNote = "couldn't find your theme's Add to cart button, so the Pack uses BRIX's own button.";
        if (themeBuy) {
          buyButton = themeProxy(themeBuy, 'buy', state.busy === 'buy' ? bxT('storefront.packs.going_checkout', 'Going to checkout…') : (content.themeBuyLabel ? labelWithTags(content.themeBuyLabel, pack, tier) : themeLabel(themeBuy, labelWithTags(bxText(content.buyNow, 'storefront.packs.buy_now', 'Buy Now'), pack, tier))), addDisabled, function () { addToCart(true); });
          themed.push(buyButton);
        } else if (wantBuy) {
          // The theme has no Buy it now at all: show none. A wallet-only one can't buy a Pack: BRIX's own.
          var themeForm = productForm();
          if (!themeForm || !themeForm.querySelector('.shopify-payment-button, [data-shopify="payment-button"]')) buyButton = null;
          else themeNote = themeNote || "your theme's Buy it now is a wallet button that can't buy a Pack, so the Pack uses BRIX's own Buy Now.";
        }
        section.setAttribute('data-brix-theme-buttons', themeNote ? (themed.length ? 'partial' : 'fallback') : 'theme');
        if (themeNote) {
          if (window.console && console.warn) console.warn('[BRIX Packs] ' + themeNote);
          if (window.Shopify && window.Shopify.designMode) section.appendChild(el('p', { class: 'brix-packs-msg', role: 'status', 'data-type': 'info', text: 'BRIX Packs: ' + themeNote }));
        }
      }
      var mainButtons = [wantAdd ? addButton : null, buyButton].filter(Boolean);
      if (under && adminPreview) section.appendChild(el('p', { class: 'brix-packs-msg', 'data-type': 'info', text: "On your store, your theme's Add to cart and Buy it now buttons show under the Pack and buy the selected Pack." }));
      section.appendChild(el('div', { class: 'brix-packs-actions-col' }, [
        mainButtons.length > 1 ? el('div', { class: 'brix-packs-actions' }, mainButtons) : mainButtons[0] || null,
      ]));
      root.appendChild(section);
      themed.forEach(function (node) {
        syncThemeLook(node);
        var chosen = themeColors && themeColors[node.getAttribute('data-brix-theme-button')];
        if (chosen) Object.keys(chosen).forEach(function (prop) { if (chosen[prop]) node.style.setProperty(prop === 'backgroundColor' ? 'background-color' : prop === 'borderColor' ? 'border-color' : 'color', chosen[prop], 'important'); });
      });
      mountBands();
      var newGrid = root.querySelector('.brix-packs-grid');
      if (newGrid && gridScroll) newGrid.scrollTop = gridScroll;
      restoreFocus(focusKey);
      // Keep keyboard focus inside an open photo dropdown after re-rendering.
      if (state.openPicker !== null) {
        var list = root.querySelector('.brix-packs-pdd[data-open="1"] .brix-packs-pdd-list');
        var option = list && (list.querySelector('[aria-selected="true"]') || list.querySelector('[role="option"]'));
        if (option) option.focus();
      }
    }

    // Re-rendering replaces the DOM; keep keyboard focus on the same control
    // (or its closest replacement, e.g. "−" that became "+").
    function restoreFocus(focusKey) {
      if (!focusKey) return;
      var candidates = [focusKey, focusKey.replace(/^rm-/, 'add-'), focusKey.replace(/^chip-\d+$/, 'progress'), 'progress'];
      for (var i = 0; i < candidates.length; i += 1) {
        var target = root.querySelector('[data-fk="' + candidates[i] + '"]');
        if (target && !target.disabled) { target.focus(); return; }
      }
    }

    function hintText(m, tier, items) {
      for (var i = 0; i < items.length; i += 1) {
        if (items[i].problem && items[i].problem !== 'incomplete') return bxT('storefront.packs.needs_option', '{item} needs a different option before you can add this pack.', { item: m.rules.sameVariant ? bxT('storefront.packs.your_item', 'Your item') : bxT('storefront.packs.item_n', 'Item {n}', { n: i + 1 }) });
      }
      var left = items.length - readyCount(items);
      for (var j = 0; j < items.length; j += 1) {
        var open = items[j].comboItem;
        if (open && items[j].problem === 'incomplete' && !(items[0] && items[0].problem === 'incomplete')) {
          return open.optionName
            ? bxT('storefront.packs.choose_option_of', 'Choose the {option} of {name} to add this pack.', { option: open.optionName.toLowerCase(), name: open.title })
            : bxT('storefront.packs.choose_one_of', 'Choose your {name} to add this pack.', { name: open.title });
        }
      }
      if (m.rules.sameVariant) return bxT('storefront.packs.choose_item_to_add', 'Choose your item to add this pack.');
      return bxT('storefront.packs.choose_more', '{count, plural, one {Choose # more item to add this pack.} other {Choose # more items to add this pack.}}', { count: left });
    }

    function chooseOption(slot, index, value) {
      var values = state.slots[slot].slice();
      values[index] = value;
      state.slots[slot] = values;
      state.message = null;
      // Quantity Rail: once an item is complete, open the next item still to choose.
      if (layoutFor(state.pack) === 'rail') {
        var m = model(state.pack);
        var status = selectionStatus(m.variants, m.options, values);
        if (status.variant && !status.problem) {
          for (var step = 1; step < state.slots.length; step += 1) {
            var next = (slot + step) % state.slots.length;
            if (selectionStatus(m.variants, m.options, state.slots[next]).problem === 'incomplete') { state.activeSlot = next; break; }
          }
        }
      }
      render();
    }

    function addPick(variant) {
      var pack = state.pack;
      var tier = pack && pack.tiers[state.tierIndex];
      if (!tier) return;
      var m = model(pack);
      // Savings Ladder: the tray holds up to the biggest pack; the pack follows the count.
      var limit = layoutFor(pack) === 'ladder' ? ladderMax(pack) : tier.quantity;
      var reason = m.rules.sameVariant ? sameBlockReason(variant, tier) : pickBlockReason(state.picks, variant, { quantity: limit, allowDuplicates: m.rules.allowDuplicates });
      if (reason) { state.message = { type: 'info', text: blockText(reason, pack, variant) }; render(); return; }
      if (m.rules.sameVariant) {
        state.picks = [];
        for (var i = 0; i < tier.quantity; i += 1) state.picks.push(variant.id);
      } else {
        state.picks = state.picks.concat([variant.id]);
      }
      state.message = null;
      render();
    }

    function removePick(id) {
      if (model(state.pack).rules.sameVariant) state.picks = [];
      else {
        var at = state.picks.lastIndexOf(id);
        if (at >= 0) state.picks = state.picks.slice(0, at).concat(state.picks.slice(at + 1));
      }
      state.message = null;
      render();
    }

    function removeAt(index) {
      state.picks = state.picks.slice(0, index).concat(state.picks.slice(index + 1));
      state.message = null;
      render();
    }

    function selectTier(index, moveFocus) {
      var tier = state.pack.tiers[index];
      if (!tier || tierDisabled(state.pack, tier)) return;
      state.tierIndex = index;
      state.open = true;
      state.openPicker = null;
      state.activeSlot = 0;
      state.message = null;
      syncSelections(state.pack);
      render();
      if (moveFocus) {
        var node = root.querySelector('[data-fk="tier-' + index + '"]');
        if (node) node.focus();
      }
    }

    function onTierKey(event, index) {
      var keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (!keys[event.key]) return;
      event.preventDefault();
      var count = state.pack.tiers.length;
      for (var step = 1; step <= count; step += 1) {
        var next = (index + keys[event.key] * step + count * step) % count;
        if (!tierDisabled(state.pack, state.pack.tiers[next])) { selectTier(next, true); return; }
      }
    }

    // ── cart ─────────────────────────────────────────────────────────────────

    function notifyCartUpdated(detail) {
      CART_EVENTS.forEach(function (name) {
        try { document.dispatchEvent(new CustomEvent(name, { detail: detail })); window.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) { /* a theme listener threw \u2014 never block the cart flow */ }
      });
    }

    // One line per real variant with the number of units picked for it (e.g.
    // Black/M twice -> one line of quantity 2), all sharing one Pack group so
    // the checkout Function prices them together.
    function buildItems(pack, tier) {
      var properties = { _brix_pack_id: String(pack.id), _brix_pack_quantity: String(tier.quantity), _brix_pack_version: String(pack.version), _brix_pack_group: token() };
      // The pack's name for the cart drawer's pack card (display only; the Function never reads it):
      // the merchant's name for the pack, else for a Fixed Combo what's in it.
      var packName = tier.name || (isCombo(pack) ? comboText(pack, tier) : '');
      if (packName) properties._brix_pack_name = String(packName).slice(0, 120);
      var ids = itemsFor(pack, tier).map(function (item) { return item.variant.id; });
      return groupCartItems(ids).map(function (line) { return { id: Number(line.id), quantity: line.quantity, properties: properties }; });
    }

    function cartErrorMessage(response, body) {
      if (body && (body.description || body.message)) return String(body.description || body.message);
      if (response.status === 422) return bxT('storefront.packs.not_in_quantity', 'Some items are not available in that quantity. Try a smaller pack.');
      return bxT('storefront.packs.add_failed', 'Could not add the pack to your cart. Please try again.');
    }

    // Buy Now checks out ONLY the Pack, like Shopify's own Buy it now: it creates
    // a separate cart through the Storefront API (tokenless access allows cart
    // writes from the storefront) and goes to that cart's checkout. The shopper's
    // regular cart is never touched. Every line keeps its _brix_pack_* properties
    // (cart line attributes) so the Packs discount Function still applies.
    var STOREFRONT_API = '/api/2026-07/graphql.json';
    var CART_CREATE = 'mutation BrixPackBuyNow($input: CartInput!) { cartCreate(input: $input) { cart { checkoutUrl } userErrors { message } } }';

    function buyNowCart(items) {
      var input = {
        lines: items.map(function (item) {
          return {
            merchandiseId: 'gid://shopify/ProductVariant/' + item.id,
            quantity: item.quantity,
            attributes: Object.keys(item.properties).map(function (key) { return { key: key, value: item.properties[key] }; }),
          };
        }),
      };
      // Price the checkout in the shopper's market, like the page they're on.
      var country = window.Shopify && window.Shopify.country;
      if (/^[A-Z]{2}$/.test(country || '')) input.buyerIdentity = { countryCode: country };
      return fetch(STOREFRONT_API, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query: CART_CREATE, variables: { input: input } }) })
        .then(function (response) {
          return response.json().catch(function () { return null; }).then(function (body) {
            var result = body && body.data && body.data.cartCreate;
            var userError = result && result.userErrors && result.userErrors[0];
            if (userError && userError.message) throw new Error(userError.message);
            var url = result && result.cart && result.cart.checkoutUrl;
            if (!response.ok || !url) throw new Error(bxT('storefront.packs.checkout_failed', 'Could not start checkout for this pack. Please try again, or add it to your cart.'));
            return url;
          });
        });
    }

    // sections: theme cart sections rendered with the add (see showInThemeCart), as Dawn does.
    function addItems(items, sections) {
      var payload = { items: items };
      if (sections && sections.length) { payload.sections = sections; payload.sections_url = window.location.pathname; }
      return fetch(cartAddUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload) })
        .then(function (response) {
          return response.json().catch(function () { return null; }).then(function (body) {
            if (!response.ok) throw new Error(cartErrorMessage(response, body));
            return body;
          });
        });
    }

    // buyNow: check out just this Pack (see buyNowCart); otherwise add it to the cart.
    function addToCart(buyNow) {
      var pack = state.pack;
      var tier = pack && pack.tiers[state.tierIndex];
      if (!tier || state.busy) return;
      var items = itemsFor(pack, tier);
      if (readyCount(items) !== items.length) {
        state.message = { type: 'error', text: hintText(model(pack), tier, items) };
        render();
        return;
      }
      var lines = buildItems(pack, tier);
      if (adminPreview) {
        var m = model(pack);
        var summary = lines.map(function (line) { return variantName(pack, variantById(m, line.id)) + ' \u00d7 ' + line.quantity; }).join(', ');
        state.message = { type: 'info', text: 'Preview only \u2014 on your store this ' + (buyNow ? 'checks out just this pack: ' : 'adds to the cart: ') + summary + '.' };
        render();
        return;
      }
      state.busy = buyNow ? 'buy' : 'add';
      state.message = null;
      render();
      // The theme's cart is refreshed after the add unless the BRIX cart drawer is known to be on.
      var themeCart = !buyNow && window.__brixCartDrawerActive !== true;
      var before = themeCart ? cartLook() : null;
      var request = buyNow ? buyNowCart(lines) : addItems(lines, themeCart ? themeCartSections() : []);
      request
        .then(function (result) {
          var detail = { packId: pack.id, quantity: tier.quantity, items: buyNow ? lines : result && result.items, buyNow: Boolean(buyNow) };
          document.dispatchEvent(new CustomEvent('brix:packs:added', { detail: detail }));
          if (buyNow) { state.redirecting = true; window.location.assign(result); return; }
          state.message = { type: 'success', text: bxT('storefront.packs.added_to_cart', 'Added to your cart.') };
          notifyCartUpdated(detail);
          if (themeCart) showInThemeCart(root, lines, result, before);
        })
        .catch(function (error) {
          state.message = { type: 'error', text: error && error.message && error.message.indexOf('Failed to fetch') < 0 ? error.message : bxT('storefront.packs.offline', 'Could not reach the store. Check your connection and try again.') };
        })
        .then(function () { if (state.redirecting) return; state.busy = false; render(); });
    }

    // ── instance API ─────────────────────────────────────────────────────────

    function firstEnabledTier(pack) {
      for (var i = 0; i < pack.tiers.length; i += 1) if (!tierDisabled(pack, pack.tiers[i])) return i;
      return 0;
    }

    return {
      setData: function (data, locale) {
        // Priced packs (server or admin data): a set pack price that saves nothing here isn't offered.
        if (data && Array.isArray(data.packs)) {
          data = shallow(data, { packs: data.packs.map(function (pack) {
            var kept = (pack.tiers || []).filter(function (t) { return t.discountType !== 'set' || typeof t.savings !== 'number' || t.savings > 0; });
            return kept.length && kept.length !== (pack.tiers || []).length ? shallow(pack, { tiers: kept }) : pack;
          }) });
        }
        state.data = data;
        money = makeMoney(data.currency || { code: 'USD' }, locale);
      },
      packs: function () { return (state.data && state.data.packs) || []; },
      // Show `pack` for the theme's selected `variantId`. keep: the same Pack
      // with new settings (admin preview edits) — keep the shopper's choices.
      show: function (pack, variantId, keep) {
        var variantChanged = (variantId || null) !== themeVariant;
        themeVariant = variantId || null;
        if (!pack) { state.pack = null; render(); return; }
        if (keep || pack === state.pack) {
          var wasSame = state.pack ? model(state.pack).rules.sameVariant : null;
          state.pack = pack;
          if (state.tierIndex >= pack.tiers.length) state.tierIndex = firstEnabledTier(pack);
          // A new variant picked in the theme takes over a Same Variant Pack;
          // a Pack switched between Same Variant and Mix & Match starts over.
          var same = model(pack).rules.sameVariant;
          if ((variantChanged && seedsFromTheme(pack)) || wasSame !== same) seed(pack);
        } else {
          state.pack = pack;
          state.tierIndex = firstEnabledTier(pack);
          state.open = false;
          state.message = null;
          state.activeSlot = 0;
          state.ladderSel = [];
          seed(pack);
        }
        syncSelections(pack);
        render();
      },
      // Admin design thumbnails: show the second pack with one item chosen.
      demo: function () {
        var pack = state.pack;
        if (!pack || !pack.tiers.length) return;
        var m = model(pack);
        state.tierIndex = Math.min(1, pack.tiers.length - 1);
        state.open = true;
        syncSelections(pack);
        var first = m.variants.filter(forSale)[0];
        if (first && !m.rules.sameVariant) {
          state.slots[0] = first.optionValues.slice();
          state.picks = [first.id];
        }
        render();
      },
      // The theme's own Add to cart adds the selected Pack (content.themeAddsPack).
      addPack: function () { addToCart(false); },
      destroy: function () {
        document.removeEventListener('click', onDocumentClick);
        if (state.bandRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.bandRaf);
        if (state.bandWatch) state.bandWatch.disconnect();
        state.bands = []; state.bandRaf = 0; state.bandWatch = null;
        root.textContent = ''; state.pack = null;
      },
    };
  }

  // For the BRIX admin preview: render one Pack into `node`.
  //   config: { pack, currency: { code, locale }, locale?, checkoutDiscount?, demo? }
  function mount(node, config) {
    injectStyle();
    var widget = createWidget(node, { adminPreview: true });
    function apply(next, keep) {
      widget.setData({ packs: [next.pack], currency: next.currency, checkoutDiscount: next.checkoutDiscount || null, preview: false }, next.locale);
      widget.show(next.pack, next.variantId || null, keep);
      if (next.demo && !keep) widget.demo();
    }
    apply(config, false);
    return { update: function (next) { apply(next, true); }, destroy: function () { widget.destroy(); } };
  }

  window.BrixPacksWidget = { mount: mount, version: 2 };

  // ── storefront boot ────────────────────────────────────────────────────────

  var root = document.querySelector('[data-brix-packs-root]');
  if (!root || root.getAttribute('data-brix-packs-ready')) return;
  root.setAttribute('data-brix-packs-ready', '1');
  reopenCartAfterReload(); // a Pack was just added on a theme whose cart only shows it after a reload

  var api = (root.getAttribute('data-api') || '').replace(/\/$/, '');
  if (!api && scriptEl && scriptEl.src) {
    try { api = new URL(scriptEl.src).origin; } catch (e) { api = ''; }
  }
  var endpoint = root.getAttribute('data-endpoint') || (api ? api + '/api/packs-storefront' : '');
  var shop = root.getAttribute('data-shop');
  var productId = root.getAttribute('data-product-id');
  var preview = /[?&]brix_packs_preview=1\b/.test(location.search);
  var widget = null;
  var current = null;
  var lastVariant = null;
  var pageVariantIds = []; // every variant of the page's product (PHP data path)

  function currentVariantId() {
    var form = productForm();
    var input = form && form.querySelector('[name="id"]');
    if (input && input.value) return numericId(input.value);
    var fromUrl = new URLSearchParams(location.search).get('variant');
    return fromUrl ? numericId(fromUrl) : null;
  }

  // A same_variant Pack applies to whichever of its covered variants the
  // shopper currently has selected (scope='all' -> any variant of the
  // product; scope='selected' -> one of allowedVariantIds). A mix_match Pack
  // isn't tied to the page's variant selector at all — it composes its own
  // items — so it's offered independently of the currently selected variant.
  function matchesVariant(pack, variantId) {
    if (!variantId) return false;
    if (pack.variantScope === 'all') return true;
    var allowed = pack.allowedVariantIds || [];
    for (var i = 0; i < allowed.length; i += 1) if (numericId(allowed[i]) === variantId) return true;
    return false;
  }

  function packForVariant(packs, variantId) {
    if (!packs.length) return null;
    for (var i = 0; i < packs.length; i += 1) {
      if (packs[i].packType !== 'mix_match' && matchesVariant(packs[i], variantId)) return packs[i];
    }
    for (var j = 0; j < packs.length; j += 1) if (packs[j].packType === 'mix_match') return packs[j];
    // No packType (older cached response) and nothing else matched: fall back
    // to the previous single-pack behaviour rather than showing nothing.
    if (!variantId && packs.length === 1) return packs[0];
    return null;
  }

  // The theme's real product form. Themes like Dawn also render a hidden
  // "installment" form posting to /cart/add right under the price, so the first
  // match isn't safe: prefer a form with its own submit button.
  function productForm() {
    var forms = Array.prototype.slice.call(document.querySelectorAll('form[action*="/cart/add"]'));
    var real = forms.filter(function (form) {
      return !/installment/i.test((form.getAttribute('id') || '') + ' ' + (form.getAttribute('class') || '')) && form.querySelector('[name="add"], [type="submit"]');
    });
    return real[0] || forms[0] || null;
  }

  // 'below_price' (default) or 'custom'. Packs saved with the removed
  // "next to the buy buttons" choices show below the price.
  function placementOf(pack) {
    var position = pack && pack.customization && pack.customization.placement && pack.customization.placement.position;
    return position === 'custom' ? 'custom' : 'below_price';
  }

  // Common theme price blocks, most specific first (Dawn wraps its price in
  // #price-<section id>).
  var PRICE_SELECTORS = ['[id^="price-template"]', '[id^="ProductPrice"]', '.product__price', '.product-single__price', '.product-price', '.product__info-price', '.price__container', '[data-product-price]', '.price'];

  // The product's price block: searched from the product form outwards, so a
  // price in a recommendations section elsewhere on the page is never picked.
  // Returns the block's top-level element within the nearest container that
  // holds both the price and the product form, or null.
  function priceAnchor() {
    var form = productForm();
    if (!form) return null;
    var container = form.parentElement;
    for (var depth = 0; container && depth < 8; depth += 1) {
      for (var i = 0; i < PRICE_SELECTORS.length; i += 1) {
        var matches = container.querySelectorAll(PRICE_SELECTORS[i]);
        for (var m = 0; m < matches.length; m += 1) {
          var price = matches[m];
          if (form.contains(price) || root.contains(price) || price.contains(form)) continue;
          var block = price;
          while (block.parentElement && block.parentElement !== container) block = block.parentElement;
          return block;
        }
      }
      container = container.parentElement;
    }
    return null;
  }

  // below_price: right after the product price. custom: inside the "BRIX Packs
  // position" app block. When neither is found, above the buy buttons.
  // "Below the Pack": the block holding the theme's own Add to cart (findThemeAdd), so the Pack
  // sits right on top of the buttons it hands the Pack to (Silverline: the coupon slider and
  // stock pill sat between the Pack below the price and the buttons). Its form when it is
  // inside one (Dawn: before the product form, never inside it), else its buy-buttons row,
  // else its parent. null = the usual place.
  function themeButtonsAnchor() {
    var button = findThemeAdd();
    if (!button) return null;
    var inForm = button.closest('form');
    var anchor = inForm ? (inForm.closest('product-form') || inForm) : (button.closest('.product-form__buttons, [class*="buy-row"], [class*="buy-buttons"], [class*="buy_buttons"]') || button.parentElement);
    return anchor && anchor.parentNode && !anchor.contains(root) ? anchor : null;
  }

  function place(pack) {
    if (root.getAttribute('style')) root.removeAttribute('style'); // the embed's pre-placement spacing
    var slot = placementOf(pack) === 'custom' && document.querySelector('[data-brix-packs-slot]');
    if (slot) { if (root.parentNode !== slot) slot.appendChild(root); return; }
    var buttons = underThemeOn(pack) ? themeButtonsAnchor() : null;
    if (buttons) {
      if (root.nextElementSibling !== buttons) buttons.parentNode.insertBefore(root, buttons);
      return;
    }
    var price = priceAnchor();
    if (price && price.parentNode) {
      if (price.nextElementSibling !== root) price.parentNode.insertBefore(root, price.nextSibling);
      return;
    }
    var form = productForm();
    var anchor = form && (form.closest('product-form') || form);
    if (anchor && anchor.parentNode && root.nextElementSibling !== anchor) anchor.parentNode.insertBefore(root, anchor);
  }

  function setHidden(node, hidden) {
    if (hidden) { node.setAttribute('data-brix-packs-hidden', '1'); node.style.display = 'none'; }
    else if (node.getAttribute('data-brix-packs-hidden')) { node.removeAttribute('data-brix-packs-hidden'); node.style.display = ''; }
  }

  // Theme variant pickers (Dawn and other Online Store 2.0 themes, then older ones).
  var PICKER_SELECTORS = ['variant-selects', 'variant-radios', 'variant-picker', '.product-form__variants', '.product__variants', '.variant-picker', '.product-options', '.product-variants', '.selector-wrapper', '.swatch', '[data-variant-picker]', '[data-product-options]'];
  var QUANTITY_SELECTORS = ['quantity-input', '.product-form__quantity', '.product-form__input--quantity', '.product__quantity', '.quantity-selector', '.quantity'];
  var PRODUCT_INFO_SELECTORS = 'product-info, .product__info-container, .product__info-wrapper, .product-single__meta, .product__info, .product-info, [data-product-info]';

  // The block that holds the product's price, options and buy buttons.
  function productInfo(form) {
    return form.closest(PRODUCT_INFO_SELECTORS) || form.closest('.shopify-section') || form.parentElement || form;
  }

  // Every variant of the product can be bought through this Pack, so the
  // theme's own variant picker isn't needed while it shows.
  function coversAllVariants(pack) {
    if (!pack) return false;
    if (pack.variantScope === 'all') return true;
    if (!pageVariantIds.length) return false;
    var covered = (pack.variants || []).map(function (variant) { return String(variant.id); });
    return pageVariantIds.every(function (id) { return covered.indexOf(id) >= 0; });
  }

  // While a Pack is shown for the selected variant, the Pack's own button adds
  // it to the cart with the Pack's quantity, so the theme's quantity selector
  // and Add to cart button are hidden (and restored when no Pack applies).
  // The theme's variant picker goes too when the Pack offers every variant
  // (hidePicker) — the shopper picks their variants inside the Pack.
  function setThemeControlsHidden(hidden, hidePayment, hidePicker, keepTheme) {
    // content.showThemeButtons: the merchant keeps the theme's own Add to cart, Buy it now,
    // quantity box and variant picker next to the Pack (they add a single variant as usual).
    // keepTheme 'buttons': the theme's Add to cart adds the Pack, so only its buttons stay;
    // the quantity box (the Pack sets the quantity) and picker follow the usual rule.
    var hideQuantity = hidden && keepTheme !== 'all';
    hidePicker = hidePicker && keepTheme !== 'all';
    var pickerHidden = hidden;
    if (keepTheme) hidden = false;
    var form = productForm();
    if (!form) return;
    var info = productInfo(form);
    function outside(node) { return !root.contains(node) && !node.contains(root) && !node.contains(form); }
    // getAttribute, not form.id: the form contains <input name="id">, which
    // shadows the form's `id` property.
    var formId = form.getAttribute('id');
    var inputs = Array.prototype.slice.call(info.querySelectorAll('input[name="quantity"]')).concat(Array.prototype.slice.call(form.querySelectorAll('input[name="quantity"]')));
    if (formId) inputs = inputs.concat(Array.prototype.slice.call(document.querySelectorAll('input[name="quantity"][form="' + formId + '"]')));
    inputs.forEach(function (input) {
      if (root.contains(input)) return;
      var box = input.closest(QUANTITY_SELECTORS.join(',')) || input.parentElement;
      if (!box) return;
      box = box.closest('.product-form__input') || box;
      if (outside(box)) setHidden(box, hideQuantity);
    });
    Array.prototype.forEach.call(info.querySelectorAll(QUANTITY_SELECTORS.join(',')), function (box) {
      if (outside(box)) setHidden(box.closest('.product-form__input') || box, hideQuantity);
    });
    var buttons = Array.prototype.slice.call(form.querySelectorAll('[name="add"], button[type="submit"], input[type="submit"]'));
    if (formId) buttons = buttons.concat(Array.prototype.slice.call(document.querySelectorAll('[type="submit"][form="' + formId + '"]')));
    buttons.forEach(function (button) {
      if (button.closest('.shopify-payment-button, [data-shopify="payment-button"]') || root.contains(button)) return;
      setHidden(button, hidden);
    });
    // The theme's Buy it now (dynamic checkout) goes too when the Pack has its
    // own Buy Now, so there's one clear way to buy the Pack.
    Array.prototype.forEach.call(form.querySelectorAll('.shopify-payment-button, [data-shopify="payment-button"]'), function (node) {
      if (!root.contains(node)) setHidden(node, hidden && Boolean(hidePayment));
    });
    // Variant picker: the theme's picker elements, plus any visible option
    // control the theme keeps inside the form. The hidden <input name="id">
    // stays, so the page still knows its variant.
    var pickers = Array.prototype.slice.call(info.querySelectorAll(PICKER_SELECTORS.join(',')));
    Array.prototype.forEach.call(form.querySelectorAll('select[name="id"], select[name^="options["], input[type="radio"][name^="options["]'), function (control) {
      pickers.push(control.closest('fieldset, .product-form__input, .selector-wrapper') || control);
    });
    pickers.forEach(function (node) {
      if (outside(node)) setHidden(node, pickerHidden && Boolean(hidePicker));
    });
  }

  // false = hide the theme's buy controls; 'buttons' = keep its buttons (they buy the Pack);
  // 'all' = keep everything (the older "theme's Add to cart adds one plain item").
  function keepThemeFor(pack) {
    if (!themeButtonsOn(pack)) return false;
    return themeAddsPackOn(pack) ? 'buttons' : 'all';
  }

  function showFor(variantId) {
    var next = packForVariant(widget.packs(), variantId);
    // On a page the Pack is only also shown on (an extra product's), the theme's controls stay;
    // on its own page, which theme buttons stay (keepThemeFor).
    var ownPage = isMainPage(next);
    setThemeControlsHidden(Boolean(next) && ownPage, buyNowOn(next), ownPage && coversAllVariants(next) && !hideVariantsOn(next), keepThemeFor(next));
    if (next) place(next);
    current = next;
    widget.show(next, variantId);
  }

  // Is this the Pack's own product page? On an extra page it is shown on, the theme's buttons stay and the
  // Pack is an extra block (there the page's product is just one of the products the Pack can be filled from).
  function isMainPage(pack) {
    return !pack || !pack.productId || String(pack.productId) === String(productId);
  }

  // The Pack's products other than this page's (its main product on an extra page, and its extra products),
  // from the storefront's own /products/<handle>.js. { productId: data }; one that fails is simply missing.
  var productCache = {};
  function loadProduct(handle) {
    if (!productCache[handle]) {
      productCache[handle] = fetch('/products/' + encodeURIComponent(handle) + '.js', { headers: { Accept: 'application/json' } })
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(fromProductJs)
        .catch(function () { return null; });
    }
    return productCache[handle];
  }
  function loadOtherProducts(packs) {
    var wanted = {};
    (packs || []).forEach(function (pack) {
      if (!pack.shared && pack.productId && String(pack.productId) !== String(productId) && pack.productHandle) wanted[String(pack.productId)] = pack.productHandle;
      if (pack.packType === 'combo') {
        (pack.tiers || []).forEach(function (tier) {
          (tier.items || []).forEach(function (item) {
            if (item.handle && String(item.productId) !== String(productId)) wanted[String(item.productId)] = item.handle;
          });
        });
        return;
      }
      if (pack.packType !== 'mix_match') return;
      (pack.extraProducts || []).forEach(function (item) {
        if (item.handle && String(item.productId) !== String(productId)) wanted[String(item.productId)] = item.handle;
      });
    });
    var ids = Object.keys(wanted);
    return Promise.all(ids.map(function (id) { return loadProduct(wanted[id]); })).then(function (results) {
      var out = {};
      ids.forEach(function (id, index) { if (results[index]) out[id] = results[index]; });
      return out;
    });
  }

  function fail(message) {
    if (preview) {
      injectStyle();
      root.textContent = '';
      root.appendChild(el('div', { class: 'brix-packs-preview', role: 'alert', text: 'BRIX Packs preview: ' + message }));
    }
    if (window.console && console.warn) console.warn('[BRIX Packs] ' + message);
  }

  if (!shop || !productId || !endpoint) { fail('missing shop, product or API address.'); return; }

  // The page product's collections, for Packs used on whole collections (Packs.liquid).
  var collectionIds = (root.getAttribute('data-collection-ids') || '').split(',').map(numericId).filter(Boolean).slice(0, 50);
  var url = endpoint + (endpoint.indexOf('?') >= 0 ? '&' : '?') + 'shop=' + encodeURIComponent(shop) + '&productId=' + encodeURIComponent(productId) + (collectionIds.length ? '&collections=' + collectionIds.join(',') : '') + (preview ? '&preview=1' : '');
  fetch(url, { headers: withTunnelHeader(url, { Accept: 'application/json' }) })
    .then(function (response) { return response.json().then(function (body) { return { ok: response.ok, body: body }; }); })
    .then(function (result) {
      if (!result.ok || !result.body || !result.body.success) { fail((result.body && result.body.error) || 'the Packs service returned an error.'); return; }
      var data = result.body;
      if (data.pricing === 'client' && data.packs && data.packs.length) {
        var product = readPageProduct();
        if (!product) { fail('the product data from Packs.liquid is missing.'); return; }
        pageVariantIds = (product.variants || []).map(function (variant) { return String(variant.id); });
        return loadOtherProducts(data.packs).then(function (fetched) {
          data = priceOnPage(data, product, productId, fetched);
          if (!data.packs.length) data.reason = 'price_unverified';
          return data;
        });
      }
      return data;
    })
    .then(function (data) {
      if (!data) return;
      if (!data.packs || !data.packs.length) {
        if (preview) fail('no widget to show (' + (data.reason || 'no active Pack') + ').');
        return;
      }
      injectStyle();
      widget = createWidget(root, {});
      widget.setData(data);
      // The theme's Add to cart (a click, or Enter in the form) adds the selected Pack when
      // the merchant kept the theme's buttons. Capture phase, so it runs before the theme's
      // own handler. Buy it now / Shiprocket / GoKwik buttons are other apps' and aren't touched.
      // This product's add form: productForm(), or another /cart/add form holding the
      // selected variant (Silverline: <button type="submit" form="pdp-form"> sits outside
      // pdp-form, so productForm() finds a different form for the same product). A
      // quick-add for another product holds another variant and is left alone.
      function isProductForm(candidate, form) {
        if (!candidate || candidate === form) return Boolean(candidate);
        if (!/\/cart\/add/.test(candidate.getAttribute('action') || '')) return false;
        var idInput = candidate.querySelector('[name="id"]');
        return Boolean(idInput && idInput.value && numericId(idInput.value) === currentVariantId());
      }
      function themeAdd(event) {
        if (!current || !isMainPage(current) || !themeAddsPackOn(current)) return false;
        var form = productForm();
        if (!form) return false;
        if (event.type === 'submit') {
          if (!isProductForm(event.target, form)) return false;
        } else {
          var button = event.target && event.target.closest ? event.target.closest('[name="add"], button[type="submit"], input[type="submit"]') : null;
          if (!button || root.contains(button) || !(form.contains(button) || isProductForm(button.form, form))) return false;
          if (button.closest('.shopify-payment-button, [data-shopify="payment-button"]')) return false;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        widget.addPack();
        return true;
      }
      document.addEventListener('click', themeAdd, true);
      document.addEventListener('submit', themeAdd, true);
      lastVariant = currentVariantId();
      showFor(lastVariant);
      setInterval(function () {
        var variant = currentVariantId();
        if (variant !== lastVariant) { lastVariant = variant; showFor(variant); }
        else {
          var onOwnPage = Boolean(current) && isMainPage(current);
          setThemeControlsHidden(onOwnPage, buyNowOn(current), onOwnPage && coversAllVariants(current) && !hideVariantsOn(current), keepThemeFor(current)); // a theme re-render can bring them back
          if (onOwnPage && underThemeOn(current)) {
            // Another app placed itself between the Pack and the buttons (Silverline: the coupon slider).
            var buttonsBlock = themeButtonsAnchor();
            if (buttonsBlock && root.nextElementSibling !== buttonsBlock) place(current);
          }
          if (current && !root.isConnected) { place(current); } // a theme re-render replaced the block the Pack sat in
        }
      }, 700);
    })
    .catch(function () { fail('could not reach the Packs service.'); });
})();
