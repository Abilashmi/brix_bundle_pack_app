(function () {
  console.log('[CartDrawer] Script loaded ✓');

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

  // Merchant texts saved with an English default (the Cart Editor's or the
  // drawer's own) show in the shopper's language; their own words stay.
  function ccCheckoutName(saved, fallbackEn) {
    return bxText(bxText(saved || fallbackEn, 'storefront.drawer.checkout_now', 'Checkout Now'), 'storefront.drawer.checkout', 'Checkout');
  }
  function ccUpsellButtonText(saved) {
    return bxText(bxText(saved, 'storefront.upsell.add_to_cart', 'Add to cart'), 'storefront.drawer.add', 'Add');
  }
  function ccUpsellTitle(saved) {
    return bxText(bxText(saved, 'storefront.upsell.title', 'Recommended for you'), 'storefront.upsell.title_alt', 'Product Recommendations');
  }
  function ccAllUnlockedText(saved) {
    var s = String(saved || '').trim();
    if (s === '\ud83c\udf89 All Rewards Unlocked!') return '\ud83c\udf89 ' + bxT('storefront.progress.all_unlocked', 'All Rewards Unlocked!');
    return bxText(s, 'storefront.progress.all_unlocked', 'All Rewards Unlocked!');
  }
  // Footer trust badges: the built-in titles follow the shopper's language.
  var CC_TRUST_TEXT = {
    'free shipping': ['storefront.trust.free_shipping', 'Free Shipping'],
    'no extra costs': ['storefront.trust.no_extra_costs', 'No Extra Costs'],
    'easy returns': ['storefront.trust.easy_returns', 'Easy Returns'],
    'return with ease': ['storefront.trust.return_with_ease', 'Return with Ease'],
    'secure checkout': ['storefront.trust.secure_checkout', 'Secure Checkout'],
    'secure payment': ['storefront.trust.secure_payment', 'Secure Payment']
  };
  function ccTrustText(text) {
    var hit = CC_TRUST_TEXT[String(text || '').trim().toLowerCase()];
    return hit ? bxT(hit[0], hit[1]) : text;
  }
  function ccTrustBadges(cfg) {
    if (!cfg || !Array.isArray(cfg.items)) return cfg;
    return Object.assign({}, cfg, { items: cfg.items.map(function (it) { return Object.assign({}, it, { title: ccTrustText(it.title), subtitle: ccTrustText(it.subtitle) }); }) });
  }
  // A coupon card's button: the default "Apply" copies the code.
  function ccCouponButtonLabel(coupon, copied, bang) {
    if (copied) return bang ? bxT('storefront.coupon.copied_bang', 'Copied!') : bxT('storefront.common.copied', 'Copied');
    return !coupon.buttonText || coupon.buttonText === 'Apply' ? bxT('storefront.common.copy', 'Copy') : coupon.buttonText;
  }

  // Debug logging behind an explicit flag — enable via
  // window.__CC_DEBUG__ = true, window.CartNinjaDebug = true, or
  // ?cc_debug=1 in the URL. Silent by default so this never spams
  // merchant/customer consoles.
  var CC_DEBUG = window.__CC_DEBUG__ === true || window.CartNinjaDebug === true || /(?:^|[?&])cc_debug=1(?:&|$)/.test(location.search);
  function ccDebug() {
    if (!CC_DEBUG) return;
    console.log.apply(console, ['[CartDrawer debug]'].concat(Array.prototype.slice.call(arguments)));
  }
  // Coarser, milestone-level logging for the native-drawer-suppression
  // lifecycle specifically (Add-to-cart detected / Native cart detected /
  // Native drawer suppressed / etc.) — same on/off flag as ccDebug, just a
  // distinct prefix so these specific checkpoints are easy to grep for
  // separately from the more granular play-by-play ccDebug lines.
  function ccMilestone() {
    if (!CC_DEBUG) return;
    console.log.apply(console, ['[CART-NINJA]'].concat(Array.prototype.slice.call(arguments)));
  }
  // Counts every /cart/add(.js) request seen within a short window of a
  // single user action (ours or anyone else's, via the fetch/XHR patches
  // and our own explicit calls) so we can log exactly how many requests one
  // click produced — the clearest possible signal for "is this doubling."
  let _ccAddRequestCount = 0;
  let _ccAddRequestLogTimer = null;
  function ccCountAddRequest(source) {
    _ccAddRequestCount++;
    ccDebug('add-request counter: +1 from', source, '— running total for this action:', _ccAddRequestCount);
    if (_ccAddRequestLogTimer) clearTimeout(_ccAddRequestLogTimer);
    _ccAddRequestLogTimer = setTimeout(function () {
      ccMilestone('Total /cart/add.js requests for this action:', _ccAddRequestCount);
      _ccAddRequestCount = 0;
      _ccAddRequestLogTimer = null;
    }, 1500);
  }

  const container = document.getElementById('cc-root');
  if (!container) return;

  // Idempotent boot guard — the theme editor / dynamic section rendering can
  // re-insert this <script> tag (which re-executes it) without a full page
  // reload. Without this guard, every delegated listener below (submit,
  // click, fetch/XHR patches, MutationObservers) would be registered a
  // second time, and since browsers only fully suppress SAME-node listeners
  // via stopImmediatePropagation, a duplicate submit listener would double
  // the /cart/add.js POST on every Add to Cart click.
  //
  // Placed AFTER the #cc-root check so a genuinely-first init that happens
  // to run before the container exists doesn't permanently latch the guard
  // and block a real later init.
  //
  // This only skips *registration* of the delegated listeners — it does not
  // need to "rebind" anything for content, because everything below is
  // delegated on document/window, so newly-rendered DOM (new product forms,
  // new buttons) is automatically covered by the listeners already
  // registered on the first boot. The one exception is
  // ccWatchCartCount(), which attaches a MutationObserver per matched
  // element at call time — that's re-invoked separately on
  // shopify:section:load (see below), independent of this guard, and is
  // safe to call repeatedly since it self-guards via el._ccWatching.
  if (window.__CC_BOOTED__) {
    ccDebug('boot guard: already booted, skipping re-init (script re-executed)');
    if (typeof window.__CC_REBIND__ === 'function') window.__CC_REBIND__();
    return;
  }
  window.__CC_BOOTED__ = true;
  ccDebug('boot guard: first boot, initializing');

  const SHOP = container.getAttribute('data-shop');
  const CURRENCY_CODE = container.getAttribute('data-currency') || 'USD';
  // This app's own server, written by the app into the app metafield
  // brix.app_url and printed by the app embed (blocks/cart_drawer.liquid) as
  // data-api. Nothing else is called. The settings GET sends no custom headers,
  // so it needs no CORS preflight.
  const API_BASE = String(container.getAttribute('data-api') || '').replace(/\/+$/, '');
  if (!API_BASE) return;
  // Dev only: a free ngrok tunnel answers browser requests with its "You are about to visit" page
  // unless they carry this header (the app's CORS allows it). Production hosts get none, so the
  // settings GET (loadConfig) stays preflight-free there.
  const TUNNEL_HEADERS = (function () {
    try { return /(^|\.)ngrok(-free)?\.(app|dev|io)$/i.test(new URL(API_BASE).hostname) ? { 'ngrok-skip-browser-warning': '1' } : {}; } catch (e) { return {}; }
  })();
  const CONFIG_API = API_BASE + '/api/cart-drawer-storefront?shopdomain=' + encodeURIComponent(SHOP);
  const CLICK_API = API_BASE + '/api/cart-drawer-events?kind=click';
  const SESSION_API = API_BASE + '/api/cart-drawer-events?kind=session';

  // Client-generated session id (30-min rolling expiry) — visitor/session
  // approximation for the analytics module. Not a substitute for a real
  // consent-gated analytics pixel; see analytics plan decision D3.
  function ccGetOrCreateSessionId() {
    try {
      var idKey = 'cc_session_id';
      var expiryKey = 'cc_session_expiry';
      var now = Date.now();
      var existing = localStorage.getItem(idKey);
      var expiry = parseInt(localStorage.getItem(expiryKey) || '0', 10);
      if (existing && expiry > now) {
        localStorage.setItem(expiryKey, String(now + 30 * 60 * 1000));
        return existing;
      }
      var id = 'sess_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(idKey, id);
      localStorage.setItem(expiryKey, String(now + 30 * 60 * 1000));
      return id;
    } catch (e) {
      return 'sess_' + Date.now().toString(36);
    }
  }

  const CC_SESSION_ID = ccGetOrCreateSessionId();

  // Utility: Get currency symbol from code
  function getCurrencySymbol(code) {
    const symbols = {
      USD: '$', EUR: '€', GBP: '£', INR: '₹', JPY: '¥', AUD: 'A$', CAD: 'C$',
      CHF: 'CHF', CNY: '¥', SEK: 'kr', NZD: 'NZ$', MXN: '$', SGD: 'S$', HKD: 'HK$',
      NOK: 'kr', KRW: '₩', TRY: '₺', RUB: '₽', BRL: 'R$', ZAR: 'R', THB: '฿',
      MYR: 'RM', PHP: '₱', IDR: 'Rp', VND: '₫', KES: 'KSh', NGN: '₦', PKR: '₨',
      BDT: '৳', AED: 'د.إ', SAR: '﷼', QAR: '﷼'
    };
    return symbols[code] || code;
  }

  const CURRENCY_SYMBOL = getCurrencySymbol(CURRENCY_CODE);

  // Money is shown exactly as Shopify charges it, with the currency's own
  // decimals (USD/INR/EUR 2, JPY/KRW 0) — never rounded to a whole number,
  // or $45.90 would show as $46.
  const CURRENCY_DECIMALS = (function () {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency: CURRENCY_CODE }).resolvedOptions().maximumFractionDigits; } catch (e) { return 2; }
  })();
  const MONEY_NUMBER = (function () {
    var options = { minimumFractionDigits: CURRENCY_DECIMALS, maximumFractionDigits: CURRENCY_DECIMALS };
    try { return new Intl.NumberFormat(document.documentElement.lang || undefined, options); } catch (e) { return new Intl.NumberFormat('en', options); }
  })();
  // Account → Price display → "Hide decimals in prices" (window.__brixWholePrices,
  // printed by the app embed): whole amounts, display only.
  const WHOLE_NUMBER = (function () {
    var options = { minimumFractionDigits: 0, maximumFractionDigits: 0 };
    try { return new Intl.NumberFormat(document.documentElement.lang || undefined, options); } catch (e) { return new Intl.NumberFormat('en', options); }
  })();
  function formatMoney(amount) {
    var value = Number(amount);
    if (!isFinite(value)) value = 0;
    if (window.__brixWholePrices === true) return CURRENCY_SYMBOL + WHOLE_NUMBER.format(Math.round(value));
    return CURRENCY_SYMBOL + MONEY_NUMBER.format(value);
  }

  // Inline SVG paths matching Polaris icons used in the admin preview
  const CC_ICON_PATHS = {
    discount: '<path d="M3.25 5.5c0-1.242 1.007-2.25 2.25-2.25.414 0 .75.336.75.75s-.336.75-.75.75-.75.336-.75.75-.336.75-.75.75-.75-.336-.75-.75Z"/><path d="M12.78 7.22c.293.293.293.768 0 1.06l-4.5 4.5c-.293.293-.767.293-1.06 0-.293-.292-.293-.767 0-1.06l4.5-4.5c.293-.293.767-.293 1.06 0Z"/><path d="M9 8c0 .553-.448 1-1 1s-1-.447-1-1c0-.552.448-1 1-1s1 .448 1 1Z"/><path d="M12 13c.552 0 1-.447 1-1 0-.552-.448-1-1-1s-1 .448-1 1c0 .553.448 1 1 1Z"/><path d="M3.25 14.5c0 1.243 1.007 2.25 2.25 2.25.414 0 .75-.335.75-.75 0-.414-.336-.75-.75-.75s-.75-.335-.75-.75c0-.414-.336-.75-.75-.75s-.75.336-.75.75Z"/><path d="M16.75 14.5c0 1.243-1.007 2.25-2.25 2.25-.414 0-.75-.335-.75-.75 0-.414.336-.75.75-.75s.75-.335.75-.75c0-.414.336-.75.75-.75s.75.336.75.75Z"/><path d="M16.75 5.5c0-1.242-1.007-2.25-2.25-2.25-.414 0-.75.336-.75.75s.336.75.75.75.75.336.75.75.336.75.75.75.75-.336.75-.75Z"/><path d="M16 8.25c.414 0 .75.336.75.75v2c0 .415-.336.75-.75.75s-.75-.335-.75-.75v-2c0-.414.336-.75.75-.75Z"/><path d="M11 16.75c.414 0 .75-.335.75-.75 0-.414-.336-.75-.75-.75h-2c-.414 0-.75.336-.75.75 0 .415.336.75.75.75h2Z"/><path d="M4 8.25c.414 0 .75.336.75.75v2c0 .415-.336.75-.75.75s-.75-.335-.75-.75v-2c0-.414.336-.75.75-.75Z"/><path d="M11 4.75c.414 0 .75-.336.75-.75s-.336-.75-.75-.75h-2c-.414 0-.75.336-.75.75s.336.75.75.75h2Z"/>',
    gift: '<path d="M7.835 9.5h-.96c-.343 0-.625-.28-.625-.628 0-.344.28-.622.619-.622.242 0 .463.142.563.363l.403.887Z"/><path d="M10.665 9.5h.96c.343 0 .625-.28.625-.628 0-.344-.28-.622-.619-.622-.242 0-.463.142-.563.363l-.403.887Z"/><path fill-rule="evenodd" d="M8.5 4h-3.25c-1.519 0-2.75 1.231-2.75 2.75v2.25h1.25c.414 0 .75.336.75.75s-.336.75-.75.75h-1.25v2.75c0 1.519 1.231 2.75 2.75 2.75h3.441c-.119-.133-.191-.308-.191-.5v-2c0-.414.336-.75.75-.75s.75.336.75.75v2c0 .192-.072.367-.191.5h4.941c1.519 0 2.75-1.231 2.75-2.75v-2.75h-2.75c-.414 0-.75-.336-.75-.75s.336-.75.75-.75h2.75v-2.25c0-1.519-1.231-2.75-2.75-2.75h-4.75v2.25c0 .414-.336.75-.75.75s-.75-.336-.75-.75v-2.25Zm.297 3.992c-.343-.756-1.097-1.242-1.928-1.242-1.173 0-2.119.954-2.119 2.122 0 1.171.95 2.128 2.125 2.128h.858c-.595.51-1.256.924-1.84 1.008-.41.058-.694.438-.635.848.058.41.438.695.848.636 1.11-.158 2.128-.919 2.803-1.53.121-.11.235-.217.341-.322.106.105.22.213.34.322.676.611 1.693 1.372 2.804 1.53.41.059.79-.226.848-.636.059-.41-.226-.79-.636-.848-.583-.084-1.244-.498-1.839-1.008h.858c1.176 0 2.125-.957 2.125-2.128 0-1.168-.946-2.122-2.119-2.122-.83 0-1.585.486-1.928 1.242l-.453.996-.453-.996Z"/>',
    shipping: '<path fill-rule="evenodd" d="M4.75 4.5a.75.75 0 0 0 0 1.5h3.25a1 1 0 0 1 0 2h-4.75a.75.75 0 0 0 0 1.5h3a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 0 0 1.5h.458a2.5 2.5 0 1 0 4.78.75h3.024a2.5 2.5 0 1 0 4.955-.153 1.75 1.75 0 0 0 1.033-1.597v-1.22a1.75 1.75 0 0 0-1.326-1.697l-1.682-.42a.25.25 0 0 1-.18-.174l-.426-1.494a2.75 2.75 0 0 0-2.645-1.995h-6.991Zm2.75 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm8 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/>',
    star: '<path d="M11.128 4.123c-.453-.95-1.803-.95-2.256 0l-1.39 2.912-3.199.421c-1.042.138-1.46 1.422-.697 2.146l2.34 2.222-.587 3.172c-.192 1.034.901 1.828 1.825 1.327l2.836-1.54 2.836 1.54c.924.501 2.017-.293 1.825-1.327l-.587-3.172 2.34-2.222c.762-.724.345-2.008-.697-2.146l-3.2-.421-1.389-2.912Z"/>',
    percent: '<path fill-rule="evenodd" d="M11.527 3.327c-.6-1.306-2.455-1.306-3.054 0a1.68 1.68 0 0 1-2.112.874c-1.347-.5-2.66.813-2.16 2.16a1.68 1.68 0 0 1-.874 2.112c-1.306.6-1.306 2.455 0 3.054a1.68 1.68 0 0 1 .874 2.112c-.5 1.347.813 2.659 2.16 2.16a1.68 1.68 0 0 1 2.112.874c.6 1.306 2.455 1.306 3.054 0a1.68 1.68 0 0 1 2.112-.874c1.347.499 2.66-.813 2.16-2.16a1.68 1.68 0 0 1 .874-2.112c1.306-.6 1.306-2.455 0-3.054a1.68 1.68 0 0 1-.874-2.112c.5-1.347-.813-2.66-2.16-2.16a1.68 1.68 0 0 1-2.112-.874Zm-2.527 4.923a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm3.53.53-4 4a.75.75 0 1 1-1.06-1.06l4-4a.75.75 0 1 1 1.06 1.06Zm.47 3.47a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/>',
    cash: '<path d="M9.5 6.5a.75.75 0 0 1 1.5 0v.25h.75a.75.75 0 0 1 0 1.5h-2.25a.5.5 0 0 0 0 1h1a2 2 0 1 1 0 4v.25a.75.75 0 0 1-1.5 0v-.25h-.75a.75.75 0 0 1 0-1.5h2.25a.5.5 0 0 0 0-1h-1a2 2 0 1 1 0-4v-.25Z"/><path fill-rule="evenodd" d="M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-1.5 0a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0Z"/>',
    // ₹ in a ring (same paths as app/utils/coupon-style.shared.js).
    rupee: '<path d="M7.6 5.9h4.8a.6.6 0 0 1 0 1.2H7.6a.6.6 0 0 1 0-1.2Z"/><path d="M7.6 8.15h4.8a.6.6 0 0 1 0 1.2H7.6a.6.6 0 0 1 0-1.2Z"/><path d="M9.2 5.9a2.85 2.85 0 0 1 0 5.7H7.6a.6.6 0 0 1 0-1.2h1.6a1.65 1.65 0 0 0 0-3.3Z"/><path d="M8.35 11.25l.85-.85 3.1 3.3a.6.6 0 0 1-.87.83Z"/><path fill-rule="evenodd" d="M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-1.5 0a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0Z"/>',
  };
  function ccIconSvg(key, size, color) {
    const paths = CC_ICON_PATHS[key] || CC_ICON_PATHS.discount;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="' + size + '" height="' + size + '" fill="' + color + '" style="display:block;flex-shrink:0;">' + paths + '</svg>';
  }

  // Coupon card style values set by the merchant (Cart Editor → Coupon Slider):
  // only safe CSS goes into the style attributes.
  function ccHex(v) { return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()) ? v.trim() : null; }
  function ccPx(v, min, max) { const n = Number(v); return v === '' || v == null || !isFinite(n) ? null : Math.max(min, Math.min(max, Math.round(n))); }
  function ccWeight(v) { return /^[1-9]00$/.test(String(v || '')) ? String(v) : null; }
  function ccHttpsUrl(v) { return typeof v === 'string' && /^https:\/\/[^\s"'<>()]+$/.test(v.trim()) ? v.trim() : null; }

  // A coupon card's icon: hidden, the merchant's own image, or one of the SVGs.
  function ccCouponIcon(coupon, size, color) {
    if (coupon.iconShow === false) return '';
    const s = coupon.iconSize || size;
    if (coupon.iconImage) {
      return '<img src="' + escapeHtml(coupon.iconImage) + '" alt="" width="' + s + '" height="' + s + '" style="width:' + s + 'px;height:' + s + 'px;object-fit:contain;display:block;flex-shrink:0;">';
    }
    return ccIconSvg(coupon.iconKey, s, coupon.iconColor || color);
  }

  // The subtitle (description) font: merchant size / weight / colour over the card style's own.
  function ccCouponDescCss(coupon, size) {
    return 'font-size:' + (coupon.descFontSize || size) + 'px;'
      + (coupon.descFontWeight ? 'font-weight:' + coupon.descFontWeight + ';' : '')
      + (coupon.descColor ? 'color:' + coupon.descColor + ';opacity:1;' : '');
  }

  // Style fields shared by both coupon data paths.
  function ccCouponStyleFields(c) {
    return {
      descFontSize: ccPx(c.subFontSize ?? c.descFontSize, 6, 24),
      descFontWeight: ccWeight(c.subFontWeight ?? c.descFontWeight),
      descColor: ccHex(c.subColor ?? c.descColor),
      copiedBgColor: ccHex(c.copiedBgColor),
      copiedTextColor: ccHex(c.copiedTextColor),
      iconShow: c.iconShow !== false,
      iconImage: ccHttpsUrl(c.iconImage),
      iconColor: ccHex(c.iconColor),
      iconSize: ccPx(c.iconSize, 8, 48),
    };
  }

  let CONFIG = null;
  let COUPONS = [];
  let appliedCouponCodes = [];
  let _lastCopiedCode = null;
  let _ccConfigLoading = false;
  let _ccActive = false; // true only when drawer is fully configured and active
  let _ccCountdownInterval = null;
  // Rotating announcement bar: its timer, and the message showing (kept
  // across drawer redraws so a cart update doesn't jump back to the first).
  let _ccAnnInterval = null;
  let _ccAnnIndex = 0;
  // Timestamp of the most recent /cart/add call NOT made by us (i.e. seen
  // via the window.fetch/XHR monkeypatches below, which only observe calls
  // that go through the wrapped globals — our own add calls always use
  // originalFetch directly and never touch these). Some themes are built on
  // a component framework with a single global delegated 'submit' listener
  // registered on document; if that listener happens to be registered
  // before ours (same node, same capture phase — same-node listeners fire
  // in registration order regardless of stopImmediatePropagation, which
  // only stops listeners registered AFTER the one that called it), the
  // theme's own AJAX add-to-cart runs first, synchronously, before our
  // submit interceptor's code even starts — so by the time we check this
  // timestamp it's already been set, letting us skip our own duplicate
  // POST instead of adding the item a second time.
  let _ccExternalAddInFlightAt = 0;
  // The cart's item count as last seen (the poll and every drawer render), so
  // the poll never re-opens the drawer for an add the drawer already showed.
  let _ccSeenCount = -1;
  // The cart as Shopify last returned it (renders, poll), for Fast Add's
  // drawer drawn straight from the add's answer.
  let _ccLastCart = null;
  // Each drawer render gets a number. The first to finish draws and later
  // ones update it, but never one older than what is already drawn. (Only
  // the newest used to draw: on extrokids the add opened three renders at
  // once, the theme's slow /cart?view=ajax_side_cart held the newest one's
  // cart read for 1.5 s, and the drawer waited for it although an older
  // render already had the item.)
  let _ccRenderSeq = 0;
  let _ccDrawnSeq = 0;
  // Free gift lines (by line key) already drawn on this page: their pop-in
  // animation plays once (renderCartItemHtml).
  const _ccGiftKeysShown = new Set();
  // Phone footer: the price breakdown + footer note opened by the shopper
  // (renderSummaryHtml's "Details" toggle); kept across redraws.
  let _ccSummaryOpen = false;
  // Adds to cart still waiting for Shopify's answer: while one is, the drawer
  // isn't drawn from a cart that doesn't have the item yet (the add's own
  // answer opens it).
  let _ccAddsPending = 0;
  let _ccAddsPendingSince = 0;
  function ccAddStarted() { _ccAddsPending++; _ccAddsPendingSince = Date.now(); }
  // Adds whose answer the browser already reported (see ccWatchAddAnswers).
  let _ccAddsAnsweredEarly = 0;
  // false = this answer was already reported and opened the drawer: opening
  // again would bring it back after the shopper closed it.
  function ccAddEnded() {
    if (_ccAddsAnsweredEarly > 0) { _ccAddsAnsweredEarly--; return false; }
    _ccAddsPending = Math.max(0, _ccAddsPending - 1);
    return true;
  }
  // Add-to-cart transaction guard — a rapid double-click can fire two
  // separate, individually-legitimate 'submit' events before the theme has
  // a chance to disable the button, each of which would otherwise pass our
  // per-event checks (defaultPrevented/_ccExternalAddInFlightAt) cleanly
  // and produce two real POSTs. This flag makes the second submission, if
  // it arrives while the first is still in flight, a no-op instead —
  // prevented from navigating, but not re-added. Auto-resets on success,
  // failure, AND a hard timeout safety net, so a hung request can never
  // permanently block later, legitimate Add to Cart clicks.
  let _ccAddToCartInFlight = false;
  let _ccAddToCartInFlightSafetyTimer = null;
  function ccBeginAddToCartTransaction() {
    _ccAddToCartInFlight = true;
    if (_ccAddToCartInFlightSafetyTimer) clearTimeout(_ccAddToCartInFlightSafetyTimer);
    _ccAddToCartInFlightSafetyTimer = setTimeout(ccEndAddToCartTransaction, 8000);
  }
  function ccEndAddToCartTransaction() {
    _ccAddToCartInFlight = false;
    if (_ccAddToCartInFlightSafetyTimer) { clearTimeout(_ccAddToCartInFlightSafetyTimer); _ccAddToCartInFlightSafetyTimer = null; }
  }


  const CC_STORE_CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
  let _ccStoreCatalogCache = { ts: 0, candidateCatalog: [], detailsById: {} };
  let _ccStoreCatalogPromise = null;
  let _ccRewardSyncInFlight = false;
  // Set when a reward meant to be FREE turned out to be charged (the checkout
  // discount isn't active on this store). From then on this page load stops
  // adding free-priced rewards, so a shopper is never charged for a "free gift".
  let _ccFreeGiftUnavailable = false;

  // Per-tier progress-bar completion celebration — the moment a tier is
  // newly crossed, its own completion message (+ confetti, if enabled for
  // that tier) briefly replaces the "You're X left..." progress message,
  // then auto-advances to the next incomplete tier. Module-scoped (not
  // React state — this file is a plain script, not a component) so it
  // survives across the repeated renderDrawer() calls triggered by cart
  // changes. Mirrors CartPreview.jsx's own React-state version of the same
  // queue exactly.
  const CC_TIER_CELEBRATION_DURATION_MS = 2500;
  let _ccCelebratedTierIds = new Set();
  let _ccCelebrationQueue = [];
  let _ccCelebratingTierId = null;
  let _ccCelebrationTimer = null;
  // Confetti belongs to the moment a milestone is crossed, not to the
  // message: the last tier's message stays on screen, and the drawer redraws
  // on every cart change (e.g. removing one item while still past the
  // milestone), so firing on display re-popped it each time. This holds the
  // one tier whose crossing still owes its burst.
  let _ccConfettiTierId = null;
  let _ccAllUnlockedConfettiShown = false;
  // Which milestones this cart has already celebrated, kept per cart token so
  // moving to another page (which reloads this script) doesn't celebrate a
  // milestone the shopper reached earlier. A new cart gets a fresh token.
  const CC_CELEBRATED_KEY = 'brix_cc_celebrated';
  let _ccCelebrationLoadedFor = null;

  function ccLoadCelebrationState(token) {
    if (!token || _ccCelebrationLoadedFor === token) return;
    _ccCelebrationLoadedFor = token;
    try {
      const saved = JSON.parse(localStorage.getItem(CC_CELEBRATED_KEY) || 'null');
      if (saved && saved.token === token) {
        (saved.ids || []).forEach((id) => _ccCelebratedTierIds.add(id));
        _ccAllUnlockedConfettiShown = !!saved.allDone;
      }
    } catch (e) {}
  }

  function ccSaveCelebrationState(token) {
    if (!token) return;
    try {
      localStorage.setItem(CC_CELEBRATED_KEY, JSON.stringify({
        token,
        ids: Array.from(_ccCelebratedTierIds),
        allDone: _ccAllUnlockedConfettiShown,
      }));
    } catch (e) {}
  }

  // Clears the current celebration and forces a fresh render — the render
  // block's own detection logic (below, inside renderDrawer's progress-bar
  // section) is the ONLY place that picks the next queued tier back up and
  // decides whether to reschedule this timer, using that render's actual
  // pInfo.upcoming. Kept that way (rather than deciding here too) because
  // this function runs outside any render's closure and has no access to
  // pInfo — centralizing the decision in one place avoids the two ever
  // disagreeing about whether another tier is still incomplete.
  function ccAdvanceCelebrationQueue() {
    _ccCelebratingTierId = null;
    renderDrawer();
  }

  // Fills a merchant-authored Progress Message template with the current
  // remaining amount/item count/target. Unrecognized placeholders (or none
  // at all) are left exactly as typed — never throws. Mirrors the identical
  // function in CartPreview.jsx (kept in each file by hand rather than
  // shared: this is a standalone script tag on the storefront; that's a
  // bundled React admin page — genuinely separate JS runtimes).
  // Milestone positions, fill and money tags: a verbatim copy of
  // app/utils/progress-layout.shared.js (begin..end), checked by
  // tests/cart-drawer/progress-layout.test.mjs.
  /* progress-layout:begin */
  // Where each milestone sits (percent of the track), targets ascending.
  // lo..hi = the track's usable span; gap = the least space between two.
  function ccMilestonePositions(targets, lo, hi, gap) {
    var n = targets.length;
    if (!n) return [];
    var max = targets[n - 1] > 0 ? targets[n - 1] : 1;
    var room = n > 1 ? (hi - lo) / (n - 1) : 0;
    var g = Math.min(gap, room);
    var out = [];
    var i;
    for (i = 0; i < n; i++) {
      var p = Math.min(hi, Math.max(lo, (targets[i] / max) * 100));
      if (i > 0 && p < out[i - 1] + g) p = out[i - 1] + g;
      out.push(p);
    }
    if (out[n - 1] > hi) {
      out[n - 1] = hi;
      for (i = n - 2; i >= 0; i--) if (out[i] > out[i + 1] - g) out[i] = out[i + 1] - g;
    }
    return out;
  }

  // How full the bar is for `value`: 0 at 0, each milestone's position at its
  // target, 100 at (or past) the last target.
  function ccProgressFill(value, targets, positions) {
    var n = targets.length;
    if (!n || !(value > 0)) return 0;
    if (value >= targets[n - 1]) return 100;
    var prevT = 0;
    var prevP = 0;
    for (var i = 0; i < n; i++) {
      if (value < targets[i]) {
        var span = targets[i] - prevT;
        return span > 0 ? prevP + ((value - prevT) / span) * (positions[i] - prevP) : positions[i];
      }
      prevT = targets[i];
      prevP = positions[i];
    }
    return 100;
  }

  // Puts a formatted amount ("₹2,524.00") in place of `tag` ("{amount}"). A
  // currency sign the merchant typed right before the tag ("Add ₹{amount}")
  // is dropped when the amount already starts with it (it showed "₹₹2,524.00").
  function ccFillMoneyTag(text, tag, value) {
    var str = String(value);
    var sign = (str.match(/^[^\d\s,-]+/) || [''])[0]; // "Rs." keeps its dot
    var out = String(text);
    if (sign) out = out.split(sign + ' ' + tag).join(tag).split(sign + tag).join(tag);
    return out.split(tag).join(str);
  }
  /* progress-layout:end */

  function fillProgressMessageTemplate(template, vars) {
    // ccFillMoneyTag: "Add ₹{amount}" showed "₹₹2,524.00".
    return ccFillMoneyTag(ccFillMoneyTag(template, '{amount}', vars.amountStr), '{target}', vars.targetStr)
      .replace(/\{items\}/g, vars.itemsStr);
  }

  /* =================== CONFETTI POPUP =================== */
  function triggerConfetti() {
    setTimeout(() => {
      const drawer = document.getElementById('cc-drawer');
      if (!drawer) return;

      let canvas = document.getElementById('cc-confetti-canvas');
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = 'cc-confetti-canvas';
        canvas.style.position = 'absolute';
        canvas.style.top = '0';
        canvas.style.left = '0';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.pointerEvents = 'none';
        canvas.style.zIndex = '100'; // High enough to be over items but maybe under overlay text? Actually 100 is safe.
        drawer.appendChild(canvas);
      }

      const runConfetti = () => {
        const myConfetti = window.confetti.create(canvas, { resize: true, useWorker: true });
        // Double burst from right-side corners
        myConfetti({
          particleCount: 100,
          spread: 60,
          origin: { x: 1, y: 0.2 }, // Top right area
          colors: ['#2563eb', '#10b981', '#f59e0b']
        });
        myConfetti({
          particleCount: 100,
          spread: 60,
          origin: { x: 1, y: 0.8 }, // Bottom right area
          colors: ['#ef4444', '#8b5cf6', '#10b981']
        }).then(() => {
          // Clean up canvas after a few seconds
          setTimeout(() => {
            if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
          }, 3000);
        });
      };

      if (window.confetti) {
        runConfetti();
      } else {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/canvas-confetti@1.6.0/dist/confetti.browser.min.js';
        script.onload = runConfetti;
        document.head.appendChild(script);
      }
    }, 500); // 500ms delay for a responsive confetti burst
  }

  /* =================== LOAD CONFIG =================== */

  async function loadConfig() {
    _ccConfigLoading = true;
    try {
      const fetchOptions = {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...TUNNEL_HEADERS,
        },
      };

      // The drawer's coupons come with its settings (coupon_data); COUPONS stays
      // empty (BRIX Convert also read a separate coupons table, not part of this app).
      const configRes = await window.fetch(CONFIG_API, fetchOptions);

      if (!configRes || !configRes.ok) {
        throw new Error('Config API request failed');
      }

      const configJson = await configRes.json();

      if (configJson.status === 'success' && configJson.data) {
        const d = configJson.data;
        // The shop's Shiprocket switch (php_backend/integrations_admin.php),
        // published even when the BRIX drawer is off: BRIX COD's "Pay online"
        // (brix_cod.js) uses it on the theme's drawer and product pages too.
        window.__brixShiprocket = isEnabled(d.shiprocket_enabled);

        const cartActive =
          isEnabled(d.cartStatus) || isEnabled(d.cart_status) ||
          isEnabled(d.cartstatus) || isEnabled(d.status);

        if (!cartActive) {
          CONFIG = null;
          _ccActive = false;
          return;
        }

        CONFIG = {
          cartStatus: true,
          progress: parseProgressData(d),
          coupon: parseCouponData(d),
          upsell: parseUpsellData(d),
          checkoutButtonStyle: parseCheckoutButtonStyle(d),
          checkoutName: ccCheckoutName(d.checkoutName, 'Checkout Now'),
          checkoutFooterText: bxText(d.checkoutFooterText, 'storefront.drawer.footer_note', 'Shipping and taxes calculated at checkout'),
          // Internal per-shop switch (php_backend/integrations_admin.php),
          // off unless we've turned it on for this shop — see ccGoToCheckout.
          shiprocketEnabled: isEnabled(d.shiprocket_enabled),
          // Server (php_backend/save_cart_drawer.php) already intersects this
          // with the shop's plan — Free always sends true regardless of the
          // merchant's toggle. Default true here too so a fetch hiccup never
          // silently drops the badge.
          showWatermark: d.showWatermark !== false,
          announcement: {
            enabled: isEnabled(d.announcement_enabled),
            text: d.announcement_text || '',
            // Same rules as app/utils/announcement.shared.js messagesFromConfig.
            messages: ccAnnouncementMessages(d.announcement_messages, d.announcement_text),
            autoRotate: d.announcement_auto_rotate != null ? isEnabled(d.announcement_auto_rotate) : true,
            interval: Math.max(2, Math.min(15, parseInt(d.announcement_interval || 4, 10) || 4)),
            showArrows: d.announcement_show_arrows != null ? isEnabled(d.announcement_show_arrows) : true,
            bgColor: d.announcement_bg_color || '#4f46e5',
            textColor: d.announcement_text_color || '#ffffff',
            fontSize: parseInt(d.announcement_font_size || 14, 10),
            bold: isEnabled(d.announcement_bold),
            italic: isEnabled(d.announcement_italic),
            textAlign: d.announcement_text_align || 'center',
          },
          header: {
            title: d.header_title || 'Your Cart',
            bgColor: d.header_bg_color || '#f9fafb',
            textColor: d.header_text_color || '#000000',
            borderBottom: d.header_border_bottom != null ? isEnabled(d.header_border_bottom) : true,
          },
          design: {
            animation: d.design_animation || 'slide',
            borderRadius: parseInt(d.design_border_radius || 0, 10),
            shadow: d.design_shadow != null ? isEnabled(d.design_shadow) : true,
          },
          emptyCart: {
            message: d.empty_cart_message || 'Your cart is empty',
            showContinueShopping: d.empty_cart_show_continue_shopping != null ? isEnabled(d.empty_cart_show_continue_shopping) : true,
            showRecommendations: d.empty_cart_show_recommendations != null ? isEnabled(d.empty_cart_show_recommendations) : true,
          },
          countdown: parseCountdownData(d),
          banner: parseBannerData(d),
        };
        _ccActive = true;

        await enrichUpsellProducts(CONFIG.upsell);
        ccWarmCatalog();
        ccLearnBannerRatio(CONFIG.banner);
      } else {
        // API returned error / no record for this shop — fall back to defaults
        // so the drawer still works even if the merchant hasn't saved settings yet.
        if (!CONFIG) {
          CONFIG = {
            cartStatus: true,
            progress: { enabled: false, tiers: [], mode: 'amount', showOnEmpty: false, maxTarget: 1000, barBackgroundColor: '#e2e8f0', barForegroundColor: '#2563eb', borderRadius: 8, completionText: '🎉 All Rewards Unlocked!' },
            coupon: { enabled: false, selectedActiveCoupons: [], style: 'style-2', position: 'top', layout: 'grid', alignment: 'horizontal', title: { text: 'Apply Coupon', fontSize: 14, textColor: '#1e293b', alignment: 'left' }, couponOverrides: {}, allCouponDetails: [] },
            upsell: { enabled: false, manualRules: [], direction: 'vertical', layout: 'carousel', position: 'bottom', showOnEmptyCart: false, showIfInCart: false, limit: 3, buttonText: 'Add to cart', upsellTitle: { text: 'Recommended for you', color: '#111827', bold: false, italic: false, underline: false }, activeTemplate: 'grid' },
            announcement: { enabled: false, text: '', bgColor: '#4f46e5', textColor: '#ffffff', fontSize: 14 },
            header: { title: 'Your Cart', bgColor: '#f9fafb', textColor: '#000000', borderBottom: true },
            design: { animation: 'slide', borderRadius: 0, shadow: true },
            showWatermark: true,
          };
          _ccActive = true;
        }
      }
    } catch (e) {
      console.error('[CartDrawer] Config load FAILED:', e);
      // API failed — use minimal fallback so the drawer can still open
      if (!CONFIG) {
        CONFIG = {
          cartStatus: true,
          progress: { enabled: false, tiers: [], mode: 'amount', showOnEmpty: false, maxTarget: 1000, barBackgroundColor: '#e2e8f0', barForegroundColor: '#2563eb', borderRadius: 8, completionText: '🎉 All Rewards Unlocked!' },
          coupon: { enabled: false, selectedActiveCoupons: [], style: 'style-2', position: 'top', layout: 'grid', alignment: 'horizontal', title: { text: 'Apply Coupon', fontSize: 14, textColor: '#1e293b', alignment: 'left' }, couponOverrides: {}, allCouponDetails: [] },
          upsell: { enabled: false, manualRules: [], direction: 'vertical', layout: 'carousel', position: 'bottom', showOnEmptyCart: false, showIfInCart: false, limit: 3, buttonText: 'Add to cart', upsellTitle: { text: 'Recommended for you', color: '#111827', bold: false, italic: false, underline: false }, activeTemplate: 'grid' },
          announcement: { enabled: false, text: '', bgColor: '#4f46e5', textColor: '#ffffff', fontSize: 14 },
          header: { title: 'Your Cart', bgColor: '#f9fafb', textColor: '#000000', borderBottom: true },
          design: { animation: 'slide', borderRadius: 0, shadow: true },
        };
        _ccActive = true;
      }
    } finally {
      _ccConfigLoading = false;
    }
  }

  function parseJSON(val) {
    if (!val) return {};
    if (typeof val === 'object') return val;
    try {
      return JSON.parse(val);
    } catch (e) {
      return {};
    }
  }

  function isEnabled(val) {
    return val == 1 || val == '1' || val === true || val === 'true' || val === 'active' || val === 'enabled';
  }

  function coerceBoolean(val, defaultValue) {
    if (val === undefined || val === null) return defaultValue;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val === 1;
    if (typeof val === 'string') {
      const s = val.trim().toLowerCase();
      if (s === 'true' || s === '1' || s === 'yes' || s === 'enabled' || s === 'active') return true;
      if (s === 'false' || s === '0' || s === 'no' || s === 'disabled' || s === 'inactive') return false;
    }
    return defaultValue;
  }

  function normalizeUpsellDirection(raw) {
    const s = String(raw ?? '').trim().toLowerCase();
    if (s === 'horizontal' || s === 'row') return 'horizontal';
    if (s === 'vertical' || s === 'column' || s === 'block') return 'vertical';
    return 'vertical';
  }

  function normalizeUpsellLayout(raw) {
    const s = String(raw ?? '').trim().toLowerCase();
    if (s === 'grid') return 'grid';
    if (s === 'carousel') return 'carousel';
    return 'carousel';
  }

  function ccExtractNumericId(value) {
    if (value === undefined || value === null) return '';
    const s = String(value).trim();
    if (!s) return '';
    const match = s.match(/(\d+)(?:\?.*)?$/);
    return match ? match[1] : '';
  }

  function ccRewardVariantMap(raw) {
    let map = raw;
    if (typeof map === 'string') {
      try { map = JSON.parse(map); } catch (e) { map = null; }
    }
    const out = {};
    if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
    Object.keys(map).forEach((pid) => {
      const p = ccExtractNumericId(pid);
      const v = ccExtractNumericId(map[pid]);
      if (p && v) out[p] = v;
    });
    return out;
  }

  // The badge text on a reward line: the merchant's own text for the tier
  // that product belongs to, else FREE GIFT / REWARD. A text that says
  // "free" is only used on a line that really costs nothing.
  function ccRewardBadgeText(item, isFreeGift) {
    const fallback = isFreeGift ? bxT('storefront.reward.free_gift', 'FREE GIFT') : bxT('storefront.reward.reward', 'REWARD');
    const tiers = (CONFIG && CONFIG.progress && CONFIG.progress.tiers) || [];
    const pid = String(item.product_id);
    const tier = tiers.find((t) => t.badgeLabel && (t.products || []).some((p) => ccExtractNumericId(p) === pid));
    if (!tier) return fallback;
    if (!isFreeGift && /free/i.test(tier.badgeLabel)) return fallback;
    return tier.badgeLabel;
  }

  // The line under a free gift's title: the merchant's own text for the
  // tier that product belongs to (Cart Editor → Progress Bar → Gift note).
  function ccRewardNoteText(item) {
    const tiers = (CONFIG && CONFIG.progress && CONFIG.progress.tiers) || [];
    const pid = String(item.product_id);
    const tier = tiers.find((t) => t.noteLabel && (t.products || []).some((p) => ccExtractNumericId(p) === pid));
    return tier ? tier.noteLabel : bxT('storefront.reward.note', 'Added for reaching your milestone');
  }

  // Gifts the shopper took out with ✕: never put back in this cart (the
  // drawer used to add a missing gift again on the next redraw). Per cart
  // token, so a new cart offers it again.
  const CC_DECLINED_KEY = 'brixGiftDeclined';
  function ccDeclinedGifts() {
    const token = _ccLastCart && _ccLastCart.token;
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(CC_DECLINED_KEY) || 'null');
      if (saved && token && saved.token === token && Array.isArray(saved.ids)) return new Set(saved.ids.map(String));
    } catch (e) { /* storage blocked: only costs the gift coming back */ }
    return new Set();
  }
  function ccDeclineGift(productId) {
    const token = _ccLastCart && _ccLastCart.token;
    if (!token || !productId) return;
    const ids = ccDeclinedGifts();
    ids.add(String(productId));
    try { window.sessionStorage.setItem(CC_DECLINED_KEY, JSON.stringify({ token, ids: [...ids] })); } catch (e) { /* see above */ }
  }

  function ccClampInt(v, min, max, def) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
  }

  // The announcement messages: the stored JSON list when it has any, else the
  // single announcement_text (bars saved before rotation existed).
  function ccAnnouncementMessages(raw, text) {
    let list = raw;
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (e) { list = null; }
    }
    const clean = (Array.isArray(list) ? list : [])
      .map((m) => String(m == null ? '' : m).trim())
      .filter(Boolean)
      .slice(0, 10);
    if (clean.length) return clean;
    const single = String(text == null ? '' : text).trim();
    return single ? [single] : [];
  }

  function parseProgressData(d) {
    const data = parseJSON(d.progress_data || d.progressData);
    const enabled = isEnabled(d.progress_status) || isEnabled(d.progressStatus) || isEnabled(data.enabled);
    // Use the explicitly saved mode field first (matches what admin saves via handleSaveAll).
    // The admin's "By item count" option saves the string 'count', but every
    // check below (and in getProgressInfo) tests for 'quantity' — normalize
    // here so item-count tiers are compared against cart quantity instead of
    // silently falling back to cart total price.
    const rawMode = data.mode || (data.rewardsCalculation?.[0] === 'cartQuantity' ? 'quantity' : 'amount');
    const mode = rawMode === 'count' ? 'quantity' : rawMode;

    const rawTiers = Array.isArray(data.tiers) ? data.tiers : [];
    const parsedTiers = rawTiers
      .map((t) => {
        // Robustly parse target: try multiple fields, coerce to number.
        // The admin editor always writes the merchant's entered threshold
        // into minValue/minimumSpend (kept in sync on save/load) whether the
        // tier is an amount or an item-count target — minQuantity is a
        // legacy field that's never actually populated by the UI. Read
        // minValue/minimumSpend first regardless of mode so item-count tiers
        // don't fall through to a bogus default of 1.
        const target = parseFloat(t.minValue) || parseFloat(t.minimumSpend) || parseFloat(t.minQuantity) || parseFloat(t.target) || (mode === 'quantity' ? 1 : 0);
        return {
          id: t.id,
          target: target,
          title: t.title || '',
          rewardText: t.description || bxT('storefront.reward.reward_word', 'Reward'),
          // Raw, undefaulted description — used for the persistent per-tier
          // label (shown before AND after the tier is reached), so a tier
          // with no title/description never permanently shows the generic
          // "Reward" placeholder that rewardText falls back to above (that
          // fallback is only meant for the "Unlock: ..." banner text).
          description: t.description || '',
          // Merchant-authored template shown while this tier is NOT YET
          // reached — supports {amount}/{items}/{target} placeholders (see
          // fillProgressMessageTemplate below). Blank (including every tier
          // saved before this field existed) falls back to
          // "You're {amount} away from unlocking {tier title}!" at render time.
          progressMessage: t.progressMessage || '',
          // Per-tier completion celebration — shown briefly in place of the
          // progress message above the moment THIS tier is crossed, with
          // its own confetti setting, before advancing to the next
          // incomplete tier. Distinct from the bar-level completionText/
          // enableConfetti above, which is the persistent message once every
          // tier is done.
          completionMessage: t.completionMessage || '',
          confetti: t.confetti !== false,
          // The admin's ProductPickerModal saves this as `rewardProducts`;
          // some write paths (the AI-tool legacy sync) also mirror it as
          // `products`. `rewardProducts` wins: the editor used to leave
          // `products` as loaded ([] on a milestone that had no reward yet),
          // and `[] || rewardProducts` is [] — extrokids' ₹1300 gift was
          // never added. `products` only for blobs without `rewardProducts`.
          products: Array.isArray(t.rewardProducts) ? t.rewardProducts : (Array.isArray(t.products) ? t.products : []),
          // 'free' = the reward must really cost nothing at checkout, or it is not
          // given at all (see syncRewardProducts). Anything else = regular price.
          pricing: (t.rewardPricing || t.reward_pricing) === 'free' ? 'free' : 'regular',
          // The variant the merchant picked per reward product, as
          // { numericProductId: numericVariantId }; a product not listed gets
          // its first in-stock variant.
          variants: ccRewardVariantMap(t.rewardVariants || t.reward_variants),
          // The gift row's badge text ('' = FREE GIFT / REWARD).
          badgeLabel: String(t.rewardBadgeLabel || t.reward_badge_label || '').trim().slice(0, 30),
          // The line under a free gift's title ('' = "Added for reaching your milestone").
          noteLabel: String(t.rewardNote || t.reward_note || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          rewardType: t.rewardType || 'product',
          iconType: t.iconType || 'preset',
          // The admin's ProgressBarSection tier editor saves the icon key
          // under `icon` (defaultTier.icon, updateTier(...{icon: v})) — not
          // `iconPreset`, which only ever gets populated by the older
          // normalized/AI-tool write paths. Read `icon` first so a tier icon
          // picked in the current UI actually reaches the storefront instead
          // of silently falling back to 'gift' every time.
          iconPreset: t.icon || t.iconPreset || 'gift',
          iconCustomSvg: t.iconCustomSvg || '',
        };
      })
      .sort((a, b) => a.target - b.target);

    // Derive maxTarget: highest tier target, then saved maxTarget, then 1000
    const highestTier = parsedTiers.length > 0 ? Math.max(...parsedTiers.map((t) => t.target)) : 0;
    const maxTarget = highestTier > 0 ? highestTier : parseFloat(data.maxTarget) || 1000;


    return {
      enabled,
      mode,
      // Admin (CartEditorPage) and the AI sync both save this as
      // `showWhenEmpty`; `showOnEmpty` was never written, so reading only it
      // made the "Show on empty cart" toggle a no-op (always shown).
      showOnEmpty: coerceBoolean(data.showWhenEmpty ?? data.showOnEmpty ?? data.show_on_empty, true),
      // The Cart Editor saves colours under `colors.*`. The flat keys are from
      // older editors and used to be re-saved unchanged next to `colors`, so
      // reading them first made the colour pickers do nothing on the store.
      barBackgroundColor: data.colors?.background || data.barBackgroundColor || '#e5e7eb',
      barForegroundColor: data.colors?.fill || data.barForegroundColor || data.fill_color || '#10b981',
      iconColor: data.colors?.icon || data.iconColor || data.icon_color || data.colors?.fill || data.barForegroundColor || data.fill_color || '#2563eb',
      borderRadius: data.borderRadius || 8,
      completionText: ccAllUnlockedText(data.completionText || data.completionMessage || '🎉 All Rewards Unlocked!'),
      completionTextColor: data.colors?.message || data.completionTextColor || '#10b981',
      enableConfetti: data.enableConfetti ?? true,
      maxTarget: maxTarget,
      tiers: parsedTiers,
      // Hides only the small locked-state amount pill (e.g. "₹500") under
      // each not-yet-reached milestone icon — never the progress message or
      // the REACHED/title label.
      hideMilestoneAmount: data.hideMilestoneAmount === true,
      // Cart Editor → Progress Bar → "Keep visible while scrolling": pinned to
      // the top (or bottom, with placement bottom) of the drawer's item list.
      sticky: data.sticky === true,
      // The admin's ProgressBarSection saves this field as `position`
      // (defaultCartEditorState.body.progressBar.position) — `placement` is
      // never actually written, so without the `data.position` fallback the
      // storefront always rendered the bar at the top regardless of what the
      // merchant picked.
      placement: data.placement || data.position || 'top',
    };
  }

  function parseCountdownData(d) {
    const data = parseJSON(d.countdown_data || d.countdownData);
    const enabled = isEnabled(d.countdown_status) || isEnabled(d.countdownStatus) || isEnabled(data.enabled);
    return {
      enabled,
      mode: data.mode === 'fixed' || data.mode === 'loop' ? data.mode : 'session',
      hours: parseInt(data.hours || 0, 10),
      minutes: parseInt(data.minutes || 15, 10),
      label: bxText(data.label, 'storefront.timer.label', 'Offer expires in'),
      expiredLabel: bxText(data.expiredLabel, 'storefront.timer.expired', 'Offer expired!'),
      bgColor: data.bgColor || '#fef2f2',
      textColor: data.textColor || '#991b1b',
      accentColor: data.accentColor || '#dc2626',
      couponCode: data.couponMode === 'manual' ? (data.couponCode || null) : null,
    };
  }

  /* footer-extras:begin (copied from app/utils/cart-footer-extras.shared.js) */
  function createFooterExtras() {
    var HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
    var MAX_CARDS = 8;
    var MAX_BADGES = 4;

    var ICONS = {
      truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
      returns: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
      shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
      lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
      gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
      star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
      heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
      clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
      check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
      package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
      card: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
      support: '<path d="M3 11h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5Zm0 0a9 9 0 1 1 18 0m0 0v5a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3Z"/><path d="M21 16v2a4 4 0 0 1-4 4h-5"/>'
    };
    var ICON_OPTIONS = [
      { label: 'Truck (shipping)', value: 'truck' },
      { label: 'Returns', value: 'returns' },
      { label: 'Shield (secure)', value: 'shield' },
      { label: 'Lock', value: 'lock' },
      { label: 'Gift', value: 'gift' },
      { label: 'Star', value: 'star' },
      { label: 'Heart', value: 'heart' },
      { label: 'Clock', value: 'clock' },
      { label: 'Tick', value: 'check' },
      { label: 'Package', value: 'package' },
      { label: 'Card', value: 'card' },
      { label: 'Support', value: 'support' }
    ];

    // Built-in card logos, drawn small (48 x 30) as SVG so nothing is fetched.
    var F = 'font-family="Arial,Helvetica,sans-serif" font-weight="700"';
    var CARD_BODY = {
      visa: '<text x="24" y="20" text-anchor="middle" font-size="14" font-style="italic" fill="#1a1f71" ' + F + '>VISA</text>',
      mastercard: '<circle cx="19" cy="15" r="8" fill="#eb001b"/><circle cx="29" cy="15" r="8" fill="#f79e1b" fill-opacity=".9"/>',
      amex: '<rect x="4" y="5" width="40" height="20" rx="2" fill="#2e77bb"/><text x="24" y="19" text-anchor="middle" font-size="9" fill="#fff" ' + F + '>AMEX</text>',
      rupay: '<text x="24" y="19" text-anchor="middle" font-size="10" ' + F + '><tspan fill="#1c4aa3">Ru</tspan><tspan fill="#f58220">Pay</tspan></text>',
      upi: '<text x="24" y="19" text-anchor="middle" font-size="12" font-style="italic" fill="#3d3d3d" ' + F + '>UPI</text>',
      paypal: '<text x="24" y="19" text-anchor="middle" font-size="10" font-style="italic" ' + F + '><tspan fill="#253b80">Pay</tspan><tspan fill="#179bd7">Pal</tspan></text>',
      applepay: '<text x="24" y="19" text-anchor="middle" font-size="9" fill="#111" ' + F + '>Apple Pay</text>',
      gpay: '<text x="24" y="19" text-anchor="middle" font-size="10" ' + F + '><tspan fill="#4285f4">G</tspan><tspan fill="#5f6368"> Pay</tspan></text>'
    };
    var BRAND_OPTIONS = [
      { label: 'Visa', value: 'visa' },
      { label: 'Mastercard', value: 'mastercard' },
      { label: 'American Express', value: 'amex' },
      { label: 'RuPay', value: 'rupay' },
      { label: 'UPI', value: 'upi' },
      { label: 'PayPal', value: 'paypal' },
      { label: 'Apple Pay', value: 'applepay' },
      { label: 'Google Pay', value: 'gpay' }
    ];

    function esc(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }
    function num(v, def, min, max) {
      var n = parseFloat(v);
      if (!isFinite(n)) return def;
      return Math.max(min, Math.min(max, Math.round(n)));
    }
    function hex(v, def) { return typeof v === 'string' && HEX.test(v.trim()) ? v.trim() : def; }
    // '' is a real choice for backgrounds ("none").
    function hexOrEmpty(v, def) {
      if (v === '' || v === null) return '';
      return hex(v, def);
    }
    function https(v) {
      var s = typeof v === 'string' ? v.trim() : '';
      return /^https:\/\//i.test(s) && s.length <= 2000 ? s : '';
    }
    function pick(v, list, def) { return list.indexOf(v) >= 0 ? v : def; }
    function id() { return 'f' + Math.random().toString(36).slice(2, 8); }
    var JUSTIFY = { left: 'flex-start', center: 'center', right: 'flex-end' };

    function defaultCards() {
      return {
        enabled: false,
        align: 'left',
        height: 26,
        gap: 8,
        marginTop: 10,
        textSize: 12,
        textColor: '#374151',
        textBg: '#f3f4f6',
        items: [
          { id: 'c1', type: 'brand', brand: 'visa' },
          { id: 'c2', type: 'brand', brand: 'mastercard' }
        ]
      };
    }
    function defaultTrust() {
      return {
        enabled: false,
        placement: 'below',
        layout: 'stacked',
        iconSize: 26,
        iconColor: '#111827',
        titleSize: 11,
        titleColor: '#111827',
        titleBold: true,
        subSize: 10,
        subColor: '#6b7280',
        bgColor: '',
        borderColor: '',
        radius: 8,
        padding: 10,
        gap: 8,
        marginTop: 14,
        items: [
          { id: 't1', icon: 'truck', title: 'Free Shipping', subtitle: 'No Extra Costs' },
          { id: 't2', icon: 'returns', title: 'Easy Returns', subtitle: 'Return with Ease' },
          { id: 't3', icon: 'shield', title: 'Secure Checkout', subtitle: 'Secure Payment' }
        ]
      };
    }

    // Saved JSON (or nothing) -> a full, checked config. Missing keys = defaults.
    function cardsConfig(raw) {
      var d = defaultCards();
      var r = raw && typeof raw === 'object' ? raw : {};
      var items = [];
      var src = Array.isArray(r.items) ? r.items : d.items;
      for (var i = 0; i < src.length && items.length < MAX_CARDS; i++) {
        var it = src[i] || {};
        var type = pick(it.type, ['brand', 'image', 'text'], 'brand');
        if (type === 'brand') {
          if (!CARD_BODY[it.brand]) continue;
          items.push({ id: String(it.id || id()), type: 'brand', brand: it.brand });
        } else if (type === 'image') {
          var src2 = https(it.src);
          if (!src2) continue;
          items.push({ id: String(it.id || id()), type: 'image', src: src2 });
        } else {
          var text = String(it.text == null ? '' : it.text).slice(0, 24).trim();
          if (!text) continue;
          items.push({ id: String(it.id || id()), type: 'text', text: text });
        }
      }
      return {
        enabled: r.enabled === true || r.enabled === 1 || r.enabled === '1',
        align: pick(r.align, ['left', 'center', 'right'], d.align),
        height: num(r.height, d.height, 14, 48),
        gap: num(r.gap, d.gap, 2, 24),
        marginTop: num(r.marginTop, d.marginTop, 0, 40),
        textSize: num(r.textSize, d.textSize, 9, 20),
        textColor: hex(r.textColor, d.textColor),
        textBg: hexOrEmpty(r.textBg === undefined ? d.textBg : r.textBg, d.textBg),
        items: items
      };
    }
    function trustConfig(raw) {
      var d = defaultTrust();
      var r = raw && typeof raw === 'object' ? raw : {};
      var items = [];
      var src = Array.isArray(r.items) ? r.items : d.items;
      for (var i = 0; i < src.length && items.length < MAX_BADGES; i++) {
        var it = src[i] || {};
        var title = String(it.title == null ? '' : it.title).slice(0, 40).trim();
        var subtitle = String(it.subtitle == null ? '' : it.subtitle).slice(0, 60).trim();
        var image = https(it.iconImage);
        if (!title && !subtitle && !image) continue;
        items.push({
          id: String(it.id || id()),
          icon: ICONS[it.icon] ? it.icon : 'check',
          iconImage: image,
          title: title,
          subtitle: subtitle
        });
      }
      return {
        enabled: r.enabled === true || r.enabled === 1 || r.enabled === '1',
        placement: pick(r.placement, ['above', 'below'], d.placement),
        layout: pick(r.layout, ['stacked', 'inline'], d.layout),
        iconSize: num(r.iconSize, d.iconSize, 12, 56),
        iconColor: hex(r.iconColor, d.iconColor),
        titleSize: num(r.titleSize, d.titleSize, 8, 20),
        titleColor: hex(r.titleColor, d.titleColor),
        titleBold: r.titleBold === undefined ? d.titleBold : r.titleBold !== false,
        subSize: num(r.subSize, d.subSize, 8, 18),
        subColor: hex(r.subColor, d.subColor),
        bgColor: hexOrEmpty(r.bgColor === undefined ? d.bgColor : r.bgColor, d.bgColor),
        borderColor: hexOrEmpty(r.borderColor === undefined ? d.borderColor : r.borderColor, d.borderColor),
        radius: num(r.radius, d.radius, 0, 24),
        padding: num(r.padding, d.padding, 0, 24),
        gap: num(r.gap, d.gap, 0, 32),
        marginTop: num(r.marginTop, d.marginTop, 0, 40),
        items: items
      };
    }

    function iconSvg(name, size, color) {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="' + color + '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;flex-shrink:0;">' + (ICONS[name] || ICONS.check) + '</svg>';
    }
    function brandSvg(brand, height) {
      var w = Math.round(height * 1.6);
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 30" width="' + w + '" height="' + height + '" role="img" aria-label="' + esc(brand) + '" style="display:block;">'
        + '<rect x=".5" y=".5" width="47" height="29" rx="4" fill="#fff" stroke="#d1d5db"/>' + CARD_BODY[brand] + '</svg>';
    }

    // cfg must come from cardsConfig(). '' when off or empty.
    function cardsHtml(cfg) {
      if (!cfg || !cfg.enabled || !cfg.items.length) return '';
      var h = cfg.height;
      var out = '<div class="cc-pay-cards" data-cc-section="payment-cards" style="display:flex;flex-wrap:wrap;align-items:center;gap:' + cfg.gap + 'px;justify-content:' + JUSTIFY[cfg.align] + ';margin-top:' + cfg.marginTop + 'px;">';
      for (var i = 0; i < cfg.items.length; i++) {
        var it = cfg.items[i];
        if (it.type === 'brand') {
          out += '<span class="cc-pay-card" style="display:inline-flex;">' + brandSvg(it.brand, h) + '</span>';
        } else if (it.type === 'image') {
          out += '<img class="cc-pay-card" src="' + esc(it.src) + '" alt="" loading="lazy" style="height:' + h + 'px;width:auto;max-width:96px;object-fit:contain;display:block;">';
        } else {
          out += '<span class="cc-pay-card cc-pay-card--text" style="display:inline-flex;align-items:center;height:' + h + 'px;padding:0 10px;box-sizing:border-box;border-radius:4px;font-size:' + cfg.textSize + 'px;font-weight:600;line-height:1;white-space:nowrap;color:' + cfg.textColor + ';' + (cfg.textBg ? 'background:' + cfg.textBg + ';' : '') + '">' + esc(it.text) + '</span>';
        }
      }
      return out + '</div>';
    }

    // cfg must come from trustConfig(). '' when off or empty.
    function trustHtml(cfg) {
      if (!cfg || !cfg.enabled || !cfg.items.length) return '';
      var stacked = cfg.layout === 'stacked';
      // Above the Checkout button the space goes under the badges, else over them.
      var box = 'display:flex;gap:' + cfg.gap + 'px;margin-' + (cfg.placement === 'above' ? 'bottom' : 'top') + ':' + cfg.marginTop + 'px;padding:' + cfg.padding + 'px;border-radius:' + cfg.radius + 'px;'
        + (cfg.bgColor ? 'background:' + cfg.bgColor + ';' : '') + (cfg.borderColor ? 'border:1px solid ' + cfg.borderColor + ';' : '');
      var out = '<div class="cc-trust" data-cc-section="trust-badges" style="' + box + '">';
      for (var i = 0; i < cfg.items.length; i++) {
        var it = cfg.items[i];
        var icon = it.iconImage
          ? '<img src="' + esc(it.iconImage) + '" alt="" width="' + cfg.iconSize + '" height="' + cfg.iconSize + '" loading="lazy" style="width:' + cfg.iconSize + 'px;height:' + cfg.iconSize + 'px;object-fit:contain;display:block;flex-shrink:0;">'
          : iconSvg(it.icon, cfg.iconSize, cfg.iconColor);
        out += '<div class="cc-trust-item" style="flex:1 1 0;min-width:0;display:flex;' + (stacked ? 'flex-direction:column;align-items:center;text-align:center;' : 'flex-direction:row;align-items:center;text-align:left;justify-content:center;') + 'gap:' + (stacked ? 4 : 8) + 'px;">'
          + icon
          + '<div style="min-width:0;">'
          + (it.title ? '<div style="font-size:' + cfg.titleSize + 'px;font-weight:' + (cfg.titleBold ? 700 : 500) + ';line-height:1.25;color:' + cfg.titleColor + ';">' + esc(it.title) + '</div>' : '')
          + (it.subtitle ? '<div style="font-size:' + cfg.subSize + 'px;line-height:1.25;margin-top:1px;color:' + cfg.subColor + ';">' + esc(it.subtitle) + '</div>' : '')
          + '</div></div>';
      }
      return out + '</div>';
    }

    return {
      MAX_CARDS: MAX_CARDS,
      MAX_BADGES: MAX_BADGES,
      ICON_OPTIONS: ICON_OPTIONS,
      BRAND_OPTIONS: BRAND_OPTIONS,
      defaultCards: defaultCards,
      defaultTrust: defaultTrust,
      cardsConfig: cardsConfig,
      trustConfig: trustConfig,
      cardsHtml: cardsHtml,
      trustHtml: trustHtml,
      iconSvg: iconSvg,
      brandSvg: brandSvg
    };
  }
  const ccFooterExtras = createFooterExtras();
  /* footer-extras:end */

  function parseCheckoutButtonStyle(d) {
    const raw = d.checkout_button_style;
    if (!raw) return { backgroundColor: '#111827', textColor: '#ffffff', borderRadius: 12, fontSize: 15, paddingY: 16, mobileButtonType: 'standard', paymentCards: ccFooterExtras.cardsConfig(null), trustBadges: ccFooterExtras.trustConfig(null), sectionOrder: null, theme: null, continueShopping: ccContinueShopping(null), phoneLayout: ccDrawerLayout(null, 'phone'), desktopLayout: ccDrawerLayout(null, 'desktop') };
    const data = typeof raw === 'string' ? parseJSON(raw) : raw;
    const clampNum = (v, def, min, max) => { const n = parseInt(v, 10); return isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };
    return {
      backgroundColor: data.backgroundColor || '#111827',
      textColor: data.textColor || '#ffffff',
      borderRadius: data.borderRadius !== undefined ? parseInt(data.borderRadius, 10) : 12,
      // Text size and padding above/below the text, px (Cart Editor → Checkout Button).
      fontSize: clampNum(data.fontSize, 15, 12, 22),
      paddingY: clampNum(data.paddingY, 16, 8, 28),
      mobileButtonType: (data.mobileButtonType === 'swipe' || data.mobileButtonType === 'animated') ? data.mobileButtonType : 'standard',
      // Cards row and Trust badges under the Checkout button (Cart Editor → Cards / Trust Badges).
      paymentCards: ccFooterExtras.cardsConfig(data.paymentCards),
      trustBadges: ccFooterExtras.trustConfig(data.trustBadges),
      // Drag-and-drop order of the drawer's parts, null = each part's own position setting.
      sectionOrder: ccSectionOrder(data.sectionOrder),
      // Drawer colour theme (Cart Editor → Design → Colour theme), null = the white drawer.
      theme: ccDrawerTheme(data.theme),
      continueShopping: ccContinueShopping(data.continueShopping),
      phoneLayout: ccDrawerLayout(data.phoneLayout, 'phone'),
      desktopLayout: ccDrawerLayout(data.desktopLayout, 'desktop'),
    };
  }

  // Drawer colour theme: same rules as app/utils/drawer-theme.shared.js
  // (sanitizeDrawerTheme / drawerThemeCss): keep in step.
  var CC_THEME_PRESETS = {
    peach: ['#ffe3d8', '#ffd1e3'], sunset: ['#ffd6a5', '#ff9ebb'], ocean: ['#cde9ff', '#b9f3e4'], lavender: ['#e6ddff', '#ffd9f0'],
    mint: ['#d9f7e8', '#e8f5ff'], lemon: ['#fff6c9', '#ffe0b5'], rose: ['#ffe0ea', '#ffc9d9'], berry: ['#5b2a86', '#c0366f'],
    night: ['#1f2340', '#3b2a63'], forest: ['#123d2f', '#1f6b4f'], graphite: ['#2b2b33', '#4a4a57']
  };
  function ccThemeHex(v, def) {
    if (typeof v !== 'string' || !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v.trim())) return def;
    var h = v.trim().toLowerCase();
    if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    return h;
  }
  function ccDrawerTheme(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var a = parseInt(raw.angle, 10);
    var angle = isFinite(a) ? Math.max(0, Math.min(360, a)) : 160;
    var text = typeof raw.textColor === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw.textColor.trim()) ? ccThemeHex(raw.textColor, '') : '';
    var p = CC_THEME_PRESETS[raw.preset];
    if (p) return { preset: raw.preset, color1: p[0], color2: p[1], angle: angle, textColor: text };
    var color1 = ccThemeHex(raw.color1, '');
    if (!color1) return null;
    return { preset: 'custom', color1: color1, color2: raw.color2 ? ccThemeHex(raw.color2, '') : '', angle: angle, textColor: text };
  }
  function ccThemeBrightness(h) {
    var n = parseInt(h.slice(1), 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  }
  function ccDrawerThemeCss(theme) {
    if (!theme) return null;
    var b = theme.color2 ? (ccThemeBrightness(theme.color1) + ccThemeBrightness(theme.color2)) / 2 : ccThemeBrightness(theme.color1);
    var dark = b < 0.5;
    return {
      background: theme.color2 ? 'linear-gradient(' + theme.angle + 'deg, ' + theme.color1 + ', ' + theme.color2 + ')' : theme.color1,
      color: theme.textColor || (dark ? '#ffffff' : '#111827'),
      dark: dark
    };
  }
  // Paints the drawer with the theme after every draw (the footer and the
  // text drawn straight on the drawer follow it; cards keep their own colours).
  function ccApplyDrawerTheme() {
    var css = ccDrawerThemeCss(CONFIG.checkoutButtonStyle && CONFIG.checkoutButtonStyle.theme);
    var drawer = document.getElementById('cc-drawer');
    if (!css || !drawer) return;
    drawer.style.background = css.background;
    drawer.style.color = css.color;
    var footer = document.getElementById('cc-drawer-footer');
    if (footer) {
      footer.style.background = 'transparent';
      footer.style.borderTopColor = css.dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.08)';
    }
    // The progress bar, coupon and upsell sections paint white themselves: let the theme show through.
    var panels = drawer.querySelectorAll('.cc-progress-section, .cc-coupon-section, .cc-upsell-section');
    for (var j = 0; j < panels.length; j++) panels[j].style.background = 'transparent';
    var texts = drawer.querySelectorAll('.cc-items-head p, .cc-footer-note, [data-cc-section="empty"] p, .bxcd-summary__label:not(.bxcd-summary__label--saving), .bxcd-summary__value:not(.bxcd-summary__value--saving)');
    for (var i = 0; i < texts.length; i++) texts[i].style.color = css.color;
  }

  // Drag-and-drop order of the drawer's parts (Cart Editor preview: drag any
  // part), saved as checkout_button_style.sectionOrder = { main, footer }. Same
  // rules as app/utils/section-order.shared.js sanitizeSectionOrder: keep in step.
  var CC_SECTION_ZONES = {
    main: ['header', 'announcement', 'countdown', 'progress', 'coupons', 'banner', 'upsell', 'items'],
    footer: ['summary', 'continue', 'checkout', 'cards', 'trust']
  };
  function ccSectionOrder(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var src = {
      main: Array.isArray(raw.main) ? raw.main : [].concat(Array.isArray(raw.top) ? raw.top : [], Array.isArray(raw.body) ? raw.body : []),
      footer: Array.isArray(raw.footer) ? raw.footer : []
    };
    var out = {};
    Object.keys(CC_SECTION_ZONES).forEach(function (zone) {
      var valid = CC_SECTION_ZONES[zone];
      var seen = [];
      src[zone].forEach(function (k) { if (valid.indexOf(k) >= 0 && seen.indexOf(k) < 0) seen.push(k); });
      valid.forEach(function (k) { if (seen.indexOf(k) < 0) seen.push(k); });
      out[zone] = seen;
    });
    return out;
  }
  // Puts the drawn parts in the saved order with CSS `order` (the drawer, its
  // body and its footer are flex columns). The header / announcement / countdown
  // that lead the list stay above the body; one listed after a body part moves
  // into the body. Nothing saved = nothing touched.
  var CC_ORDER_SELECTORS = {
    header: '.cc-drawer-header', announcement: '#cc-announcement-bar', countdown: '#cc-countdown-bar',
    progress: '[data-cc-section="progress"]', coupons: '.cc-coupon-section', banner: '#cc-image-banner', upsell: '[data-cc-section="upsell"]',
    items: '.cc-items-head, .bxcd-items, [data-cc-section="empty"]',
    summary: '.bxcd-summary', 'continue': '#cc-continue-wrap', checkout: '#cc-cod-slot, #cc-checkout-wrap', cards: '.cc-pay-cards', trust: '.cc-trust'
  };
  function ccApplySectionOrder() {
    var cfg = CONFIG.checkoutButtonStyle && CONFIG.checkoutButtonStyle.sectionOrder;
    var drawer = document.getElementById('cc-drawer');
    if (!cfg || !drawer) return;
    var body = document.getElementById('cc-drawer-body');
    var footer = document.getElementById('cc-drawer-footer');
    var lead = 0;
    while (lead < cfg.main.length && ['header', 'announcement', 'countdown'].indexOf(cfg.main[lead]) >= 0) lead++;
    cfg.main.forEach(function (key, i) {
      var els = drawer.querySelectorAll(CC_ORDER_SELECTORS[key]);
      for (var n = 0; n < els.length; n++) {
        if (i >= lead && body && els[n].parentNode !== body) body.appendChild(els[n]);
        els[n].style.order = String(i + 1);
      }
    });
    if (footer) {
      footer.style.display = 'flex';
      footer.style.flexDirection = 'column';
      // Parts with no key (footer note, watermark) keep the end.
      for (var c = 0; c < footer.children.length; c++) footer.children[c].style.order = 100;
      cfg.footer.forEach(function (key, i) {
        var els = footer.querySelectorAll(':scope > ' + CC_ORDER_SELECTORS[key].split(',').join(', :scope > '));
        for (var n = 0; n < els.length; n++) els[n].style.order = String(i + 1);
      });
      footer.style.order = '20';
    }
    if (body) body.style.order = '10';
  }

  // Drawer width and spacing, one set per device (Cart Editor → Design →
  // Layout). Same rules as app/utils/drawer-layout.shared.js
  // sanitizeDrawerLayout: keep in step. Desktop values are drawn inline; the
  // phone ones reach cart_drawer_inline.css's phone block through --cc-m-* /
  // --bxcd-m-* properties set inline on the bars, header, body and footer.
  const CC_SPACING_LIMITS = {
    announcementPadding: [0, 20], countdownPadding: [0, 20], headerPadding: [4, 32],
    bodyPadding: [0, 32], sectionGap: [0, 32],
    progressPadding: [0, 24], progressHeadingGap: [0, 24], progressHeadingSize: [10, 22], progressLabelGap: [0, 24],
    itemPadding: [4, 24], itemGap: [0, 24], itemImageSize: [40, 120],
    itemTitleSize: [10, 22, 0.5], itemPriceSize: [10, 20, 0.5], itemTotalSize: [10, 24, 0.5],
    footerPadding: [4, 32], summaryRowGap: [0, 16], summaryGap: [0, 32], buttonGap: [0, 24],
  };
  const CC_LAYOUT_LIMITS = {
    phone: Object.assign({ drawerWidth: [70, 100] }, CC_SPACING_LIMITS),
    desktop: Object.assign({ drawerWidth: [320, 640] }, CC_SPACING_LIMITS),
  };
  const CC_LAYOUT_FLAGS = ['foldSummary', 'showItemsHeading', 'showFooterNote'];
  const CC_LAYOUT_DEFAULTS = {
    phone: {
      drawerWidth: 100, announcementPadding: 6, countdownPadding: 6, headerPadding: 10, bodyPadding: 10, sectionGap: 8,
      progressPadding: 2, progressHeadingGap: 6, progressHeadingSize: 14, progressLabelGap: 10,
      itemPadding: 12, itemGap: 12, itemImageSize: 64, itemTitleSize: 13.5, itemPriceSize: 13, itemTotalSize: 14,
      footerPadding: 10, summaryRowGap: 4, summaryGap: 8, buttonGap: 10,
      foldSummary: true, showItemsHeading: true, showFooterNote: true,
    },
    desktop: {
      drawerWidth: 420, announcementPadding: 8, countdownPadding: 8, headerPadding: 16, bodyPadding: 16, sectionGap: 12,
      progressPadding: 8, progressHeadingGap: 12, progressHeadingSize: 15, progressLabelGap: 10,
      itemPadding: 14, itemGap: 12, itemImageSize: 76, itemTitleSize: 14, itemPriceSize: 13, itemTotalSize: 15,
      footerPadding: 20, summaryRowGap: 8, summaryGap: 16, buttonGap: 10,
      foldSummary: false, showItemsHeading: true, showFooterNote: true,
    },
  };
  function ccDrawerLayout(raw, device) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const defaults = CC_LAYOUT_DEFAULTS[device];
    const limits = CC_LAYOUT_LIMITS[device];
    const out = {};
    Object.keys(limits).forEach((key) => {
      const [min, max, step = 1] = limits[key];
      const n = Math.round(Number(d[key]) / step) * step;
      out[key] = d[key] !== null && d[key] !== '' && isFinite(n) ? Math.max(min, Math.min(max, n)) : defaults[key];
    });
    CC_LAYOUT_FLAGS.forEach((key) => { out[key] = typeof d[key] === 'boolean' ? d[key] : defaults[key]; });
    return out;
  }
  function ccPhone() {
    return (CONFIG && CONFIG.checkoutButtonStyle && CONFIG.checkoutButtonStyle.phoneLayout) || ccDrawerLayout(null, 'phone');
  }
  function ccDesktop() {
    return (CONFIG && CONFIG.checkoutButtonStyle && CONFIG.checkoutButtonStyle.desktopLayout) || ccDrawerLayout(null, 'desktop');
  }
  // The drawer's width per device, as properties on #cc-drawer (read by
  // cart_drawer_inline.css: px above 749px, % of the screen below).
  function ccDrawerWidthVars() {
    return `--cc-d-width:${ccDesktop().drawerWidth}px;--cc-m-width:${ccPhone().drawerWidth}%;`;
  }
  // The same width as the phone CSS block (cart_drawer_inline.css).
  function ccIsPhone() {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 480px)').matches);
  }

  // "Continue shopping" next to Checkout (Cart Editor → Checkout Button), off
  // by default. Same rules as app/utils/continue-shopping.shared.js
  // sanitizeContinueShopping (and brix_cod.js continueLook): keep in step.
  function ccContinueShopping(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const pick = (v, list, def) => (list.indexOf(v) !== -1 ? v : def);
    const hex = (v, def) => (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(v || '')) ? String(v) : def);
    const num = (v, def, min, max) => { const n = Math.round(Number(v)); return isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };
    const url = String(d.url || '').trim();
    const urlOk = url.length <= 300 && (/^\/(?!\/)[^\s<>"'\\]*$/.test(url) || /^https:\/\/[^\s<>"'\\]+$/i.test(url));
    return {
      enabled: d.enabled === true,
      text: String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Continue shopping',
      placement: pick(d.placement, ['above', 'below'], 'below'),
      style: pick(d.style, ['outline', 'filled', 'link'], 'outline'),
      bg: hex(d.bg, '#111827'),
      color: hex(d.color, '#ffffff'),
      fontSize: num(d.fontSize, 14, 11, 20),
      radius: num(d.radius, 8, 0, 40),
      paddingY: num(d.paddingY, 12, 4, 24),
      action: pick(d.action, ['close', 'link'], 'close'),
      url: url && urlOk ? url : '',
    };
  }

  // The button, in its own #cc-continue-wrap outside Checkout + the COD slot
  // (above = before both, below = after both). brix_cod.js hides it while
  // COD's own Continue shopping (COD → Customize → Cart drawer) is on.
  function renderContinueShopping(cs) {
    if (!cs || !cs.enabled) return '';
    const link = cs.style === 'link';
    const gap = cs.placement === 'above' ? 'margin:0 0 10px 0;' : 'margin:10px 0 0 0;';
    const pad = link ? Math.max(2, Math.round(cs.paddingY / 2)) + 'px 8px' : cs.paddingY + 'px 16px';
    const paint = cs.style === 'filled'
      ? 'background:' + cs.bg + ';color:' + cs.color + ';box-shadow:none;'
      : 'background:transparent;color:' + cs.bg + ';box-shadow:' + (link ? 'none' : 'inset 0 0 0 1.5px ' + cs.bg) + ';';
    return `<div id="cc-continue-wrap" style="${gap}"><button type="button" id="cc-continue-btn" data-action="${cs.action}" data-href="${escapeHtml(cs.url || '/collections/all')}" style="box-sizing:border-box;width:100%;max-width:100%;min-width:0;height:auto;min-height:0;display:block;margin:0;padding:${pad};${paint}border:none;border-radius:${link ? 0 : cs.radius}px;font-family:inherit;font-size:${cs.fontSize}px;font-weight:600;line-height:1.25;letter-spacing:normal;text-transform:none;text-shadow:none;text-align:center;text-decoration:${link ? 'underline' : 'none'};text-underline-offset:3px;cursor:pointer;">${escapeHtml(bxText(cs.text, 'storefront.drawer.continue_shopping', 'Continue shopping'))}</button></div>`;
  }

  // Close = the drawer closes; link = a store path (under the market's
  // route root) or an https link.
  function ccContinueGo(action, href) {
    if (action !== 'link') { closeDrawer(); return; }
    if (/^https:\/\//i.test(href)) { window.location.href = href; return; }
    const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    window.location.href = root.replace(/\/$/, '') + (href || '/collections/all');
  }

  function initContinueShopping() {
    const btn = document.getElementById('cc-continue-btn');
    if (!btn) return;
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      ccContinueGo(btn.getAttribute('data-action'), btn.getAttribute('data-href'));
    });
  }

  function parseCouponData(d) {
    const data = parseJSON(d.coupon_data || d.couponData);
    const enabled = isEnabled(d.coupon_status) || isEnabled(d.couponStatus) || isEnabled(data.enabled);

    const title = data && typeof data.title === 'object' && data.title ? data.title : {};
    // data.titleTextAlign is the Cart Editor field name; data.titleAlignment is the legacy name
    const rawAlign = title.alignment || data.titleTextAlign || data.titleAlignment || 'left';
    const safeAlign = rawAlign === 'center' || rawAlign === 'right' || rawAlign === 'left' ? rawAlign : 'left';

    // Normalize position: product-widget placement values leak into coupon_data
    const rawPos = data.position || 'top';
    const position = (rawPos === 'above_cart' || rawPos === 'above_atc') ? 'top'
                   : (rawPos === 'below_cart' || rawPos === 'below_atc') ? 'bottom'
                   : rawPos;

    // Map Cart Editor template names → storefront style names
    // minimal-card  = style-1 (white bg, colored left border, outline button)
    // bold-vibrant  = style-2 (full colored bg, centered, large icon)
    // classic-banner = style-3 (colored header + white body + dashed code box)
    const TEMPLATE_STYLE_MAP = {
      'minimal-card':  'style-1',
      'bold-vibrant':  'style-2',
      'classic-banner':'style-3',
      'template1':     'style-1',
      'template2':     'style-2',
      'template3':     'style-3',
    };
    const style = data.style || data.selectedStyle
      || TEMPLATE_STYLE_MAP[data.template]
      || 'style-2';

    // Handle Cart Editor format: selectedCoupons (full objects) → selectedActiveCoupons (IDs) + allCouponDetails
    let selectedActiveCoupons = data.selectedActiveCoupons || [];
    let allCouponDetails = data.allCouponDetails || [];

    if (!selectedActiveCoupons.length && Array.isArray(data.selectedCoupons) && data.selectedCoupons.length) {
      selectedActiveCoupons = data.selectedCoupons.map(c => c.id).filter(Boolean);
      allCouponDetails = data.selectedCoupons.map(c => ({
        id: c.id,
        // A text card ("Add a text card" in the Cart Editor): words only, no
        // code and no Apply button (free shipping, an automatic discount...).
        textOnly: c.textOnly === true || String(c.id || '').indexOf('text:') === 0,
        code: (c.textOnly === true || String(c.id || '').indexOf('text:') === 0) ? '' : (c.code || c.labelText || ''),
        label: c.labelText || c.code || '',
        description: c.description || '',
        backgroundColor: c.bgColor || c.backgroundColor || '#4f46e5',
        textColor: c.textColor || '#ffffff',
        borderRadius: c.borderRadius ?? 8,
        iconKey: c.icon || 'discount',
        ...ccCouponStyleFields(c),
        button: {
          text: c.buttonText || 'Apply', // 'Apply' = copy (ccCouponButtonLabel)
          backgroundColor: c.buttonBgColor || c.buttonBackgroundColor || '#000000',
          textColor: c.buttonTextColor || '#ffffff',
        },
        // Per-coupon Countdown Timer (CouponSliderSection.jsx's "Enable timer
        // for this coupon", the open_countdown plan feature) — was dropped
        // here entirely, so even though it saved fine and survived plan
        // gating server-side, the cart drawer's own coupon cards had no way
        // to know it existed. renderCouponSection needs these to build the
        // per-card timer strip.
        timerEnabled: c.timerEnabled === true,
        timerHours: Number(c.timerHours) || 0,
        timerMinutes: c.timerMinutes != null ? Number(c.timerMinutes) : 15,
        timerLabel: bxText(c.timerLabel, 'storefront.timer.label', 'Offer expires in'),
        timerExpiredLabel: bxText(c.timerExpiredLabel, 'storefront.timer.expired', 'Offer expired!'),
        timerBgColor: c.timerBgColor || '#fef2f2',
        timerTextColor: c.timerTextColor || '#991b1b',
        timerAccentColor: c.timerAccentColor || '#dc2626',
      }));
    }

    return {
      enabled,
      style,
      position,
      layout: ccCouponLayout(data),
      alignment: data.alignment || 'horizontal',
      // Card size in the scrolling row (px): width 100-360 (default 132),
      // min height 0-200 (0 = as tall as its text).
      cardWidth: ccClampInt(data.cardWidth, 100, 360, 132),
      cardMinHeight: ccClampInt(data.cardMinHeight, 0, 200, 0),
      title: {
        // Cart Editor saves sectionTitle; legacy saves titleText; structured saves title.text
        text: bxText(title.text || data.sectionTitle || data.titleText, 'storefront.coupon.title', 'Apply Coupon'),
        fontSize: parseInt(title.fontSize ?? data.titleFontSize ?? 14, 10) || 14,
        // Cart Editor saves titleColor; legacy saves titleTextColor; structured saves title.textColor
        textColor: title.textColor || data.titleColor || data.titleTextColor || '#1e293b',
        alignment: safeAlign,
      },
      selectedActiveCoupons,
      couponOverrides: data.couponOverrides || {},
      allCouponDetails,
    };
  }

  function parseUpsellData(d) {
    const data = parseJSON(d.upsell_data || d.upsellData);
    const enabled = isEnabled(d.upsell_status) || isEnabled(d.upsellStatus) || isEnabled(data.enabled);
    const direction = normalizeUpsellDirection(data.direction);
    const layout = normalizeUpsellLayout(data.layout);
    const limitRaw = Number.parseInt(String(data.limit ?? 3), 10);
    const limit = Number.isFinite(limitRaw) ? limitRaw : 3;

    return {
      enabled,
      upsellMode: data.upsellMode || 'manual',
      useAI: coerceBoolean(data.useAI, true),
      showIfInCart: coerceBoolean(data.showIfInCart, false),
      limit: limit,
      showReviews: coerceBoolean(data.showReviews, false),
      // Keep the section pinned while the cart lines scroll (top / bottom of the list).
      sticky: coerceBoolean(data.sticky, false),
      position: data.position || 'bottom',
      direction,
      // Layout "Slider (one product at a time)": a carousel of full-width
      // list rows (picture, name + price, Add), one per slide. Saved as
      // layout 'carousel' + listSlider, so an older script draws the carousel.
      listSlider: layout === 'carousel' && coerceBoolean(data.listSlider, false),
      // Admin saves this as `showWhenEmpty` (see progress bar note above).
      showOnEmptyCart: coerceBoolean(data.showWhenEmpty ?? data.showOnEmptyCart ?? data.show_on_empty_cart, true),
      buttonText: ccUpsellButtonText(data.buttonText),
      // The Cart Editor saves the title flat (title / titleColor / titleAlign);
      // upsellTitle.* is the older shape.
      upsellTitle: {
        text: ccUpsellTitle(data.title || data.upsellTitle?.text),
        color: data.titleColor || data.upsellTitle?.color || '#111827',
        align: ['left', 'center', 'right'].includes(data.titleAlign) ? data.titleAlign : 'left',
        bold: data.upsellTitle?.formatting?.bold || false,
        italic: data.upsellTitle?.formatting?.italic || false,
        underline: data.upsellTitle?.formatting?.underline || false,
      },
      manualRules: data.manualRules || [],
      // A sold-out pick: 'replace' = fill its spot with Shopify's related
      // products (in stock only), 'hide' = just leave it out.
      soldOutBehavior: data.soldOutBehavior === 'hide' ? 'hide' : 'replace',
      // Add button: the checkout button's colours unless the merchant set its own.
      useCheckoutButtonColors: data.useCheckoutButtonColors !== false,
      buttonColor: data.buttonColor || '#111827',
      buttonTextColor: data.buttonTextColor || '#ffffff',
      productTitleColor: data.productTitleColor || '#1e293b',
      priceColor: data.priceColor || '#10b981',
      activeTemplate: data.activeTemplate || 'grid',
      layout, // 'carousel' or 'grid'
    };
  }

  /* =================== UPSELL PRODUCT ENRICHMENT =================== */

  async function enrichUpsellProducts(upsell) {
    // The admin saves plain product ids (rule.upsellProductIds). Build each
    // rule's upsellProductDetails from the shared storefront catalog, loading
    // further pages for products past the first 250. Variant and stock come
    // from the catalog at render time (ccProductDetail), never stored here.
    const ids = [];
    for (const rule of upsell.manualRules || []) {
      for (const rawId of rule.upsellProductIds || []) {
        const numId = ccExtractNumericId(rawId) || String(rawId || '').replace('gid://shopify/Product/', '');
        if (numId && !ids.includes(numId)) ids.push(numId);
      }
    }
    if (!ids.length) return;
    try {
      const catalog = await ccEnsureCatalogProducts(ids);
      const byId = (catalog && catalog.detailsById) || {};
      for (const rule of upsell.manualRules || []) {
        rule.upsellProductDetails = (rule.upsellProductIds || []).map((rawId) => {
          const numId = ccExtractNumericId(rawId) || String(rawId || '').replace('gid://shopify/Product/', '');
          return byId[numId] ? { ...byId[numId] } : { id: numId };
        });
      }
    } catch (e) {
    }
  }

  /* =================== OPEN DRAWER =================== */

  async function openDrawer() {
    // An add is still on its way (never longer than 8 s): its answer opens the drawer.
    if (_ccAddsPending > 0 && Date.now() - _ccAddsPendingSince < 8000) return;
    if (!CONFIG) {
      // Avoid concurrent loads
      if (_ccConfigLoading) {
        // Wait up to 3s for the in-flight load to finish
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 100));
          if (CONFIG) break;
        }
      } else {
        await loadConfig();
      }
    }
    if (!CONFIG) {
      return;
    }
    renderDrawer();
  }

  /* =================== CLOSE DRAWER =================== */

  function closeDrawer() {
    const overlay = document.getElementById('cc-overlay');
    if (overlay) {
      overlay.classList.remove('active');
      setTimeout(() => {
        const root = document.getElementById('cc-root');
        if (root) root.innerHTML = '';
      }, 350);
    }
  }

  /* =================== DEBOUNCED OPEN =================== */
  // Single debounce prevents duplicate opens when multiple triggers fire at once.
  let _ccOpenTimer = null;
  // A pending open is never pushed later by a slower request (an add that
  // already finished opens at once even if the theme fires its own events).
  let _ccOpenAt = 0;
  function scheduleOpenDrawer(delay) {
    const at = Date.now() + (delay === undefined ? 350 : delay);
    if (_ccOpenTimer && _ccOpenAt <= at) return;
    if (_ccOpenTimer) clearTimeout(_ccOpenTimer);
    _ccOpenAt = at;
    _ccOpenTimer = setTimeout(function () {
      _ccOpenTimer = null;
      openDrawer();
    }, Math.max(0, at - Date.now()));
  }

  /* =================== CART ACTION INTERCEPTS =================== */

  // 1. Fetch intercept — catches AJAX add-to-cart calls (only on success)
  const originalFetch = window.fetch;

  /**
   * One product from /products.json (prices as "199.00"), /products/x.js or
   * /recommendations/products.json (prices in paise/cents) as the drawer's
   * product detail. variantId is the first IN-STOCK variant (the first one
   * is often a sold-out size), and variants lists every option for the
   * upsell card's dropdown.
   */
  function ccProductDetail(p, pricesInCents) {
    const id = p && p.id != null ? String(p.id) : '';
    const title = p && p.title != null ? String(p.title) : '';
    if (!id || !title) return null;
    const money = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      return (pricesInCents ? n / 100 : n).toFixed(2);
    };
    const imgOf = (img) => (img ? (typeof img === 'string' ? img : img.src || null) : null);
    const productImage = imgOf(p.images && p.images[0]) || imgOf(p.featured_image) || null;
    const variants = (Array.isArray(p.variants) ? p.variants : []).filter((v) => v && v.id != null).map((v) => ({
      id: String(v.id),
      title: String(v.title || v.public_title || ''),
      price: money(v.price),
      compareAtPrice: money(v.compare_at_price),
      available: v.available !== false,
      image: imgOf(v.featured_image) || null,
    }));
    const pick = variants.find((v) => v.available) || variants[0] || null;
    return {
      id,
      title,
      handle: p.handle || '',
      price: (pick && pick.price) || money(p.price_min != null ? p.price_min : p.price) || '',
      compareAtPrice: (pick && pick.compareAtPrice) || null,
      image: (pick && pick.image) || productImage,
      productImage,
      variantId: pick ? pick.id : null,
      variants,
      // /products.json only lists products published to the Online Store,
      // so "live" is covered by appearing at all; this is stock.
      available: variants.length ? variants.some((v) => v.available) : true,
    };
  }

  // Products past the first 250 (a big catalogue): load further pages, at
  // most CC_CATALOG_MAX_PAGES, until every wanted product id is known.
  const CC_CATALOG_MAX_PAGES = 8;
  async function ccEnsureCatalogProducts(ids) {
    const catalog = await ccGetStoreCatalog();
    if (!catalog || !catalog.detailsById) return catalog;
    const missing = () => (ids || []).filter((id) => !catalog.detailsById[String(id)]);
    while (missing().length && catalog.lastPageFull && (catalog.pagesLoaded || 1) < CC_CATALOG_MAX_PAGES) {
      const page = (catalog.pagesLoaded || 1) + 1;
      try {
        const res = await originalFetch('/products.json?limit=250&page=' + page);
        if (!res.ok) break;
        const data = await res.json().catch(() => null);
        const products = Array.isArray(data?.products) ? data.products : [];
        products.forEach((p) => {
          const detail = ccProductDetail(p);
          if (!detail || catalog.detailsById[detail.id]) return;
          catalog.candidateCatalog.push({ id: detail.id, title: detail.title });
          catalog.detailsById[detail.id] = detail;
        });
        catalog.pagesLoaded = page;
        catalog.lastPageFull = products.length >= 250;
      } catch (e) {
        break;
      }
    }
    return catalog;
  }

  // Reward products by id, whatever the size of the catalogue. The first page
  // of /products.json (250) rarely holds them on a big store (extrokids: 4000+
  // products, so rewards were never added), so the rest are asked of
  // Shopify's Storefront API on the store's own domain (tokenless: product
  // reads need no token), then, if that fails, the catalogue pages. Never
  // throws; a product not published to the Online Store comes back missing.
  const CC_STOREFRONT_API = '/api/2026-07/graphql.json';
  const _ccRewardDetails = {};
  // Not found at all this page visit: not looked up again on every render.
  const _ccRewardMissing = {};
  async function ccRewardProductDetails(ids) {
    const out = {};
    const catalog = await ccGetStoreCatalog();
    const known = (id) => (catalog && catalog.detailsById && catalog.detailsById[id]) || _ccRewardDetails[id];
    (ids || []).forEach((id) => { if (known(id)) out[id] = known(id); });
    const missing = (ids || []).filter((id) => !out[id] && !_ccRewardMissing[id]);
    if (missing.length) {
      try {
        const res = await originalFetch(CC_STOREFRONT_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            query: 'query BrixRewards($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id title handle featuredImage { url } '
              + 'variants(first: 100) { nodes { id title availableForSale price { amount } compareAtPrice { amount } image { url } } } } } }',
            variables: { ids: missing.map((id) => 'gid://shopify/Product/' + id) },
          }),
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        ((data && data.data && data.data.nodes) || []).forEach((n) => {
          if (!n || !n.id) return;
          const detail = ccProductDetail({
            id: ccExtractNumericId(n.id),
            title: n.title,
            handle: n.handle,
            images: n.featuredImage ? [n.featuredImage.url] : [],
            variants: ((n.variants && n.variants.nodes) || []).map((v) => ({
              id: ccExtractNumericId(v.id),
              title: v.title,
              price: v.price ? v.price.amount : null,
              compare_at_price: v.compareAtPrice ? v.compareAtPrice.amount : null,
              available: v.availableForSale !== false,
              featured_image: v.image ? v.image.url : null,
            })),
          });
          if (detail) { _ccRewardDetails[detail.id] = detail; out[detail.id] = detail; }
        });
      } catch (e) {
        console.warn('[CartDrawer] reward product lookup failed:', e && e.message);
      }
    }
    const still = missing.filter((id) => !out[id]);
    if (still.length) {
      const paged = await ccEnsureCatalogProducts(still).catch(() => null);
      still.forEach((id) => {
        if (paged && paged.detailsById && paged.detailsById[id]) out[id] = paged.detailsById[id];
        else _ccRewardMissing[id] = true;
      });
    }
    return out;
  }

  // Shopify's own recommendations for a product, in stock only: `related`
  // (Shopify's automatic picks) or `complementary` (the merchant's own, from
  // the Search & Discovery app; empty when none are set). Used to fill the
  // spot of a sold-out upsell, and by the Shopify recommendations mode.
  // Never throws.
  const _ccRelatedCache = {};
  async function ccRelatedProducts(productId, intent) {
    const id = String(productId || '');
    if (!id) return [];
    const kind = intent === 'complementary' ? 'complementary' : 'related';
    const key = kind + ':' + id;
    if (_ccRelatedCache[key]) return _ccRelatedCache[key];
    _ccRelatedCache[key] = (async () => {
      try {
        const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
        const res = await originalFetch(root + 'recommendations/products.json?product_id=' + encodeURIComponent(id) + '&limit=10&intent=' + kind);
        if (!res.ok) return [];
        const data = await res.json().catch(() => null);
        return (Array.isArray(data?.products) ? data.products : [])
          .map((p) => ccProductDetail(p, true))
          .filter((d) => d && d.available && d.variantId);
      } catch (e) {
        return [];
      }
    })();
    return _ccRelatedCache[key];
  }

  // Up to `wanted` of Shopify's recommendations for the cart's products
  // (seeds, newest first, at most 4): complementary before related, taken in
  // turns so every cart product gets a say; `exclude` = product ids to skip.
  // Works on any catalogue size: nothing to page through, no rules.
  async function ccShopifyRecommendations(seeds, exclude, wanted) {
    const lists = await Promise.all(seeds.slice(0, 4).map(async (seed) => {
      const [complementary, related] = await Promise.all([ccRelatedProducts(seed, 'complementary'), ccRelatedProducts(seed, 'related')]);
      return complementary.concat(related);
    }));
    const seen = new Set((exclude || []).map(String));
    const out = [];
    for (let round = 0; out.length < wanted && lists.some((list) => list.length > round); round++) {
      for (const list of lists) {
        const detail = list[round];
        if (!detail || seen.has(String(detail.id))) continue;
        seen.add(String(detail.id));
        out.push(detail);
        if (out.length >= wanted) break;
      }
    }
    return out;
  }

  async function ccGetStoreCatalog() {
    const now = Date.now();
    if (
      _ccStoreCatalogCache.ts &&
      now - _ccStoreCatalogCache.ts < CC_STORE_CATALOG_CACHE_TTL_MS &&
      Array.isArray(_ccStoreCatalogCache.candidateCatalog) &&
      _ccStoreCatalogCache.candidateCatalog.length > 0
    ) {
      return _ccStoreCatalogCache;
    }

    if (_ccStoreCatalogPromise) {
      return _ccStoreCatalogPromise;
    }

    _ccStoreCatalogPromise = (async () => {
      try {
        const res = await originalFetch('/products.json?limit=250');
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        const products = Array.isArray(data?.products) ? data.products : [];

        const candidateCatalog = [];
        const detailsById = {};
        products.forEach((p) => {
          const detail = ccProductDetail(p);
          if (!detail) return;
          candidateCatalog.push({ id: detail.id, title: detail.title });
          detailsById[detail.id] = detail;
        });

        _ccStoreCatalogCache = {
          ts: Date.now(),
          candidateCatalog,
          detailsById,
          pagesLoaded: 1,
          lastPageFull: products.length >= 250,
        };

        return _ccStoreCatalogCache;
      } catch (e) {
        return null;
      } finally {
        _ccStoreCatalogPromise = null;
      }
    })();

    return _ccStoreCatalogPromise;
  }

  window.fetch = async function (...args) {
    // Marked synchronously, BEFORE awaiting the response — a same-node
    // theme submit listener that runs before ours calls fetch()
    // synchronously (the request is dispatched immediately even though the
    // response resolves later), so this must be set here, not after the
    // await below, or our own submit interceptor's duplicate-check would
    // always see it too late.
    try {
      const dispatchUrl = typeof args[0] === 'string' ? args[0] : args[0] instanceof Request ? args[0].url : '';
      if (dispatchUrl.includes('/cart/add')) {
        _ccExternalAddInFlightAt = Date.now();
        ccCountAddRequest('window.fetch (external)');
        ccAddStarted();
      }
    } catch (e) { /* noop — args[0] shape unexpected, safe to ignore */ }

    const isAdd = (function () { try { return String(typeof args[0] === 'string' ? args[0] : args[0] && args[0].url || '').includes('/cart/add'); } catch (e) { return false; } })();
    let response;
    try {
      response = await originalFetch.apply(this, args);
    } catch (err) {
      if (isAdd) ccAddEnded();
      throw err;
    }
    // Added: open as soon as Shopify answers (it used to wait another 350 ms).
    if (isAdd) {
      if (ccAddEnded() && response.ok) scheduleOpenDrawer(30);
    }
    return response;
  };

  // Another app's fetch wrapper can hold an add's answer back: Snap Cart
  // Drawer's w4theme.js (knitnknot.in) queues every /cart/add and passes the
  // answer on 500 ms late, and BRIX's own adds go through it too. The
  // browser's own record of the request says when Shopify really answered,
  // so an add BRIX is waiting on opens the drawer then. Only a known 2xx
  // counts (responseStatus; Safari has none, it waits for the answer).
  // Wrappers are never bypassed: Shopify's analytics (Add to cart events)
  // and other apps watch fetch too.
  (function ccWatchAddAnswers() {
    try {
      if (!window.PerformanceObserver) return;
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          if (_ccAddsPending <= 0 || !/\/cart\/add/.test(entry.name || '')) return;
          const status = entry.responseStatus;
          if (!(status >= 200 && status < 300)) return;
          _ccAddsPending--;
          _ccAddsAnsweredEarly++;
          scheduleOpenDrawer(0);
        });
      }).observe({ type: 'resource' });
    } catch (e) { /* no resource timing: the answer opens it */ }
  })();

  // 2. XHR intercept — catches themes that use XMLHttpRequest (only on success)
  const originalXHROpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    if (url && url.includes('/cart/add')) {
      // Marked here (at open time, before send()) for the same reason as
      // the fetch patch above — needs to be visible to our submit
      // interceptor's duplicate-check as early as possible.
      _ccExternalAddInFlightAt = Date.now();
      ccCountAddRequest('XMLHttpRequest (external)');
      ccAddStarted();
      this.addEventListener('load', function () {
        if (ccAddEnded() && this.status >= 200 && this.status < 300) scheduleOpenDrawer(30);
      });
      this.addEventListener('error', ccAddEnded);
      this.addEventListener('abort', ccAddEnded);
    }
    return originalXHROpen.apply(this, arguments);
  };

  // 3. Form submit intercept — prevents page navigation and converts to AJAX.
  // This is critical for themes that do a real form POST to /cart/add.
  // Only intercepts when _ccActive is true — if the drawer is disabled or not
  // yet configured, we let the theme handle add-to-cart naturally so the user
  // always gets feedback even when the drawer config is missing/unavailable.
  // Before doing its own POST it also checks _ccExternalAddInFlightAt — see
  // that variable's own comment — to avoid double-adding on themes whose
  // own delegated submit handling runs before ours in the same dispatch.
  document.addEventListener('submit', function (e) {
    const form = e.target;
    // Positive-check gate: only a real Shopify add-to-cart form (action
    // contains /cart/add) with our drawer actually active gets touched.
    // Every other form (newsletter, contact, login, search, currency
    // selector) falls straight through untouched.
    if (!form || !form.action || !form.action.includes('/cart/add')) return;
    if (!_ccActive) return; // drawer not active — let theme handle it

    // Some themes are built on a component framework whose own submit
    // handling captures a reference to the real native fetch/XHR before
    // this script ever runs, entirely bypassing the window.fetch/XHR
    // patches below (_ccExternalAddInFlightAt never sees those calls) — so
    // that detection alone isn't enough. event.defaultPrevented is a more
    // fundamental, unbypassable signal: if a same-node listener ran before
    // ours (same capture-phase/document registration-order reasoning as
    // stopImmediatePropagation's own limits, see below) and already called
    // preventDefault as the first thing it does — normal for any handler
    // about to do its own AJAX add — that flag is already true here,
    // regardless of which API it used to actually perform the add.
    if (e.defaultPrevented) {
      ccDebug('submit intercept: defaultPrevented already true — a listener that ran before ours is already handling this submission, not adding again');
      return;
    }

    ccMilestone('Add-to-cart intercepted');
    ccDebug('submit intercept: matched /cart/add form, taking ownership', form);
    // stopImmediatePropagation only fires once we've confirmed (above) that
    // this is genuinely a cart/add submission we are about to handle
    // ourselves end-to-end — never for unrelated forms/events. This still
    // lets analytics/pixel/loyalty apps react normally: they observe the
    // resulting /cart/add.js network call (via their own fetch/XHR patch or
    // Shopify.onItemAdded), not the DOM submit event itself. Note this
    // cannot undo a same-node listener that ran BEFORE ours (see the
    // duplicate-add check right below) — it only stops listeners
    // registered after this one.
    e.preventDefault();
    ccMilestone('Native submit prevented');
    e.stopImmediatePropagation();

    // Transaction guard: a rapid double-click can fire a second, separately
    // valid 'submit' event before the theme disables the button — this
    // would sail through the checks below (they're per-submission, not
    // cross-submission) and produce a second real POST. If one is already
    // in flight, prevent navigation (above) but do nothing further; the
    // in-flight request will update the cart and open the drawer once it
    // resolves. Resets automatically on success/failure/timeout (see
    // ccEndAddToCartTransaction), so this can never permanently block a
    // later, legitimate Add to Cart click.
    if (_ccAddToCartInFlight) {
      ccDebug('submit intercept: a transaction is already in flight, ignoring this duplicate submission (double-click guard)');
      return;
    }

    const submitStartedAt = Date.now();
    (async function () {
      // Some themes (component-framework based, e.g. a single global
      // delegated submit listener on document) already perform their own
      // AJAX add-to-cart, and if that listener happens to be registered
      // before ours it runs first — synchronously, in the same event
      // dispatch — before this code even starts. _ccExternalAddInFlightAt
      // is set the instant such a call is dispatched (see the fetch/XHR
      // patches above), so checking it here catches that case immediately.
      // A short grace wait also catches themes whose own add is
      // microtask/rAF-deferred rather than strictly synchronous, without
      // meaningfully delaying the fallback path for themes that need us to
      // do the add ourselves.
      if (_ccExternalAddInFlightAt < submitStartedAt) {
        await new Promise(function (resolve) { setTimeout(resolve, 60); });
      }
      if (_ccExternalAddInFlightAt >= submitStartedAt) {
        ccDebug('submit intercept: theme already added this item itself, skipping our own duplicate POST');
        // Our fetch/XHR patch saw that add: it opens the drawer when the add answers.
        return;
      }

      const formData = new FormData(form);
      ccMilestone('Product/variant:', formData.get('id'));
      ccMilestone('Quantity:', formData.get('quantity') || '1');
      ccBeginAddToCartTransaction();
      ccMilestone('Cart request started');
      ccCountAddRequest('submit interceptor (ours)');
      ccAddStarted();
      originalFetch('/cart/add.js', { method: 'POST', body: formData })
      .then(function (res) {
        const fresh = ccAddEnded();
        ccEndAddToCartTransaction();
        if (res.ok) {
          ccMilestone('Cart request completed');
          ccDebug('submit intercept: /cart/add.js succeeded, opening drawer');
          if (fresh) scheduleOpenDrawer(30);
        } else {
          // A real Shopify error (e.g. 422 sold out / invalid variant) —
          // this is a legitimate answer, not an interception failure, so we
          // don't fall back to a native re-submit (it would just fail the
          // same way with no visible feedback at all).
          ccDebug('submit intercept: /cart/add.js responded not-ok', res.status);
        }
      })
      .catch(function (err) {
        ccAddEnded();
        ccEndAddToCartTransaction();
        // Our AJAX path itself failed (network error, blocked request,
        // etc.) — gracefully fall back to the native form submission
        // instead of silently leaving the customer stuck with no cart
        // feedback at all. form.submit() bypasses the 'submit' event (per
        // spec it does not re-dispatch it), so this can't loop back into
        // this same listener.
        ccDebug('submit intercept: fetch failed, falling back to native form.submit()', err);
        try { form.submit(); } catch (fallbackErr) { ccDebug('submit intercept: native fallback also failed', fallbackErr); }
      });
    })();
  }, true); // capture phase — fires before theme JS

  // 3b. Universal cart polling — checks /cart.js every 1.5s and opens drawer
  // if item_count increases. This catches every add-to-cart regardless of method.
  (function () {
    let _ccPollActive = false;
    function ccPoll() {
      if (_ccPollActive) return;
      // Never while an add is going on (cart requests queue on Shopify's side
      // and slowed the add down), in a background tab, or with our drawer open.
      if (document.hidden || Date.now() - _ccExternalAddInFlightAt < 5000 || document.getElementById('cc-overlay')) return;
      _ccPollActive = true;
      originalFetch('/cart.js')
        .then(function (r) { return r.json(); })
        .then(function (data) {
          const count = data.item_count || 0;
          if (_ccSeenCount !== -1 && count > _ccSeenCount) {
            scheduleOpenDrawer(150);
          }
          _ccSeenCount = count;
          _ccLastCart = data;
        })
        .catch(function () { })
        .finally(function () { _ccPollActive = false; });
    }
    ccPoll(); // set baseline immediately
    // A fallback for themes whose adds we don't see any other way; every 4 s
    // (it was 1.5 s, a cart request for the whole visit).
    setInterval(ccPoll, 4000);
  })();

  // 4. Common Shopify theme custom events
  // Covers Dawn, Debut, Brooklyn, Impulse, Turbo, Prestige, Broadcast,
  // Focal, Impact, Symmetry, Flex, Warehouse, Pipeline, District, and most 3rd-party themes
  //
  // 'cart:refresh' is deliberately NOT in this list: it means "re-render the
  // cart", not "an item was added". Warehouse fires it from window.onpageshow
  // on every page load (to fix stale carts after the back button), which
  // opened this drawer on every refresh, even with an empty cart. Real adds
  // on such themes still arrive via 'product:added', the fetch/XHR patches
  // and the /cart.js poll above; this app's own widgets (FBT, Packs) fire
  // 'cart:open'/'cart:item-added' alongside it, which are still listed.
  [
    'cart:item-added',
    'cart:updated',
    'cart:add',
    'on:cart:add',
    'shopify:cart:added',
    'theme:cart:open',
    'cart:open',
    // Additional theme events
    'cart:add-item',
    'cart:added',
    'cart.added',
    'ajaxProduct:added',
    'ajaxCart:itemAdded',
    'CartDrawer:open',
    'cart-drawer:open',
    'theme:cart:drawer-open',
    'bc-ajax-add',
    'product:added',
    'items:added',
    'theme:mini-cart:open',
    'cart:open-drawer',
    'theme:cart-drawer:open',
    // Archetype themes (Impulse, Motion, Streamline)
    'cart:open',
    'ajaxCart:open',
    // Debut / vintage
    'ajaxCart:buildCart',
    'cart.requestComplete',
    // Prestige
    'drawer:open',
    // General / third-party
    'cart:build',
  ].forEach(function (evt) {
    document.addEventListener(evt, function () {
      scheduleOpenDrawer(300);
    });
    window.addEventListener(evt, function () {
      scheduleOpenDrawer(300);
    });
  });

  // 5. Click delegation — fires after any add-to-cart button click
  // Uses capture so it fires before theme JS can stop propagation
  document.addEventListener(
    'click',
    function (e) {
      if (
        e.target.closest(
          '[name="add"],' +
          '[data-add-to-cart],' +
          '[data-action="add-to-cart"],' +
          '.btn-add-to-cart,' +
          '.add-to-cart,' +
          '.product-form__submit,' +
          // Additional theme-specific selectors
          '.product-form__cart-submit,' +
          '[data-cart-add],' +
          '[data-product-add],' +
          '[data-btn-addtocart],' +
          '[data-add-to-bag],' +
          '#AddToCart,' +
          '.AddToCart,' +
          '[id^="AddToCart"],' +
          '[id*="add-to-cart"],' +
          '[class*="add_to_cart"],' +
          '[class*="addToCart"],' +
          '.btn--add-to-cart,' +
          '.button--add-to-cart,' +
          '.js-add-to-cart,' +
          '.js-ajax-submit,' +
          '[data-product-form-submit],' +
          '[data-add-to-cart-trigger],' +
          '.cart__add-btn,' +
          '.product__add-to-cart,' +
          '.product-single__cart-submit,' +
          '[data-testid="cart-drawer-trigger"]'
        )
      ) {
        ccOpenIfClickAdded();
      }
    },
    true
  );

  /* ── Fast Add to cart (app embed setting, off by default, per theme) ──
     Some themes do slow work of their own before and after adding (extrokids'
     Halo theme reads the cart first, then loads its own sidebar), so our
     drawer could only open well after the tap. With the setting on, BRIX
     answers the theme's Add to cart button itself: the product form goes
     straight to /cart/add.js, the drawer opens with it as soon as Shopify
     answers, the theme's cart counters follow, and Shopify's own message
     shows when it refuses (e.g. no more stock). */
  function ccFastAddOn() {
    return _ccActive && container.dataset.fastAdd === 'true';
  }

  function ccToast(text) {
    let t = document.getElementById('cc-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'cc-toast';
      t.setAttribute('role', 'alert');
      t.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:min(92vw,420px);background:#111827;color:#fff;padding:12px 16px;border-radius:10px;font:600 14px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);z-index:2147483647;text-align:center;';
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.style.display = 'block';
    clearTimeout(t._ccHide);
    t._ccHide = setTimeout(function () { t.style.display = 'none'; }, 4000);
  }

  // The theme's own cart counters (its handler didn't run, so they'd stay old).
  const CC_THEME_COUNT_SELECTORS = '[data-cart-count],.cartCount,.cart-count,.cart-count-bubble span,#CartCount,.header__cart-count,.site-header__cart-count span,.ekh-count';
  function ccSyncThemeCartCount(count) {
    document.querySelectorAll(CC_THEME_COUNT_SELECTORS).forEach(function (el) {
      if (el.closest('#cc-root') || el.children.length) return;
      if (/^\s*\d*\s*$/.test(el.textContent)) el.textContent = String(count);
    });
  }

  // The cart after an add, from the last cart Shopify gave and /cart/add.js's
  // answer (the added line(s), with their real prices); null when unknown.
  function ccCartWithAdded(cart, added) {
    if (!cart || !Array.isArray(cart.items) || !added) return null;
    const lines = Array.isArray(added.items) ? added.items : (added.key ? [added] : []);
    if (!lines.length) return null;
    const items = cart.items.slice();
    lines.forEach(function (line) {
      const at = items.findIndex(function (it) { return it.key === line.key; });
      if (at === -1) items.unshift(line); else items[at] = line;
    });
    const sum = function (f) { return items.reduce(function (n, it) { return n + (Number(it[f]) || 0); }, 0); };
    const total = sum('final_line_price');
    return Object.assign({}, cart, {
      items: items, item_count: sum('quantity'), total_price: total, items_subtotal_price: total,
      original_total_price: sum('original_line_price'), cart_level_discount_applications: [],
    });
  }

  // Fast Add opens the drawer at the tap, not after Shopify's answer (about
  // 1 s, more on phones): the line being added is drawn from the page's
  // product (/products/<handle>.js, read ahead) and the last cart, without
  // stepper / remove until Shopify answers; then the real cart replaces it,
  // and a refusal takes it back out with Shopify's message. Only for the
  // product page's own product, no line properties; else the drawer opens
  // on the answer as before.
  let _ccPageProduct = null;
  function ccLoadPageProduct() {
    const m = location.pathname.match(/\/products\/([^/?#.]+)/);
    if (!m || _ccPageProduct) return;
    const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    originalFetch(root + 'products/' + m[1] + '.js')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (p) { if (p && Array.isArray(p.variants)) _ccPageProduct = p; })
      .catch(function () { /* no instant drawer, the answer opens it */ });
  }

  function ccPendingLine(form) {
    const p = _ccPageProduct;
    if (!p || !_ccLastCart || !Array.isArray(_ccLastCart.items)) return null;
    const hasProps = Array.prototype.some.call(form.querySelectorAll('[name^="properties["]'), function (el) {
      return !el.disabled && el.value && !((el.type === 'checkbox' || el.type === 'radio') && !el.checked);
    });
    if (hasProps || form.querySelector('[name="selling_plan"][value]:not([value=""])')) return null;
    const vid = String((form.querySelector('[name="id"]') || {}).value || '');
    const v = p.variants.find(function (x) { return String(x.id) === vid; });
    if (!v || typeof v.price !== 'number') return null;
    const qty = Math.max(1, parseInt((form.querySelector('[name="quantity"]') || {}).value, 10) || 1);
    const same = _ccLastCart.items.find(function (it) {
      return String(it.variant_id) === vid && !(it.properties && Object.keys(it.properties).length);
    });
    if (same) {
      const n = same.quantity + qty;
      return Object.assign({}, same, { quantity: n, final_line_price: same.final_price * n, original_line_price: same.original_price * n, _ccPending: true });
    }
    let img = (v.featured_image && v.featured_image.src) || p.featured_image || '';
    if (img && img.indexOf('//') === 0) img = 'https:' + img;
    return {
      key: 'cc-pending:' + vid, id: v.id, variant_id: v.id, product_id: p.id, handle: p.handle,
      product_title: p.title, title: p.title, variant_title: v.title,
      product_has_only_default_variant: p.variants.length === 1,
      image: img, quantity: qty, price: v.price, original_price: v.price, final_price: v.price,
      line_price: v.price * qty, original_line_price: v.price * qty, final_line_price: v.price * qty,
      properties: {}, _ccPending: true,
    };
  }

  // The theme's own stock cap, which its handler would have applied (Halo:
  // the button's data-inventory-quantity; else the quantity field's max).
  // Shopify may accept more (stores that sell past zero), so Fast Add keeps
  // the theme's limit instead of letting shoppers past it.
  function ccThemeStockCap(form, btn) {
    const raw = btn.getAttribute('data-inventory-quantity') || (form.querySelector('[name="quantity"]') || {}).max || '';
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function ccFastAdd(form, btn) {
    if (btn._ccAdding) return;
    const cap = ccThemeStockCap(form, btn);
    if (cap && _ccLastCart && Array.isArray(_ccLastCart.items)) {
      const variantId = String((form.querySelector('[name="id"]') || {}).value || '');
      const inCart = _ccLastCart.items.filter(function (it) { return String(it.variant_id || it.id) === variantId; })
        .reduce(function (n, it) { return n + (it.quantity || 0); }, 0);
      const wanted = Math.max(1, parseInt((form.querySelector('[name="quantity"]') || {}).value, 10) || 1);
      if (inCart + wanted > cap) {
        ccToast(inCart >= cap
          ? bxT('storefront.drawer.stock_cap_reached', 'You can\'t add more of this item. You already have {count} in your cart.', { count: inCart })
          : bxT('storefront.drawer.stock_cap_left', 'Only {count} more of this item can be added.', { count: cap - inCart }));
        return;
      }
    }
    btn._ccAdding = true;
    btn.setAttribute('aria-busy', 'true');
    btn.style.opacity = '0.7';
    const data = new FormData(form);
    const pendingCart = ccCartWithAdded(_ccLastCart, ccPendingLine(form));
    if (pendingCart) {
      if (_ccOpenTimer) { clearTimeout(_ccOpenTimer); _ccOpenTimer = null; }
      renderDrawer({ cart: pendingCart }).catch(function () { /* the answer draws it */ });
    }
    const drawerOpen = function () { const o = document.getElementById('cc-overlay'); return !!(o && o.classList.contains('active')); };
    _ccExternalAddInFlightAt = Date.now();
    ccCountAddRequest('fast add (ours)');
    ccAddStarted();
    originalFetch('/cart/add.js', { method: 'POST', body: data, headers: { Accept: 'application/json' } })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (json) {
          const fresh = ccAddEnded();
          if (res.ok && (!fresh || pendingCart) && !drawerOpen()) {
            // Already shown at the tap or reported and opening, and the
            // shopper closed it since: leave it closed.
            document.dispatchEvent(new CustomEvent('brix:cart:added', { detail: json }));
          } else if (res.ok) {
            // Drawn at once from what we know (last cart + the added line),
            // then the exact cart (discounts, gifts, counters) in place.
            const known = ccCartWithAdded(_ccLastCart, json);
            if (known) {
              if (_ccOpenTimer) { clearTimeout(_ccOpenTimer); _ccOpenTimer = null; }
              renderDrawer({ cart: known }).then(function () { return renderDrawer(); }).catch(function () { scheduleOpenDrawer(0); });
            } else {
              scheduleOpenDrawer(0);
            }
            document.dispatchEvent(new CustomEvent('brix:cart:added', { detail: json }));
          } else {
            // Drawn at the tap but refused: back to the real cart.
            if (pendingCart && drawerOpen()) renderDrawer({ cart: _ccLastCart }).then(function () { return renderDrawer(); }).catch(function () {});
            ccToast(json.description || json.message || bxT('storefront.drawer.add_failed', 'This item could not be added to your cart.'));
          }
        });
      })
      .catch(function () {
        ccAddEnded();
        if (pendingCart && drawerOpen()) closeDrawer();
        // The add didn't go through at all: let the form do it the normal way.
        try { form.submit(); } catch (e) { /* noop */ }
      })
      .finally(function () {
        btn._ccAdding = false;
        btn.removeAttribute('aria-busy');
        btn.style.opacity = '';
      });
  }

  if (container.dataset.fastAdd === 'true') ccLoadPageProduct();

  // Before the theme's own handlers (capture), only the product form's real
  // Add to cart button (never quantity +/-, never Buy it now / wallets).
  document.addEventListener('click', function (e) {
    if (!ccFastAddOn()) return;
    const btn = e.target.closest && e.target.closest('button, input[type="submit"]');
    if (!btn || btn.closest('#cc-root') || btn.closest('.shopify-payment-button')) return;
    const form = btn.form || btn.closest('form');
    if (!form || !/\/cart\/add/.test(form.getAttribute('action') || '') || !form.querySelector('[name="id"]')) return;
    const type = (btn.getAttribute('type') || 'submit').toLowerCase();
    if (type !== 'submit' && btn.name !== 'add') return;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    ccFastAdd(form, btn);
  }, true);

  // An Add to cart click opens our drawer only when something was really
  // added. It used to open 600 ms after every such click: when the theme
  // refused the add (e.g. all the stock already in the cart, extrokids'
  // "You cannot add more of the items into the cart"), our drawer opened
  // anyway, unchanged, and covered the theme's message: "it doesn't add".
  // An add we see (fetch / XHR / our form intercept) opens the drawer when
  // it answers; for adds we can't see, the cart's item count decides.
  function ccOpenIfClickAdded() {
    const clickedAt = Date.now();
    setTimeout(function () {
      if (!_ccActive || _ccExternalAddInFlightAt >= clickedAt || document.getElementById('cc-overlay')) return;
      originalFetch('/cart.js')
        .then(function (r) { return r.json(); })
        .then(function (cart) {
          const count = cart.item_count || 0;
          const grew = _ccSeenCount !== -1 && count > _ccSeenCount;
          _ccSeenCount = count;
          _ccLastCart = cart;
          if (grew) scheduleOpenDrawer(0);
        })
        .catch(function () { /* no answer: the poll still catches a real add */ });
    }, 1500);
  }

  // Shared "is this a known native cart drawer?" identification — used both
  // by the generic click fallback right below and by the body
  // MutationObserver further down, so there's exactly one place that
  // defines what counts as a positively-identified native drawer.
  const CC_DRAWER_TAGS = [
    'cart-notification', 'cart-drawer',   // Dawn family
    'mini-cart',                           // Focal / Impact
    'drawer-component', 'sidebar-cart', 'ajax-cart', // other modern themes
  ];
  const CC_DRAWER_IDS = [
    'CartDrawer', 'cart-sidebar', 'MiniCart', 'mini-cart',
    'ajax-cart', 'CartContainer', 'slideout-cart', 'slide-cart', 'flyout-cart',
    'sidebar-cart',                        // Prestige / Warehouse
    'cart-drawer',                         // Saviour (confirmed via aria-controls="cart-drawer" on the header cart button)
  ];
  const CC_OPEN_CLASSES = [
    'open', 'is-open', 'is-visible', 'active', 'is-active', 'show', 'cart--open',
    'drawer--is-open',                     // Debut / Brooklyn / Impulse
    'drawer--open',                        // Prestige / Focal / Impact
    'drawer--visible',                     // Pipeline / Broadcast
    'js-drawer-open',                      // Archetype themes (applied to body)
  ];
  // Distinct from CC_OPEN_CLASSES above — these are STATE classes themes
  // apply to <html>/<body> (not to the drawer element itself) that their
  // own stylesheet keys push-layout rules off, independent of whether the
  // drawer panel is visible. Shared here (not just inside
  // ccNeutralizeNativeDrawer) so the diagnostic instrumentation below can
  // recognize and log the same set.
  const CC_DRAWER_STATE_CLASSES = ['cart-drawer-open', 'drawer-open', 'js-drawer-open', 'cart-open', 'is-open', 'open-drawer'];
  // The page itself is never a "native drawer": themes such as Halo (used on
  // extrokids.com) open their cart by adding a class like cart-sidebar-show
  // to <body>, which matched the class test below and hid the whole page
  // (white screen after Add to cart).
  function ccIsPageShell(el) {
    if (!el || el === document.documentElement || el === document.body) return true;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'main' || el.id === 'MainContent') return true;
    return typeof el.querySelector === 'function' && !!el.querySelector('main, #MainContent');
  }

  // A <body>/<html> class saying the theme's CART is open (cart-sidebar-show,
  // cart-drawer-open...): only cart words, so a menu sidebar never opens ours.
  function ccIsCartStateClass(c) {
    return /cart.*(show|open|active|visible)|(show|open|active).*cart/i.test(c);
  }
  // Classes cleared while ours takes over: the known drawer-state ones too.
  function ccIsDrawerStateClass(c) {
    return CC_DRAWER_STATE_CLASSES.indexOf(c) !== -1 || ccIsCartStateClass(c);
  }

  function ccLooksLikeNativeDrawer(el) {
    if (!el || !el.tagName) return false;
    if (ccIsPageShell(el)) return false;
    // Explicit exclusion, checked first: never treat anything inside Cart
    // Ninja's own drawer as a native one, regardless of any class/id/tag
    // naming coincidence the heuristics below might otherwise match.
    if (typeof el.closest === 'function' && el.closest('[data-cart-ninja-drawer]')) return false;
    return (
      CC_DRAWER_TAGS.includes(el.tagName.toLowerCase()) ||
      CC_DRAWER_IDS.includes(el.id) ||
      (el.className && typeof el.className === 'string' &&
        (el.className.includes('cart-drawer') || el.className.includes('mini-cart') ||
          el.className.includes('ajax-cart') || el.className.includes('cart-sidebar') ||
          el.className.includes('drawer--cart') || el.className.includes('drawer--right') ||
          el.className.includes('mini_cart') || el.className.includes('cart_container') ||
          el.className.includes('theme-drawer'))) // Saviour theme
    );
  }

  // 5b. Cart icon intercept — opens our drawer when the theme's cart icon is clicked
  // Covers Dawn, Debut, Brooklyn, Impulse, Focal, Impact, Prestige, Turbo, Flex,
  // Broadcast, Symmetry, Pipeline, Warehouse, and generic catch-alls
  document.addEventListener('click', function (e) {
    const cartTrigger = e.target.closest(
      // Dawn family
      '#cart-icon-bubble,' +
      '.header__icon--cart,' +
      // Debut / Brooklyn
      '.site-header__cart,' +
      '.site-header__cart-toggle,' +
      // Archetype (Impulse, Motion, Streamline)
      '.site-nav__link--cart,' +
      '.js-drawer-open-cart,' +
      // Maestrooo (Focal, Impact, Warehouse)
      '[aria-controls="mini-cart"],' +
      '[aria-controls="sidebar-cart"],' +
      '[data-action="open-mini-cart"],' +
      '[data-action="toggle-cart"],' +
      '[data-action="open-cart"],' +
      // Prestige
      '[data-action="open-drawer"],' +
      '.header__cart-toggle,' +
      // Out of the Sandbox (Turbo, Flex)
      '.cart-button,' +
      '.header-cart,' +
      '[data-show-cart],' +
      '.mini_cart-toggle,' +
      // Broadcast
      '[data-drawer-trigger="cart-drawer"],' +
      '.header__cart__link,' +
      // Symmetry
      '.cart-link,' +
      '.toggle-cart,' +
      // Pipeline
      '[data-cart-toggle],' +
      '.header-cart__link,' +
      // Current theme
      '[data-testid="cart-drawer-trigger"],' +
      // Universal catch-alls
      'a[href="/cart"],' +
      '[data-ajax-cart-trigger]'
    );
    if (cartTrigger) {
      if (!_ccActive) return; // drawer not configured — let theme handle cart navigation
      ccDebug('cart trigger intercept: matched known selector', cartTrigger);
      e.preventDefault();
      e.stopImmediatePropagation();
      openDrawer();
      return;
    }

    // Fallback for themes outside the selector list above: a toggle button
    // that references a target via aria-controls (a standard accessibility
    // pattern for disclosure/toggle widgets) is only treated as a cart
    // trigger if the referenced element positively matches our known
    // native-drawer identification (ccLooksLikeNativeDrawer) — never a
    // blanket "any aria-controls button", which would risk intercepting
    // unrelated toggles (mobile nav, filters, newsletter modals, etc.).
    if (!_ccActive) return;
    const ariaBtn = e.target.closest('[aria-controls]');
    if (!ariaBtn) return;
    const targetId = ariaBtn.getAttribute('aria-controls');
    const targetEl = targetId && document.getElementById(targetId);
    if (targetEl && ccLooksLikeNativeDrawer(targetEl)) {
      ccDebug('cart trigger intercept: generic aria-controls fallback matched', ariaBtn, targetEl);
      e.preventDefault();
      e.stopImmediatePropagation();
      openDrawer();
    }
  }, true);

  // 6. Shopify section rendering events (used when themes reload sections via AJAX)
  document.addEventListener('shopify:section:load', function () {
    if (new URL(location.href).searchParams.get('added')) scheduleOpenDrawer(100);
    // Re-scan for cart-count badges — a section reload can swap in a NEW
    // element (e.g. header re-render), which the one-time querySelectorAll
    // at boot would never see. Safe to call repeatedly: each element
    // self-guards via el._ccWatching, so already-watched badges are skipped.
    ccDebug('shopify:section:load — re-scanning cart-count badges');
    ccWatchCartCount();
  });

  // 7. MutationObserver — watches ALL cart count badges as a last-resort fallback.
  // Fires when count increases, meaning an item was just added.
  const CC_COUNT_SELECTOR =
    '[data-cart-count],[data-cart-item-count],[data-item-count],' +
    '.cart-count,.cart__item-count,.CartCount,#cart-icon-bubble,' +
    '.cart-item-count,.site-header__cart-count,#cart-count,' +
    '[data-header-cart-count],.header__cart-count,.nav-cart-count,' +
    '.cart-link__count,.header-cart-count,.cart__count';

  function ccWatchCartCount() {
    document.querySelectorAll(CC_COUNT_SELECTOR).forEach(function (el) {
      if (el._ccWatching) return;
      el._ccWatching = true;
      let lastCount = parseInt(el.textContent || el.getAttribute('data-cart-count') || el.getAttribute('data-item-count') || 0);
      new MutationObserver(function () {
        const now = parseInt(el.textContent || el.getAttribute('data-cart-count') || el.getAttribute('data-item-count') || 0);
        // Ours already open on an add we saw: that add's answer redraws it
        // (this was a second redraw right after it on extrokids' upsell ADD).
        const ours = document.getElementById('cc-overlay');
        const seenAdd = ours && ours.classList.contains('active') && Date.now() - _ccExternalAddInFlightAt < 5000;
        if (now > lastCount && !seenAdd) {
          scheduleOpenDrawer(200);
        }
        lastCount = now;
      }).observe(el, { childList: true, subtree: true, characterData: true, attributes: true });
    });
  }

  // 8. Body MutationObserver — detects when themes dynamically show their
  // cart drawer/panel. This is the universal fallback for themes not
  // covered by the selector lists above (uses the shared
  // ccLooksLikeNativeDrawer identification).
  //
  // Two independent signals, either one triggers: (a) a known open/active
  // class name appears (fast, precise, catches most themes), or (b) the
  // element's actual visibility (computed display/visibility/opacity, plus
  // the hidden and aria-hidden attributes) transitions from hidden to
  // shown, however the theme toggles it — some themes never add one of our
  // known class names at all, and instead toggle via inline style, the
  // `hidden` attribute, or `aria-hidden`. Tracks each element's last-known
  // visibility on the node itself (mirrors the _ccWatching pattern used for
  // cart-count elements below) so this only fires on a real hidden→shown
  // transition, not on every unrelated attribute tweak while already open.
  //
  // Beyond just opening ours, this also actively neutralizes the native
  // drawer — otherwise both end up visible at once (Bug: double drawer).
  // Neutralization only happens once the element has been POSITIVELY
  // identified as a known native drawer (never a blanket hide), and is
  // restored automatically if our own drawer fails to actually appear
  // within a short window, so a Cart Ninja failure can never leave the
  // customer with no cart access at all.
  function ccIsVisible(el) {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const cs = window.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') !== 0;
  }
  // Themes that open their drawer through a <body>/<html> class: the drawer
  // element itself doesn't change, so find whichever one is now showing.
  function ccVisibleNativeDrawers() {
    const found = [];
    const candidates = document.querySelectorAll('[class*="cart"], [id*="cart"], [class*="drawer"], ' + CC_DRAWER_TAGS.join(','));
    for (let i = 0; i < candidates.length && found.length < 4; i++) {
      const c = candidates[i];
      if (!ccLooksLikeNativeDrawer(c) || !ccIsVisible(c)) continue;
      if (found.some(function (f) { return f.contains(c); })) continue;
      found.push(c);
    }
    return found;
  }

  // At least part of it inside the window (a drawer parked off the edge by a
  // transform or a negative offset is "visible" to CSS but not open).
  function ccOnScreen(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left < window.innerWidth - 1 && r.right > 1 && r.top < window.innerHeight - 1 && r.bottom > 1;
  }

  (function () {
    // Remember how the theme's drawers look now, so their first change on
    // load isn't taken for an open.
    try {
      document.querySelectorAll('[class*="cart"], [id*="cart"], [class*="drawer"], ' + CC_DRAWER_TAGS.join(',')).forEach(function (c) {
        if (c._ccPrevVisible === undefined && ccLooksLikeNativeDrawer(c)) c._ccPrevVisible = ccIsVisible(c);
      });
    } catch (e) { /* the watcher below still works without it */ }
    new MutationObserver(function (mutations) {
      for (const m of mutations) {
        const el = m.target;
        if ((el === document.body || el === document.documentElement) && m.type === 'attributes' && m.attributeName === 'class') {
          if (!Array.prototype.some.call(el.classList, ccIsCartStateClass)) continue;
          ccMilestone('Native drawer open attempt detected (page state class)', el.className);
          if (!document.getElementById('cc-overlay')) scheduleOpenDrawer(200); // ours already open: nothing to redraw
          if (!_ccActive) continue;
          // Take the class off right away: this runs before the browser draws
          // the next frame, so the theme's sidebar (and its dark overlay),
          // shown by CSS keyed to that class, never appears. Before, it slid
          // in for a moment and was then hidden as ours opened: "opening,
          // closing and opening again" on extrokids.
          const page = el;
          const left = Array.prototype.filter.call(page.classList, ccIsCartStateClass);
          if (left.length) {
            page.classList.remove.apply(page.classList, left);
            ccMilestone('Native drawer state class cleared', left.join(' '));
          }
          // A theme that also shows its drawer another way: hide what shows.
          [0, 150, 400].forEach(function (ms) {
            setTimeout(function () { if (_ccActive) ccVisibleNativeDrawers().forEach(ccNeutralizeNativeDrawer); }, ms);
          });
          continue;
        }
        if (!ccLooksLikeNativeDrawer(el)) continue;
        ccMilestone('Native cart detected', el.tagName + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : ''));
        if (m.type !== 'attributes') continue;

        const matchedOpenClass = m.attributeName === 'class' &&
          CC_OPEN_CLASSES.some((c) => el.classList.contains(c));

        const nowVisible = ccIsVisible(el);
        const known = el._ccPrevVisible !== undefined;
        const wasVisible = !!el._ccPrevVisible;
        el._ccPrevVisible = nowVisible;
        const becameVisible = nowVisible && !wasVisible;

        if (!matchedOpenClass && !becameVisible) continue;
        // A drawer we had never seen before: its first change may just be the
        // theme finishing its set-up, not an open (Standtron's
        // <aside class="cart-drawer is-loading">, parked off the right edge
        // and never display:none, loses is-loading on page load: our drawer
        // opened by itself on some visits). Off the screen now: open only if
        // it is on the screen once a slide-in would have finished.
        if (!matchedOpenClass && !known && !ccOnScreen(el)) {
          setTimeout(function () {
            if (document.getElementById('cc-overlay') || !ccIsVisible(el) || !ccOnScreen(el)) return;
            ccMilestone('Native drawer open attempt detected (first seen, on screen)', el.tagName);
            scheduleOpenDrawer(0);
            if (_ccActive) ccNeutralizeNativeDrawer(el);
          }, 400);
          continue;
        }
        ccMilestone('Native drawer open attempt detected (body observer)', { matchedOpenClass, becameVisible });
        ccDebug('native drawer detected via body observer', el, { matchedOpenClass, becameVisible });
        scheduleOpenDrawer(200);
        if (!_ccActive) continue; // drawer not configured — leave native panel alone
        ccNeutralizeNativeDrawer(el);
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open'] });
  })();

  // Hides a positively-identified native drawer element while our own
  // drawer takes over, and restores it automatically if our drawer doesn't
  // actually render within the window below (config load failure, render
  // exception, etc.) — the customer must always end up with a usable cart.
  // Snapshots an inline style property so it can be restored later, without
  // ever needing to know what the theme's stylesheet-level default is.
  function ccSnapshotStyle(el, prop) {
    return { value: el.style[prop], priority: el.style.getPropertyPriority(prop) };
  }
  function ccRestoreStyle(el, prop, snap) {
    if (snap.value) el.style.setProperty(prop, snap.value, snap.priority);
    else el.style.removeProperty(prop);
  }

  // Hides ONE element (display:none + pointer-events:none), returns a
  // restore() closure. Split out of ccNeutralizeNativeDrawer so the same
  // hide/restore logic can be applied to a whole chain of elements, not
  // just the single one the MutationObserver happened to match.
  function ccHideSingleElement(target) {
    // Last line of defence: never the page itself.
    if (ccIsPageShell(target)) return function () {};
    const prevDisplay = ccSnapshotStyle(target, 'display');
    const prevPointerEvents = ccSnapshotStyle(target, 'pointerEvents');
    target.style.setProperty('display', 'none', 'important');
    // Defense in depth alongside display:none — if later theme CSS (or a
    // subsequent re-render) ever overrides our display override, this
    // still guarantees the element can't intercept clicks/taps.
    target.style.setProperty('pointer-events', 'none', 'important');
    return function restore() {
      ccRestoreStyle(target, 'display', prevDisplay);
      ccRestoreStyle(target, 'pointerEvents', prevPointerEvents);
    };
  }

  function ccNeutralizeNativeDrawer(el) {
    try {
      if (el._ccNeutralized) return; // already handled for this open cycle

      // Themes often toggle attributes on an INNER content element (e.g.
      // .cart-drawer__inner) while an OUTER wrapper (e.g. the .cart-drawer
      // block it belongs to, or a <cart-drawer> custom element) is the one
      // that actually participates in the page's flex/grid layout and
      // reserves width for the drawer as a "track" — its own attributes
      // never change when the drawer opens/closes, so the MutationObserver
      // never matches it directly, and hiding only the inner element left
      // that outer wrapper's reserved space rendering blank instead of
      // collapsing (the "text disappeared but the space stayed" bug).
      // Walking up and also neutralizing every ancestor that independently
      // matches ccLooksLikeNativeDrawer (BEM naming makes this reliable —
      // cart-drawer__inner's ancestor chain almost always includes a
      // plain .cart-drawer element) closes that gap generically, for any
      // theme built this way, not just Saviour specifically.
      const targets = [el];
      let ancestor = el.parentElement;
      let ancestorGuard = 0;
      while (ancestor && ancestor !== document.body && ancestorGuard < 8) {
        ancestorGuard++;
        if (ccLooksLikeNativeDrawer(ancestor)) targets.push(ancestor);
        ancestor = ancestor.parentElement;
      }

      // Themes built on native <dialog> + showModal() get a browser-native
      // ::backdrop dimming layer that isn't a regular DOM node — it's not
      // selectable, doesn't have a class, and hiding the dialog's own
      // content via display:none does NOT remove it, because the dialog is
      // still logically "open" as far as the browser is concerned. Only
      // dialog.close() actually closes it and removes the backdrop (and,
      // as a side effect, collapses any reserved layout space inside it
      // too — the ancestor-walk above still runs regardless, in case the
      // reserved-space wrapper sits outside the dialog).
      const dialogAncestor = typeof el.closest === 'function' ? el.closest('dialog') : null;
      const wasOpenDialog = dialogAncestor && dialogAncestor.open;
      if (wasOpenDialog) {
        try {
          dialogAncestor.close();
          ccMilestone('Native overlay suppressed (dialog.close() removed its ::backdrop)', dialogAncestor);
          ccDebug('native drawer neutralize: closed native <dialog> ancestor (removes its ::backdrop too)', dialogAncestor);
        } catch (dialogErr) {
          ccDebug('native drawer neutralize: dialog.close() failed', dialogErr);
        }
      }

      // Many themes lock body/html scroll and add a scrollbar-compensation
      // padding/margin the instant their own drawer starts opening — that
      // JS still runs even though we hide the panel below, so without also
      // undoing it here the compensation is left applied to nothing,
      // showing up as an unexplained blank gutter on the page edge. Our
      // own drawer never relies on this (confirmed: nothing in this file
      // sets body/html overflow), so it's safe to clear.
      //
      // Beyond simple scrollbar compensation, some themes go further and
      // add a dedicated STATE CLASS to <html>/<body> (independent of
      // whichever drawer element itself we matched above) that their own
      // stylesheet keys a "push"-style layout off — e.g.
      // `body.drawer-open .page-width { width: calc(100% - 420px) }`.
      // Neither hiding the drawer panel nor clearing overflow/padding
      // touches that class at all, so the page stays visually compressed
      // even with the drawer itself fully suppressed. Removing the class
      // is the correct fix here (not guessing at the theme's specific
      // width/transform/margin CSS) — it undoes whatever the theme's own
      // stylesheet is keyed to, without us needing to know those rules.
      const prevHtmlClasses = Array.prototype.filter.call(document.documentElement.classList, ccIsDrawerStateClass);
      const prevBodyClasses = Array.prototype.filter.call(document.body.classList, ccIsDrawerStateClass);

      const prevBodyOverflow = ccSnapshotStyle(document.body, 'overflow');
      const prevBodyPaddingRight = ccSnapshotStyle(document.body, 'paddingRight');
      const prevBodyMarginRight = ccSnapshotStyle(document.body, 'marginRight');
      const prevBodyTransform = ccSnapshotStyle(document.body, 'transform');
      const prevBodyWidth = ccSnapshotStyle(document.body, 'width');
      const prevBodyMaxWidth = ccSnapshotStyle(document.body, 'maxWidth');
      const prevHtmlOverflow = ccSnapshotStyle(document.documentElement, 'overflow');
      const prevHtmlPaddingRight = ccSnapshotStyle(document.documentElement, 'paddingRight');
      const prevHtmlTransform = ccSnapshotStyle(document.documentElement, 'transform');
      const prevHtmlWidth = ccSnapshotStyle(document.documentElement, 'width');
      const prevHtmlMaxWidth = ccSnapshotStyle(document.documentElement, 'maxWidth');

      targets.forEach(function (t) { t._ccNeutralized = true; });
      const restoreFns = targets.map(ccHideSingleElement);
      ccMilestone('Native drawer blocked');
      ccMilestone('Native drawer suppressed', targets.map(function (t) {
        return t.tagName + (t.id ? '#' + t.id : '') + (t.className && typeof t.className === 'string' ? '.' + t.className.trim().split(/\s+/).join('.') : '');
      }).join(' <- '));
      if (prevHtmlClasses.length) document.documentElement.classList.remove.apply(document.documentElement.classList, prevHtmlClasses);
      if (prevBodyClasses.length) document.body.classList.remove.apply(document.body.classList, prevBodyClasses);
      document.body.style.removeProperty('overflow');
      document.body.style.removeProperty('padding-right');
      document.body.style.removeProperty('margin-right');
      document.body.style.removeProperty('transform');
      document.body.style.removeProperty('width');
      document.body.style.removeProperty('max-width');
      document.documentElement.style.removeProperty('overflow');
      document.documentElement.style.removeProperty('padding-right');
      document.documentElement.style.removeProperty('transform');
      document.documentElement.style.removeProperty('width');
      document.documentElement.style.removeProperty('max-width');
      ccMilestone('Body state changed (cleared theme scroll-lock overflow/padding/transform/width + drawer-state classes)');
      ccDebug('native drawer neutralize: hid element(s) + cleared body/html scroll-lock', targets, { removedHtmlClasses: prevHtmlClasses, removedBodyClasses: prevBodyClasses });

      // Diagnostic-only, not a fix by itself: shortly after neutralizing,
      // check whether the page is actually back to full width. If it
      // isn't, walk document.body's direct children and log each one's
      // rendered width/transform/margin — pinpointing the exact wrapper
      // still compressing the page instead of guessing at theme-specific
      // selectors blind.
      setTimeout(function () {
        try {
          const viewportWidth = document.documentElement.clientWidth;
          const bodyWidth = document.body.getBoundingClientRect().width;
          if (bodyWidth >= viewportWidth - 4) {
            ccMilestone('Storefront layout unchanged');
            ccMilestone('No push-drawer layout detected');
          } else {
            ccMilestone('STOREFRONT WIDTH REDUCED — expected ~' + viewportWidth + 'px, body renders at ' + Math.round(bodyWidth) + 'px. Scanning body children for the culprit:');
            Array.prototype.forEach.call(document.body.children, function (child) {
              if (child.id === 'cc-root' || (child.closest && child.closest('[data-cart-ninja-drawer]'))) return;
              const rect = child.getBoundingClientRect();
              const cs = window.getComputedStyle(child);
              if (rect.width < viewportWidth - 4) {
                ccMilestone('  suspect:', child.tagName + (child.id ? '#' + child.id : '') + (child.className && typeof child.className === 'string' ? '.' + child.className.trim().split(/\s+/).join('.') : ''), {
                  renderedWidth: rect.width, computedWidth: cs.width, computedMaxWidth: cs.maxWidth,
                  computedTransform: cs.transform, computedMarginRight: cs.marginRight,
                });
              }
            });
          }
        } catch (diagErr) {
          ccDebug('native drawer neutralize: width-verification diagnostic failed', diagErr);
        }
      }, 400);

      setTimeout(function () {
        try {
          const ourOverlay = document.getElementById('cc-overlay');
          const ourDrawerOpen = ourOverlay && ourOverlay.classList.contains('active');
          if (!ourDrawerOpen) {
            // Our drawer never actually opened — restore native access
            // (and whatever scroll-lock/state it expects) rather than
            // leave the customer stranded.
            ccDebug('native drawer neutralize: our drawer did not open in time, restoring native element(s)', targets);
            restoreFns.forEach(function (restore) { restore(); });
            if (prevHtmlClasses.length) document.documentElement.classList.add.apply(document.documentElement.classList, prevHtmlClasses);
            if (prevBodyClasses.length) document.body.classList.add.apply(document.body.classList, prevBodyClasses);
            ccRestoreStyle(document.body, 'overflow', prevBodyOverflow);
            ccRestoreStyle(document.body, 'paddingRight', prevBodyPaddingRight);
            ccRestoreStyle(document.body, 'marginRight', prevBodyMarginRight);
            ccRestoreStyle(document.body, 'transform', prevBodyTransform);
            ccRestoreStyle(document.body, 'width', prevBodyWidth);
            ccRestoreStyle(document.body, 'maxWidth', prevBodyMaxWidth);
            ccRestoreStyle(document.documentElement, 'overflow', prevHtmlOverflow);
            ccRestoreStyle(document.documentElement, 'paddingRight', prevHtmlPaddingRight);
            ccRestoreStyle(document.documentElement, 'transform', prevHtmlTransform);
            ccRestoreStyle(document.documentElement, 'width', prevHtmlWidth);
            ccRestoreStyle(document.documentElement, 'maxWidth', prevHtmlMaxWidth);
            if (wasOpenDialog) {
              try { dialogAncestor.showModal(); } catch (reopenErr) { ccDebug('native drawer neutralize: dialog.showModal() restore failed', reopenErr); }
            }
          }
        } catch (restoreErr) {
          ccDebug('native drawer neutralize: restore check failed', restoreErr);
        } finally {
          targets.forEach(function (t) { t._ccNeutralized = false; });
        }
      }, 1200);
    } catch (err) {
      ccDebug('native drawer neutralize: failed, leaving native element untouched', err);
    }
  }

  // Centralized reference to Cart Ninja's native-drawer suppression system —
  // consolidates the pieces defined above/below into one documented,
  // introspectable surface (exposed as window.__CC_NATIVE_CART_SUPPRESSOR__
  // for debugging) without changing any of their underlying behavior:
  //   - isNativeDrawer(el): the shared positive-identification heuristic
  //     (tag/id/class match, explicitly excluding Cart Ninja's own
  //     [data-cart-ninja-drawer] elements first).
  //   - suppress(el): hides a positively-identified native drawer element,
  //     closes it if it's a native <dialog> (removing its ::backdrop and
  //     inert-page side effects), and clears any body/html scroll-lock
  //     side effects the theme applied — all restorable if Cart Ninja's own
  //     drawer fails to open in time.
  //   - config: the tag/id/class-substring/open-class lists driving
  //     detection, kept here purely for visibility (mutating this object
  //     has no effect — the functions above close over the real consts).
  // Runs idempotently: every entry point (click interception, the
  // customElement patch, the <dialog> patch, and the body MutationObserver)
  // already guards against acting twice on the same element/cycle via
  // el._ccNeutralized, so calling into this repeatedly across Add to Cart
  // clicks never creates duplicate listeners, observers, or styles — the
  // listeners/observers themselves are each registered exactly once per
  // page load thanks to the boot guard at the top of this file.
  const NativeCartSuppressor = {
    isNativeDrawer: ccLooksLikeNativeDrawer,
    suppress: ccNeutralizeNativeDrawer,
    config: { tags: CC_DRAWER_TAGS, ids: CC_DRAWER_IDS, openClasses: CC_OPEN_CLASSES },
  };
  window.__CC_NATIVE_CART_SUPPRESSOR__ = NativeCartSuppressor;

  // 9. history.pushState intercept — some themes navigate to /cart instead of opening a drawer.
  // We intercept that and open our drawer instead.
  (function () {
    const _origPush = history.pushState.bind(history);
    history.pushState = function (state, title, url) {
      if (url && (String(url) === '/cart' || String(url).match(/\/cart(\?.*)?$/))) {
        scheduleOpenDrawer(300);
        return;
      }
      return _origPush(state, title, url);
    };
    const _origReplace = history.replaceState.bind(history);
    history.replaceState = function (state, title, url) {
      if (url && (String(url) === '/cart' || String(url).match(/\/cart(\?.*)?$/))) {
        scheduleOpenDrawer(300);
        return;
      }
      return _origReplace(state, title, url);
    };
  })();

  ccWatchCartCount();
  document.addEventListener('DOMContentLoaded', ccWatchCartCount);
  // Exposed so the boot guard above can trigger a re-scan if this script
  // tag itself gets re-executed (e.g. full section HTML replacement),
  // without re-registering any delegated listener.
  window.__CC_REBIND__ = ccWatchCartCount;
  window.addEventListener('load', ccWatchCartCount);
  sendSessionPing();

  /* =================== EVENT TRACKING =================== */

  async function sendClickEvent(eventType) {
    try {
      // Attempt to get shop_id. If not available in CONFIG, use null.
      const shopId = CONFIG?.id || null;
      const payload = {
        shop_id: shopId,
        domain: SHOP,
        event_type: eventType,
        session_id: CC_SESSION_ID,
      };


      await originalFetch(CLICK_API, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...TUNNEL_HEADERS,
        },
        body: JSON.stringify(payload),
      });
    } catch (e) {
    }
  }

  async function sendSessionPing() {
    try {
      await originalFetch(SESSION_API, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...TUNNEL_HEADERS,
        },
        body: JSON.stringify({
          domain: SHOP,
          session_id: CC_SESSION_ID,
          page_type: (document.body && document.body.getAttribute('data-template')) || null,
        }),
      });
    } catch (e) {
    }
  }

  /* =================== CART ACTIONS =================== */

  // Debounce flag to prevent overlapping updates
  let _ccUpdating = false;

  async function updateQuantity(key, quantity) {
    if (_ccUpdating) return;
    _ccUpdating = true;
    try {
      // Optimistic UI: dim the item being changed
      const itemEl = document.querySelector(`[data-item-key="${key}"]`);
      if (itemEl) itemEl.style.opacity = '0.5';

      await originalFetch('/cart/change.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: key, quantity }),
      });
      await renderDrawer();
    } catch (e) {
    } finally {
      _ccUpdating = false;
    }
  }

  async function removeItem(key) {
    await updateQuantity(key, 0);
  }

  async function addToCart(variantId, quantity) {
    try {
      const rawId = String(variantId || '').trim();
      const resolvedId = ccExtractNumericId(rawId) || rawId;
      const res = await originalFetch('/cart/add.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: resolvedId, quantity: quantity || 1 }] }),
      });
      if (res.ok) {
        setTimeout(() => renderDrawer(), 300);
        setTimeout(() => renderDrawer(), 800);
        return true;
      } else {
        const errData = await res.json().catch(() => ({}));
        const msg = String(errData?.description || errData?.message || '').toLowerCase();
        const shouldResolve =
          res.status === 400 ||
          res.status === 404 ||
          res.status === 422 ||
          msg.includes('not found') ||
          msg.includes('cannot find') ||
          msg.includes('no variant') ||
          rawId.includes('gid://shopify/Product/');

        if (shouldResolve) {
          return await resolveAndAddVariant(rawId, quantity);
        }
        return false;
      }
    } catch (e) {
      return false;
    }
  }

  async function resolveAndAddVariant(productId, quantity) {
    try {
      const normalizedProductId = ccExtractNumericId(productId) || String(productId || '').trim();
      if (!normalizedProductId) return false;
      const res = await originalFetch('/products.json?limit=250');
      const data = await res.json();
      const product = (data.products || []).find((p) => String(p.id) === String(normalizedProductId));
      if (product && product.variants && product.variants.length > 0) {
        const resolvedVariantId = product.variants[0].id;
        const addRes = await originalFetch('/cart/add.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: [{ id: resolvedVariantId, quantity: quantity || 1 }] }),
        });
        if (addRes.ok) {
          setTimeout(() => renderDrawer(), 300);
          setTimeout(() => renderDrawer(), 800);
          return true;
        }
        return false;
      }

      // Fallback: try the ID directly as a variant id
      const addRes = await originalFetch('/cart/add.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: normalizedProductId, quantity: quantity || 1 }] }),
      });
      if (addRes.ok) {
        setTimeout(() => renderDrawer(), 300);
        setTimeout(() => renderDrawer(), 800);
        return true;
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  function ccCopyTextFallback(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
      document.body.appendChild(ta);
      try { ta.focus({ preventScroll: true }); } catch (_f) { ta.focus(); }
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {}
  }

  function applyCoupon(code) {
    if (!code) return;
    // Copy to clipboard
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(null, () => ccCopyTextFallback(code));
      } else {
        ccCopyTextFallback(code);
      }
    } catch (e) {
      ccCopyTextFallback(code);
    }
    // Toggle applied state so checkout URL picks it up
    if (appliedCouponCodes.includes(code)) {
      appliedCouponCodes = appliedCouponCodes.filter(c => c !== code);
    } else {
      appliedCouponCodes = [code];
    }
    _lastCopiedCode = code;
    setTimeout(() => {
      if (_lastCopiedCode === code) {
        _lastCopiedCode = null;
        renderDrawer();
      }
    }, 2000);

    sendClickEvent('coupon_click');
    renderDrawer();
  }

  /* =================== UPSELL AUTO SLIDE (phones) =================== */

  const CC_UPSELL_AUTO_MS = 3500;
  const CC_UPSELL_PAUSE_MS = 6000;
  function ccAutoSlideUpsell(list) {
    if (!list || list._ccAuto) return;
    const phone = window.matchMedia ? window.matchMedia('(max-width: 480px)') : null;
    const still = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    let pausedUntil = 0;
    const pause = () => { pausedUntil = Date.now() + CC_UPSELL_PAUSE_MS; };
    list.addEventListener('pointerdown', pause, { passive: true });
    list.addEventListener('touchstart', pause, { passive: true });
    list.addEventListener('focusin', pause);
    list._ccAuto = setInterval(() => {
      if (!list.isConnected) { clearInterval(list._ccAuto); return; }
      if (!phone || !phone.matches || (still && still.matches) || document.hidden || Date.now() < pausedUntil) return;
      const overlay = document.getElementById('cc-overlay');
      if (!overlay || !overlay.classList.contains('active')) return; // drawer closed
      const max = list.scrollWidth - list.clientWidth;
      if (max <= 5) return;
      const card = list.querySelector('.cc-upsell-card');
      const step = card ? card.getBoundingClientRect().width + (parseFloat(getComputedStyle(list).columnGap) || 0) : list.clientWidth;
      const next = list.scrollLeft + step > max + 5 ? 0 : list.scrollLeft + step;
      list.scrollTo({ left: next, behavior: 'smooth' });
    }, CC_UPSELL_AUTO_MS);
  }

  /* =================== SCROLL HELPERS =================== */

  function ccScrollContainer(containerId, direction) {
    const el = document.getElementById(containerId);
    if (!el) return;

    const computed = window.getComputedStyle(el);
    const gapRaw = computed.gap || computed.columnGap || computed.rowGap || '0px';
    const gap = parseFloat(String(gapRaw).split(' ')[0]) || 0;

    const canScrollX = el.scrollWidth - el.clientWidth > 5;
    const canScrollY = el.scrollHeight - el.clientHeight > 5;

    const firstCard = el.querySelector('.cc-upsell-card');

    // Vertical (column) carousel uses the same left/right buttons for up/down.
    if (canScrollY && !canScrollX) {
      let delta = 280;
      if (firstCard) {
        const h = firstCard.getBoundingClientRect().height;
        delta = Math.max(40, Math.round(h + gap));
      }
      el.scrollBy({ top: direction === 'left' ? -delta : delta, behavior: 'smooth' });
      return;
    }

    // Horizontal (row) carousel
    let delta = 290;
    if (firstCard) {
      const w = firstCard.getBoundingClientRect().width;
      delta = Math.max(40, Math.round(w + gap));
    }
    el.scrollBy({ left: direction === 'left' ? -delta : delta, behavior: 'smooth' });
  }

  /* ---- Coupon carousel: move exactly one card per click ---- */
  function ccCouponNav(direction) {
    const el = document.getElementById('cc-coupon-list');
    if (!el) return;
    const card = el.querySelector('[data-coupon-card]');
    if (!card) return;
    // card width + gap (12px)
    const cardWidth = card.offsetWidth + 12;
    el.scrollBy({ left: direction === 'left' ? -cardWidth : cardWidth, behavior: 'smooth' });
  }

  /* =================== PROGRESS HELPERS =================== */

  function getProgressInfo(cartTotal, cartQty, progress) {
    const mode = progress.mode;
    const currentVal = mode === 'quantity' ? cartQty || 0 : cartTotal || 0;
    const tiers = progress.tiers || [];

    // Use the maxTarget already computed by parseProgressData (which derives
    // it from the highest tier). Guaranteed to be > 0.
    const maxTarget = progress.maxTarget || 1000;

    const completed = tiers.filter((t) => currentVal >= t.target);
    const upcoming = tiers.find((t) => t.target > currentVal);
    const nextAmount = upcoming ? upcoming.target - currentVal : 0;

    // Guard against NaN: ensure percentage is always a valid number
    let percentage = maxTarget > 0 ? (currentVal / maxTarget) * 100 : 0;
    if (isNaN(percentage) || !isFinite(percentage)) percentage = 0;
    percentage = Math.min(100, Math.max(0, percentage));


    return { currentVal, maxTarget, completed, upcoming, nextAmount, percentage, mode, tiers };
  }

  // Auto-adds each completed tier's reward product(s) to the cart, and
  // removes any previously auto-added reward product whose tier the cart has
  // dropped back below. Line items we add carry a `_brixReward` property so
  // they can be told apart from anything the shopper added themselves —
  // removal only ever touches lines carrying that marker.
  //
  // First automatic (non-click-triggered) cart mutation in this codebase —
  // guarded by _ccRewardSyncInFlight so overlapping renderDrawer() polls
  // (this runs on every one) can't fire duplicate /cart calls, and by
  // comparing against actual cart contents (not a flag) so it's idempotent
  // across reloads/tabs rather than relying on remembered state.
  async function syncRewardProducts(cart, pInfo) {
    if (_ccRewardSyncInFlight) return;

    const wantedProductIds = new Set();
    const freePricedIds = new Set();
    const wantedVariant = {};
    (pInfo.completed || []).forEach((tier) => {
      (tier.products || []).forEach((pid) => {
        const numId = ccExtractNumericId(pid);
        if (!numId) return;
        wantedProductIds.add(numId);
        if (tier.pricing === 'free') freePricedIds.add(numId);
        if (tier.variants && tier.variants[numId] && !wantedVariant[numId]) wantedVariant[numId] = tier.variants[numId];
      });
    });

    const presentProductIds = new Set((cart.items || []).map((it) => String(it.product_id)));
    const rewardLines = (cart.items || []).filter((it) => it.properties && it.properties._brixReward === 'true');

    // A free-priced reward line that is still charged means the checkout
    // discount is not active: take it back out and stop offering it.
    const chargedFreeLines = rewardLines.filter((it) => freePricedIds.has(String(it.product_id)) && it.final_line_price > 0);
    if (chargedFreeLines.length > 0) _ccFreeGiftUnavailable = true;

    const declined = ccDeclinedGifts();
    const toAdd = [...wantedProductIds].filter((pid) => !presentProductIds.has(pid) && !declined.has(pid) && !(_ccFreeGiftUnavailable && freePricedIds.has(pid)));
    const toRemove = rewardLines.filter((it) => !wantedProductIds.has(String(it.product_id)) || chargedFreeLines.includes(it));

    if (toAdd.length === 0 && toRemove.length === 0) return;

    _ccRewardSyncInFlight = true;
    try {
      for (const line of toRemove) {
        await originalFetch('/cart/change.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: line.key, quantity: 0 }),
        }).catch((err) => console.error('[CartDrawer] reward product removal failed:', err));
      }

      if (toAdd.length > 0) {
        const details = await ccRewardProductDetails(toAdd);
        const items = [];
        toAdd.forEach((pid) => {
          const detail = details[pid];
          // The merchant's chosen variant while it's in stock, else the
          // first in-stock one.
          const chosen = detail && wantedVariant[pid]
            ? (detail.variants || []).find((v) => String(v.id) === String(wantedVariant[pid]) && v.available)
            : null;
          const variantId = chosen ? chosen.id : (detail && detail.variantId);
          if (variantId) {
            items.push({ id: Number(variantId), quantity: 1, properties: { _brixReward: 'true' } });
          } else {
            console.warn('[CartDrawer] reward product ' + pid + ' not added: ' + (detail ? 'sold out' : 'not found on the Online Store'));
          }
        });
        if (items.length > 0) {
          await originalFetch('/cart/add.js', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items }),
          }).catch((err) => console.error('[CartDrawer] reward product add failed:', err));
        }
      }
    } finally {
      _ccRewardSyncInFlight = false;
    }

    // Cart state changed underneath the render already in progress — refresh
    // once it settles, same delayed-re-render pattern the add-to-cart click
    // handler already uses.
    setTimeout(() => { renderDrawer(); }, 300);
  }

  // gift/shipping/star/trophy are the exact @shopify/polaris-icons paths
  // (GiftCardFilledIcon, DeliveryFilledIcon, StarFilledIcon, RewardIcon) used
  // by the admin's ProgressBarPreview TIER_ICON_MAP — kept in lockstep so a
  // tier's icon looks identical between the editor's live preview and the
  // storefront, not just a same-category stand-in.
  const CC_ICON_PRESETS = {
    gift: '<svg viewBox="0 0 20 20" fill="currentColor" width="20" height="20"><path d="M7.835 9.5h-.96c-.343 0-.625-.28-.625-.628 0-.344.28-.622.619-.622.242 0 .463.142.563.363l.403.887Z"/><path d="M10.665 9.5h.96c.343 0 .625-.28.625-.628 0-.344-.28-.622-.619-.622-.242 0-.463.142-.563.363l-.403.887Z"/><path fill-rule="evenodd" d="M8.5 4h-3.25c-1.519 0-2.75 1.231-2.75 2.75v2.25h1.25c.414 0 .75.336.75.75s-.336.75-.75.75h-1.25v2.75c0 1.519 1.231 2.75 2.75 2.75h3.441c-.119-.133-.191-.308-.191-.5v-2c0-.414.336-.75.75-.75s.75.336.75.75v2c0 .192-.072.367-.191.5h4.941c1.519 0 2.75-1.231 2.75-2.75v-2.75h-2.75c-.414 0-.75-.336-.75-.75s.336-.75.75-.75h2.75v-2.25c0-1.519-1.231-2.75-2.75-2.75h-4.75v2.25c0 .414-.336.75-.75.75s-.75-.336-.75-.75v-2.25Zm.297 3.992c-.343-.756-1.097-1.242-1.928-1.242-1.173 0-2.119.954-2.119 2.122 0 1.171.95 2.128 2.125 2.128h.858c-.595.51-1.256.924-1.84 1.008-.41.058-.694.438-.635.848.058.41.438.695.848.636 1.11-.158 2.128-.919 2.803-1.53.121-.11.235-.217.341-.322.106.105.22.213.34.322.676.611 1.693 1.372 2.804 1.53.41.059.79-.226.848-.636.059-.41-.226-.79-.636-.848-.583-.084-1.244-.498-1.839-1.008h.858c1.176 0 2.125-.957 2.125-2.128 0-1.168-.946-2.122-2.119-2.122-.83 0-1.585.486-1.928 1.242l-.453.996-.453-.996Z"/></svg>',
    shipping:
      '<svg viewBox="0 0 20 20" fill="currentColor" width="20" height="20"><path fill-rule="evenodd" d="M4.75 4.5a.75.75 0 0 0 0 1.5h3.25a1 1 0 0 1 0 2h-4.75a.75.75 0 0 0 0 1.5h3a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 0 0 1.5h.458a2.5 2.5 0 1 0 4.78.75h3.024a2.5 2.5 0 1 0 4.955-.153 1.75 1.75 0 0 0 1.033-1.597v-1.22a1.75 1.75 0 0 0-1.326-1.697l-1.682-.42a.25.25 0 0 1-.18-.174l-.426-1.494a2.75 2.75 0 0 0-2.645-1.995h-6.991Zm2.75 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm8 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>',
    discount:
      '<svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M21.41 11.58l-9-9C12.05 2.22 11.55 2 11 2H4c-1.1 0-2 .9-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58.55 0 1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41 0-.55-.23-1.06-.59-1.42zM5.5 7C4.67 7 4 6.33 4 5.5S4.67 4 5.5 4 7 4.67 7 5.5 6.33 7 5.5 7z"/></svg>',
    star: '<svg viewBox="0 0 20 20" fill="currentColor" width="20" height="20"><path d="M11.128 4.123c-.453-.95-1.803-.95-2.256 0l-1.39 2.912-3.199.421c-1.042.138-1.46 1.422-.697 2.146l2.34 2.222-.587 3.172c-.192 1.034.901 1.828 1.825 1.327l2.836-1.54 2.836 1.54c.924.501 2.017-.293 1.825-1.327l-.587-3.172 2.34-2.222c.762-.724.345-2.008-.697-2.146l-3.2-.421-1.389-2.912Z"/></svg>',
    trophy:
      '<svg viewBox="0 0 20 20" fill="currentColor" width="20" height="20"><path fill-rule="evenodd" d="M9.716 14.806c.035.005.07.008.106.011l1.4 2.44c.378.66 1.324.673 1.72.024l.479-.781h1.226c.772 0 1.253-.837.864-1.504l-1.167-2c.446-.476.67-1.16.504-1.88-.056-.237.046-.482.252-.61 1.3-.81 1.3-2.702 0-3.511-.206-.128-.308-.374-.252-.61.346-1.491-.992-2.83-2.483-2.482-.236.055-.482-.047-.61-.253-.81-1.3-2.7-1.3-3.51 0-.128.206-.374.308-.61.253-1.492-.347-2.83.99-2.482 2.482.055.236-.047.482-.253.61-1.3.81-1.3 2.7 0 3.51.206.128.308.374.253.61-.135.577-.017 1.131.265 1.573l-1.346 2.308c-.39.667.092 1.504.863 1.504h1.164l.55.825c.415.623 1.342.585 1.706-.07l1.361-2.45Zm-1.31-.73c-.058-.07-.111-.146-.161-.226-.128-.206-.374-.307-.61-.252-.35.08-.69.07-1.003-.014l-.826 1.416h.56c.335 0 .647.167.832.445l.244.365.964-1.735Zm4.582-.428.789 1.352h-.637c-.348 0-.671.181-.853.478l-.184.301-.807-1.407c.174-.141.33-.315.46-.522.127-.206.373-.307.61-.252.211.049.42.064.622.05Zm-3.47-.59c.222.356.742.356.964 0 .468-.752 1.361-1.122 2.223-.921.41.095.777-.273.681-.682-.2-.862.17-1.756.921-2.223.357-.222.357-.742 0-.964-.75-.467-1.121-1.361-.92-2.223.095-.41-.273-.777-.682-.681-.862.2-1.755-.17-2.223-.921-.222-.357-.742-.357-.964 0-.467.75-1.361 1.121-2.223.92-.41-.095-.777.273-.681.682.2.862-.17 1.756-.921 2.223-.357.222-.357.742 0 .964.75.467 1.121 1.361.92 2.223-.095.41.273.777.682.681.862-.2 1.756.17 2.223.921Z"/></svg>',
    heart:
      '<svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="m12 21.35-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>',
    diamond:
      '<svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M19 3H5L2 9l10 12L22 9l-3-6zM9.62 8l1.5-3h1.76l1.5 3H9.62zM11 10v6.68L5.44 10H11zm2 0h5.56L13 16.68V10zM19.26 8h-2.65l-1.5-3h2.65l1.5 3zM6.24 5h2.65l-1.5 3H4.74l1.5-3z"/></svg>',
    // ₹ sign alone (app/utils/coupon-style.shared.js RUPEE_GLYPH_PATHS).
    rupee: '<svg viewBox="5.5 5 9 10" fill="currentColor" width="20" height="20"><path d="M7.6 5.9h4.8a.6.6 0 0 1 0 1.2H7.6a.6.6 0 0 1 0-1.2Z"/><path d="M7.6 8.15h4.8a.6.6 0 0 1 0 1.2H7.6a.6.6 0 0 1 0-1.2Z"/><path d="M9.2 5.9a2.85 2.85 0 0 1 0 5.7H7.6a.6.6 0 0 1 0-1.2h1.6a1.65 1.65 0 0 0 0-3.3Z"/><path d="M8.35 11.25l.85-.85 3.1 3.3a.6.6 0 0 1-.87.83Z"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.89 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>',
  };

  function getMilestoneIconHtml(tier, fillColor) {
    let svg = '';
    if (tier.iconType === 'custom' && tier.iconCustomSvg) {
      svg = tier.iconCustomSvg;
    } else {
      svg = CC_ICON_PRESETS[tier.iconPreset] || CC_ICON_PRESETS.gift;
    }
    // Replace currentColor with explicit fill/stroke so icons are always visible
    if (fillColor) {
      svg = svg.replace(/fill="currentColor"/g, 'fill="' + fillColor + '"');
      svg = svg.replace(/stroke="currentColor"/g, 'stroke="' + fillColor + '"');
      svg = svg.replace(/fill:\s*currentColor/g, 'fill: ' + fillColor);
      svg = svg.replace(/stroke:\s*currentColor/g, 'stroke: ' + fillColor);
    }
    return svg;
  }

  /* =================== CHECKOUT BUTTON (standard / swipe / animated) =================== */

  // Price tags in the Checkout text (Cart Editor → Checkout Button), e.g.
  // "Pay {prepaid_price}": {price} = the total the summary shows,
  // {prepaid_price} / {saving} = after / the prepaid discount, {cod_fee} /
  // {cod_price} with COD on (brix_cod.js priceTagValues; without it every
  // price is the total). Same tags as COD's button texts (price-tags.shared.js).
  const CC_PRICE_TAG = /\{\{?\s*(price|cod_fee|cod_price|prepaid_price|saving|partial_cod_amount)\s*\}?\}/g;
  let _ccCheckoutPrice = null; // { cart, total } of the last drawn footer
  function ccHasPriceTags(text) { return new RegExp(CC_PRICE_TAG.source).test(String(text || '')); }
  function ccCheckoutText(text, info) {
    if (!ccHasPriceTags(text)) return text;
    const total = info && Number.isFinite(Number(info.total)) ? Number(info.total) : null;
    const values = window.BrixCod && window.BrixCod.priceTagValues && info
      ? window.BrixCod.priceTagValues(info.cart, total)
      : (total == null ? {} : { price: total, prepaid_price: total });
    return String(text).replace(CC_PRICE_TAG, function (all, key) {
      const n = values[key];
      return n == null || !Number.isFinite(Number(n)) ? '' : formatMoney(Number(n));
    }).replace(/\s+/g, ' ').trim();
  }
  // Once COD's settings have loaded (the prepaid offer comes with them), the
  // label is filled again; COD → Customize's own checkout text wins when set.
  function ccRefreshCheckoutTags() {
    const text = CONFIG && CONFIG.checkoutName;
    if (!ccHasPriceTags(text) || !window.BrixCod || !window.BrixCod.config || !_ccCheckoutPrice) return;
    const info = _ccCheckoutPrice;
    window.BrixCod.config().then(function () {
      if (info !== _ccCheckoutPrice) return;
      const values = window.BrixCod.priceTagValues(info.cart, info.total);
      if (values.codText) return;
      const next = ccCheckoutText(text, info);
      document.querySelectorAll('#cc-checkout-wrap [data-cc-checkout-label]').forEach(function (el) {
        if (el.textContent !== next) el.textContent = next;
      });
    }).catch(function () {});
  }

  // Where the drawer's Checkout goes (brix_checkout.js cartCheckoutVia):
  // 'shiprocket' | 'gokwik' | 'shopify'. GoKwik = its checkout embed is on the
  // page and Shiprocket's isn't (even with BRIX's Shiprocket switch on).
  function ccCheckoutVia() {
    const sr = Boolean(CONFIG && CONFIG.shiprocketEnabled);
    if (window.BrixCheckout && window.BrixCheckout.cartCheckoutVia) return window.BrixCheckout.cartCheckoutVia(sr);
    return sr ? 'shiprocket' : 'shopify';
  }

  function renderCheckoutButton(appliedCouponCodes) {
    const cbStyle = CONFIG.checkoutButtonStyle || {};
    const bg = cbStyle.backgroundColor || '#111827';
    const fg = cbStyle.textColor || '#ffffff';
    const radius = cbStyle.borderRadius !== undefined ? cbStyle.borderRadius : 12;
    const fontSize = cbStyle.fontSize || 15;
    const padY = cbStyle.paddingY || 16;
    // Shared by every mode below — guarantees the animated/swipe buttons can
    // never diverge from standard's checkout URL/discount-param behavior.
    const href = appliedCouponCodes && appliedCouponCodes.length > 0
      ? '/checkout?discount=' + encodeURIComponent(appliedCouponCodes[0])
      : '/checkout';

    const isMobile = window.innerWidth <= 480;
    const isSwipe = cbStyle.mobileButtonType === 'swipe' && isMobile;
    // Unlike swipe (a mobile-only drag gesture), the animated tap effect
    // also applies on desktop — the button is still a normal tap/click there.
    const isAnimated = cbStyle.mobileButtonType === 'animated';

    if (isSwipe) {
      const thumbRadius = Math.max(radius - 2, 4);
      // 52px at the default padding (16); the thumb fills it minus 3px each side.
      const trackH = 20 + padY * 2;
      const thumbH = trackH - 6;
      return `
  <div id="cc-swipe-track" data-href="${href}" style="position:relative;width:100%;height:${trackH}px;background:${bg};border-radius:${radius}px;overflow:hidden;touch-action:pan-y;user-select:none;box-shadow:0 10px 15px -3px rgba(0,0,0,0.1);">
    <span id="cc-swipe-label" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:${fg};font-size:${Math.max(12, fontSize - 2)}px;font-weight:700;letter-spacing:0.3px;pointer-events:none;"><span data-cc-checkout-label>${escapeHtml(ccCheckoutText(CONFIG.checkoutName || 'Swipe to checkout', _ccCheckoutPrice))}</span> →</span>
    <div id="cc-swipe-thumb" style="position:absolute;top:3px;left:3px;width:${thumbH}px;height:${thumbH}px;border-radius:${thumbRadius}px;background:rgba(255,255,255,0.95);display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.2);cursor:grab;touch-action:none;">
      <span style="color:${bg};font-size:20px;line-height:1;">›</span>
    </div>
  </div>`;
    }

    if (isAnimated) {
      return `
  <button type="button" id="cc-animated-checkout-btn" class="cc-anim-btn" data-href="${href}" style="position:relative;overflow:hidden;width:100%;padding:${padY}px 16px;background:${bg};color:${fg};border:none;border-radius:${radius}px;font-size:${fontSize}px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;box-shadow:0 10px 15px -3px rgba(0,0,0,0.1);">
    <span id="cc-animated-checkout-spinner" style="display:none;width:15px;height:15px;border-radius:50%;border:2px solid rgba(255,255,255,0.4);border-top-color:${fg};animation:cc-anim-spin 0.6s linear infinite;flex-shrink:0;"></span>
    <span id="cc-animated-checkout-label" data-cc-checkout-label aria-live="polite">${escapeHtml(ccCheckoutText(ccCheckoutName(CONFIG.checkoutName, 'Checkout'), _ccCheckoutPrice))}</span>
  </button>`;
    }

    // Shiprocket's theme script swaps any `a[href="/checkout"]` it finds for
    // its own button, which then gets wiped by our next re-render — so on
    // Shiprocket shops the standard button is a plain <button> it won't match,
    // wired up by initStandardCheckout below. Same look, same label. GoKwik
    // shops get it too, so the tap goes through ccGoToCheckout to GoKwik.
    if (ccCheckoutVia() !== 'shopify') {
      return `
  <button type="button" id="cc-standard-checkout-btn" data-href="${href}" style="width:100%;padding:${padY}px 16px;background:${bg};color:${fg};border:none;border-radius:${radius}px;font-size:${fontSize}px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;box-shadow:0 10px 15px -3px rgba(0,0,0,0.1);transition:all .2s ease;">
    <span data-cc-checkout-label>${escapeHtml(ccCheckoutText(ccCheckoutName(CONFIG.checkoutName, 'Checkout Now'), _ccCheckoutPrice))}</span> <span style="font-size:18px;">→</span>
  </button>`;
    }

    return `
  <a href="${href}" style="text-decoration:none;" onclick="ccSendClickEvent('checkout_click')">
    <button style="width:100%;padding:${padY}px 16px;background:${bg};color:${fg};border:none;border-radius:${radius}px;font-size:${fontSize}px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;box-shadow:0 10px 15px -3px rgba(0,0,0,0.1);transition:all .2s ease;">
      <span data-cc-checkout-label>${escapeHtml(ccCheckoutText(ccCheckoutName(CONFIG.checkoutName, 'Checkout Now'), _ccCheckoutPrice))}</span> <span style="font-size:18px;">→</span>
    </button>
  </a>`;
  }

  // Single exit to checkout for every button mode. Shops without the
  // Shiprocket switch navigate to `href` exactly as they always have. Shops
  // with it hand off to Shiprocket's checkout via brix_checkout.js, which
  // itself falls back to `href` if Shiprocket isn't on the page or fails.
  // Shiprocket gets the shopper's own drawer coupon, else the BRIX prepaid
  // saving Shopify showed in the cart as a one-time code (brix_cod.js
  // prepaidCartCode, Shiprocket can't run the Function); if that code can't
  // be made, Shopify checkout, where the saving still applies.
  // A tap on Checkout shows at once that it's on its way (the hand-off to
  // Shiprocket can take a moment); the next drawer render draws it afresh.
  function ccCheckoutBusy() {
    document.querySelectorAll('#cc-drawer [data-cc-checkout-label]').forEach((el) => { el.textContent = bxT('storefront.drawer.opening_checkout', 'Opening checkout\u2026'); });
    document.querySelectorAll('#cc-standard-checkout-btn, #cc-animated-checkout-btn').forEach((b) => { b.style.opacity = '0.75'; b.style.cursor = 'progress'; });
  }

  // Shiprocket shops: while the drawer sits open on a cart, BRIX makes the
  // checkout's one-time code (brix_cod.js prepareCartCode), so Checkout
  // doesn't wait ~3 s for Shopify to create it after the tap.
  let _ccPrepareTimer = null;
  function ccPrepareCheckoutCode(cart) {
    if (_ccPrepareTimer) clearTimeout(_ccPrepareTimer);
    if (!CONFIG || ccCheckoutVia() !== 'shiprocket' || !window.BrixCod || !window.BrixCod.prepareCartCode) return;
    if (appliedCouponCodes.length > 0 || !cart || !(cart.items || []).length) return;
    _ccPrepareTimer = setTimeout(() => {
      _ccPrepareTimer = null;
      const overlay = document.getElementById('cc-overlay');
      if (overlay && overlay.classList.contains('active') && _ccAddsPending === 0) window.BrixCod.prepareCartCode(_ccLastCart || cart);
    }, 800);
  }

  function ccGoToCheckout(href) {
    ccCheckoutBusy();
    // The drawer can show an item Shopify hasn't confirmed yet (Fast Add
    // opens at the tap): checkout waits for it (at most 8 s).
    if (_ccAddsPending > 0 && Date.now() - _ccAddsPendingSince < 8000) {
      setTimeout(function () { ccGoToCheckout(href); }, 100);
      return;
    }
    const via = ccCheckoutVia();
    // GoKwik checkout (its app embed is on): hand the cart to it, as its own
    // theme buttons do (brix_checkout.js checkoutGoKwik).
    if (via === 'gokwik') {
      window.BrixCheckout.checkoutGoKwik({ coupon: appliedCouponCodes[0] || null, fallbackUrl: href, onOpen: closeDrawer });
      return;
    }
    if (via === 'shiprocket' && window.BrixCheckout) {
      const own = appliedCouponCodes[0] || null;
      const prepaid = !own && window.BrixCod && window.BrixCod.prepaidCartCode
        ? window.BrixCod.prepaidCartCode()
        : Promise.resolve({ code: null });
      prepaid.then((r) => {
        if (r && r.failed) { window.location.href = href; return; }
        window.BrixCheckout.checkoutCart({
          coupon: own || (r && r.code) || null,
          // The code also makes the free gifts free (else they stay on Shopify checkout).
          giftsCovered: Boolean(!own && r && r.giftsCovered),
          fallbackUrl: href,
          onOpen: closeDrawer,
        });
      });
      return;
    }
    window.location.href = href;
  }

  // BRIX COD Checkout (brix_cod.js): fills #cc-cod-slot with the Cash on
  // Delivery button when the merchant has COD on, and draws nothing
  // otherwise. brix_cod.js moves the slot above/below #cc-checkout-wrap, or
  // hides that wrap for "Replace Checkout", as set in the BRIX COD page.
  // "Pay online" inside the COD sheet goes through ccGoToCheckout, so prepaid
  // keeps using Shopify (or Shiprocket) checkout exactly as before.
  function initCodButton(cart) {
    const slot = document.getElementById('cc-cod-slot');
    if (!slot || !window.BrixCod) return;
    const href = appliedCouponCodes.length > 0
      ? '/checkout?discount=' + encodeURIComponent(appliedCouponCodes[0])
      : '/checkout';
    window.BrixCod.mountDrawerButton(slot, {
      cart,
      checkout: document.getElementById('cc-checkout-wrap'),
      // The Cart Editor's Continue shopping, hidden while COD's own is on.
      continueWrap: document.getElementById('cc-continue-wrap'),
      coupon: appliedCouponCodes[0] || null,
      onPayOnline: () => ccGoToCheckout(href),
      onSuccess: () => closeDrawer(),
      onContinue: () => closeDrawer(),
      // Design → Layout → space between Checkout and COD.
      gap: (ccIsPhone() ? ccPhone() : ccDesktop()).buttonGap,
    });
  }

  // Click handler for the Shiprocket-shop standard button — same
  // re-bind-every-render rationale as initSwipeCheckout below. No-op when
  // the standard <a> button (or another mode) was rendered instead.
  function initStandardCheckout() {
    const btn = document.getElementById('cc-standard-checkout-btn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      try { window.ccSendClickEvent('checkout_click'); } catch (e) {}
      ccGoToCheckout(btn.getAttribute('data-href'));
    });
  }

  // Drag-to-confirm gesture for the swipe checkout button — re-run after
  // every drawer render since the thumb element is recreated each time
  // (innerHTML replace), so any previously-bound listeners are gone with it.
  function initSwipeCheckout() {
    const track = document.getElementById('cc-swipe-track');
    const thumb = document.getElementById('cc-swipe-thumb');
    if (!track || !thumb) return;
    const label = document.getElementById('cc-swipe-label');
    const href = track.getAttribute('data-href');
    const maxX = Math.max(track.clientWidth - thumb.offsetWidth - 6, 1);
    let startX = 0;
    let currentX = 0;
    let dragging = false;
    let committed = false;

    function setX(x) {
      currentX = Math.max(0, Math.min(x, maxX));
      thumb.style.transform = 'translateX(' + currentX + 'px)';
      if (label) label.style.opacity = String(Math.max(0, 1 - currentX / maxX));
    }

    function onStart(clientX) {
      if (committed) return;
      dragging = true;
      startX = clientX - currentX;
      thumb.style.transition = 'none';
    }

    function onMove(clientX) {
      if (!dragging || committed) return;
      setX(clientX - startX);
    }

    function onEnd() {
      if (!dragging || committed) return;
      dragging = false;
      thumb.style.transition = 'transform 0.25s ease';
      if (currentX >= maxX * 0.8) {
        committed = true;
        setX(maxX);
        track.style.opacity = '0.7';
        try { window.ccSendClickEvent('checkout_click'); } catch (e) {}
        ccGoToCheckout(href);
      } else {
        setX(0);
      }
    }

    thumb.addEventListener('touchstart', function (e) { onStart(e.touches[0].clientX); }, { passive: true });
    thumb.addEventListener('touchmove', function (e) { onMove(e.touches[0].clientX); }, { passive: true });
    thumb.addEventListener('touchend', onEnd);
    thumb.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') return; // handled by touch* listeners above
      try { thumb.setPointerCapture(e.pointerId); } catch (err) {}
      onStart(e.clientX);
    });
    thumb.addEventListener('pointermove', function (e) { if (e.pointerType !== 'touch') onMove(e.clientX); });
    thumb.addEventListener('pointerup', function (e) { if (e.pointerType !== 'touch') onEnd(); });
    thumb.addEventListener('pointercancel', function (e) { if (e.pointerType !== 'touch') onEnd(); });
  }

  // Tap-triggered press/ripple -> "Processing..." -> "<label>" -> navigate
  // sequence for the animated checkout button — same re-bind-every-render
  // rationale as initSwipeCheckout above (the button is destroyed/recreated
  // via innerHTML each render, so a fresh bind is correct and old listeners
  // are already gone with the old element). No-op if the element isn't in
  // this render's DOM (mode isn't 'animated', or desktop width).
  function initAnimatedCheckout() {
    const btn = document.getElementById('cc-animated-checkout-btn');
    if (!btn) return;
    const label = document.getElementById('cc-animated-checkout-label');
    const spinner = document.getElementById('cc-animated-checkout-spinner');
    const href = btn.getAttribute('data-href');
    const defaultLabel = label ? label.textContent : '';
    let reducedMotion = false;
    try { reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* matchMedia unsupported — treat as no reduced-motion preference */ }

    function reset() {
      btn.dataset.processing = '';
      btn.style.pointerEvents = '';
      btn.classList.remove('cc-anim-pressed');
      if (label) label.textContent = defaultLabel;
      if (spinner) spinner.style.display = 'none';
    }

    function go() {
      try { window.ccSendClickEvent('checkout_click'); } catch (e) { /* analytics beacon failure must never block checkout navigation */ }
      ccGoToCheckout(href);
    }

    btn.addEventListener('click', function (e) {
      // Guards against a rapid double-tap/double-activation firing a second
      // checkout navigation — combined with pointer-events:none below, this
      // is what guarantees exactly one checkout action per interaction.
      if (btn.dataset.processing === '1') return;
      btn.dataset.processing = '1';
      btn.style.pointerEvents = 'none';

      try {
        if (!reducedMotion) {
          const rect = btn.getBoundingClientRect();
          const x = (typeof e.clientX === 'number' && e.clientX ? e.clientX : rect.left + rect.width / 2) - rect.left;
          const y = (typeof e.clientY === 'number' && e.clientY ? e.clientY : rect.top + rect.height / 2) - rect.top;
          const ripple = document.createElement('span');
          ripple.className = 'cc-anim-ripple';
          ripple.style.left = x + 'px';
          ripple.style.top = y + 'px';
          btn.appendChild(ripple);
          setTimeout(function () { ripple.remove(); }, 500);
          btn.classList.add('cc-anim-pressed');
        }

        // Processing state starts immediately alongside the press animation
        // — there's no real async call to wait for (standard/swipe also
        // navigate with zero network round-trip before /checkout).
        if (label) label.textContent = bxT('storefront.drawer.processing', 'Processing...');
        if (spinner) spinner.style.display = 'inline-block';

        const pressMs = reducedMotion ? 60 : 280;
        const successMs = reducedMotion ? 60 : 260;

        setTimeout(function () {
          btn.classList.remove('cc-anim-pressed');
          if (label) label.textContent = defaultLabel;
          if (spinner) spinner.style.display = 'none';
          setTimeout(go, successMs);
        }, pressMs);

        // Safety net — never leave the customer stuck on "Processing…" if
        // we're somehow still on this page well after navigation should
        // have already happened.
        setTimeout(function () { if (btn.dataset.processing === '1') reset(); }, 4000);
      } catch (err) {
        // The animation must never block checkout — reset and still go.
        reset();
        go();
      }
    });
  }

  /* =================== RENDER =================== */

  /* =================== CART IMAGE BANNER =================== */
  // Mirrors app/utils/cart-banner.shared.js (bannerSources / bannerSlot) used by
  // the Cart Editor preview; keep them in step.

  function parseBannerData(d) {
    var placements = ['above_progress', 'below_progress', 'above_products', 'below_products', 'above_checkout'];
    var safe = function (src) { return /^(https:\/\/|http:\/\/)[^\s"'<>()\\]+$/.test(src || '') ? src : ''; };
    var desktop = safe(d.banner_desktop_src);
    var mobile = safe(d.banner_mobile_src);
    return {
      enabled: isEnabled(d.banner_enabled),
      // A missing image falls back to the other one.
      desktop: desktop || mobile,
      mobile: mobile || desktop,
      placement: placements.indexOf(d.banner_placement) !== -1 ? d.banner_placement : 'above_progress',
      alt: d.banner_alt || '',
      marginTop: ccBannerSpacing(d.banner_margin_top),
      marginBottom: ccBannerSpacing(d.banner_margin_bottom),
    };
  }

  // Space above / below the banner in px, 0-40, default 12 (cleanBannerSpacing).
  function ccBannerSpacing(v) {
    var n = Number(v);
    if (v === null || v === undefined || v === '' || !isFinite(n)) return 12;
    return Math.min(40, Math.max(0, Math.round(n)));
  }

  // The banner's CSS order inside #cc-drawer-body (a flex column). The body's
  // sections keep their own order values: top progress bar -20, top coupons
  // -10, everything else 0 in page order, bottom progress bar 980, bottom
  // coupons 990. "Above / Below Progress Bar" follow the bar; with no bar
  // showing the banner goes to the top. Products placements use page order (0).
  var CC_BANNER_ORDER = { top: -30, afterTopBar: -15, beforeProducts: 0, afterProducts: 0, beforeBottomBar: 975, afterBottomBar: 985, end: 1000 };
  function ccBannerSlot(placement, progressShown, progressPosition) {
    if (placement === 'above_products') return 'beforeProducts';
    if (placement === 'below_products') return 'afterProducts';
    if (placement === 'above_checkout') return 'end';
    if (!progressShown) return 'top';
    var bottom = progressPosition === 'bottom';
    if (placement === 'below_progress') return bottom ? 'afterBottomBar' : 'afterTopBar';
    return bottom ? 'beforeBottomBar' : 'top';
  }

  // <picture> so the browser downloads only the image for its screen size.
  function renderBannerHtml(banner, order) {
    if (!banner || !banner.enabled || !banner.desktop) return '';
    var alt = escapeHtml(banner.alt || '');
    var source = banner.mobile && banner.mobile !== banner.desktop
      ? '<source media="(max-width: 480px)" srcset="' + escapeHtml(banner.mobile) + '">'
      : '';
    // The spacing replaces the body's section gap (--cc-gap) instead of adding to it.
    var margin = 'margin:calc(' + banner.marginTop + 'px - var(--cc-gap, 12px)) 0 calc(' + banner.marginBottom + 'px - var(--cc-gap, 12px));';
    // Eager, and its space kept from the picture's known shape: lazy loading
    // in a drawer that slides in from off-screen loaded it late, and the
    // picture then pushed the cart lines down (the drawer "jumped" on adds).
    var ratio = _ccBannerRatio[ccBannerSrcInUse(banner)];
    return '<div class="bxcd-banner" id="cc-image-banner" style="order:' + order + ';' + margin + '"><picture>' + source +
      '<img src="' + escapeHtml(banner.desktop) + '" alt="' + alt + '" loading="eager" decoding="async"' + (ratio ? ' style="aspect-ratio:' + ratio + '"' : '') + (alt ? '' : ' role="presentation"') + '></picture></div>';
  }

  // The banner picture's shape (width / height) per image, learned once
  // (preloaded when the drawer's settings arrive), so its space is held
  // before it loads.
  var _ccBannerRatio = {};
  function ccBannerSrcInUse(banner) {
    var phone = window.matchMedia && window.matchMedia('(max-width: 480px)').matches;
    return phone && banner.mobile ? banner.mobile : banner.desktop;
  }
  function ccLearnBannerRatio(banner) {
    if (!banner || !banner.enabled || !banner.desktop) return;
    var src = ccBannerSrcInUse(banner);
    if (!src || _ccBannerRatio[src]) return;
    var img = new Image();
    img.onload = function () { if (img.naturalWidth && img.naturalHeight) _ccBannerRatio[src] = img.naturalWidth + ' / ' + img.naturalHeight; };
    img.src = src;
  }

  var CC_ICON_X = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>';
  var CC_ICON_MINUS = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 10h12"/></svg>';
  var CC_ICON_PLUS = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>';
  var CC_ICON_GIFT = '<svg width="11" height="11" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M3 8a1 1 0 011-1h12a1 1 0 011 1v2H3V8zm0 3h6v6H5a2 2 0 01-2-2v-4zm8 0h6v4a2 2 0 01-2 2h-4v-6zM10 7V5.5A2.5 2.5 0 107.5 8H10zm0 0h2.5A2.5 2.5 0 1010 5.5V7z"/></svg>';

  // One cart line (brix_cart_ui.css .bxcd-item): image | title, variant, price,
  // quantity | remove (top right) and line total (bottom right).
  function renderCartItemHtml(item, opts) {
    var isGift = opts.isGift;
    var isFreeGift = isGift && item.final_line_price === 0;
    // A Fast Add line drawn at the tap, before Shopify answered (no key yet).
    var pending = !!item._ccPending;
    var noStepper = opts.isRewardItem || opts.packLine || pending;
    var title = escapeHtml(item.product_title);
    var variant = item.variant_title && item.variant_title !== 'Default Title' && !item.product_has_only_default_variant ? escapeHtml(item.variant_title) : '';
    var unit = (typeof item.final_price === 'number' ? item.final_price : item.original_price) / 100;
    var original = item.original_price / 100;
    var originalLine = (item.original_line_price || item.original_price * item.quantity) / 100;
    var key = String(item.key).replace(/'/g, '');

    var price = isFreeGift
      ? '<span class="bxcd-item__note">' + escapeHtml(ccRewardNoteText(item)) + '</span>'
      : '<span class="bxcd-item__unit">' + formatMoney(unit) + '</span>' +
        (original > unit ? '<span class="bxcd-item__compare">' + formatMoney(original) + '</span>' : '');

    var qty;
    if (opts.packLine) {
      qty = '<span class="bxcd-item__pack">' + escapeHtml(opts.packLine._brix_pack_quantity ? bxT('storefront.drawer.pack_of', 'Pack of {count}', { count: opts.packLine._brix_pack_quantity }) : bxT('storefront.drawer.pack', 'Pack')) + '</span>';
    } else if (noStepper) {
      qty = '';
    } else {
      qty = '<div class="bxcd-qty" role="group" aria-label="' + escapeHtml(bxT('storefront.common.quantity', 'Quantity')) + '">' +
        '<button type="button" class="bxcd-qty__btn" aria-label="' + escapeHtml(bxT('storefront.drawer.decrease', 'Decrease quantity')) + '"' + (item.quantity <= 1 ? ' disabled' : '') + ' onclick="ccUpdateQty(\'' + key + '\',' + (item.quantity - 1) + ')">' + CC_ICON_MINUS + '</button>' +
        '<span class="bxcd-qty__val" aria-live="polite">' + item.quantity + '</span>' +
        '<button type="button" class="bxcd-qty__btn" aria-label="' + escapeHtml(bxT('storefront.drawer.increase', 'Increase quantity')) + '" onclick="ccUpdateQty(\'' + key + '\',' + (item.quantity + 1) + ')">' + CC_ICON_PLUS + '</button>' +
        '</div>';
    }

    var total = isFreeGift
      ? '<span class="bxcd-item__free">' + escapeHtml(bxT('storefront.drawer.free_caps', 'FREE')) + '</span><span class="bxcd-item__was">' + formatMoney(originalLine) + '</span>'
      : formatMoney(item.final_line_price / 100);

    // The gift pops in only the first time it's drawn: every cart change
    // redraws the whole drawer, and replaying it made the gift jump on each add.
    const popIn = isGift && !_ccGiftKeysShown.has(key);
    if (isGift) _ccGiftKeysShown.add(key);
    return '<div class="bxcd-item' + (isGift ? ' bxcd-item--gift' : '') + '" data-item-key="' + escapeHtml(key) + '"' + (popIn ? ' style="animation:cc-pop .45s cubic-bezier(.34,1.56,.64,1) both;"' : '') + '>' +
      (isGift ? '<span class="bxcd-item__badge' + (isFreeGift ? ' bxcd-item__badge--free' : '') + '">' + CC_ICON_GIFT + escapeHtml(ccRewardBadgeText(item, isFreeGift)) + '</span>' : '') +
      '<div class="bxcd-item__media">' + (item.image
        ? '<img src="' + escapeHtml(item.image) + '" alt="' + title + '" loading="lazy">'
        : '<span style="font-size:28px;" aria-hidden="true">📦</span>') + '</div>' +
      '<p class="bxcd-item__title">' + title + '</p>' +
      (pending ? '' : '<button type="button" class="bxcd-item__remove" aria-label="' + escapeHtml(bxT('storefront.drawer.remove_product', 'Remove product')) + '" title="' + escapeHtml(bxT('storefront.common.remove', 'Remove')) + '" onclick="ccRemoveItem(\'' + key + '\'' + (isGift ? ', \'' + String(item.product_id).replace(/\D/g, '') + '\'' : '') + ')">' + CC_ICON_X + '</button>') +
      (variant ? '<p class="bxcd-item__variant">' + variant + '</p>' : '') +
      '<div class="bxcd-item__price">' + price + '</div>' +
      (qty ? '<div class="bxcd-item__qty">' + qty + '</div>' : '') +
      '<div class="bxcd-item__total">' + total + '</div>' +
      '</div>';
  }

  // BRIX Packs with more than one cart line (Fixed Combo, Mix & Match): one card for the
  // whole pack (brix_cart_ui.css .bxcd-pack) instead of a row per product. Lines belong
  // together by _brix_pack_id + _brix_pack_group (one add to cart). Display only: the
  // lines, their prices and the checkout discount are Shopify's as before.
  function ccPackGroupKey(item) {
    var props = item && item.properties;
    return props && props._brix_pack_id ? String(props._brix_pack_id) + ':' + String(props._brix_pack_group || '') : null;
  }
  function ccPackCards(items) {
    var groups = {};
    items.forEach(function (item) {
      var key = ccPackGroupKey(item);
      if (key) (groups[key] = groups[key] || []).push(item);
    });
    Object.keys(groups).forEach(function (key) { if (groups[key].length < 2) delete groups[key]; });
    return groups;
  }
  function renderPackCardHtml(lines) {
    var props = lines[0].properties || {};
    var name = props._brix_pack_name
      ? String(props._brix_pack_name).slice(0, 120)
      : (props._brix_pack_quantity ? bxT('storefront.drawer.pack_of', 'Pack of {count}', { count: props._brix_pack_quantity }) : bxT('storefront.drawer.pack', 'Pack'));
    var finalTotal = 0;
    var originalTotal = 0;
    lines.forEach(function (item) {
      finalTotal += Number(item.final_line_price) || 0;
      originalTotal += Number(item.original_line_price || item.original_price * item.quantity) || 0;
    });
    var saving = originalTotal - finalTotal;
    var keys = lines.map(function (item) { return String(item.key).replace(/[^\w:.-]/g, ''); });
    var rows = lines.map(function (item) {
      var title = escapeHtml(item.product_title);
      var variant = item.variant_title && item.variant_title !== 'Default Title' && !item.product_has_only_default_variant ? escapeHtml(item.variant_title) : '';
      return '<li class="bxcd-pack__line">' +
        '<span class="bxcd-pack__img">' + (item.image ? '<img src="' + escapeHtml(item.image) + '" alt="" loading="lazy">' : '') + '</span>' +
        '<span class="bxcd-pack__text"><span class="bxcd-pack__name">' + (item.quantity > 1 ? item.quantity + ' \u00d7 ' : '') + title + '</span>' +
        (variant ? '<span class="bxcd-pack__variant">' + variant + '</span>' : '') + '</span>' +
        '</li>';
    }).join('');
    return '<div class="bxcd-pack" data-pack-keys="' + escapeHtml(keys.join(',')) + '">' +
      '<div class="bxcd-pack__head"><span class="bxcd-pack__tag">' + escapeHtml(bxT('storefront.drawer.pack', 'Pack')) + '</span>' +
      '<p class="bxcd-pack__title">' + escapeHtml(name) + '</p>' +
      '<button type="button" class="bxcd-item__remove" aria-label="' + escapeHtml(bxT('storefront.drawer.remove_pack', 'Remove pack')) + '" title="' + escapeHtml(bxT('storefront.common.remove', 'Remove')) + '" onclick="ccRemovePack(\'' + keys.join(',') + '\')">' + CC_ICON_X + '</button></div>' +
      '<ul class="bxcd-pack__lines">' + rows + '</ul>' +
      '<div class="bxcd-pack__foot">' +
      (saving > 0 ? '<span class="bxcd-pack__save">' + escapeHtml(bxT('storefront.drawer.pack_save', 'You save {amount}', { amount: formatMoney(saving / 100) })) + '</span>' : '<span></span>') +
      '<span class="bxcd-pack__total">' + (saving > 0 ? '<span class="bxcd-pack__was">' + formatMoney(originalTotal / 100) + '</span>' : '') + formatMoney(finalTotal / 100) + '</span>' +
      '</div></div>';
  }

  // Subtotal / discounts / total: labels left, amounts right (brix_cart_ui.css .bxcd-summary).
  // cartDiscounts: Shopify's own order discounts already in the cart (e.g. the
  // BRIX prepaid discount), one named row each.
  // Design → Layout → "Fold price details" (per device; default on for
  // phones, off for desktop): only Total shows; the rows marked __detail (and
  // the footer note) open with the "Details" toggle (_ccSummaryOpen), so the
  // footer leaves room for the cart's lines. The footer's cc-fold-m /
  // cc-fold-d classes say where it folds (cart_drawer_inline.css).
  function renderSummaryHtml(subtotal, totalDiscount, finalTotal, cartDiscounts) {
    const fold = ccPhone().foldSummary || ccDesktop().foldSummary;
    const detail = (cls, text) => '<span class="bxcd-summary__label bxcd-summary__detail' + cls + '">' + text + '</span>';
    const value = (cls, text) => '<span class="bxcd-summary__value bxcd-summary__detail' + cls + '">' + text + '</span>';
    return '<div class="bxcd-summary' + (_ccSummaryOpen ? ' bxcd-summary--open' : '') + '">' +
      detail('', escapeHtml(bxT('storefront.drawer.subtotal', 'Subtotal'))) + value('', formatMoney(subtotal)) +
      (cartDiscounts || []).map(function (d) {
        return detail(' bxcd-summary__label--saving', escapeHtml(d.title)) + value(' bxcd-summary__value--saving', '-' + formatMoney(d.amount));
      }).join('') +
      (totalDiscount > 0
        ? detail(' bxcd-summary__label--saving', escapeHtml(bxT('storefront.drawer.discounts', 'Discounts'))) + value(' bxcd-summary__value--saving', '-' + formatMoney(totalDiscount))
        : '') +
      '<span class="bxcd-summary__divider bxcd-summary__detail" aria-hidden="true"></span>' +
      '<span class="bxcd-summary__label bxcd-summary__label--total">' + escapeHtml(bxT('storefront.drawer.total', 'Total')) +
      (fold
        ? '<button type="button" class="bxcd-summary__toggle" aria-expanded="' + _ccSummaryOpen + '">' + escapeHtml(bxT('storefront.drawer.details', 'Details')) +
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' +
          '</button>'
        : '') +
      '</span>' +
      '<span class="bxcd-summary__value bxcd-summary__value--total">' + formatMoney(finalTotal) + '</span>' +
      '</div>';
  }

  document.addEventListener('click', function (e) {
    const btn = e.target.closest && e.target.closest('#cc-drawer .bxcd-summary__toggle');
    if (!btn) return;
    e.preventDefault();
    _ccSummaryOpen = !_ccSummaryOpen;
    btn.setAttribute('aria-expanded', String(_ccSummaryOpen));
    const summary = btn.closest('.bxcd-summary');
    if (summary) summary.classList.toggle('bxcd-summary--open', _ccSummaryOpen);
    const footer = document.getElementById('cc-drawer-footer');
    if (footer) footer.classList.toggle('cc-summary-open', _ccSummaryOpen);
  });

  // opts.cart: a cart BRIX already has (Fast Add: the last cart + the add's
  // answer), drawn without reading /cart.js; it never syncs reward gifts (the
  // exact render right after does).
  async function renderDrawer(opts) {
    opts = opts || {};
    const seq = ++_ccRenderSeq;
    if (!document.getElementById('cc-drawer-styles')) {
      const style = document.createElement('style');
      style.id = 'cc-drawer-styles';
      style.innerHTML = `
        @keyframes cc-fade-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes cc-pop { 0% { transform: scale(0.95); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
        @keyframes cc-pulse-ring { 0% { box-shadow: 0 0 0 0 var(--cc-fg-color66); } 70% { box-shadow: 0 0 0 10px rgba(0,0,0,0); } 100% { box-shadow: 0 0 0 0 rgba(0,0,0,0); } }
        @keyframes cc-drawer-bounce { 0%{transform:translateX(100%)} 65%{transform:translateX(-8px)} 82%{transform:translateX(4px)} 93%{transform:translateX(-2px)} 100%{transform:translateX(0)} }
        @keyframes cc-drawer-zoom { from{transform:translateX(30%) scale(0.88);opacity:0} to{transform:translateX(0) scale(1);opacity:1} }
        #cc-drawer[data-animation="fade"] { transform:none !important; opacity:0; transition:opacity 0.28s ease !important; }
        #cc-overlay.active #cc-drawer[data-animation="fade"] { opacity:1; }
        #cc-overlay.active #cc-drawer[data-animation="bounce"] { animation:cc-drawer-bounce 0.55s cubic-bezier(0.36,0.07,0.19,0.97) both; }
        #cc-drawer[data-animation="zoom"] { transform:none !important; opacity:0; transition:none !important; }
        #cc-overlay.active #cc-drawer[data-animation="zoom"] { animation:cc-drawer-zoom 0.3s cubic-bezier(0.34,1.56,0.64,1) forwards; }
        #cc-drawer[data-animation="push"] { transition:transform 0.4s cubic-bezier(0.77,0,0.175,1) !important; }
        #cc-drawer[data-animation="none"] { transform:none !important; transition:none !important; }
        #cc-announcement-bar { display:block; }
        .cc-anim-btn { transition: transform 0.2s ease; }
        .cc-anim-btn.cc-anim-pressed { transform: scale(0.96); }
        .cc-anim-ripple { position:absolute; width:10px; height:10px; margin-left:-5px; margin-top:-5px; border-radius:50%; background:rgba(255,255,255,0.55); transform:scale(0); animation: cc-anim-ripple-expand 0.5s ease-out forwards; pointer-events:none; }
        @keyframes cc-anim-ripple-expand { to { transform:scale(14); opacity:0; } }
        @keyframes cc-anim-spin { to { transform:rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) {
          .cc-anim-btn, .cc-anim-btn.cc-anim-pressed { transition:none !important; transform:none !important; }
          .cc-anim-ripple { display:none !important; }
        }
      `;
      document.head.appendChild(style);
    }

    const cart = opts.cart || await originalFetch('/cart.js').then((r) => r.json());
    if (!opts.cart) {
      _ccSeenCount = cart.item_count || 0;
      _ccLastCart = cart;
      if (ccFastAddOn()) ccSyncThemeCartCount(cart.item_count || 0);
    }
    // Milestones are measured on what the shopper pays for: the reward
    // product BRIX auto-added (marker below) never counts toward its own unlock.
    const isGiftLine = (it) => !!(it.properties && it.properties._brixReward === 'true');
    const giftValue = cart.items.filter(isGiftLine).reduce((sum, it) => sum + it.final_line_price, 0);
    const giftQty = cart.items.filter(isGiftLine).reduce((sum, it) => sum + it.quantity, 0);
    // On the lines' subtotal, before cart-level discounts, like the free gift
    // Function: with the prepaid 10% taken off first, a ₹1350 cart measured
    // ₹1215 and showed "₹85 away" from a ₹1300 gift Shopify would give free.
    const linesSubtotal = Number.isFinite(Number(cart.items_subtotal_price)) ? Number(cart.items_subtotal_price) : cart.total_price;
    const cartTotal = (linesSubtotal - giftValue) / 100;
    const cartQty = cart.item_count - giftQty;
    // The cart's own lines (fresh from /cart.js on every render) decide whether
    // there is anything to check out: the items list, the pricing summary and
    // the checkout footer all follow this one flag.
    const hasCartItems = Array.isArray(cart.items) && cart.items.length > 0;
    const isEmpty = !hasCartItems;

    const root = document.getElementById('cc-root');
    let overlay = document.getElementById('cc-overlay');
    let isFirstOpen = !overlay;

    // Save scroll position before re-render
    let savedScroll = 0;
    const existingBody = document.getElementById('cc-drawer-body');
    if (existingBody) savedScroll = existingBody.scrollTop;

    if (isFirstOpen) {
      overlay = document.createElement('div');
      overlay.id = 'cc-overlay';
      // Explicit, unambiguous marker identifying this as Cart Ninja's own
      // drawer — every native-drawer detection/suppression check below
      // excludes anything inside an element carrying this attribute, so
      // Cart Ninja's own drawer can never be mistaken for (and suppressed
      // as) a native one, regardless of what class/id naming coincidences
      // might otherwise overlap.
      overlay.setAttribute('data-cart-ninja-drawer', 'true');
    }

    // Build the drawer inner content (header + body + footer)
    let drawerHtml = '';
    let topBodyHtml = '';
    let bottomBodyHtml = '';

    /* -------- HEADER -------- */
    const hdr = CONFIG.header || {};
    const hdrBg = hdr.bgColor || '#f9fafb';
    const hdrColor = hdr.textColor || '#000000';
    const hdrTitle = bxText(hdr.title, 'storefront.drawer.your_cart', 'Your Cart');
    const hdrBorder = hdr.borderBottom !== false ? 'border-bottom:1px solid #e5e7eb;' : '';
    drawerHtml += `
<div class="cc-drawer-header" style="--cc-m-pad:${ccPhone().headerPadding}px;padding:${ccDesktop().headerPadding}px 20px;${hdrBorder}background:${hdrBg};display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
  <h3 style="margin:0;font-size:18px;font-weight:600;color:${hdrColor};">${escapeHtml(hdrTitle)}</h3>
  <button onclick="document.querySelector('#cc-overlay').classList.remove('active');setTimeout(()=>{document.getElementById('cc-root').innerHTML=''},350);"
    style="background:none;border:none;font-size:20px;cursor:pointer;color:${hdrColor};padding:4px;">✕</button>
</div>
`;

    /* -------- ANNOUNCEMENT BAR (below header) -------- */
    const ann = CONFIG.announcement || {};
    const annMessages = Array.isArray(ann.messages) && ann.messages.length ? ann.messages : (ann.text ? [ann.text] : []);
    if (ann.enabled && annMessages.length) {
      const annStyle = `background:${ann.bgColor || '#4f46e5'};color:${ann.textColor || '#ffffff'};font-size:${ann.fontSize || 14}px;text-align:${ann.textAlign || 'center'};font-weight:${ann.bold ? 700 : 500};font-style:${ann.italic ? 'italic' : 'normal'};flex-shrink:0;`;
      if (annMessages.length < 2) {
        drawerHtml += `<div id="cc-announcement-bar" style="--cc-m-pad:${ccPhone().announcementPadding}px;padding:${ccDesktop().announcementPadding}px 16px;${annStyle}">${escapeHtml(annMessages[0])}</div>`;
      } else {
        // One message at a time; startAnnouncementRotator() runs it.
        if (_ccAnnIndex >= annMessages.length) _ccAnnIndex = 0;
        const arrows = ann.showArrows !== false;
        drawerHtml += `<div id="cc-announcement-bar" class="cc-ann cc-ann--rotating" role="region" aria-roledescription="carousel" aria-label="${escapeHtml(bxT('storefront.drawer.announcements', 'Announcements'))}" data-cc-ann-count="${annMessages.length}" style="--cc-m-pad:${ccPhone().announcementPadding}px;padding:${ccDesktop().announcementPadding}px 6px;${annStyle}">`
          + (arrows ? `<button type="button" class="cc-ann-arrow cc-ann-prev" aria-label="${escapeHtml(bxT('storefront.drawer.prev_announcement', 'Previous announcement'))}">&#8249;</button>` : '')
          + `<div class="cc-ann-track" aria-live="polite">`
          + annMessages.map((m, i) => `<div class="cc-ann-msg${i === _ccAnnIndex ? ' cc-ann-msg--on' : ''}"${i === _ccAnnIndex ? '' : ' aria-hidden="true"'}>${escapeHtml(m)}</div>`).join('')
          + `</div>`
          + (arrows ? `<button type="button" class="cc-ann-arrow cc-ann-next" aria-label="${escapeHtml(bxT('storefront.drawer.next_announcement', 'Next announcement'))}">&#8250;</button>` : '')
          + `</div>`;
      }
    }

    /* -------- COUNTDOWN TIMER BAR (below announcement) -------- */
    const countdown = CONFIG.countdown || {};
    if (countdown.enabled && !isEmpty) {
      drawerHtml += `
<div id="cc-countdown-bar" style="--cc-m-pad:${ccPhone().countdownPadding}px;padding:${ccDesktop().countdownPadding}px 16px;background:${countdown.bgColor};color:${countdown.textColor};font-size:13px;text-align:center;font-weight:600;flex-shrink:0;display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;">
  <span id="cc-countdown-label">${escapeHtml(countdown.label)}</span>
  <span id="cc-countdown-text" style="color:${countdown.accentColor};font-weight:800;letter-spacing:0.5px;"></span>
  ${countdown.couponCode ? `<span style="opacity:0.85;">· ${escapeHtml(bxT('storefront.timer.use_code', 'Use code'))} <strong>${escapeHtml(countdown.couponCode)}</strong></span>` : ''}
</div>`;
    }

    /* -------- BODY -------- */
    const phone = ccPhone();
    const desk = ccDesktop();
    const phoneBodyVars = `--cc-m-pad:${phone.bodyPadding}px;--cc-m-gap:${phone.sectionGap}px;`
      + `--cc-m-pb-pad:${phone.progressPadding}px;--cc-m-pb-head-gap:${phone.progressHeadingGap}px;--cc-m-pb-head-size:${phone.progressHeadingSize}px;`
      + `--bxcd-m-item-pad:${phone.itemPadding}px;--bxcd-m-item-gap:${phone.itemGap}px;--bxcd-m-img:${phone.itemImageSize}px;`
      + `--bxcd-m-title:${phone.itemTitleSize}px;--bxcd-m-price:${phone.itemPriceSize}px;--bxcd-m-total:${phone.itemTotalSize}px;`
      + `--bxcd-d-item-pad:${desk.itemPadding}px;--bxcd-d-item-gap:${desk.itemGap}px;--bxcd-d-img:${desk.itemImageSize}px;`
      + `--bxcd-d-title:${desk.itemTitleSize}px;--bxcd-d-price:${desk.itemPriceSize}px;--bxcd-d-total:${desk.itemTotalSize}px;`;
    const bodyClasses = [phone.showItemsHeading ? '' : 'cc-m-no-items-head', desk.showItemsHeading ? '' : 'cc-d-no-items-head'].filter(Boolean).join(' ');
    // Desktop padding inline (24px more at the bottom, as before), phones via the CSS.
    const bp = desk.bodyPadding;
    drawerHtml += `<div id="cc-drawer-body"${bodyClasses ? ` class="${bodyClasses}"` : ''} style="${phoneBodyVars}flex:1;padding:${bp}px ${bp}px ${bp + 24}px ${bp}px;display:flex;flex-direction:column;--cc-gap:${desk.sectionGap}px;gap:var(--cc-gap);overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;">`;

    /* ---- PROGRESS BAR ---- */
    const progress = CONFIG.progress;
    if (progress.enabled && (progress.showOnEmpty || !isEmpty)) {
      const pInfo = getProgressInfo(cartTotal, cartQty, progress);
      // Never waited for: adding a gift loads the catalogue and posts to the
      // cart, which held the drawer back for seconds on the add that crossed
      // a milestone. It redraws the drawer itself once the gift is in.
      if (!opts.cart) syncRewardProducts(cart, pInfo);

      const fgColor = progress.barForegroundColor || '#2563eb';
      ccLoadCelebrationState(cart.token);

      // Detect tiers newly crossed since the last render and enqueue their
      // celebration (ascending order, so each tier gets its own turn rather
      // than jumping straight to the highest one when a single cart update
      // crosses several at once). A tier that drops back below its own
      // threshold (item removed) is un-marked so crossing it again later
      // re-celebrates instead of staying silently suppressed — same as the
      // _ccAllUnlockedConfettiShown reset below.
      _ccCelebratedTierIds.forEach((id) => {
        const t = pInfo.tiers.find((x) => x.id === id);
        if (t && pInfo.currentVal < t.target) {
          _ccCelebratedTierIds.delete(id);
          if (_ccCelebratingTierId === id) _ccCelebratingTierId = null;
          if (_ccConfettiTierId === id) _ccConfettiTierId = null;
        }
      });
      pInfo.tiers.forEach((t) => {
        if (pInfo.currentVal >= t.target && !_ccCelebratedTierIds.has(t.id)) {
          _ccCelebratedTierIds.add(t.id);
          if (_ccCelebratingTierId !== t.id && !_ccCelebrationQueue.includes(t.id)) _ccCelebrationQueue.push(t.id);
        }
      });
      // Pick up the next queued celebration if nothing is currently
      // showing. Only (re)schedule the auto-advance timer if there's a
      // genuine next incomplete tier to move on to (pInfo.upcoming) — if
      // this is the last tier overall, its completion message becomes the
      // permanent resting state (no separate "all done" message needed;
      // see the spec's "Completion Message belongs to each individual
      // Tier"), so no timer is set and cart changes are what clears it
      // (via the drop-below-threshold cleanup above), not a timeout.
      if (!_ccCelebratingTierId && _ccCelebrationQueue.length > 0) {
        _ccCelebratingTierId = _ccCelebrationQueue.shift();
        _ccConfettiTierId = _ccCelebratingTierId;
        clearTimeout(_ccCelebrationTimer);
        if (pInfo.upcoming) {
          _ccCelebrationTimer = setTimeout(ccAdvanceCelebrationQueue, CC_TIER_CELEBRATION_DURATION_MS);
        }
      }
      const celebratingTier = _ccCelebratingTierId ? pInfo.tiers.find((t) => t.id === _ccCelebratingTierId) : null;

      // Sticky: pinned while the items scroll under it (its top / bottom and
      // background are set after drawing, ccFitProgressLabels).
      const stickyCss = progress.sticky
        ? `position:sticky;${progress.placement === 'top' ? 'top' : 'bottom'}:0;z-index:6;background:#fff;box-shadow:0 ${progress.placement === 'top' ? '6px' : '-6px'} 8px -8px rgba(15,23,42,.25);`
        : 'position:relative;';
      let pbHtml = `<div data-cc-section="progress" class="cc-progress-section${progress.sticky ? ' cc-progress-section--sticky' : ''}" style="padding:${desk.progressPadding}px 16px;margin-bottom:0;${stickyCss}order:${progress.placement === 'top' ? -20 : 980};">`;
      // Header info
      pbHtml += `<div class="cc-progress-head" style="text-align:center;margin-bottom:${desk.progressHeadingGap}px;">`;
      if (celebratingTier) {
        const msg = celebratingTier.completionMessage
          || bxT('storefront.progress.unlocked', 'Congratulations! You\'ve unlocked {reward}!', { reward: celebratingTier.title || celebratingTier.description || bxT('storefront.progress.your_reward', 'your reward') });
        pbHtml += `
    <div style="color:${progress.completionTextColor || '#10b981'};display:flex;align-items:center;justify-content:center;gap:8px;animation:cc-pop 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards;">
      <span style="font-size:15px;font-weight:700;">${escapeHtml(msg)}</span>
    </div>
  `;
        // Only on the render where this tier was just crossed — later redraws
        // keep showing the message but never pop confetti again.
        if (_ccConfettiTierId === celebratingTier.id) {
          _ccConfettiTierId = null;
          if (celebratingTier.confetti) {
            triggerConfetti();
            // This tier's own celebration already fired confetti — if it's
            // the last one, skip the "all rewards unlocked" confetti below
            // so it doesn't fire a second time right after.
            if (!pInfo.upcoming) _ccAllUnlockedConfettiShown = true;
          }
        }
      } else if (pInfo.upcoming) {
        // nextAmount is always strictly positive while a tier is upcoming
        // (see getProgressInfo) — Math.ceil (not round) plus a floor of 1
        // still guards a fractional remainder like 0.4 from ever displaying
        // as "0 left"/"0 away".
        const remaining = Math.max(1, Math.ceil(pInfo.nextAmount));
        const nextLabel = pInfo.upcoming.title || pInfo.upcoming.description || bxT('storefront.progress.next_reward', 'your next reward');
        // {amount} and {items} both resolve to the same remaining value
        // (currency-formatted vs. a bare number respectively — the
        // merchant's own text supplies the unit word for {items}, e.g.
        // "{items} items away"), so using the "wrong" one for the
        // configured progress mode still shows a real number, never breaks.
        // {target} is the tier's full configured threshold, not the
        // remaining amount.
        // The default keeps {amount} for fillProgressMessageTemplate below.
        const progressTemplate = pInfo.upcoming.progressMessage || bxT('storefront.progress.away', 'You\'re {amount} away from unlocking {reward}!', { amount: '{amount}', reward: nextLabel });
        const progressMsg = fillProgressMessageTemplate(progressTemplate, {
          amountStr: pInfo.mode === 'quantity' ? String(remaining) : formatMoney(pInfo.nextAmount),
          itemsStr: String(remaining),
          targetStr: pInfo.mode === 'quantity' ? String(pInfo.upcoming.target) : formatMoney(pInfo.upcoming.target),
        });
        pbHtml += `
    <p style="margin:0;font-size:${desk.progressHeadingSize}px;font-weight:500;color:${progress.completionTextColor || '#10b981'};">
      ${escapeHtml(progressMsg)}
    </p>
  `;
      } else {
        // Every milestone was already reached (e.g. on an earlier page): show
        // the last tier's own message, as the live celebration would have.
        const lastTier = pInfo.tiers[pInfo.tiers.length - 1];
        const doneText = escapeHtml(lastTier && lastTier.completionMessage ? lastTier.completionMessage : progress.completionText);
        pbHtml += `
    <div style="color:${progress.completionTextColor || '#10b981'};display:flex;align-items:center;justify-content:center;gap:8px;animation:cc-pop 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards;">
      <span style="font-size:16px;font-weight:800;">${doneText}</span>
    </div>
  `;
      }
      pbHtml += `</div>`;

      // ---- PROGRESS TRACK ---- (radius now respects the merchant's
      // configured progress.borderRadius, like CartPreview.jsx's
      // ProgressBarPreview does — it was parsed above but never actually
      // applied here, so the storefront always rendered a fixed pill shape
      // regardless of what was saved.)
      const trackRadius = progress.borderRadius ?? 8;
      pbHtml += `<div class="cc-ms-track" style="position:relative;width:calc(100% - 20px);height:8px;margin:8px 10px 48px 10px;background:${progress.barBackgroundColor || '#e2e8f0'
        };border-radius:${trackRadius}px;">`;

      // Milestones at least 20% apart (in order), the fill drawn against the
      // same positions (ccMilestonePositions / ccProgressFill): close targets
      // far below the last one used to pile up at the start of the bar.
      const msTargets = pInfo.tiers.map((t) => t.target);
      const msPos = ccMilestonePositions(msTargets, 3, 97, 20);
      const fillPercent = ccProgressFill(pInfo.currentVal, msTargets, msPos);

      // 1. The progress bar filler
      // Drawn at the last fill and slid to the new one after drawing
      // (ccFitProgressLabels): every redraw rebuilds the bar, so it snapped.
      const fromPercent = _ccLastFillPercent === null ? fillPercent : _ccLastFillPercent;
      pbHtml += `<div class="cc-pb-fill" data-cc-fill="${fillPercent}" style="position:absolute;left:0;top:0;height:100%;width:${fromPercent}%;background:${fgColor};border-radius:${trackRadius}px;transition:width 0.3s ease;z-index:1;display:block !important;overflow:hidden;font-size:0;line-height:0;">&nbsp;</div>`;

      // 2. Tier segment markers — thin lines on the track showing where each level is
      pInfo.tiers.forEach((ms, idx) => {
        const segPercent = msPos[idx];
        const reached = pInfo.currentVal >= ms.target;
        pbHtml += `<div style="position:absolute;left:${segPercent}%;top:-3px;width:2px;height:calc(100% + 6px);background:${reached ? fgColor : '#cbd5e180'
          };border-radius:1px;z-index:0;display:block !important;">&nbsp;</div>`;
      });

      // 3. The milestone nodes — mirrors CartPreview.jsx's ProgressBarPreview
      // tier marker exactly: a fixed 24px circle that's outlined in the
      // fill color and turns solid once reached, with a green "REACHED"
      // pill + tier title underneath once unlocked, or a plain amount pill
      // while still locked. Admin has no separate "upcoming" visual state,
      // so isNext only drives the pulse-ring cue (an outward glow animation
      // that doesn't change the node's resting look).
      pInfo.tiers.forEach((ms, idx) => {
        const isCompleted = pInfo.currentVal >= ms.target;
        const prevTarget = idx > 0 ? pInfo.tiers[idx - 1].target : 0;
        const isNext = !isCompleted && pInfo.currentVal >= prevTarget;
        const percent = msPos[idx];
        const iconFill = progress.iconColor || progress.icon_color || fgColor;
        const iconHtml = getMilestoneIconHtml(ms, isCompleted ? '#ffffff' : iconFill);
        const nodeSize = 24;
        const iconSize = 13;

        // Size this tier's label to the gap toward its nearest neighbor so
        // adjacent labels never overlap when tiers are close together in
        // value (a fixed width previously caused dense tier ladders —
        // e.g. $2000/$2500/$3500 — to collide).
        const prevPercent = idx > 0 ? msPos[idx - 1] : 0;
        const nextPercent = idx < pInfo.tiers.length - 1 ? msPos[idx + 1] : 100;
        const nearestGapPercent = Math.min(percent - prevPercent, nextPercent - percent);
        const APPROX_TRACK_WIDTH_PX = 340; // rough estimate of the track's rendered width, good enough for sizing text
        const labelWidthPx = Math.max(60, Math.min(110, Math.floor((nearestGapPercent / 100) * APPROX_TRACK_WIDTH_PX) - 6));

        pbHtml += `<div style="position:absolute;left:${percent}%;top:50%;transform:translate(-50%,-50%);z-index:3;display:flex;flex-direction:column;align-items:center;">`;

        // Node circle — bordered, fills solid on unlock, exactly like the
        // admin preview's tier marker.
        pbHtml += `<div style="width:${nodeSize}px;height:${nodeSize}px;border-radius:50%;background:${isCompleted ? fgColor : '#ffffff'};border:2px solid ${fgColor};display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.15);flex-shrink:0;${isNext ? 'animation:cc-pulse-ring 2s infinite;--cc-fg-color66:' + fgColor + '66;' : ''}">`;
        pbHtml += `<span style="width:${iconSize}px;height:${iconSize}px;display:flex;align-items:center;justify-content:center;line-height:0;">${iconHtml}</span>`;
        pbHtml += `</div>`;

        const amountDisplay = pInfo.mode === 'amount' ? formatMoney(ms.target) : ms.target + ' items';
        const tierLabel = ms.title || ms.description;

        // Must be position:absolute (top:100%, relative to the node-sized
        // wrapper above) — not stacked in normal flow. The wrapper itself is
        // vertically centered on the track (top:50%/translateY(-50%)); if the
        // label joined the flex column it would count toward the wrapper's
        // height, which pulls that centering point up and drags the label
        // back over the track/badge instead of sitting cleanly below the node.
        pbHtml += `<div class="cc-ms-label" style="position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:6px;width:${labelWidthPx}px;display:flex;flex-direction:column;align-items:center;gap:2px;pointer-events:none;">`;
        if (isCompleted) {
          pbHtml += `<div style="font-size:7px;font-weight:700;color:#059669;background:#d1fae5;padding:1px 5px;border-radius:3px;white-space:nowrap;letter-spacing:0.3px;">${escapeHtml(bxT('storefront.progress.reached', 'REACHED'))}</div>`;
        } else if (!progress.hideMilestoneAmount) {
          // "Hide milestone amount" only affects this locked-state pill —
          // the title/description label below is unaffected.
          pbHtml += `<div style="font-size:9px;color:#374151;background:#f3f4f6;border:1px solid #e5e7eb;border-radius:5px;padding:2px 6px;font-weight:500;white-space:nowrap;">${amountDisplay}</div>`;
        }
        // Shown in both states now — a merchant's tier title/description is the
        // point of the milestone, not just a post-unlock reward blurb. Full
        // text, wrapped onto as many lines as it needs — never truncated.
        // Needs its OWN explicit width (not just inherited from the parent):
        // that parent is a flex column with align-items:center, which sizes
        // children to their own content (shrink-to-fit) rather than
        // stretching them to the parent's width, so without this the text
        // had no real box to wrap against and rendered as a garbled,
        // overlapping stack of near-single-character lines instead of a
        // clean wrapped block. overflow-wrap (not word-break) only breaks
        // inside a word when that word alone doesn't fit — normal text still
        // wraps at spaces first.
        if (tierLabel) {
          pbHtml += `<div style="width:100%;font-size:8px;color:${iconFill};font-weight:600;white-space:normal;overflow-wrap:break-word;line-height:1.3;text-align:center;">${escapeHtml(tierLabel)}</div>`;
        }
        pbHtml += `</div></div>`;
      });

      pbHtml += `</div>`; // end progress track
      pbHtml += `</div>`; // end progress container

      if (progress.placement === 'bottom') bottomBodyHtml += pbHtml;
      else topBodyHtml += pbHtml;

      // Trigger Confetti "Paper Popup" once, when the last milestone is reached
      if (!pInfo.upcoming) {
        if (!_ccAllUnlockedConfettiShown && progress.enableConfetti) {
          _ccAllUnlockedConfettiShown = true;
          triggerConfetti();
        }
      } else {
        _ccAllUnlockedConfettiShown = false; // Reset if cart drops below target
      }
      ccSaveCelebrationState(cart.token);
    }

    /* ---- CART IMAGE BANNER ---- */
    // Rendered once, at the slot the merchant picked (see ccBannerSlot).
    const progressShown = Boolean(progress.enabled && (progress.showOnEmpty || !isEmpty));
    const bannerSlot = ccBannerSlot((CONFIG.banner || {}).placement, progressShown, progress.placement);
    const bannerHtml = renderBannerHtml(CONFIG.banner, CC_BANNER_ORDER[bannerSlot]);
    if (bannerSlot !== 'beforeProducts' && bannerSlot !== 'afterProducts') topBodyHtml += bannerHtml;

    /* ---- COUPON SECTION ---- */
    const coupon = CONFIG.coupon;
    if (coupon.enabled && coupon.selectedActiveCoupons.length > 0) {
      if (coupon.position === 'bottom') bottomBodyHtml += renderCouponSection(coupon, cartTotal);
      else topBodyHtml += renderCouponSection(coupon, cartTotal);
    }

    drawerHtml += topBodyHtml;

    /* ---- EMPTY STATE ---- */
    if (isEmpty && bannerSlot === 'beforeProducts') drawerHtml += bannerHtml;
    if (isEmpty) {
      const ec = CONFIG.emptyCart || {};
      drawerHtml += `
  <div data-cc-section="empty" style="padding:40px 20px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10px;">
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#c9cccf" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
    <p style="margin:0;font-size:16px;font-weight:600;color:#111;">${escapeHtml(bxText(ec.message, 'storefront.drawer.empty', 'Your cart is empty'))}</p>
    <p style="margin:0;font-size:13px;color:#6b7280;">${escapeHtml(bxT('storefront.drawer.empty_hint', 'Add items to unlock rewards'))}</p>
    ${ec.showContinueShopping !== false ? `<button onclick="window.location.href=((window.Shopify&&window.Shopify.routes&&window.Shopify.routes.root)||'/')+'collections/all';" style="margin-top:4px;padding:8px 18px;border:1px solid #c9cccf;border-radius:7px;background:#fff;font-size:13px;cursor:pointer;color:#202223;">${escapeHtml(bxT('storefront.drawer.continue_shopping', 'Continue shopping'))}</button>` : ''}
  </div>
`;
      if (bannerSlot === 'afterProducts') drawerHtml += bannerHtml;
    }

    /* ---- UPSELL (TOP POSITION) ---- */
    const upsell = CONFIG.upsell;
    let topUpsellHtml = '';
    let bottomUpsellHtml = '';

    // Prepare upsell html asynchronously before concatenating
    // Allow render if: AI mode is on OR at least one rule has explicitly configured products
    const hasUpsellProductsConfigured = (upsell.manualRules || []).some(
      rule => (rule.upsellProductIds || []).length > 0
    );
    if (upsell.enabled && (upsell.showOnEmptyCart || !isEmpty) && (upsell.useAI || hasUpsellProductsConfigured)) {
      if (upsell.position === 'top' || upsell.position === 'bottom') {
        const upsellHtml = await ccUpsellHtmlFor(cart, upsell, seq);
        if (upsell.position === 'top') topUpsellHtml = upsellHtml;
        else bottomUpsellHtml = upsellHtml;
      }
    }

    if (topUpsellHtml) {
      drawerHtml += topUpsellHtml;
    }

    /* ---- CART ITEMS ---- */
    if (hasCartItems) {
      if (bannerSlot === 'beforeProducts') drawerHtml += bannerHtml;
      drawerHtml += `
  <div class="cc-items-head" style="display:flex;align-items:center;justify-content:space-between;padding:0 4px;">
    <p style="margin:0;font-size:15px;font-weight:800;color:#1e293b;letter-spacing:-0.01em;">${escapeHtml(bxT('storefront.drawer.items_included', 'Items included'))}</p>
    <div style="background:#f1f5f9;padding:2px 8px;border-radius:6px;">
      <span style="font-size:11px;font-weight:700;color:#64748b;">${escapeHtml(bxT('storefront.drawer.items_caps', '{count, plural, one {# ITEM} other {# ITEMS}}', { count: cart.item_count }))}</span>
    </div>
  </div>
`;

      // Reward products (any product picked as a progress-bar tier reward, or a
      // line we auto-added with the _brixReward marker) are a fixed gift: no
      // quantity controls, and they never link out to the product page.
      const rewardProductIds = new Set();
      ((CONFIG.progress && CONFIG.progress.tiers) || []).forEach((tier) => {
        (tier.products || []).forEach((pid) => {
          const numId = ccExtractNumericId(pid);
          if (numId) rewardProductIds.add(numId);
        });
      });

      let itemsHtml = '';
      // A pack of several lines is drawn once, as one card, where its first line is.
      const packCards = ccPackCards(cart.items.filter((it) => !isGiftLine(it)));
      const packsDrawn = new Set();
      // Gifts first, then the lines in Shopify's order (newest first): a new
      // product used to land above the gift and push it down on every add.
      [...cart.items.filter(isGiftLine), ...cart.items.filter((it) => !isGiftLine(it))].forEach((item) => {
        const isGift = isGiftLine(item);
        const packKey = isGift ? null : ccPackGroupKey(item);
        if (packKey && packCards[packKey]) {
          if (!packsDrawn.has(packKey)) { packsDrawn.add(packKey); itemsHtml += renderPackCardHtml(packCards[packKey]); }
          return;
        }
        itemsHtml += renderCartItemHtml(item, {
          isGift,
          isRewardItem: isGift || rewardProductIds.has(String(item.product_id)),
          // BRIX Pack lines: the Pack fixes the quantity, so no stepper (remove still works).
          packLine: !isGift && item.properties && item.properties._brix_pack_id ? item.properties : null,
        });
      });
      drawerHtml += `<div class="bxcd-items">${itemsHtml}</div>`;
      if (bannerSlot === 'afterProducts') drawerHtml += bannerHtml;
    }

    /* ---- UPSELL (BOTTOM POSITION) ---- */
    if (bottomUpsellHtml) {
      drawerHtml += bottomUpsellHtml;
    }

    drawerHtml += bottomBodyHtml;
    drawerHtml += `</div>`; // end body

    /* -------- FOOTER -------- */
    // Pricing summary + checkout exist only when the cart has items. An empty
    // cart shows the empty state above and no checkout at all.
    if (hasCartItems) {
      // Subtotal = the lines as shown above (after their own discounts); order
      // discounts Shopify already applied in the cart get their own rows, and
      // the cart's total (gifts included) is after them.
      const cartTotalNow = cart.total_price / 100;
      const cartDiscounts = (cart.cart_level_discount_applications || [])
        .filter((d) => Number(d.total_allocated_amount) > 0)
        .map((d) => ({ title: d.title || bxT('storefront.drawer.discount', 'Discount'), amount: Number(d.total_allocated_amount) / 100 }));
      const cartLevelOff = cartDiscounts.reduce((sum, d) => sum + d.amount, 0);
      const itemsSubtotal = Number(cart.items_subtotal_price);
      const shownSubtotal = Number.isFinite(itemsSubtotal) && cartLevelOff > 0 ? itemsSubtotal / 100 : cartTotalNow;
      const subtotal = cartTotalNow; // base for the drawer's own coupon estimate below
      let totalDiscount = 0;

      // Calculate coupon discounts — check both API data (COUPONS) and saved details (allCouponDetails)
      const allDetails = (CONFIG.coupon && CONFIG.coupon.allCouponDetails) || [];
      appliedCouponCodes.forEach((code) => {
        // 1. Try COUPONS from API
        const apiMatch = COUPONS.find((c) => c.code === code);
        // 2. Try allCouponDetails from saved config
        const savedMatch = allDetails.find((c) => c.code === code);

        let val = 0;
        let isPercentage = false;

        if (apiMatch && (apiMatch.value || apiMatch.discountValue)) {
          val = parseFloat(apiMatch.value || apiMatch.discountValue || 0);
          isPercentage = apiMatch.valueType === 'percentage' || apiMatch.discountType === 'percentage';
        } else if (savedMatch && savedMatch.discountValue) {
          val = parseFloat(savedMatch.discountValue || 0);
          isPercentage = savedMatch.discountType === 'percentage';
        }

        if (val > 0) {
          if (isPercentage) {
            totalDiscount += subtotal * (val / 100);
          } else {
            totalDiscount += val;
          }
        }
      });
      const finalTotal = Math.max(0, subtotal - totalDiscount);
      const continueCfg = (CONFIG.checkoutButtonStyle && CONFIG.checkoutButtonStyle.continueShopping) || ccContinueShopping(null);

      drawerHtml += `
<div id="cc-drawer-footer" class="${[
  _ccSummaryOpen ? 'cc-summary-open' : '',
  phone.foldSummary ? 'cc-fold-m' : '', desk.foldSummary ? 'cc-fold-d' : '',
  phone.showFooterNote ? '' : 'cc-no-note-m', desk.showFooterNote ? '' : 'cc-no-note-d',
].filter(Boolean).join(' ')}" style="--cc-m-pad:${phone.footerPadding}px;--cc-m-sum-row:${phone.summaryRowGap}px;--cc-m-sum-gap:${phone.summaryGap}px;--cc-d-sum-row:${desk.summaryRowGap}px;--cc-d-sum-gap:${desk.summaryGap}px;padding:${desk.footerPadding}px;background:#fff;border-top:1px solid #f1f5f9;box-shadow:0 -4px 6px -1px rgba(0,0,0,0.05);flex-shrink:0;">
  ${renderSummaryHtml(shownSubtotal, totalDiscount, finalTotal, cartLevelOff > 0 ? cartDiscounts : [])}
  ${continueCfg.enabled && continueCfg.placement === 'above' ? renderContinueShopping(continueCfg) : ''}
  ${(() => { const tb = ccTrustBadges((CONFIG.checkoutButtonStyle || {}).trustBadges); return tb && tb.placement === 'above' ? ccFooterExtras.trustHtml(tb) : ''; })()}
  <div id="cc-cod-slot"></div>
  <div id="cc-checkout-wrap">${(_ccCheckoutPrice = { cart: cart, total: finalTotal }, renderCheckoutButton(appliedCouponCodes))}</div>
  ${ccFooterExtras.cardsHtml((CONFIG.checkoutButtonStyle || {}).paymentCards)}
  ${(() => { const tb = ccTrustBadges((CONFIG.checkoutButtonStyle || {}).trustBadges); return tb && tb.placement === 'above' ? '' : ccFooterExtras.trustHtml(tb); })()}
  ${continueCfg.enabled && continueCfg.placement !== 'above' ? renderContinueShopping(continueCfg) : ''}
  <p class="cc-footer-note" style="margin:12px 0 0 0;text-align:center;font-size:11px;color:#94a3b8;font-weight:500;">
    ${escapeHtml(bxText(CONFIG.checkoutFooterText, 'storefront.drawer.footer_note', 'Shipping and taxes calculated at checkout'))}
  </p>
  ${CONFIG.showWatermark !== false ? `
  <p style="margin:8px 0 0 0;text-align:center;font-size:10px;color:#cbd5e1;font-weight:600;letter-spacing:0.2px;">
    ${escapeHtml(bxT('storefront.drawer.powered', 'Powered by BRIX'))}
  </p>` : ''}
</div>
`;
    }

    // A newer render already drew while this one waited (upsells, the cart).
    if (seq < _ccDrawnSeq) return;
    _ccDrawnSeq = seq;

    // Another render may have built the drawer while this one waited (two
    // opens close together, e.g. an add and a cart icon tap): update that one.
    // Deciding before the wait built a second drawer on top that never
    // updated again (a stale copy over the live one).
    const liveOverlay = document.getElementById('cc-overlay');
    if (isFirstOpen && liveOverlay) {
      overlay = liveOverlay;
      isFirstOpen = false;
    }

    // ---- SMOOTH DOM UPDATE ----
    if (isFirstOpen) {
      // First open: build full overlay with backdrop + drawer
      const drawerAnim = (CONFIG.design && CONFIG.design.animation) || 'slide';
      overlay.innerHTML = `<div id="cc-backdrop"></div><div id="cc-drawer" class="bxcd-root" dir="${bxDir()}" data-animation="${drawerAnim}" style="${ccDrawerWidthVars()}">${drawerHtml}</div>`;
      root.appendChild(overlay);
      // Force a synchronous layout flush so the browser paints the closed
      // (translateX/opacity) state before we flip to .active — otherwise
      // the two rAFs can collapse into a single paint and the CSS
      // transition never has a "before" state to animate from, so the
      // drawer just snaps open instead of sliding/fading/etc in.
      void overlay.offsetHeight;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          overlay.classList.add('active');
          ccMilestone('Cart Ninja drawer opened');
        });
      });
      document.getElementById('cc-backdrop').addEventListener('click', closeDrawer);
      initStandardCheckout();
      initSwipeCheckout();
      initAnimatedCheckout();
      initContinueShopping();
      initCodButton(cart);
      ccRefreshCheckoutTags();
    } else {
      // Subsequent updates: only replace drawer inner content (no flash)
      const drawer = document.getElementById('cc-drawer');
      if (drawer) {
        drawer.innerHTML = drawerHtml;
        drawer.style.setProperty('--cc-d-width', ccDesktop().drawerWidth + 'px');
        drawer.style.setProperty('--cc-m-width', ccPhone().drawerWidth + '%');
      }
      overlay.classList.add('active');
      ccMilestone('Cart Ninja drawer opened');

      // Restore scroll position
      const newBody = document.getElementById('cc-drawer-body');
      if (newBody && savedScroll > 0) {
        newBody.scrollTop = savedScroll;
      }

      // Re-attach backdrop listener
      const backdrop = document.getElementById('cc-backdrop');
      if (backdrop) backdrop.addEventListener('click', closeDrawer);
      initStandardCheckout();
      initSwipeCheckout();
      initAnimatedCheckout();
      initContinueShopping();
      initCodButton(cart);
      ccRefreshCheckoutTags();
    }

    ccApplyDrawerTheme();
    ccApplySectionOrder();
    if (upsell && upsell.enabled) ccInitUpsellList(upsell);
    startCountdownTicker();
    startCouponTimers();
    startAnnouncementRotator();
    if (!opts.cart) ccPrepareCheckoutCode(cart);
    ccFitProgressLabels();
    requestAnimationFrame(ccFitProgressLabels);
  }

  /* =================== PROGRESS BAR LABELS =================== */
  // The milestone labels hang below the bar (absolute), so the bar's bottom
  // margin has to hold the tallest one: a fixed 48px let a badge + two-line
  // label run into "Items included" below (extrokids). Labels that stick out
  // past the section's sides are moved back inside. Measured after each draw
  // (relative rects, so the drawer's slide-in doesn't matter).
  var _ccLastFillPercent = null; // var: read by renderDrawer above, before this line may have run
  function ccFitProgressLabels() {
    const fill = document.querySelector('#cc-drawer .cc-pb-fill');
    if (fill) {
      const target = Number(fill.getAttribute('data-cc-fill'));
      if (Number.isFinite(target)) {
        if (_ccLastFillPercent !== target) {
          void fill.offsetWidth; // start from the drawn width, so it slides
          fill.style.width = target + '%';
        }
        _ccLastFillPercent = target;
      }
    }
    // A pinned bar covers the list's own padding too (else items show in the
    // gap above it) and takes the drawer's real background (custom CSS too).
    const sticky = document.querySelector('#cc-drawer .cc-progress-section--sticky');
    const listBody = document.getElementById('cc-drawer-body');
    if (sticky && listBody) {
      const cs = getComputedStyle(listBody);
      if (sticky.style.top) sticky.style.top = -parseFloat(cs.paddingTop || 0) + 'px';
      if (sticky.style.bottom) sticky.style.bottom = -parseFloat(cs.paddingBottom || 0) + 'px';
      const drawer = document.getElementById('cc-drawer');
      const bg = drawer && getComputedStyle(drawer).backgroundColor;
      if (bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) sticky.style.background = bg;
    }
    // A pinned upsell covers the list's padding the same way (keeps its own grey background).
    const stickyUpsell = document.querySelector('#cc-drawer .cc-upsell-section--sticky');
    if (stickyUpsell && listBody) {
      const ucs = getComputedStyle(listBody);
      if (stickyUpsell.style.top) stickyUpsell.style.top = -parseFloat(ucs.paddingTop || 0) + 'px';
      if (stickyUpsell.style.bottom) {
        const pb = parseFloat(ucs.paddingBottom || 0);
        stickyUpsell.style.bottom = -pb + 'px';
        // Last thing in the list (nothing with a later CSS order, e.g. a bottom
        // progress bar or coupons): cover the bottom padding so it meets the footer.
        const ord = (el) => parseInt(getComputedStyle(el).order, 10) || 0;
        const kids = Array.prototype.filter.call(listBody.children, (c) => getComputedStyle(c).display !== 'none');
        const at = kids.indexOf(stickyUpsell), o = ord(stickyUpsell);
        const last = kids.every((c, k) => c === stickyUpsell || ord(c) < o || (ord(c) === o && k < at));
        stickyUpsell.style.marginBottom = last ? -pb + 'px' : '';
      }
    }
    // The banner picture's shape, for the next draw (ccLearnBannerRatio).
    const bannerImg = document.querySelector('#cc-drawer #cc-image-banner img');
    if (bannerImg && !bannerImg.dataset.ccRatio) {
      bannerImg.dataset.ccRatio = '1';
      const learn = () => { if (bannerImg.naturalWidth && bannerImg.naturalHeight) _ccBannerRatio[bannerImg.currentSrc || bannerImg.src] = bannerImg.naturalWidth + ' / ' + bannerImg.naturalHeight; };
      if (bannerImg.complete) learn(); else bannerImg.addEventListener('load', learn, { once: true });
    }
    const track = document.querySelector('#cc-drawer .cc-ms-track');
    if (!track) return;
    const tr = track.getBoundingClientRect();
    if (!tr.width) return;
    const box = (track.closest('.cc-progress-section') || track).getBoundingClientRect();
    let bottom = tr.bottom;
    track.querySelectorAll('.cc-ms-label').forEach((el) => {
      el.style.marginLeft = '0px';
      const r = el.getBoundingClientRect();
      let shift = 0;
      if (r.right > box.right - 2) shift = box.right - 2 - r.right;
      if (r.left + shift < box.left + 2) shift = box.left + 2 - r.left;
      if (shift) el.style.marginLeft = Math.round(shift) + 'px';
      bottom = Math.max(bottom, r.bottom);
    });
    // Space under the labels (Design → Layout; default 10px, at least 48 in all).
    const labelGap = (ccIsPhone() ? ccPhone() : ccDesktop()).progressLabelGap;
    track.style.marginBottom = Math.max(38 + labelGap, Math.ceil(bottom - tr.bottom) + labelGap) + 'px';
  }
  window.addEventListener('resize', () => { ccFitProgressLabels(); });
  // The theme's font can arrive after the drawer drew: labels then grow
  // (a three-line label ran into "Items included"), so measure again.
  if (document.fonts) {
    if (document.fonts.ready) document.fonts.ready.then(() => { ccFitProgressLabels(); }).catch(() => {});
    if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => { ccFitProgressLabels(); });
  }

  /* =================== ROTATING ANNOUNCEMENT BAR =================== */
  // 2+ messages: one at a time, next every `interval` s (paused while hovered
  // or focused), ‹ › arrows and swipe. Re-run after every drawer redraw; the
  // timer stops itself once the bar is gone (drawer closed).
  function startAnnouncementRotator() {
    if (_ccAnnInterval) {
      clearInterval(_ccAnnInterval);
      _ccAnnInterval = null;
    }
    const bar = document.querySelector('#cc-announcement-bar.cc-ann--rotating');
    if (!bar) return;
    const msgs = bar.querySelectorAll('.cc-ann-msg');
    const count = msgs.length;
    if (count < 2) return;
    const ann = (CONFIG && CONFIG.announcement) || {};
    let paused = false;

    function show(i) {
      _ccAnnIndex = ((i % count) + count) % count;
      msgs.forEach((el, j) => {
        const on = j === _ccAnnIndex;
        el.classList.toggle('cc-ann-msg--on', on);
        if (on) el.removeAttribute('aria-hidden');
        else el.setAttribute('aria-hidden', 'true');
      });
    }

    const prev = bar.querySelector('.cc-ann-prev');
    const next = bar.querySelector('.cc-ann-next');
    if (prev) prev.addEventListener('click', (e) => { e.stopPropagation(); show(_ccAnnIndex - 1); });
    if (next) next.addEventListener('click', (e) => { e.stopPropagation(); show(_ccAnnIndex + 1); });
    bar.addEventListener('mouseenter', () => { paused = true; });
    bar.addEventListener('mouseleave', () => { paused = false; });
    bar.addEventListener('focusin', () => { paused = true; });
    bar.addEventListener('focusout', () => { paused = false; });
    let touchX = null;
    bar.addEventListener('touchstart', (e) => { touchX = e.touches && e.touches[0] ? e.touches[0].clientX : null; }, { passive: true });
    bar.addEventListener('touchend', (e) => {
      const t = e.changedTouches && e.changedTouches[0];
      if (touchX == null || !t) return;
      const dx = t.clientX - touchX;
      touchX = null;
      if (Math.abs(dx) > 30) show(_ccAnnIndex + (dx < 0 ? 1 : -1));
    }, { passive: true });

    if (ann.autoRotate === false) return;
    _ccAnnInterval = setInterval(() => {
      if (!document.body.contains(bar)) {
        clearInterval(_ccAnnInterval);
        _ccAnnInterval = null;
        return;
      }
      if (!paused) show(_ccAnnIndex + 1);
    }, (ann.interval || 4) * 1000);
  }

  /* =================== COUNTDOWN TIMER TICKER =================== */
  // 'session' mode: the deadline resets every browser session (sessionStorage).
  // 'fixed' mode: the deadline is set once per device and persists across
  // sessions until it actually expires (localStorage) — a true one-shot
  // urgency countdown rather than one that quietly resets on every visit.
  // 'loop' mode: never expires — when it reaches zero it starts the same
  // duration again, endlessly. The cycle is anchored to the first time this
  // device saw it (localStorage), so a page change doesn't restart it.
  function getCountdownDurationMs(countdown) {
    return ((countdown.hours || 0) * 3600 + (countdown.minutes || 0) * 60) * 1000;
  }

  function getCountdownDeadline(countdown) {
    const durationMs = getCountdownDurationMs(countdown);
    if (durationMs <= 0) return null;
    if (countdown.mode === 'loop') {
      const now = Date.now();
      let anchor = now;
      try {
        const key = 'cc_countdown_loop_' + SHOP + '_' + durationMs;
        const stored = parseInt(window.localStorage.getItem(key) || '0', 10);
        if (stored && stored <= now) anchor = stored;
        else window.localStorage.setItem(key, String(now));
      } catch (e) {}
      return anchor + durationMs * (Math.floor((now - anchor) / durationMs) + 1);
    }
    const store = countdown.mode === 'fixed' ? window.localStorage : window.sessionStorage;
    const key = 'cc_countdown_deadline_' + SHOP;
    try {
      const stored = parseInt(store.getItem(key) || '0', 10);
      if (stored && stored > Date.now()) return stored;
      const deadline = Date.now() + durationMs;
      store.setItem(key, String(deadline));
      return deadline;
    } catch (e) {
      return Date.now() + durationMs;
    }
  }

  function startCountdownTicker() {
    if (_ccCountdownInterval) {
      clearInterval(_ccCountdownInterval);
      _ccCountdownInterval = null;
    }
    const countdown = CONFIG.countdown || {};
    if (!countdown.enabled) return;
    let deadline = getCountdownDeadline(countdown);
    if (!deadline) return;
    const durationMs = getCountdownDurationMs(countdown);

    function tick() {
      const textEl = document.getElementById('cc-countdown-text');
      const labelEl = document.getElementById('cc-countdown-label');
      if (!textEl) { clearInterval(_ccCountdownInterval); _ccCountdownInterval = null; return; }
      let remainingMs = deadline - Date.now();
      if (remainingMs <= 0 && countdown.mode === 'loop') {
        // Start the next round of the same duration (skipping any rounds
        // that passed while the tab was asleep).
        deadline += durationMs * (Math.floor(-remainingMs / durationMs) + 1);
        remainingMs = deadline - Date.now();
      }
      if (remainingMs <= 0) {
        if (labelEl) labelEl.textContent = countdown.expiredLabel;
        textEl.textContent = '';
        clearInterval(_ccCountdownInterval);
        _ccCountdownInterval = null;
        return;
      }
      const totalSeconds = Math.floor(remainingMs / 1000);
      const h = Math.floor(totalSeconds / 3600);
      const m = Math.floor((totalSeconds % 3600) / 60);
      const s = totalSeconds % 60;
      const pad = (n) => String(n).padStart(2, '0');
      textEl.textContent = h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    }

    tick();
    _ccCountdownInterval = setInterval(tick, 1000);
  }

  /* =================== PER-COUPON COUNTDOWN TIMER TICKER =================== */
  // Drives the compact .cc-coupon-timer-text spans built by renderCouponSection's
  // couponTimerHtml() — a separate mechanism from the standalone Countdown Timer
  // bar above (CONFIG.countdown): this one is per-coupon (CouponSliderSection.jsx's
  // "Enable timer for this coupon", the open_countdown plan feature), so each card
  // gets its own deadline keyed by shop+coupon id. 'Session' behavior only, same
  // as getCountdownDeadline's session branch — no per-coupon "fixed" mode exists
  // in the admin UI for this timer.
  let _ccCouponTimerInterval = null;
  function getCouponCardTimerDeadline(couponId, hours, minutes) {
    const durationMs = ((hours || 0) * 3600 + (minutes || 0) * 60) * 1000;
    if (durationMs <= 0) return null;
    const key = 'cc_coupon_timer_deadline_' + SHOP + '_' + couponId;
    try {
      const stored = parseInt(sessionStorage.getItem(key) || '0', 10);
      if (stored && stored > Date.now()) return stored;
      const deadline = Date.now() + durationMs;
      sessionStorage.setItem(key, String(deadline));
      return deadline;
    } catch (e) {
      return Date.now() + durationMs;
    }
  }

  function startCouponTimers() {
    if (_ccCouponTimerInterval) {
      clearInterval(_ccCouponTimerInterval);
      _ccCouponTimerInterval = null;
    }
    const els = document.querySelectorAll('.cc-coupon-timer');
    if (!els.length) return;
    const entries = Array.from(els).map((el) => ({
      el,
      labelEl: el.querySelector('.cc-coupon-timer-label'),
      textEl: el.querySelector('.cc-coupon-timer-text'),
      label: bxText(el.dataset.label, 'storefront.timer.label', 'Offer expires in'),
      expiredLabel: bxText(el.dataset.expiredLabel, 'storefront.timer.expired', 'Offer expired!'),
      deadline: getCouponCardTimerDeadline(el.dataset.couponId, Number(el.dataset.hours), Number(el.dataset.mins)),
    })).filter((e) => e.textEl && e.deadline);
    if (!entries.length) return;

    function pad(n) { return String(n).padStart(2, '0'); }
    function tick() {
      let anyLive = false;
      entries.forEach((e) => {
        const remainingMs = e.deadline - Date.now();
        if (remainingMs <= 0) {
          if (e.labelEl) e.labelEl.textContent = e.expiredLabel;
          e.textEl.textContent = '';
          return;
        }
        anyLive = true;
        if (e.labelEl) e.labelEl.textContent = e.label;
        const totalSeconds = Math.floor(remainingMs / 1000);
        const h = Math.floor(totalSeconds / 3600);
        const m = Math.floor((totalSeconds % 3600) / 60);
        const s = totalSeconds % 60;
        e.textEl.textContent = h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
      });
      if (!anyLive && _ccCouponTimerInterval) {
        clearInterval(_ccCouponTimerInterval);
        _ccCouponTimerInterval = null;
      }
    }
    tick();
    _ccCouponTimerInterval = setInterval(tick, 1000);
  }

  /* =================== COUPON SECTION RENDERER =================== */

  // Grid (2 columns) only when the merchant picked it in the Cart Editor
  // (layoutPicked); `layout` used to default to 'grid' while the drawer always
  // slid, so an unpicked 'grid' keeps the sliding row. Same rule as
  // app/utils/coupon-style.shared.js drawerCouponLayout.
  function ccCouponLayout(data) {
    return data && data.layoutPicked === true && data.layout === 'grid' ? 'grid' : 'carousel';
  }

  function renderCouponSection(couponConfig, cartTotal) {
    const selectedIds = couponConfig.selectedActiveCoupons || [];
    const overrides = couponConfig.couponOverrides || {};
    const savedDetails = couponConfig.allCouponDetails || [];
    const style = couponConfig.style || 'style-2';
    const layout = couponConfig.layout === 'grid' ? 'grid' : 'carousel';
    const alignment = couponConfig.alignment || 'horizontal';

    const title = couponConfig.title || {};
    const titleText = bxText(title.text, 'storefront.coupon.title', 'Apply Coupon');
    const titleFontSize = parseInt(title.fontSize ?? 14, 10) || 14;
    const titleTextColor = title.textColor || '#1e293b';
    const titleAlign = title.alignment === 'center' || title.alignment === 'right' || title.alignment === 'left' ? title.alignment : 'left';

    // Use allCouponDetails from DB as primary source (has all visual styles saved)
    // Fall back to COUPONS API + overrides only if allCouponDetails is empty
    const couponsToShow = selectedIds
      .map((id) => {
        // 1. Check if we have saved details from DB
        const saved = savedDetails.find((d) => d.id === id);
        if (saved) {
          const textOnly = saved.textOnly === true;
          const resolvedCode = textOnly ? '' : (saved.code || saved.label || saved.description || '');
          if (!resolvedCode && !(textOnly && (saved.label || saved.description))) return null;
          const btn = saved.button || {};
          return {
            id,
            textOnly,
            code: resolvedCode,
            label: saved.label || saved.code || bxT('storefront.coupon.coupon', 'Coupon'),
            description: saved.description || '',
            discountType: saved.discountType || 'percentage',
            discountValue: parseFloat(saved.discountValue || 0),
            backgroundColor: saved.backgroundColor || '#4f46e5',
            textColor: saved.textColor || '#fff',
            iconKey: saved.iconKey || 'discount',
            ...ccCouponStyleFields(saved),
            buttonText: btn.text ?? 'Apply',
            buttonBackgroundColor: btn.backgroundColor ?? '#000000',
            buttonTextColor: btn.textColor ?? '#ffffff',
            borderRadius: saved.borderRadius || 8,
            timerEnabled: saved.timerEnabled === true,
            timerHours: saved.timerHours || 0,
            timerMinutes: saved.timerMinutes != null ? saved.timerMinutes : 15,
            timerLabel: bxText(saved.timerLabel, 'storefront.timer.label', 'Offer expires in'),
            timerExpiredLabel: bxText(saved.timerExpiredLabel, 'storefront.timer.expired', 'Offer expired!'),
            timerBgColor: saved.timerBgColor || '#fef2f2',
            timerTextColor: saved.timerTextColor || '#991b1b',
            timerAccentColor: saved.timerAccentColor || '#dc2626',
          };
        }

        // 2. Fall back to COUPONS API data + overrides
        const apiCoupon = COUPONS.find((c) => (c.internal_id || c.id) === id);
        const override = overrides[id] || {};
        if (apiCoupon) {
          return {
            id,
            code: override.code || apiCoupon.code || 'CODE',
            label: override.label || apiCoupon.title || apiCoupon.code || bxT('storefront.coupon.coupon', 'Coupon'),
            description:
              override.description ||
              apiCoupon.discount_config?.description ||
              (apiCoupon.type === 'amount_off_order' || apiCoupon.discount_config?.type === 'amount_off_order'
                ? bxT('storefront.coupon.order_discount', 'Order Discount')
                : bxT('storefront.coupon.product_discount', 'Product Discount')),
            discountType: apiCoupon.valueType === 'percentage' ? 'percentage' : 'fixed',
            discountValue: parseFloat(override.discountValue || apiCoupon.value || 0),
            backgroundColor: override.backgroundColor || apiCoupon.backgroundColor || '#6366f1',
            textColor: override.textColor || apiCoupon.textColor || '#ffffff',
            iconKey: override.iconKey || apiCoupon.iconKey || apiCoupon.icon || 'discount',
            buttonText:
              override['button.text'] ??
              override.button?.text ??
              apiCoupon.buttonText ??
              apiCoupon.discount_config?.button?.text ??
              apiCoupon.button?.text ??
              'Apply',
            buttonBackgroundColor:
              override['button.backgroundColor'] ??
              override.button?.backgroundColor ??
              apiCoupon.buttonBackgroundColor ??
              apiCoupon.button?.backgroundColor ??
              '#000000',
            buttonTextColor:
              override['button.textColor'] ??
              override.button?.textColor ??
              apiCoupon.buttonTextColor ??
              apiCoupon.button?.textColor ??
              '#ffffff',
            borderRadius: override.borderRadius || apiCoupon.borderRadius || 8,
          };
        }

        // 3. Minimal fallback using only overrides
        return {
          id,
          code: override.code || 'CODE',
          label: override.label || override.headingText || bxT('storefront.coupon.coupon', 'Coupon'),
          description: override.description || override.subtextText || bxT('storefront.drawer.discount', 'Discount'),
          discountType: 'percentage',
          discountValue: parseFloat(override.discountValue || 0),
          backgroundColor: override.backgroundColor || '#6366f1',
          textColor: override.textColor || '#ffffff',
          iconUrl: override.iconUrl || '🎟️',
          buttonText: override['button.text'] ?? override.button?.text ?? 'Apply',
          buttonBackgroundColor:
            override['button.backgroundColor'] ?? override.button?.backgroundColor ?? '#000000',
          buttonTextColor: override['button.textColor'] ?? override.button?.textColor ?? '#ffffff',
          borderRadius: override.borderRadius || 8,
        };
      })
      .filter((c) => c);

    if (couponsToShow.length === 0) return '';

    /* -- Coupon list is a horizontal carousel with nav arrows, or a     -- */
    /* -- 2-column grid (no arrows, cards fill their column) when the     -- */
    /* -- merchant picked Grid. One coupon: nothing to slide, so no       -- */
    /* -- arrows, and it fills the full width (wide card).                -- */
    const isSingleCoupon = couponsToShow.length === 1;
    const isGrid = !isSingleCoupon && layout === 'grid';
    const couponListStyle = isSingleCoupon
      ? 'display:flex;flex-direction:row;padding:0 0 4px 0;'
      : isGrid
        ? 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch;gap:8px;padding:0 0 4px 0;'
        : 'display:flex;flex-direction:row;align-items:stretch;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;-ms-overflow-style:none;scrollbar-width:none;padding:0 4px 20px 4px;';
    // Merchant's card size. Cards grow with their text (min-height, never a
    // fixed height) and long labels wrap instead of being cut off; on phones
    // a card is never wider than 85% of the screen.
    const cardW = couponConfig.cardWidth || 132;
    const cardMinH = couponConfig.cardMinHeight || 0;
    const cardSize = isGrid
      ? `width:auto;min-width:0;${cardMinH ? `min-height:${cardMinH}px;` : ''}`
      : `width:${cardW}px;max-width:85vw;${cardMinH ? `min-height:${cardMinH}px;` : ''}`;
    const wrapText = 'white-space:normal;overflow-wrap:anywhere;word-break:break-word;';
    const couponNavHtml = isSingleCoupon || isGrid ? '' : `
    <div style="display:flex;gap:6px;">
      <button class="cc-nav-btn" onclick="ccCouponNav('left')" title="${escapeHtml(bxT('storefront.coupon.previous', 'Previous coupon'))}">←</button>
      <button class="cc-nav-btn" onclick="ccCouponNav('right')" title="${escapeHtml(bxT('storefront.coupon.next', 'Next coupon'))}">→</button>
    </div>`;

    let html = `
<div class="cc-coupon-section" style="padding:16px;background:#fff;order:${couponConfig.position === 'top' ? -10 : 990};">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
    <p style="margin:0;font-size:${titleFontSize}px;font-weight:700;color:${titleTextColor};text-align:${titleAlign};flex:1;">${escapeHtml(titleText)}</p>${couponNavHtml}
  </div>
  <div id="cc-coupon-list" class="cc-hide-scrollbar${isGrid ? ' cc-coupon-list--grid' : ''}" style="${couponListStyle}">
`;

    // Compact per-card countdown strip (cards are only 132px wide, so this is
    // deliberately much smaller than the Coupon Banner widget's own timer —
    // no room for a full "Offer expires in" label at that size; the label
    // still surfaces as a hover title instead). The actual ticking numbers
    // are filled in by startCouponTimers() after this HTML is in the DOM.
    // Layout mirrors app/components/CartPreview.jsx's CouponTimerDisplay
    // exactly (same padding/margin/border-radius/font sizes, label left +
    // time right) — the previous version only showed the bare countdown
    // number (label was a hover-only title attribute), which is why it
    // looked "wrong" next to what the admin's own live preview shows.
    function couponTimerHtml(coupon) {
      if (!coupon.timerEnabled) return '';
      return `<div class="cc-coupon-timer" data-coupon-id="${escapeHtml(String(coupon.id))}" data-hours="${coupon.timerHours}" data-mins="${coupon.timerMinutes}" data-label="${escapeHtml(coupon.timerLabel)}" data-expired-label="${escapeHtml(coupon.timerExpiredLabel)}" style="margin-top:5px;background:${coupon.timerBgColor};border-radius:4px;padding:3px 6px;display:flex;justify-content:space-between;align-items:center;gap:4px;">
        <span class="cc-coupon-timer-label" style="font-size:8px;color:${coupon.timerTextColor};font-weight:500;line-height:1.3;">${escapeHtml(coupon.timerLabel)}</span>
        <span class="cc-coupon-timer-text" style="font-size:9px;color:${coupon.timerAccentColor};font-weight:700;flex-shrink:0;"></span>
      </div>`;
    }

    // One coupon on its own: a full-width card laid out in a row (icon, label
    // + description, button on the right) in the same style's colours.
    // Mirrors CartPreview.jsx's SingleCouponCard.
    function singleCouponHtml(coupon) {
      const copied = coupon.code === _lastCopiedCode;
      const isMinimal = style === 'style-1';
      const bg = coupon.backgroundColor || '#4f46e5';
      const tc = isMinimal ? '#111827' : (coupon.textColor || '#ffffff');
      const accent = isMinimal ? bg : tc;
      const borderR = coupon.borderRadius || 8;
      const btnLabel = ccCouponButtonLabel(coupon, copied, true);
      const cBg = coupon.copiedBgColor || '#10b981';
      const cTc = coupon.copiedTextColor || '#fff';
      const btnStyle = isMinimal
        ? `border:1px solid ${copied ? cBg : bg};background:${copied ? cBg : 'transparent'};color:${copied ? cTc : bg};`
        : `border:none;background:${copied ? cBg : (coupon.buttonBackgroundColor || '#000000')};color:${copied ? cTc : (coupon.buttonTextColor || '#ffffff')};`;
      const singleIcon = ccCouponIcon(coupon, 22, accent);
      const cardStyle = isMinimal
        ? `background:#fff;border:1px solid #e5e7eb;border-left:3px solid ${bg};`
        : `background:${bg};${style === 'style-2' ? `box-shadow:0 2px 8px ${bg}55;` : ''}`;
      return `
    <div data-coupon-card class="cc-coupon-card cc-coupon-card--single" style="width:100%;min-width:0;box-sizing:border-box;padding:12px 14px;${cardStyle}color:${tc};border-radius:${borderR}px;display:flex;flex-direction:column;gap:8px;">
      ${couponTimerHtml(coupon)}
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        ${singleIcon ? `<span style="color:${accent};display:flex;line-height:0;flex-shrink:0;">${singleIcon}</span>` : ''}
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:800;letter-spacing:0.5px;line-height:1.3;color:${isMinimal ? bg : tc};${wrapText}">${escapeHtml(coupon.label || coupon.code)}</div>
          ${coupon.description ? `<div style="opacity:0.85;line-height:1.35;margin-top:2px;${wrapText}${ccCouponDescCss(coupon, 11)}">${escapeHtml(coupon.description)}</div>` : ''}
        </div>
        ${coupon.textOnly ? '' : `<button onclick="ccApplyCoupon('${escapeHtml(coupon.code)}')" style="flex-shrink:0;max-width:45%;padding:7px 14px;border-radius:6px;${btnStyle}font-size:12px;font-weight:700;cursor:pointer;line-height:1.25;${wrapText}">
          ${escapeHtml(btnLabel)}
        </button>`}
      </div>
    </div>
  `;
    }

    couponsToShow.forEach((coupon) => {

      if (isSingleCoupon) {
        html += singleCouponHtml(coupon);
      } else if (style === 'style-1') {
        // minimal-card: white bg, colored left border, small svg icon, outline button
        const baseColor = coupon.backgroundColor || '#4f46e5';
        const borderR = coupon.borderRadius || 8;
        const btnLabel = ccCouponButtonLabel(coupon, coupon.code === _lastCopiedCode, false);
        const iconSvg = ccCouponIcon(coupon, 14, baseColor);
        const isCopied = coupon.code === _lastCopiedCode;
        const cBg = coupon.copiedBgColor || '#10b981';
        const cTc = coupon.copiedTextColor || '#fff';
        html += `
    <div data-coupon-card class="cc-coupon-card" style="${cardSize}flex-shrink:0;scroll-snap-align:start;padding:10px 9px;background:#fff;border:1px solid #e5e7eb;border-left:3px solid ${baseColor};border-radius:${borderR}px;display:flex;flex-direction:column;gap:5px;box-sizing:border-box;">
      ${couponTimerHtml(coupon)}
      <div style="display:flex;align-items:flex-start;gap:5px;min-width:0;">
        ${iconSvg ? `<span style="color:${baseColor};display:flex;line-height:0;flex-shrink:0;">${iconSvg}</span>` : ''}
        <span style="font-size:10px;font-weight:700;letter-spacing:0.5px;line-height:1.3;flex:1;min-width:0;${wrapText}">${escapeHtml(coupon.label || coupon.code)}</span>
      </div>
      <div style="opacity:0.85;line-height:1.3;${wrapText}${ccCouponDescCss(coupon, 9)}">${escapeHtml(coupon.description || '')}</div>
      ${coupon.textOnly ? '' : `<button onclick="ccApplyCoupon('${escapeHtml(coupon.code)}')" style="margin-top:auto;align-self:center;padding:3px 4px;border-radius:4px;border:1px solid ${isCopied ? cBg : baseColor};background:${isCopied ? cBg : 'transparent'};color:${isCopied ? cTc : baseColor};font-size:8px;font-weight:600;cursor:pointer;width:68%;text-align:center;${wrapText}">
        ${escapeHtml(btnLabel)}
      </button>`}
    </div>
  `;
      } else if (style === 'style-2') {
        // bold-vibrant: full colored bg, centered, svg icon (textColor), bold labelText, button
        const bg = coupon.backgroundColor || '#4f46e5';
        const tc = coupon.textColor || '#ffffff';
        const btnBg = coupon.code === _lastCopiedCode ? (coupon.copiedBgColor || '#10b981') : (coupon.buttonBackgroundColor || '#000000');
        const btnTc = coupon.code === _lastCopiedCode ? (coupon.copiedTextColor || '#fff') : (coupon.buttonTextColor || '#ffffff');
        const btnLabel = ccCouponButtonLabel(coupon, coupon.code === _lastCopiedCode, true);
        const borderR = coupon.borderRadius || 8;
        const iconSvg = ccCouponIcon(coupon, 20, tc);
        html += `
    <div data-coupon-card class="cc-coupon-card" style="${cardSize}flex-shrink:0;scroll-snap-align:start;padding:10px 8px;background:${bg};border-radius:${borderR}px;display:flex;flex-direction:column;align-items:center;gap:5px;text-align:center;box-shadow:0 2px 8px ${bg}55;box-sizing:border-box;">
      ${couponTimerHtml(coupon)}
      ${iconSvg ? `<span style="color:${tc};display:flex;line-height:0;">${iconSvg}</span>` : ''}
      <div style="font-size:11px;font-weight:800;color:${tc};letter-spacing:1px;line-height:1.3;width:100%;${wrapText}">${escapeHtml(coupon.label || coupon.code)}</div>
      ${coupon.description ? `<div style="color:${tc};opacity:0.85;line-height:1.3;flex:1;${wrapText}${ccCouponDescCss(coupon, 8)}">${escapeHtml(coupon.description)}</div>` : ''}
      ${coupon.textOnly ? '' : `<button onclick="ccApplyCoupon('${escapeHtml(coupon.code)}')" style="margin-top:auto;padding:3px 6px;border-radius:4px;border:none;background:${btnBg};color:${btnTc};font-size:8px;font-weight:700;cursor:pointer;width:68%;text-align:center;letter-spacing:0.5px;${wrapText}">
        ${escapeHtml(btnLabel)}
      </button>`}
    </div>
  `;
      } else {
        // classic-banner: full colored bg, svg icon (textColor) + labelText + description, button right
        const bg = coupon.backgroundColor || '#4f46e5';
        const tc = coupon.textColor || '#ffffff';
        const btnBg = coupon.code === _lastCopiedCode ? (coupon.copiedBgColor || '#10b981') : (coupon.buttonBackgroundColor || '#000000');
        const btnTc = coupon.code === _lastCopiedCode ? (coupon.copiedTextColor || '#fff') : (coupon.buttonTextColor || '#ffffff');
        const btnLabel = ccCouponButtonLabel(coupon, coupon.code === _lastCopiedCode, false);
        const borderR = coupon.borderRadius || 8;
        const iconSvg = ccCouponIcon(coupon, 14, tc);
        html += `
    <div data-coupon-card class="cc-coupon-card" style="${cardSize}flex-shrink:0;scroll-snap-align:start;padding:10px 9px;background:${bg};color:${tc};border-radius:${borderR}px;display:flex;flex-direction:column;gap:5px;box-sizing:border-box;">
      ${couponTimerHtml(coupon)}
      <div style="display:flex;align-items:flex-start;gap:5px;">
        ${iconSvg ? `<span style="color:${tc};display:flex;line-height:0;flex-shrink:0;">${iconSvg}</span>` : ''}
        <div style="flex:1;min-width:0;">
          <div style="font-size:10px;font-weight:700;letter-spacing:0.5px;line-height:1.3;${wrapText}">${escapeHtml(coupon.label || coupon.code)}</div>
          <div style="opacity:0.85;line-height:1.3;${wrapText}${ccCouponDescCss(coupon, 9)}">${escapeHtml(coupon.description || '')}</div>
        </div>
      </div>
      ${coupon.textOnly ? '' : `<button onclick="ccApplyCoupon('${escapeHtml(coupon.code)}')" style="margin-top:auto;align-self:center;padding:3px 4px;border-radius:4px;border:none;background:${btnBg};color:${btnTc};font-size:8px;font-weight:600;cursor:pointer;width:60%;text-align:center;${wrapText}">
        ${escapeHtml(btnLabel)}
      </button>`}
    </div>
  `;
      }
    });

    html += `</div></div>`;
    return html;
  }

  /* =================== UPSELL SECTION RENDERER =================== */

  /**
   * The variant dropdown on an upsell card ('' for a single-variant product).
   * Sold-out options stay listed (so shoppers see the size exists) but can't
   * be picked; the in-stock default is selected. Each option carries its
   * price / compare-at / image so a change updates the card without a fetch.
   */
  function ccUpsellVariantSelect(detail) {
    const variants = detail.variants || [];
    if (variants.length < 2) return '';
    const options = variants.map((v) => {
      const price = v.price ? formatMoney(parseFloat(v.price)) : '';
      const compare = v.compareAtPrice && parseFloat(v.compareAtPrice) > parseFloat(v.price || 0) ? formatMoney(parseFloat(v.compareAtPrice)) : '';
      const label = v.title + (v.available ? '' : ' (' + bxT('storefront.drawer.sold_out', 'Sold out') + ')');
      return `<option value="${escapeHtml(String(ccExtractNumericId(v.id) || v.id))}"${v.available ? '' : ' disabled'}${String(v.id) === String(detail.variantId) ? ' selected' : ''}`
        + ` data-price="${escapeHtml(price)}" data-compare="${escapeHtml(compare)}" data-image="${escapeHtml(v.image || '')}">${escapeHtml(label)}</option>`;
    }).join('');
    return `<select class="cc-upsell-variant" aria-label="${escapeHtml(bxT('storefront.upsell.choose_option', 'Choose an option for {title}', { title: detail.title || bxT('storefront.upsell.this_product', 'this product') }))}">${options}</select>`;
  }

  // Upsells never hold the drawer back. A new product in the cart can need
  // further catalogue pages and Shopify recommendations (seconds on a big
  // store), which made every add after the first one slow. The section is
  // kept per set of cart products; when it isn't ready within a moment the
  // drawer opens with the last one drawn and redraws once it is.
  const _ccUpsellSections = {};
  let _ccLastUpsellHtml = '';
  // The drawer is showing the last picks (for an older cart) while this
  // cart's are still loading.
  let _ccUpsellStale = false;

  // The last picks, drawn for an older cart, minus the products now in this
  // cart (unless the merchant shows those): the product just added from its
  // product page stayed on offer in the drawer (pabra).
  function ccUpsellWithoutCartProducts(html, cart, upsellConfig) {
    if (!html || upsellConfig.showIfInCart) return html;
    const inCart = new Set((cart.items || []).map((it) => String(it.product_id)));
    const box = document.createElement('div');
    box.innerHTML = html;
    let left = 0;
    box.querySelectorAll('.cc-upsell-card').forEach((card) => {
      if (inCart.has(card.getAttribute('data-cc-product'))) card.remove();
      else left++;
    });
    return left ? box.innerHTML : '';
  }

  function ccUpsellHtmlFor(cart, upsellConfig, seq) {
    const key = upsellConfig.position + '|' + Array.from(new Set((cart.items || []).map((it) => String(it.product_id)))).sort().join(',');
    let entry = _ccUpsellSections[key];
    if (!entry || Date.now() - entry.ts > CC_STORE_CATALOG_CACHE_TTL_MS) {
      entry = { ts: Date.now(), html: null };
      entry.job = renderUpsellSectionAsync(cart, upsellConfig)
        .catch(() => '')
        .then((html) => { entry.html = html || ''; return entry.html; });
      _ccUpsellSections[key] = entry;
    }
    if (entry.html !== null) {
      _ccUpsellStale = false;
      return Promise.resolve(_ccLastUpsellHtml = entry.html);
    }
    // Opening: the drawer comes first and the picks follow. Already open (an
    // upsell ADD, a quantity change): wait a little longer for them, so the
    // drawer is redrawn once, not once with the old picks and again with the
    // new ones.
    const openNow = document.getElementById('cc-overlay');
    const wait = openNow && openNow.classList.contains('active') ? 600 : 150;
    return Promise.race([entry.job, new Promise((r) => setTimeout(() => r(null), wait))]).then((html) => {
      if (html !== null) {
        _ccUpsellStale = false;
        return (_ccLastUpsellHtml = html);
      }
      entry.job.then(() => {
        const overlay = document.getElementById('cc-overlay');
        if (!overlay || !overlay.classList.contains('active')) return;
        if (seq === _ccRenderSeq) renderDrawer({ cart: cart });
        // A later draw (an add opens the drawer more than once) also showed
        // the old picks and is now outdated itself: draw the cart as it is.
        // Only this check was there, so the old picks stayed for good.
        else if (_ccUpsellStale) renderDrawer();
      });
      _ccUpsellStale = true;
      return ccUpsellWithoutCartProducts(_ccLastUpsellHtml, cart, upsellConfig);
    });
  }

  // Loads the catalogue pages the upsell picks and reward products need
  // while the shopper is still browsing, so the drawer has them on the add.
  function ccWarmCatalog() {
    const ids = [];
    ((CONFIG && CONFIG.upsell && CONFIG.upsell.manualRules) || []).forEach((rule) => {
      if (rule.enabled !== false) (rule.upsellProductIds || []).forEach((id) => ids.push(String(id).replace('gid://shopify/Product/', '')));
    });
    // Rewards are looked up by id (one Storefront API call), never by paging
    // the catalogue: on extrokids that loaded 8 pages (2000 products) per visit.
    const rewardIds = [];
    ((CONFIG && CONFIG.progress && CONFIG.progress.enabled && CONFIG.progress.tiers) || []).forEach((tier) => {
      (tier.products || []).forEach((pid) => { const n = ccExtractNumericId(pid); if (n) rewardIds.push(n); });
    });
    const upsellOn = CONFIG && CONFIG.upsell && CONFIG.upsell.enabled && CONFIG.upsell.upsellMode !== 'shopify';
    if (!ids.length && !rewardIds.length && !(upsellOn && CONFIG.upsell.useAI)) return;
    const run = () => {
      if (rewardIds.length) ccRewardProductDetails(rewardIds).catch(() => {});
      if (ids.length || (upsellOn && CONFIG.upsell.useAI)) ccEnsureCatalogProducts(ids).catch(() => {});
    };
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 1200);
  }

  /**
   * The upsell carousel's arrows, mouse drag, keyboard and phone auto-slide,
   * set up on every drawer draw. They were set up once, 100 ms after a list
   * was first built: the drawer reuses a built list (kept per cart), so the
   * next draws had no arrows until an add built a new one, and a list built
   * while the drawer was closed measured no width and hid them (pabra).
   */
  function ccInitUpsellList(upsellConfig) {
    const list = document.getElementById('cc-upsell-list');
    if (!list || list._ccReady || list.getAttribute('data-cc-carousel') !== '1') return;
    list._ccReady = true;

    // Keyboard navigation — the list itself is the focusable, scrollable region.
    list.setAttribute('tabindex', '0');
    list.setAttribute('role', 'region');
    list.setAttribute('aria-label', bxT('storefront.upsell.list_label', '{title}, scroll for more', { title: ccUpsellTitle(upsellConfig.upsellTitle.text) }));
    list.addEventListener('keydown', (e) => {
      if (e.target && e.target.closest && e.target.closest('select')) return; // the variant dropdown uses arrow keys
      if (e.key === 'ArrowRight') { e.preventDefault(); ccScrollContainer('cc-upsell-list', 'right'); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); ccScrollContainer('cc-upsell-list', 'left'); }
    });

    // Mouse drag-to-scroll (touch swipe already works natively via overflow-x).
    // Capture the pointer only once real drag movement is detected, not
    // on every pointerdown — calling setPointerCapture immediately (the
    // previous behavior) retargets the eventual click event to `list`
    // instead of whatever was actually pressed, which silently ate every
    // "Add" button click made with a mouse (desktop) while leaving touch
    // untouched (it bails out above), matching "works on mobile, not
    // desktop". A small movement threshold before engaging drag mode is
    // the standard fix used by carousel/slider libraries for exactly
    // this click-vs-drag conflict.
    const DRAG_THRESHOLD_PX = 5;
    let isDown = false;
    let hasDragged = false;
    let startX = 0;
    let startScroll = 0;
    let dragPointerId = null;
    list.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      if (e.target && e.target.closest && e.target.closest('select')) return; // opening the variant dropdown
      isDown = true;
      hasDragged = false;
      startX = e.clientX;
      startScroll = list.scrollLeft;
      dragPointerId = e.pointerId;
    });
    list.addEventListener('pointermove', (e) => {
      if (!isDown) return;
      const delta = e.clientX - startX;
      if (!hasDragged) {
        if (Math.abs(delta) < DRAG_THRESHOLD_PX) return;
        hasDragged = true;
        list.setPointerCapture(dragPointerId);
        list.classList.add('cc-dragging');
      }
      list.scrollLeft = startScroll - delta;
    });
    const endDrag = () => {
      isDown = false;
      if (hasDragged && dragPointerId != null) {
        // Intentionally ignored: the pointer may already be released
        // (e.g. pointercancel fired first), which throws harmlessly.
        try { list.releasePointerCapture(dragPointerId); } catch (e) { /* noop */ }
      }
      hasDragged = false;
      list.classList.remove('cc-dragging');
    };
    list.addEventListener('pointerup', endDrag);
    list.addEventListener('pointercancel', endDrag);

    const leftBtn = document.getElementById('upsell-nav-left');
    const rightBtn = document.getElementById('upsell-nav-right');
    if (leftBtn && rightBtn) {

      const updateArrows = () => {
        const maxLeft = list.scrollWidth - list.clientWidth;
        if (maxLeft <= 5) {
          leftBtn.style.display = 'none';
          rightBtn.style.display = 'none';
          return;
        }
        leftBtn.style.display = list.scrollLeft > 5 ? 'flex' : 'none';
        rightBtn.style.display = list.scrollLeft < maxLeft - 5 ? 'flex' : 'none';
      };

      list.addEventListener('scroll', updateArrows);
      // Any size change (the drawer drawn while still closed, then opened; the
      // window resized; pictures loading) shows or hides them again.
      if (window.ResizeObserver) new ResizeObserver(updateArrows).observe(list);
      else window.addEventListener('resize', updateArrows);
      updateArrows();
    }

    // Slider on phones: no arrows (CSS), so it moves on its own, one
    // product every CC_UPSELL_AUTO_MS, back to the first after the last.
    // A touch pauses it for a while; reduced motion = never. Stops once
    // this list is gone (every redraw builds a new one).
    if (list.getAttribute('data-cc-slider') === '1' && list.querySelectorAll('.cc-upsell-card').length >= 2) ccAutoSlideUpsell(list);
  }

  async function renderUpsellSectionAsync(cart, upsellConfig) {
    const cartProductIds = cart.items.map(item => String(item.product_id));
    let upsellProducts = [];
    let matchedUpsellDetails = [];
    let storeDetailsById = null;
    // manual = the merchant's rules, every pick; ai = the generated rules up to
    // the limit, filled with Shopify's recommendations (AI pairings cover 300
    // products; extrokids has 4000+); shopify = only Shopify's recommendations.
    const mode = upsellConfig.useAI ? (upsellConfig.upsellMode === 'shopify' ? 'shopify' : 'ai') : 'manual';
    // What Shopify recommends for: the shopper's own items, newest first (never
    // a free gift), else on an empty cart the product page's own product.
    const giftIds = cart.items.filter((it) => it.properties && it.properties._brixReward === 'true').map((it) => String(it.product_id));
    let seedIds = [...new Set(cart.items.filter((it) => !(it.properties && it.properties._brixReward === 'true')).map((it) => String(it.product_id)))];
    if (!seedIds.length) {
      const pageProduct = window.ShopifyAnalytics && window.ShopifyAnalytics.meta && window.ShopifyAnalytics.meta.product;
      if (pageProduct && pageProduct.id) seedIds = [String(pageProduct.id)];
    }

    if (mode !== 'shopify' && upsellProducts.length === 0 && upsellConfig.manualRules) {
      for (const rule of upsellConfig.manualRules) {
        if (rule.enabled === false) continue;
        const triggerIds = (rule.triggerProductIds || []).map(id => String(id).replace('gid://shopify/Product/', ''));
        // When specific trigger products are set, they MUST be in the cart.
        // triggerType='all' only acts as a global rule when NO trigger products are configured.
        const hasSpecificTriggers = triggerIds.length > 0;
        // On an empty cart with "show on empty" enabled, there's no trigger product to
        // match against — so show the rule's configured products regardless of trigger.
        const cartIsEmpty = cartProductIds.length === 0;
        const triggerMatches = (cartIsEmpty && upsellConfig.showOnEmptyCart)
          ? true
          : hasSpecificTriggers
            ? triggerIds.some(id => cartProductIds.includes(id))
            : rule.triggerType === 'all';
        if (triggerMatches) {
          (rule.upsellProductIds || []).forEach((id, idx) => {
            const pId = String(id).replace('gid://shopify/Product/', '');
            if (!upsellProducts.includes(pId)) {
              upsellProducts.push(pId);
              if (rule.upsellProductDetails?.[idx]) matchedUpsellDetails.push(rule.upsellProductDetails[idx]);
            }
          });
        }
      }
    }

    // Every picked product's live detail (title, price, variants, stock),
    // loading further catalogue pages for products past the first 250.
    // (Not in Shopify mode: no rule picks, and its cards come with their details.)
    const storeCatalog = mode === 'shopify' ? null : await ccEnsureCatalogProducts(upsellProducts);
    if (storeCatalog && storeCatalog.detailsById) {
      storeDetailsById = storeCatalog.detailsById;
    }

    // Apply storefront conditions (match cart_drawer.js behavior)
    if (!upsellConfig.showIfInCart) {
      upsellProducts = upsellProducts.filter((id) => !cartProductIds.includes(String(id)));
    }
    // Manual rules show every product the merchant selected; AI and Shopify
    // modes show the global limit (Shopify's recommendations fill what rules
    // don't). That's how many cards the shopper should see.
    let wanted = upsellProducts.length;
    if (mode !== 'manual') {
      const parsedLimit = Number.parseInt(String(upsellConfig.limit), 10);
      wanted = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 3;
    }
    if (wanted === 0) return '';

    // Drop products that can't be resolved (no live detail, no saved title:
    // would be an empty placeholder card) and products whose every variant
    // is sold out. Only a product the live catalogue positively marks sold
    // out counts as sold out; /products.json never lists unpublished ones.
    const savedDetailOf = (productId) => (matchedUpsellDetails || []).find(
      (d) => String(d.id).replace('gid://shopify/Product/', '') === productId || String(d.id).includes(productId)
    );
    const soldOut = [];
    upsellProducts = upsellProducts.filter((productId) => {
      const live = storeDetailsById && storeDetailsById[String(productId)];
      if (live) {
        if (live.available === false) { soldOut.push(String(productId)); return false; }
        return true;
      }
      const detail = savedDetailOf(productId);
      return detail && detail.title && detail.title.trim() !== '' && detail.title !== 'Product';
    }).slice(0, wanted);

    // Fill the spots of sold-out picks with Shopify's related products: first
    // those related to the sold-out product itself, then to the cart's items.
    const replacementDetails = {};
    if (upsellConfig.soldOutBehavior !== 'hide' && soldOut.length && upsellProducts.length < wanted) {
      const seeds = soldOut.concat(cartProductIds.filter((id) => !soldOut.includes(id))).slice(0, 5);
      for (const seed of seeds) {
        if (upsellProducts.length >= wanted) break;
        const related = await ccRelatedProducts(seed);
        for (const detail of related) {
          if (upsellProducts.length >= wanted) break;
          if (upsellProducts.includes(detail.id) || soldOut.includes(detail.id)) continue;
          if (cartProductIds.includes(detail.id)) continue;
          upsellProducts.push(detail.id);
          replacementDetails[detail.id] = detail;
        }
      }
    }

    // AI / Shopify modes: Shopify's recommendations for the cart fill the rest.
    if (mode !== 'manual' && upsellProducts.length < wanted && seedIds.length) {
      const exclude = upsellProducts.concat(soldOut, giftIds, upsellConfig.showIfInCart ? [] : cartProductIds);
      const recommended = await ccShopifyRecommendations(seedIds, exclude, wanted - upsellProducts.length);
      recommended.forEach((detail) => {
        upsellProducts.push(detail.id);
        replacementDetails[detail.id] = detail;
      });
    }

    if (upsellProducts.length === 0) return '';

    // The admin builder's live preview colors the upsell "Add" button using
    // the checkout button's style (CartPreview.jsx's UpsellPreview), not a
    // separate hardcoded color — match that here instead of the plain black
    // .cc-add-btn default.
    // The merchant can give the button its own colours instead.
    const addBtnCbStyle = CONFIG.checkoutButtonStyle || {};
    const ownAddBtn = upsellConfig.useCheckoutButtonColors === false;
    const addBtnBg = ownAddBtn ? (upsellConfig.buttonColor || '#111827') : (addBtnCbStyle.backgroundColor || '#111827');
    const addBtnFg = ownAddBtn ? (upsellConfig.buttonTextColor || '#ffffff') : (addBtnCbStyle.textColor || '#ffffff');
    const upTitleColor = upsellConfig.productTitleColor || '#1e293b';
    const upPriceColor = upsellConfig.priceColor || '#10b981';

    const dir = upsellConfig.direction || 'vertical';
    const layout = upsellConfig.layout || 'carousel';
    const titleStyle = `
      font-size:16px;
      font-weight:${upsellConfig.upsellTitle.bold ? 900 : 600};
      font-style:${upsellConfig.upsellTitle.italic ? 'italic' : 'normal'};
      text-decoration:${upsellConfig.upsellTitle.underline ? 'underline' : 'none'};
      color:${upsellConfig.upsellTitle.color};
    `;

    const isHorizontal = dir === 'horizontal';
    const isVertical = dir === 'vertical';
    const isCarousel = layout === 'carousel';
    const isGrid = layout === 'grid';
    const isListSlider = isCarousel && upsellConfig.listSlider === true;
    const showUpsellNav = upsellProducts.length >= 2 && isCarousel;

    const navPrevSymbol = '←';
    const navNextSymbol = '→';
    const navPrevTitle = escapeHtml(bxT('storefront.upsell.scroll_left', 'Scroll left'));
    const navNextTitle = escapeHtml(bxT('storefront.upsell.scroll_right', 'Scroll right'));

    // --- Container Styles based on Layout AND Direction ---
    let listStyle = `display: ${isGrid ? 'grid' : 'flex'}; gap: ${isCarousel && isVertical ? '14px' : '12px'}; scroll-behavior: smooth;`;

    if (isGrid) {
      // GRID: Uses CSS Grid for strict 1 or 2 column distribution
      listStyle += `grid-template-columns: ${isHorizontal ? 'repeat(2, 1fr)' : 'repeat(1, 1fr)'};`;
      if (isVertical) {
        listStyle += `justify-items: start;`;
      }
    } else {
      // CAROUSEL: always scrolls horizontally as a row of fixed-size cards —
      // a vertically-stacked full-width list doesn't read as a carousel.
      // "direction" now only changes card width/density (see card markup
      // below), not the scroll axis.
      listStyle += `flex-direction: row; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x ${isListSlider ? 'mandatory' : 'proximity'}; cursor: grab;`;
    }

    // Sticky: pinned to the top / bottom of the scrolling list, like the
    // progress bar (the offset past the list's padding is set after the draw).
    const upsellAtTop = upsellConfig.position === 'top';
    // Sticky at the bottom also sits right on the footer when the cart is
    // short (margin-top:auto takes the free space above it; the list's bottom
    // padding is covered after the draw), not after the items with a gap.
    const stickyCss = upsellConfig.sticky
      ? `position:sticky;${upsellAtTop ? 'top' : 'bottom'}:0;z-index:5;box-shadow:0 ${upsellAtTop ? '6px' : '-6px'} 8px -8px rgba(15,23,42,.25);${upsellAtTop ? '' : 'margin-top:auto;'}`
      : '';
    // The ‹ › arrows sit on the left and right edges of the card row (not in
    // the title's corner), shown only on the side that still has cards to scroll to.
    const navBtnCss = 'position:absolute;top:50%;transform:translateY(-50%);z-index:2;display:none;';
    let html = `
<div class="cc-upsell-section${upsellConfig.sticky ? ' cc-upsell-section--sticky' : ''}" data-cc-section="upsell" style="padding:16px 20px;background:#f8fafc;border-bottom:1px solid #e5e7eb;${upsellAtTop ? 'border-top:1px solid #e5e7eb;margin-top:8px;' : ''
      }flex-shrink:0;${stickyCss}">
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
    <p style="margin:0;flex:1;min-width:0;text-align:${upsellConfig.upsellTitle.align || 'left'};${titleStyle}">${escapeHtml(ccUpsellTitle(upsellConfig.upsellTitle.text))}</p>
  </div>
  <div class="cc-upsell-track${isListSlider ? ' cc-upsell-track--slider' : ''}" style="position:relative;${isListSlider && showUpsellNav ? 'padding:0 28px;' : ''}">
  ${showUpsellNav
        ? `<button type="button" id="upsell-nav-left" class="cc-nav-btn" onclick="ccScrollContainer('cc-upsell-list','left')" title="${navPrevTitle}" aria-label="${navPrevTitle}" style="${navBtnCss}left:${isListSlider ? '-6px' : '-12px'};">${navPrevSymbol}</button>
  <button type="button" id="upsell-nav-right" class="cc-nav-btn" onclick="ccScrollContainer('cc-upsell-list','right')" title="${navNextTitle}" aria-label="${navNextTitle}" style="${navBtnCss}right:${isListSlider ? '-6px' : '-12px'};">${navNextSymbol}</button>`
        : ''
      }
  <div class="cc-hide-scrollbar" style="${listStyle}" id="cc-upsell-list"${isCarousel ? ' data-cc-carousel="1"' : ''}${isListSlider ? ' data-cc-slider="1"' : ''}>
`;

    upsellProducts.forEach((productId) => {
      // Looser ID match: numeric tail or GID-contains check
      let detail =
        (matchedUpsellDetails || []).find(
          (d) => String(d.id).replace('gid://shopify/Product/', '') === productId ||
                 String(d.id).includes(productId)
        ) || null;

      // Live detail from the store catalog (/products.json) or Shopify's
      // related products: its variant, price, image and stock always win over
      // anything saved earlier (a saved first variant may be sold out now).
      const storeDetail = replacementDetails[productId] || (storeDetailsById && storeDetailsById[String(productId)]);
      if (storeDetail) {
        const savedImage = detail?.image;
        const useSavedImage = savedImage && savedImage !== '📦' && !storeDetail.image;
        detail = {
          ...(detail || {}),
          ...storeDetail,
          image: useSavedImage ? savedImage : storeDetail.image,
          title: (detail?.title && detail.title !== 'Product') ? detail.title : storeDetail.title,
        };
      }

      detail = detail || {};

      // Skip products that cannot be resolved from the current store catalog
      // and have no valid saved title/price — prevents showing placeholder cards
      const resolvedFromStore = !!storeDetail;
      const hasSavedTitle = detail.title && detail.title.trim() !== '' && detail.title !== 'Product';
      if (!resolvedFromStore && !hasSavedTitle) return;

      const title = detail.title || 'Product';
      const priceText = detail.price ? formatMoney(parseFloat(detail.price)) : '';
      const compareAtText =
        detail.compareAtPrice && parseFloat(detail.compareAtPrice) > parseFloat(detail.price || 0)
          ? formatMoney(parseFloat(detail.compareAtPrice))
          : '';
      const imageHtml =
        detail.image && detail.image !== '📦' && detail.image !== null
          ? `<img class="cc-upsell-img" src="${escapeHtml(detail.image)}" alt="${escapeHtml(title)}" style="width:100%;height:100%;object-fit:contain;" loading="lazy">`
          : `<span style="font-size:20px;color:#94a3b8;" aria-hidden="true">📦</span>`;

      const hasVariantId = detail.variantId !== undefined && detail.variantId !== null && String(detail.variantId).trim() !== '';
      const addToCartId = hasVariantId ? detail.variantId : productId;
      const safeAddToCartId = ccExtractNumericId(addToCartId) || addToCartId;
      const addIsProductId = hasVariantId ? 'false' : 'true';
      const safeHandle = (detail.handle || '').replace(/[^a-z0-9-]/g, '');
      const variantSelect = ccUpsellVariantSelect(detail);

      if (isListSlider) {
        // LIST SLIDER ROW: one full-width row per slide (picture left, name,
        // price and size in the middle, Add on the right); the ← → arrows sit
        // outside it in the track's side padding. Mirrored by CartPreview.jsx.
        html += `
          <div data-cc-product="${escapeHtml(String(productId))}" class="cc-upsell-card cc-upsell-card--row" style="flex:0 0 100%;width:100%;min-width:0;scroll-snap-align:start;display:flex;align-items:center;gap:12px;padding:10px 12px;background:#fff;border:1px solid #e1e3e5;border-radius:12px;box-sizing:border-box;">
            <div style="width:64px;height:64px;flex-shrink:0;border-radius:8px;background:#f1f2f3;overflow:hidden;display:flex;align-items:center;justify-content:center;">
              ${imageHtml}
            </div>
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;">
              <p style="margin:0;font-size:13px;font-weight:600;color:${upTitleColor};line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(title)}</p>
              <div style="display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;">
                <span class="cc-upsell-price" style="font-size:13px;font-weight:800;color:${upPriceColor};">${priceText}</span>
                <span class="cc-upsell-compare" style="font-size:11px;color:#94a3b8;text-decoration:line-through;"${compareAtText ? '' : ' hidden'}>${compareAtText}</span>
              </div>
              ${variantSelect}
            </div>
            <button type="button" class="cc-add-btn" data-cc-id="${safeAddToCartId}" data-cc-handle="${safeHandle}" data-cc-isproduct="${addIsProductId}" style="flex-shrink:0;padding:8px 14px;font-size:12px;font-weight:700;border:none;border-radius:8px;cursor:pointer;white-space:nowrap;background:${addBtnBg};color:${addBtnFg};">${escapeHtml(upsellConfig.buttonText || 'Add')}</button>
          </div>
        `;
      } else if (isGrid) {
        // GRID CARD: Always Square Design (Image on Top, Content Below)
        const gridCardStyle = '';
        html += `
          <div data-cc-product="${escapeHtml(String(productId))}" class="cc-upsell-card cc-layout-grid" style="${gridCardStyle}">
            <div class="cc-upsell-image-wrapper">
              ${imageHtml}
            </div>
            <div class="cc-upsell-content">
              <p class="cc-upsell-title cc-upsell-title--grid" style="margin:0 0 6px 0;font-size:11px;font-weight:700;color:${upTitleColor};
                line-height:1.2;width:100%;text-align:left;">${escapeHtml(title)}</p>
              ${variantSelect}
              <div style="display:flex;align-items:center;justify-content:flex-start;gap:8px;width:100%;margin-top:auto;">
                <span class="cc-upsell-price" style="font-size:12px;font-weight:800;color:${upPriceColor};">${priceText}</span>
                <button type="button" class="cc-add-btn" data-cc-id="${safeAddToCartId}" data-cc-handle="${safeHandle}" data-cc-isproduct="${addIsProductId}" style="padding:4px 10px;font-size:10px;background:${addBtnBg};color:${addBtnFg};">${escapeHtml(upsellConfig.buttonText || 'Add')}</button>
              </div>
            </div>
          </div>
        `;
      } else if (isVertical) {
        // PREMIUM VERTICAL CARD: fixed-size portrait product card (image,
        // centered title/price, spacer, pill button pinned to the bottom)
        // in a horizontally-scrolling, snap-aligned carousel row.
        html += `
          <div data-cc-product="${escapeHtml(String(productId))}" class="cc-upsell-card cc-upsell-card--v">
            <div class="cc-upsell-v-image">
              ${imageHtml}
            </div>
            <p class="cc-upsell-v-title" style="color:${upTitleColor};">${escapeHtml(title)}</p>
            <div class="cc-upsell-v-price">
              <span class="cc-upsell-v-price-now cc-upsell-price" style="color:${upPriceColor};">${priceText}</span>
              <span class="cc-upsell-v-price-compare cc-upsell-compare"${compareAtText ? '' : ' hidden'}>${compareAtText}</span>
            </div>
            ${variantSelect}
            <div class="cc-upsell-v-spacer"></div>
            <button type="button" class="cc-add-btn cc-add-btn--v" data-cc-id="${safeAddToCartId}" data-cc-handle="${safeHandle}" data-cc-isproduct="${addIsProductId}" style="background:${addBtnBg};color:${addBtnFg};">${escapeHtml(upsellConfig.buttonText || 'Add to cart')}</button>
          </div>
        `;
      } else {
        // COMPACT HORIZONTAL-DIRECTION CARD: narrow card (image top, content
        // below) in a horizontal scroll — matches the editor preview so more
        // products are visible at once.
        html += `
          <div data-cc-product="${escapeHtml(String(productId))}" class="cc-upsell-card" style="min-width:150px;max-width:150px;flex-shrink:0;scroll-snap-align:start;display:flex;flex-direction:column;border:1px solid #e1e3e5;border-radius:8px;overflow:hidden;background:#fff;">
            <div style="width:90px;height:90px;margin:12px auto 0;background:#f1f2f3;border-radius:8px;flex-shrink:0;display:flex;align-items:center;justify-content:center;overflow:hidden;">
              ${imageHtml}
            </div>
            <div style="padding:8px;display:flex;flex-direction:column;gap:4px;flex:1;">
              <p style="margin:0;font-size:11px;font-weight:600;color:${upTitleColor};line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(title)}</p>
              <span class="cc-upsell-price" style="font-size:12px;font-weight:800;color:${upPriceColor};">${priceText}</span>
              ${variantSelect}
              <button type="button" class="cc-add-btn" data-cc-id="${safeAddToCartId}" data-cc-handle="${safeHandle}" data-cc-isproduct="${addIsProductId}" style="margin-top:auto;width:100%;padding:5px;font-size:10px;background:${addBtnBg};color:${addBtnFg};">${escapeHtml(upsellConfig.buttonText || 'Add')}</button>
            </div>
          </div>
        `;
      }
    });

    html += `</div></div></div>`;


    return html;
  }

  /* =================== UTILITY =================== */

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /* =================== GLOBAL FUNCTIONS (called from onclick) =================== */

  window.ccUpdateQty = function (key, qty) {
    updateQuantity(key, Math.max(0, qty));
  };

  // giftProductId: a reward line the shopper takes out stays out (ccDeclineGift).
  // A pack card's remove: every line of that pack goes in one cart update (removing one
  // product alone would leave the rest at full price).
  window.ccRemovePack = async function (keyList) {
    if (_ccUpdating) return;
    var keys = String(keyList || '').split(',').filter(Boolean);
    if (!keys.length) return;
    _ccUpdating = true;
    try {
      var card = document.querySelector('[data-pack-keys="' + keys.join(',') + '"]');
      if (card) card.style.opacity = '0.5';
      var updates = {};
      keys.forEach(function (key) { updates[key] = 0; });
      await originalFetch('/cart/update.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: updates }) });
      await renderDrawer();
    } catch (e) {
    } finally {
      _ccUpdating = false;
    }
  };

  window.ccRemoveItem = function (key, giftProductId) {
    if (giftProductId) ccDeclineGift(giftProductId);
    removeItem(key);
  };

  // Upsell variant dropdown: the card's price, image and Add button follow the
  // chosen option (all carried on the <option>, no fetch).
  function ccApplyUpsellVariant(select) {
    var card = select.closest('.cc-upsell-card');
    var opt = select.options[select.selectedIndex];
    if (!card || !opt) return;
    var btn = card.querySelector('.cc-add-btn');
    if (btn) { btn.setAttribute('data-cc-id', opt.value); btn.setAttribute('data-cc-isproduct', 'false'); }
    var price = card.querySelector('.cc-upsell-price');
    if (price && opt.getAttribute('data-price')) price.textContent = opt.getAttribute('data-price');
    var compare = card.querySelector('.cc-upsell-compare');
    if (compare) {
      var c = opt.getAttribute('data-compare') || '';
      compare.textContent = c;
      if (c) compare.removeAttribute('hidden'); else compare.setAttribute('hidden', '');
    }
    var img = card.querySelector('.cc-upsell-img');
    if (img && opt.getAttribute('data-image')) img.setAttribute('src', opt.getAttribute('data-image'));
  }
  document.addEventListener('change', function (e) {
    var select = e.target && e.target.closest && e.target.closest('.cc-upsell-variant');
    if (select) ccApplyUpsellVariant(select);
  });

  // Shopify refused the add (that option sold out since the page loaded):
  // mark it sold out and move to the next in-stock option, or show the whole
  // card as sold out. Returns true when another option is available.
  function ccMarkUpsellSoldOut(btn) {
    var card = btn.closest('.cc-upsell-card');
    var select = card && card.querySelector('.cc-upsell-variant');
    if (select) {
      var current = select.options[select.selectedIndex];
      if (current && !current.disabled) {
        current.disabled = true;
        var soldOut = ' (' + bxT('storefront.drawer.sold_out', 'Sold out') + ')';
        if (current.textContent.indexOf(soldOut) === -1) current.textContent += soldOut;
      }
      for (var i = 0; i < select.options.length; i++) {
        if (!select.options[i].disabled) {
          select.selectedIndex = i;
          ccApplyUpsellVariant(select);
          return true;
        }
      }
      select.disabled = true;
    }
    return false;
  }

  // The Add button a press started on. A phone's tap is hit-tested where the
  // finger lifts: if the list slid under it meanwhile (an auto-slide already
  // moving, a swipe) or the drawer was redrawn, the click lands on another
  // card's Add and added that product instead ("adds another product", pabra).
  var _ccPressBtn = null;
  var _ccPressAt = 0;
  document.addEventListener('pointerdown', function (e) {
    _ccPressBtn = e.target && e.target.closest ? e.target.closest('.cc-add-btn') : null;
    _ccPressAt = Date.now();
  }, true);

  // Delegated click listener for upsell "Add to Cart" buttons
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.cc-add-btn');
    if (!btn) return;
    // A press that started anywhere but on this very button (another card,
    // or the same spot before a redraw) adds nothing; the shopper taps again.
    // Keyboard presses have no pointerdown, so they always count.
    if (Date.now() - _ccPressAt < 2000 && _ccPressBtn !== btn) return;

    var id = btn.getAttribute('data-cc-id') || '';
    var handle = btn.getAttribute('data-cc-handle') || '';
    var isProductId = btn.getAttribute('data-cc-isproduct') === 'true';
    var origText = btn.textContent;
    var origBg = btn.style.background;

    btn.disabled = true;
    btn.textContent = bxT('storefront.upsell.adding', 'Adding...');

    function onDone(success, soldOut) {
      if (!success && soldOut) {
        var another = ccMarkUpsellSoldOut(btn);
        btn.textContent = bxT('storefront.drawer.sold_out', 'Sold out');
        setTimeout(function () {
          if (another) { btn.textContent = origText; btn.disabled = false; }
        }, 1500);
        return;
      }
      if (success) {
        btn.textContent = bxT('storefront.upsell.added', 'Added!');
        btn.style.background = '#10b981';
        setTimeout(function () {
          btn.textContent = origText;
          btn.style.background = origBg;
          btn.disabled = false;
        }, 1500);
      } else {
        btn.textContent = origText;
        btn.style.background = origBg;
        btn.disabled = false;
      }
    }

    function addViaVariantId(variantId) {
      var numId = Number(variantId);
      console.log('[CartDrawer] add to cart — raw id:', variantId, '→ numId:', numId, '| isProductId:', isProductId, '| handle:', handle);
      if (!numId || isNaN(numId)) {
        console.error('[CartDrawer] invalid id, aborting');
        onDone(false);
        return;
      }
      fetch('/cart/add.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: numId, quantity: 1 }] }),
      }).then(function (r) {
        if (r.ok) {
          // The fetch intercept (or ccWatchAddAnswers) redraws the drawer
          // once on this answer. Two more redraws at 300 / 800 ms rebuilt it
          // 4 times in half a second (pictures reloading, the list jumping:
          // "the cart opens 2 times" on extrokids).
          onDone(true);
        } else {
          // 422 = Shopify won't add it (sold out / no stock left for that variant).
          r.text().then(function (t) { console.error('[CartDrawer] 422 body:', t); }).catch(function () {});
          onDone(false, r.status === 422);
        }
      }).catch(function (err) {
        console.error('[CartDrawer] fetch error:', err);
        onDone(false);
      });
    }

    // If data-cc-id is already a variant ID (not a product ID), use it directly —
    // avoids fetching the wrong variant (e.g. variants[0] may be out of stock)
    if (!isProductId && id) {
      addViaVariantId(id);
    } else if (handle) {
      // Only look up the product when we have a product ID and a handle
      fetch('/products/' + handle + '.js')
        .then(function (r) {
          if (!r.ok) throw new Error(r.status);
          return r.json();
        })
        .then(function (p) {
          var variants = p && p.variants;
          // Find first available variant, fallback to first variant
          var v = (variants || []).find(function (v) { return v.available; }) || (variants && variants[0]);
          var varId = v && v.id;
          if (varId) { addViaVariantId(varId); } else { onDone(false); }
        })
        .catch(function () { onDone(false); });
    } else {
      addViaVariantId(id);
    }
  });

  window.ccSendClickEvent = function (eventType) {
    sendClickEvent(eventType);
  };

  window.ccApplyCoupon = function (code) {
    applyCoupon(code);
  };

  window.ccScrollContainer = function (containerId, direction) {
    ccScrollContainer(containerId, direction);
  };

  window.ccCouponNav = function (direction) {
    ccCouponNav(direction);
  };

  window.testCart = openDrawer;

  /* =================== EAGER CONFIG LOAD =================== */
  // Load config immediately on page load so CONFIG is ready the moment
  // the user clicks Add to Cart. Without this, the first click always
  // finds CONFIG = null and the drawer never opens.
  // Then tell BRIX COD (brix_cod.js) whether this drawer is on: when it's
  // off, COD adds its button to the theme's own cart drawer instead.
  loadConfig().finally(() => {
    window.__brixCartDrawerActive = _ccActive;
    try { document.dispatchEvent(new CustomEvent('brix:drawer:ready', { detail: { active: _ccActive } })); } catch (e) { /* old browsers */ }
  });

  /* =================== SUPPRESS THEME CART =================== */

  // 1. Override Shopify.onItemAdded — most themes call this after a successful
  //    cart add. We still call the original so header cart count stays accurate,
  //    but we redirect any drawer/notification open to ours.
  window.Shopify = window.Shopify || {};
  const _ccOrigOnItemAdded = window.Shopify.onItemAdded;
  window.Shopify.onItemAdded = function (lineItem) {
    if (typeof _ccOrigOnItemAdded === 'function') _ccOrigOnItemAdded.call(this, lineItem);
    scheduleOpenDrawer(300);
  };

  // 2. Patch cart-notification and cart-drawer custom elements (Dawn + others).
  //    We replace open/show so they open our drawer instead of theirs — but
  //    only when our drawer is actually configured/active (otherwise we'd
  //    permanently disable the native drawer with nothing to replace it),
  //    and we fall back to calling the ORIGINAL native method if our own
  //    drawer doesn't actually render in time, so a Cart Ninja failure can
  //    never leave the customer with no working cart drawer at all.
  ['cart-notification', 'cart-drawer', 'mini-cart', 'drawer-component', 'sidebar-cart', 'ajax-cart'].forEach(function (tag) {
    customElements.whenDefined(tag).then(function () {
      const Proto = customElements.get(tag) && customElements.get(tag).prototype;
      if (!Proto) return;
      ['open', 'show', 'reveal'].forEach(function (method) {
        if (typeof Proto[method] !== 'function') return;
        const originalMethod = Proto[method];
        Proto[method] = function () {
          if (!_ccActive) {
            ccDebug('customElement patch: drawer not active, passthrough to native', tag, method);
            return originalMethod.apply(this, arguments);
          }
          ccDebug('customElement patch: intercepted native open, trying ours first', tag, method);
          const nativeArgs = arguments;
          const nativeThis = this;
          scheduleOpenDrawer(300);
          setTimeout(function () {
            try {
              const ourOverlay = document.getElementById('cc-overlay');
              const ourDrawerOpen = ourOverlay && ourOverlay.classList.contains('active');
              if (!ourDrawerOpen) {
                ccDebug('customElement patch: our drawer did not open in time, falling back to native', tag, method);
                originalMethod.apply(nativeThis, nativeArgs);
              }
            } catch (err) {
              ccDebug('customElement patch: fallback check failed, calling native as last resort', err);
              try { originalMethod.apply(nativeThis, nativeArgs); } catch (e2) { ccDebug('customElement patch: native fallback also failed', e2); }
            }
          }, 1200);
        };
      });
    });
  });

  // 3. Patch native <dialog>.showModal()/.show() — the earliest reliable
  // interception point for dialog-based drawers (see NativeCartSuppressor
  // notes above ccNeutralizeNativeDrawer): patching BEFORE the dialog ever
  // opens means its ::backdrop and inert-page side effects never happen at
  // all, instead of having to react and close() it afterward. Gated by
  // ccLooksLikeNativeDrawer on the dialog itself so this can never touch an
  // unrelated dialog on the page (size guide, age gate, newsletter popup,
  // etc.) — only ones whose own tag/id/class positively match a known
  // native-cart-drawer pattern. The reactive MutationObserver + close()
  // path (ccNeutralizeNativeDrawer) stays in place as a fallback for the
  // rare case a dialog opens before this patch has had a chance to apply
  // (e.g. an extremely fast first interaction before our deferred script
  // finishes running) or for themes that don't call showModal()/show()
  // through the prototype method Cart Ninja can see.
  if (typeof HTMLDialogElement !== 'undefined' && HTMLDialogElement.prototype) {
    ['showModal', 'show'].forEach(function (method) {
      const originalDialogMethod = HTMLDialogElement.prototype[method];
      if (typeof originalDialogMethod !== 'function') return;
      HTMLDialogElement.prototype[method] = function () {
        if (!_ccActive || !ccLooksLikeNativeDrawer(this)) {
          return originalDialogMethod.apply(this, arguments);
        }
        ccMilestone('Native drawer open attempt detected (dialog.' + method + ')', this);
        const nativeThis = this;
        const nativeArgs = arguments;
        scheduleOpenDrawer(300);
        setTimeout(function () {
          try {
            const ourOverlay = document.getElementById('cc-overlay');
            const ourDrawerOpen = ourOverlay && ourOverlay.classList.contains('active');
            if (!ourDrawerOpen) {
              ccDebug('dialog patch: our drawer did not open in time, falling back to native ' + method, nativeThis);
              originalDialogMethod.apply(nativeThis, nativeArgs);
            } else {
              ccMilestone('Native drawer suppressed (dialog.' + method + ' intercepted before it ever opened)', nativeThis);
              ccMilestone('Native overlay suppressed (dialog ::backdrop never created)', nativeThis);
            }
          } catch (err) {
            ccDebug('dialog patch: fallback check failed, calling native as last resort', err);
            try { originalDialogMethod.apply(nativeThis, nativeArgs); } catch (e2) { ccDebug('dialog patch: native fallback also failed', e2); }
          }
        }, 1200);
      };
    });
  }

  // ---- DIAGNOSTIC INSTRUMENTATION (debug-flag gated, log-only) ----
  // Purely observational — never blocks, changes, or delays anything.
  // Everything above this point (the customElement patch, the <dialog>
  // patch, the body MutationObserver + ccNeutralizeNativeDrawer) is what
  // actually intercepts/suppresses the native drawer. This section exists
  // only so that when CC_DEBUG is on, we can see the ACTUAL calling code
  // path (via a captured stack trace) for whatever ends up flipping a
  // drawer-related attribute or class — the single most direct way to
  // confirm which mechanism opened a still-visible native drawer, instead
  // of continuing to guess at theme internals blind.
  if (CC_DEBUG) {
    const ccIsDrawerRelevant = function (el, name, value) {
      if (!el || el.nodeType !== 1) return false;
      if (typeof el.closest === 'function' && el.closest('[data-cart-ninja-drawer]')) return false; // never log our own drawer
      if (ccLooksLikeNativeDrawer(el)) return true;
      if (name === 'open' && el.tagName && el.tagName.toLowerCase() === 'dialog') return true;
      if (name === 'aria-expanded' || name === 'aria-hidden') return true;
      if (typeof value === 'string' && (CC_OPEN_CLASSES.indexOf(value) !== -1 || CC_DRAWER_STATE_CLASSES.indexOf(value) !== -1)) return true;
      return false;
    };
    const ccElementLabel = function (el) {
      return el.tagName + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
    };
    const ccCaptureStack = function () {
      try { return new Error().stack; } catch (e) { return '(stack unavailable)'; }
    };

    const _ccOrigSetAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (ccIsDrawerRelevant(this, name, value)) {
        ccDebug('[CART-NINJA DEBUG] Native drawer mutation via setAttribute', {
          element: ccElementLabel(this), attribute: name, value: value,
          parent: this.parentElement ? ccElementLabel(this.parentElement) : null,
          stack: ccCaptureStack(),
        });
        if (name === 'open') ccDebug('[CART-NINJA DEBUG] Native drawer open attribute changed', ccElementLabel(this));
        if (name === 'aria-expanded' || name === 'aria-hidden') ccDebug('[CART-NINJA DEBUG] Native drawer aria state changed', ccElementLabel(this), name, value);
      }
      return _ccOrigSetAttribute.call(this, name, value);
    };

    const _ccOrigClassListAdd = DOMTokenList.prototype.add;
    DOMTokenList.prototype.add = function () {
      const el = (this && 'ownerElement' in this) ? this.ownerElement : null;
      const args = Array.prototype.slice.call(arguments);
      if (el && ccIsDrawerRelevant(el, 'class', args.join(' '))) {
        ccDebug('[CART-NINJA DEBUG] Native drawer class changed (classList.add)', {
          element: ccElementLabel(el), addedClasses: args,
          parent: el.parentElement ? ccElementLabel(el.parentElement) : null,
          stack: ccCaptureStack(),
        });
      }
      return _ccOrigClassListAdd.apply(this, arguments);
    };

    const _ccOrigClassListToggle = DOMTokenList.prototype.toggle;
    DOMTokenList.prototype.toggle = function (token) {
      const el = (this && 'ownerElement' in this) ? this.ownerElement : null;
      if (el && ccIsDrawerRelevant(el, 'class', token)) {
        ccDebug('[CART-NINJA DEBUG] Native drawer class changed (classList.toggle)', {
          element: ccElementLabel(el), toggledClass: token,
          parent: el.parentElement ? ccElementLabel(el.parentElement) : null,
          stack: ccCaptureStack(),
        });
      }
      return _ccOrigClassListToggle.apply(this, arguments);
    };

    // Extra fallback observer purely for logging every attribute mutation
    // on any drawer-relevant element, independent of whether it went
    // through setAttribute/classList (some frameworks mutate via the IDL
    // property, e.g. el.className = '...' or el.open = true, which
    // bypasses both patches above but still shows up here).
    new MutationObserver(function (mutations) {
      mutations.forEach(function (m) {
        if (!ccIsDrawerRelevant(m.target, m.attributeName, m.target.getAttribute ? m.target.getAttribute(m.attributeName) : null)) return;
        ccDebug('[CART-NINJA DEBUG] Native drawer mutation (observed)', {
          element: ccElementLabel(m.target), attribute: m.attributeName,
          newValue: m.target.getAttribute ? m.target.getAttribute(m.attributeName) : null,
        });
      });
    }).observe(document.documentElement, { subtree: true, attributes: true });
  }
})();
