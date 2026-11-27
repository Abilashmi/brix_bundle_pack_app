import React, { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { defaultCartEditorState } from '../types/cartEditorTypes';
import { clampInterval, messagesFromConfig } from '../utils/announcement.shared.js';
import { withoutLegacyBarColors } from '../utils/progress-bar-colors.shared.js';
import { footerExtras } from '../utils/cart-footer-extras.shared.js';
import { sanitizeContinueShopping } from '../utils/continue-shopping.shared.js';
import { sanitizeDrawerLayout } from '../utils/drawer-layout.shared.js';
import { sanitizeSectionOrder } from '../utils/section-order.shared.js';
import { sanitizeDrawerTheme } from '../utils/drawer-theme.shared.js';
import { drawerCouponTemplate } from '../utils/coupon-style.shared.js';

function parseJSONSafe(v) {
  if (!v) return {};
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return {}; }
}

function dbFlag(v) {
  return v === 1 || v === '1' || v === true;
}


function hydrateFromRecord(record, base) {
  if (!record) return base;
  const pb = withoutLegacyBarColors(parseJSONSafe(record.progress_data));
  const cs = parseJSONSafe(record.coupon_data);
  const up = parseJSONSafe(record.upsell_data);
  const cbStyle = parseJSONSafe(record.checkout_button_style);
  return {
    ...base,
    status: dbFlag(record.cartStatus ?? record.cart_status) ? 'active' : 'inactive',
    body: {
      ...base.body,
      progressBar: { ...base.body.progressBar, ...pb, enabled: dbFlag(record.progress_status) },
      // template: the design the storefront really draws for this saved data
      // (an old 'template1' from the Coupon Banner = Minimal Card there).
      couponSlider: { ...base.body.couponSlider, ...cs, enabled: dbFlag(record.coupon_status), ...(cs.position != null ? { position: normalizeCouponPosition(cs.position, base.body.couponSlider.position) } : {}), ...(Object.keys(cs).length ? { template: drawerCouponTemplate(cs) } : {}) },
      upsellProducts: { ...base.body.upsellProducts, ...up, enabled: dbFlag(record.upsell_status) },
    },
    footer: {
      ...base.footer,
      checkoutButton: {
        ...base.footer.checkoutButton,
        ...(record.checkoutName ? { text: record.checkoutName } : {}),
        ...(record.checkoutFooterText ? { footerText: record.checkoutFooterText } : {}),
        ...(cbStyle.backgroundColor ? { bgColor: cbStyle.backgroundColor } : {}),
        ...(cbStyle.textColor ? { textColor: cbStyle.textColor } : {}),
        ...(cbStyle.borderRadius != null ? { borderRadius: cbStyle.borderRadius } : {}),
        ...(cbStyle.fontSize != null ? { fontSize: Number(cbStyle.fontSize) } : {}),
        ...(cbStyle.paddingY != null ? { paddingY: Number(cbStyle.paddingY) } : {}),
        ...(cbStyle.mobileButtonType ? { mobileButtonType: cbStyle.mobileButtonType } : {}),
        ...(cbStyle.continueShopping ? { continueShopping: sanitizeContinueShopping(cbStyle.continueShopping) } : {}),
        ...(cbStyle.theme ? { theme: sanitizeDrawerTheme(cbStyle.theme) } : {}),
        ...(cbStyle.sectionOrder ? { sectionOrder: sanitizeSectionOrder(cbStyle.sectionOrder) } : {}),
        ...(cbStyle.phoneLayout ? { phoneLayout: sanitizeDrawerLayout(cbStyle.phoneLayout, 'phone') } : {}),
        ...(cbStyle.desktopLayout ? { desktopLayout: sanitizeDrawerLayout(cbStyle.desktopLayout, 'desktop') } : {}),
      },
      paymentCards: cbStyle.paymentCards ? footerExtras.cardsConfig(cbStyle.paymentCards) : base.footer.paymentCards,
      trustBadges: cbStyle.trustBadges ? footerExtras.trustConfig(cbStyle.trustBadges) : base.footer.trustBadges,
      customCSS: record.customCSS || base.footer.customCSS,
      watermarkEnabled: record.watermark_enabled != null ? dbFlag(record.watermark_enabled) : base.footer.watermarkEnabled,
    },
  };
}

function hydrateFromConfig(cfg, base) {
  if (!cfg) return base;
  return {
    ...base,
    settings: {
      ...base.settings,
      general: {
        ...base.settings.general,
        ...(cfg.open_on_add        != null ? { openOnAdd:        dbFlag(cfg.open_on_add) }        : {}),
        ...(cfg.open_on_icon_click != null ? { openOnIconClick:  dbFlag(cfg.open_on_icon_click) } : {}),
        ...(cfg.position           != null ? { position:         cfg.position }                   : {}),
      },
      design: {
        ...base.settings.design,
        ...(cfg.design_width         != null ? { width:        cfg.design_width }                     : {}),
        ...(cfg.design_border_radius != null ? { borderRadius: Number(cfg.design_border_radius) }     : {}),
        ...(cfg.design_shadow        != null ? { shadow:       dbFlag(cfg.design_shadow) }            : {}),
        ...(cfg.design_animation     != null ? { animation:    cfg.design_animation }                 : {}),
      },
    },
    header: {
      ...base.header,
      ...(cfg.header_title         != null ? { title:        cfg.header_title }                  : {}),
      ...(cfg.header_close_style   != null ? { closeStyle:   cfg.header_close_style }            : {}),
      ...(cfg.header_bg_color      != null ? { bgColor:      cfg.header_bg_color }               : {}),
      ...(cfg.header_text_color    != null ? { textColor:    cfg.header_text_color }             : {}),
      ...(cfg.header_border_bottom != null ? { borderBottom: dbFlag(cfg.header_border_bottom) } : {}),
    },
    body: {
      ...base.body,
      announcements: {
        ...base.body.announcements,
        ...(cfg.announcement_enabled    != null ? { enabled:   dbFlag(cfg.announcement_enabled) }   : {}),
        ...(cfg.announcement_text       != null ? { text:      cfg.announcement_text }               : {}),
        ...(cfg.announcement_bg_color   != null ? { bgColor:   cfg.announcement_bg_color }           : {}),
        ...(cfg.announcement_text_color != null ? { textColor: cfg.announcement_text_color }         : {}),
        ...(cfg.announcement_font_size  != null ? { fontSize:  Number(cfg.announcement_font_size) }  : {}),
        ...(cfg.announcement_bold       != null ? { bold:      dbFlag(cfg.announcement_bold) }       : {}),
        ...(cfg.announcement_italic     != null ? { italic:    dbFlag(cfg.announcement_italic) }     : {}),
        ...(cfg.announcement_text_align != null ? { textAlign: cfg.announcement_text_align }         : {}),
        ...(cfg.announcement_messages != null || cfg.announcement_text != null
          ? { messages: messagesFromConfig(cfg.announcement_messages, cfg.announcement_text) }
          : {}),
        ...(cfg.announcement_auto_rotate != null ? { autoRotate: dbFlag(cfg.announcement_auto_rotate) } : {}),
        ...(cfg.announcement_interval    != null ? { interval:   clampInterval(cfg.announcement_interval) } : {}),
        ...(cfg.announcement_show_arrows != null ? { showArrows: dbFlag(cfg.announcement_show_arrows) } : {}),
      },
      imageBanner: {
        ...base.body.imageBanner,
        ...(cfg.banner_enabled       != null ? { enabled:      dbFlag(cfg.banner_enabled) } : {}),
        ...(cfg.banner_desktop_image != null ? { desktopImage: cfg.banner_desktop_image }   : {}),
        ...(cfg.banner_mobile_image  != null ? { mobileImage:  cfg.banner_mobile_image }    : {}),
        ...(cfg.banner_placement     != null ? { placement:    cfg.banner_placement }       : {}),
        ...(cfg.banner_alt           != null ? { alt:          cfg.banner_alt }             : {}),
        ...(cfg.banner_margin_top    != null ? { marginTop:    Number(cfg.banner_margin_top) }    : {}),
        ...(cfg.banner_margin_bottom != null ? { marginBottom: Number(cfg.banner_margin_bottom) } : {}),
      },
      emptyCart: {
        ...base.body.emptyCart,
        ...(cfg.empty_cart_message                   != null ? { message:               cfg.empty_cart_message }                                : {}),
        ...(cfg.empty_cart_show_continue_shopping    != null ? { showContinueShopping:  dbFlag(cfg.empty_cart_show_continue_shopping) }         : {}),
        ...(cfg.empty_cart_show_recommendations      != null ? { showRecommendations:   dbFlag(cfg.empty_cart_show_recommendations) }           : {}),
      },
      countdownTimer: {
        ...base.body.countdownTimer,
        ...(cfg.countdown_enabled          != null ? { enabled:        dbFlag(cfg.countdown_enabled) }        : {}),
        ...(cfg.countdown_mode              != null ? { mode:           cfg.countdown_mode }                    : {}),
        ...(cfg.countdown_hours              != null ? { hours:          Number(cfg.countdown_hours) }          : {}),
        ...(cfg.countdown_minutes            != null ? { minutes:        Number(cfg.countdown_minutes) }        : {}),
        ...(cfg.countdown_label              != null ? { label:          cfg.countdown_label }                  : {}),
        ...(cfg.countdown_expired_label      != null ? { expiredLabel:   cfg.countdown_expired_label }          : {}),
        ...(cfg.countdown_bg_color           != null ? { bgColor:        cfg.countdown_bg_color }               : {}),
        ...(cfg.countdown_text_color         != null ? { textColor:      cfg.countdown_text_color }             : {}),
        ...(cfg.countdown_accent_color       != null ? { accentColor:    cfg.countdown_accent_color }           : {}),
        ...(cfg.countdown_show_on_products   != null ? { showOnProducts: dbFlag(cfg.countdown_show_on_products) } : {}),
        ...(cfg.countdown_show_on_coupons    != null ? { showOnCoupons:  dbFlag(cfg.countdown_show_on_coupons) }  : {}),
        ...(cfg.countdown_coupon_code        != null ? { couponCode:     cfg.countdown_coupon_code }            : {}),
        ...(cfg.countdown_coupon_mode        != null ? { couponMode:     cfg.countdown_coupon_mode }            : {}),
      },
    },
    footer: {
      ...base.footer,
      checkoutButton: {
        ...base.footer.checkoutButton,
        ...(cfg.checkout_button_text          != null ? { text:         cfg.checkout_button_text }               : {}),
        ...(cfg.checkout_footer_text          != null ? { footerText:   cfg.checkout_footer_text }               : {}),
        ...(cfg.checkout_button_bg_color      != null ? { bgColor:      cfg.checkout_button_bg_color }           : {}),
        ...(cfg.checkout_button_text_color    != null ? { textColor:    cfg.checkout_button_text_color }         : {}),
        ...(cfg.checkout_button_border_radius != null ? { borderRadius: Number(cfg.checkout_button_border_radius) } : {}),
      },
      customCSS: cfg.custom_css ?? base.footer.customCSS,
    },
  };
}

function hydrateFromProgressBar(pb, base) {
  if (!pb) return base;
  const tiers = Array.isArray(pb.tiers) ? pb.tiers.map((t) => ({
    id:          t.id          ?? String(t.sort_order ?? 0),
    // Keep minValue (DB/storefront) and minimumSpend (editor UI + preview) in sync
    minValue:     Number(t.min_value ?? t.minValue ?? t.minimumSpend ?? 0),
    minimumSpend: Number(t.min_value ?? t.minValue ?? t.minimumSpend ?? 0),
    minQuantity: Number(t.min_quantity ?? t.minQuantity ?? 0),
    description: t.description ?? 'Milestone',
    rewardType:  t.reward_type  ?? t.rewardType  ?? 'free_shipping',
    // ProgressBarSection/CartPreview read+write this tier's icon under the
    // key `icon` (defaultTier.icon, updateTier(...{icon: v})) — the DB
    // column is `icon_preset`, so it must be re-mapped back onto `icon` here
    // or the merchant's saved icon silently reverts to the 'gift' default
    // the next time the editor reloads.
    icon:        t.icon_preset  ?? t.iconPreset  ?? t.icon ?? 'gift',
    iconType:    t.icon_type    ?? t.iconType    ?? 'preset',
    iconCustomSvg: t.icon_custom_svg ?? t.iconCustomSvg ?? null,
    products:    Array.isArray(t.reward_products) ? t.reward_products : [],
    // ProgressBarSection's Reward Products picker and its "N selected" label
    // read `rewardProducts`/`rewardProductCount`, not `products` — without
    // these a reward product saved by the AI (or an earlier save) shows as
    // "0 selected" in the editor even though the storefront has it.
    rewardProducts:     Array.isArray(t.reward_products) ? t.reward_products : [],
    rewardProductCount: Array.isArray(t.reward_products) ? t.reward_products.length : 0,
    // 'free' = BRIX makes the reward product free at checkout; anything else = regular price.
    rewardPricing: (t.reward_pricing ?? t.rewardPricing) === 'free' ? 'free' : 'regular',
    rewardVariants: (t.reward_variants && typeof t.reward_variants === 'object' && !Array.isArray(t.reward_variants)) ? t.reward_variants : {},
    rewardBadgeLabel: t.reward_badge_label ?? t.rewardBadgeLabel ?? '',
    rewardNote: t.reward_note ?? t.rewardNote ?? '',
  })) : base.body.progressBar.tiers;

  return {
    ...base,
    body: {
      ...base.body,
      progressBar: {
        ...base.body.progressBar,
        enabled:          dbFlag(pb.is_enabled),
        mode:             pb.mode             ?? base.body.progressBar.mode,
        showWhenEmpty:    dbFlag(pb.show_on_empty),
        position:         pb.placement        ?? base.body.progressBar.position,
        borderRadius:     Number(pb.border_radius ?? base.body.progressBar.borderRadius),
        completionMessage: pb.completion_text ?? base.body.progressBar.completionMessage,
        confetti:         dbFlag(pb.enable_confetti),
        colors: {
          ...base.body.progressBar.colors,
          background: pb.bar_background_color  ?? base.body.progressBar.colors?.background,
          fill:       pb.bar_foreground_color   ?? base.body.progressBar.colors?.fill,
          icon:       pb.icon_color             ?? base.body.progressBar.colors?.icon,
          message:    pb.completion_text_color  ?? base.body.progressBar.colors?.message,
        },
        tiers,
      },
    },
  };
}

function normalizeCouponPosition(pos, fallback) {
  if (pos === 'top' || pos === 'bottom') return pos;
  // Product-widget placement values leaked into coupon_slider_settings.position
  if (pos === 'above_cart' || pos === 'above_atc') return 'top';
  if (pos === 'below_cart' || pos === 'below_atc') return 'bottom';
  return fallback;
}

// own = the drawer's own coupon settings (cart_drawer.coupon_data, what the
// storefront drawer reads). The coupon_slider_settings row is shared with the
// Coupon Banner page, which writes on/off, template, placement and layout
// (and used to reset the title and coupons), so it only fills what the
// drawer's own settings don't have.
function hydrateFromCouponSlider(cs, base, own = {}) {
  if (!cs) return base;
  const has = (key) => own && Object.prototype.hasOwnProperty.call(own, key) && own[key] !== null && own[key] !== undefined;
  // coupon_slider_settings.selected_coupons stores raw GIDs (from Product Widget).
  // Only adopt them as full coupon objects if each element is a plain object;
  // GID strings are NOT compatible with the Cart Editor coupon card format.
  const rawSelected = Array.isArray(cs.selected_coupons) ? cs.selected_coupons : [];
  const hasFullObjects = rawSelected.length > 0 && rawSelected.every(c => c && typeof c === 'object');
  return {
    ...base,
    body: {
      ...base.body,
      couponSlider: {
        ...base.body.couponSlider,
        ...(own.__hasStatus ? {} : { enabled: dbFlag(cs.is_enabled) }),
        // Never the row's template / position / layout: those are the Coupon
        // Banner's (template1-3, above_cart, list) and leaked into drawers.
        ...(has('sectionTitle') ? {} : { sectionTitle: cs.title_text ?? base.body.couponSlider.sectionTitle }),
        ...(has('titleColor') ? {} : { titleColor: cs.title_color ?? base.body.couponSlider.titleColor }),
        ...(has('titleFontSize') ? {} : { titleFontSize: Number(cs.title_font_size ?? base.body.couponSlider.titleFontSize) }),
        ...(has('titleTextAlign') ? {} : { titleTextAlign: cs.title_alignment ?? base.body.couponSlider.titleTextAlign }),
        // Only override selectedCoupons if the stored items are full coupon objects, not bare GIDs
        ...(hasFullObjects && !has('selectedCoupons') ? { selectedCoupons: rawSelected } : {}),
      },
    },
  };
}

function hydrateFromUpsell(up, base) {
  if (!up) return base;
  return {
    ...base,
    body: {
      ...base.body,
      upsellProducts: {
        ...base.body.upsellProducts,
        enabled:          dbFlag(up.is_enabled),
        title:            up.title             ?? base.body.upsellProducts.title,
        titleColor:       up.title_color       ?? base.body.upsellProducts.titleColor,
        showWhenEmpty:    dbFlag(up.show_on_empty_cart),
        layout:           up.layout            ?? base.body.upsellProducts.layout,
        buttonText:       up.button_text       ?? base.body.upsellProducts.buttonText,
        buttonColor:      up.button_bg_color   ?? base.body.upsellProducts.buttonColor,
        buttonTextColor:  up.button_text_color ?? base.body.upsellProducts.buttonTextColor,
        buttonBorderRadius: Number(up.button_border_radius ?? base.body.upsellProducts.buttonBorderRadius ?? 6),
        ...(up.button_follow_checkout != null ? { useCheckoutButtonColors: dbFlag(up.button_follow_checkout) } : {}),
        productTitleColor: up.product_title_color ?? base.body.upsellProducts.productTitleColor,
        priceColor:       up.price_color         ?? base.body.upsellProducts.priceColor,
        showPrice:        dbFlag(up.show_price),
        position:         up.position          ?? base.body.upsellProducts.position,
        limit:            Number(up.display_limit ?? base.body.upsellProducts.limit),
        manualRules:      Array.isArray(up.manual_rules) ? up.manual_rules : [],
      },
    },
  };
}

const CartEditorContext = createContext();

export function CartEditorProvider({ children, availableCoupons = [], allProducts = [], initialStatus, initialRecord, initialConfigRecord, initialPbRecord, initialCsRecord, initialUpsellRecord }) {
  const [state, setState] = useState(() => {
    const base        = initialStatus ? { ...defaultCartEditorState, status: initialStatus } : { ...defaultCartEditorState };
    const fromRecord  = initialRecord       ? hydrateFromRecord(initialRecord, base)          : base;
    const fromConfig  = initialConfigRecord ? hydrateFromConfig(initialConfigRecord, fromRecord) : fromRecord;
    const fromPb      = initialPbRecord     ? hydrateFromProgressBar(initialPbRecord, fromConfig) : fromConfig;
    const ownCoupon   = initialRecord ? { ...parseJSONSafe(initialRecord.coupon_data), __hasStatus: initialRecord.coupon_status != null } : {};
    const fromCs      = initialCsRecord     ? hydrateFromCouponSlider(initialCsRecord, fromPb, ownCoupon) : fromPb;
    return initialUpsellRecord ? hydrateFromUpsell(initialUpsellRecord, fromCs) : fromCs;
  });

  // Shared accordion open state — lets CartPreview drive sidebar navigation
  const [openSection, setOpenSectionState] = useState('');

  const setActiveSection = useCallback((section) => {
    setState(prev => ({ ...prev, activeSection: section }));
  }, []);

  // Opens accordion + highlights preview + auto-switches preview mode atomically
  const navigateToSection = useCallback((id) => {
    setOpenSectionState(id);
    setState(prev => ({
      ...prev,
      activeSection: id || '',
      previewMode: id === 'emptyCart' ? 'empty'
        : prev.previewMode === 'empty' && id && id !== 'emptyCart' ? 'items'
        : prev.previewMode,
    }));
  }, []);

  const setPreviewMode = useCallback((mode) => {
    setState(prev => ({ ...prev, previewMode: mode }));
  }, []);

  const setPreviewDevice = useCallback((device) => {
    setState(prev => ({ ...prev, previewDevice: device }));
  }, []);

  const setStatus = useCallback((status) => {
    // Status changes are persisted immediately by the toggle (not via the Save flow),
    // so this does not mark the editor dirty.
    setState(prev => ({ ...prev, status }));
  }, []);

  const updateDesign = useCallback((design) => {
    setState(prev => ({
      ...prev,
      settings: { ...prev.settings, design: { ...prev.settings.design, ...design } },
      isDirty: true,
    }));
  }, []);

  const updateGeneral = useCallback((general) => {
    setState(prev => ({
      ...prev,
      settings: { ...prev.settings, general: { ...prev.settings.general, ...general } },
      isDirty: true,
    }));
  }, []);

  const updateHeader = useCallback((header) => {
    setState(prev => ({ ...prev, header: { ...prev.header, ...header }, isDirty: true }));
  }, []);

  const updateAnnouncements = useCallback((data) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, announcements: { ...prev.body.announcements, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateProgressBar = useCallback((data) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, progressBar: { ...prev.body.progressBar, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateCouponSlider = useCallback((data) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, couponSlider: { ...prev.body.couponSlider, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateUpsellProducts = useCallback((data) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, upsellProducts: { ...prev.body.upsellProducts, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateCountdownTimer = useCallback((data) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, countdownTimer: { ...prev.body.countdownTimer, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateImageBanner = useCallback((data) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, imageBanner: { ...prev.body.imageBanner, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateEmptyCart = useCallback((data) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, emptyCart: { ...prev.body.emptyCart, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateCheckoutButton = useCallback((data) => {
    setState(prev => ({
      ...prev,
      footer: { ...prev.footer, checkoutButton: { ...prev.footer.checkoutButton, ...data } },
      isDirty: true,
    }));
  }, []);

  const updatePaymentCards = useCallback((data) => {
    setState(prev => ({
      ...prev,
      footer: { ...prev.footer, paymentCards: { ...prev.footer.paymentCards, ...data } },
      isDirty: true,
    }));
  }, []);

  const updateTrustBadges = useCallback((data) => {
    setState(prev => ({
      ...prev,
      footer: { ...prev.footer, trustBadges: { ...prev.footer.trustBadges, ...data } },
      isDirty: true,
    }));
  }, []);

  const addCouponSliderItem = useCallback((item) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, couponSlider: { ...prev.body.couponSlider, selectedCoupons: [...prev.body.couponSlider.selectedCoupons, item] } },
      isDirty: true,
    }));
  }, []);

  const removeCouponSliderItem = useCallback((id) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, couponSlider: { ...prev.body.couponSlider, selectedCoupons: prev.body.couponSlider.selectedCoupons.filter((c) => c.id !== id) } },
      isDirty: true,
    }));
  }, []);

  const updateCouponSliderItem = useCallback((id, updates) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, couponSlider: { ...prev.body.couponSlider, selectedCoupons: prev.body.couponSlider.selectedCoupons.map((c) => c.id === id ? { ...c, ...updates } : c) } },
      isDirty: true,
    }));
  }, []);

  const addUpsellRule = useCallback((rule) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, upsellProducts: { ...prev.body.upsellProducts, manualRules: [...prev.body.upsellProducts.manualRules, rule] } },
      isDirty: true,
    }));
  }, []);

  const removeUpsellRule = useCallback((id) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, upsellProducts: { ...prev.body.upsellProducts, manualRules: prev.body.upsellProducts.manualRules.filter((r) => r.id !== id) } },
      isDirty: true,
    }));
  }, []);

  const updateUpsellRule = useCallback((id, updates) => {
    setState(prev => ({
      ...prev,
      body: { ...prev.body, upsellProducts: { ...prev.body.upsellProducts, manualRules: prev.body.upsellProducts.manualRules.map((r) => r.id === id ? { ...r, ...updates } : r) } },
      isDirty: true,
    }));
  }, []);

  const updateCustomCSS = useCallback((css) => {
    setState(prev => ({
      ...prev,
      footer: { ...prev.footer, customCSS: css },
      isDirty: true,
    }));
  }, []);

  const updateWatermark = useCallback((enabled) => {
    setState(prev => ({
      ...prev,
      footer: { ...prev.footer, watermarkEnabled: enabled },
      isDirty: true,
    }));
  }, []);

  const resetDirty = useCallback(() => {
    setState(prev => ({ ...prev, isDirty: false }));
  }, []);

  // The editor as last loaded or saved: kept while nothing is unsaved (so
  // hydration and AI agent updates, which don't mark it dirty, count as
  // saved), frozen once the merchant edits. Shopify's save bar Discard puts
  // it back (CartEditorPage); reloading the iframe isn't safe in the admin.
  const savedStateRef = useRef(state);
  useEffect(() => {
    if (!state.isDirty) savedStateRef.current = state;
  }, [state]);
  const discardChanges = useCallback(() => {
    setState({ ...savedStateRef.current, isDirty: false });
  }, []);

  const resetAll = useCallback(() => {
    setState(defaultCartEditorState);
  }, []);

  // The loader sends the store's first 50 products; products found by a
  // modal's search (or picked earlier outside those 50) join them here, so
  // the reward card, variant pickers and preview can show them.
  const [extraProducts, setExtraProducts] = useState([]);
  const addCatalogProducts = useCallback((list) => {
    setExtraProducts((prev) => {
      const known = new Set([...allProducts, ...prev].map((p) => p.id));
      const fresh = (list || []).filter((p) => p && p.id && !known.has(p.id));
      return fresh.length ? [...prev, ...fresh] : prev;
    });
  }, [allProducts]);
  const catalog = useMemo(() => (extraProducts.length ? [...allProducts, ...extraProducts] : allProducts), [allProducts, extraProducts]);

  const value = {
    ...state,
    header: state.header,
    footer: state.footer,
    availableCoupons,
    allProducts: catalog,
    addCatalogProducts,
    openSection,
    navigateToSection,
    setActiveSection,
    setPreviewMode,
    setPreviewDevice,
    setStatus,
    updateDesign,
    updateGeneral,
    updateHeader,
    updateAnnouncements,
    updateProgressBar,
    updateCouponSlider,
    updateUpsellProducts,
    updateCountdownTimer,
    updateEmptyCart,
    updateImageBanner,
    updateCheckoutButton,
    updatePaymentCards,
    updateTrustBadges,
    updateCustomCSS,
    updateWatermark,
    addCouponSliderItem,
    removeCouponSliderItem,
    updateCouponSliderItem,
    addUpsellRule,
    removeUpsellRule,
    updateUpsellRule,
    resetDirty,
    discardChanges,
    resetAll,
  };

  return (
    <CartEditorContext.Provider value={value}>
      {children}
    </CartEditorContext.Provider>
  );
}

export function useCartEditor() {
  const context = useContext(CartEditorContext);
  if (!context) {
    throw new Error('useCartEditor must be used within CartEditorProvider');
  }
  return context;
}
