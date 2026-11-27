// Cart Editor Type Definitions
import { footerExtras } from '../utils/cart-footer-extras.shared';

import { DEFAULT_CONTINUE_SHOPPING } from '../utils/continue-shopping.shared.js';
import { DEFAULT_LAYOUT } from '../utils/drawer-layout.shared.js';

export const defaultTier = {
  id: 'tier-1',
  minimumSpend: 500,
  title: 'First Reward',
  description: 'Unlock your first milestone reward',
  icon: 'gift',
  rewardProducts: [],
  rewardProductCount: 0,
  // 'free' = BRIX makes the reward product free at checkout (via its discount
  // Function once the milestone is reached); 'regular' = added at its normal price.
  rewardPricing: 'free',
  // { productGid: variantGid } — the variant added for each reward product.
  // A product not listed gets its first in-stock variant.
  rewardVariants: {},
  // The gift row's badge text in the drawer ('' = FREE / REWARD).
  rewardBadgeLabel: '',
  rewardNote: '',
  // Merchant-authored template shown while this tier is NOT YET reached —
  // supports {amount}/{items}/{target} placeholders, filled in dynamically
  // from the current progress mode/cart value at render time (see
  // fillProgressMessageTemplate in CartPreview.jsx and cart_drawer_inline.js).
  // Left blank by default; a tier with no value here (including every tier
  // saved before this field existed) falls back to
  // "You're {amount} away from unlocking {tier title}!" at render time.
  progressMessage: '',
  // Shown once this specific tier IS reached, replacing the progress
  // message above for a short celebration beat before advancing to the
  // next incomplete tier. Each tier owns its own message/confetti setting —
  // distinct from progressBar.completionMessage/confetti below, which is
  // only a fallback for the edge case of a progress bar with zero tiers.
  completionMessage: '',
  confetti: true,
};

export const defaultCartEditorState = {
  status: 'active',
  activeSection: 'design',
  previewMode: 'items',
  previewDevice: 'desktop',
  isDirty: false,
  settings: {
    design: {
      width: 'normal',
      borderRadius: 8,
      shadow: true,
      animation: 'slide',
    },
    general: {
      openOnAdd: true,
      openOnIconClick: true,
      showContinueShopping: true,
      position: 'right',
    },
  },
  header: {
    title: 'Your Cart',
    closeStyle: 'icon',
    bgColor: '#ffffff',
    textColor: '#1a1a1a',
    borderBottom: true,
  },
  body: {
    announcements: {
      enabled: false,
      // `text` is always messages[0] (older readers and the AI tool use it).
      text: 'Free shipping on orders over ₹999!',
      messages: ['Free shipping on orders over ₹999!'],
      // With 2+ messages: rotate every `interval` seconds and/or show ‹ › arrows.
      autoRotate: true,
      interval: 4,
      showArrows: true,
      bgColor: '#4f46e5',
      textColor: '#ffffff',
      fontSize: 14,
      bold: false,
      italic: false,
      textAlign: 'center',
    },
    progressBar: {
      enabled: false,
      mode: 'amount',
      position: 'top',
      showWhenEmpty: false,
      tiers: [defaultTier],
      // Hides only the small locked-state amount pill (e.g. "₹500") under
      // each not-yet-reached milestone icon. Never affects the "You're X
      // left to reach..." progress message or the REACHED/title labels.
      hideMilestoneAmount: false,
      // Pinned while the cart's items scroll (top, or bottom with placement bottom).
      sticky: false,
      colors: {
        background: '#e5e7eb',
        fill: '#10b981',
        icon: '#2563eb',
        message: '#10b981',
      },
      borderRadius: 8,
      completionMessage: 'All Rewards Unlocked!',
      messageTemplate: "You're {amount} away",
      confetti: true,
    },
    couponSlider: {
      enabled: false,
      template: 'classic-banner',
      position: 'top',
      // 'grid' counts only with layoutPicked (utils/coupon-style.shared.js drawerCouponLayout).
      layout: 'carousel',
      layoutPicked: false,
      alignment: 'horizontal',
      singleCouponAlignment: 'left',
      showWhenEmpty: false,
      sectionTitle: 'Apply Coupon',
      titleFontSize: 14,
      titleTextAlign: 'left',
      titleColor: '#1e293b',
      // Coupon card size in a scrolling row (px). Height 0 = grows with the text.
      cardWidth: 132,
      cardMinHeight: 0,
      selectedCoupons: [],
    },
    upsellProducts: {
      enabled: false,
      useAI: false,
      showWhenEmpty: false,
      title: 'Recommended For You',
      titleColor: '#1a1a1a',
      titleAlign: 'left',
      buttonText: 'Add',
      // Add button: the checkout button's colours, or its own when off.
      useCheckoutButtonColors: true,
      buttonColor: '#111827',
      buttonTextColor: '#ffffff',
      productTitleColor: '#1e293b',
      priceColor: '#10b981',
      position: 'bottom',
      direction: 'horizontal',
      layout: 'carousel',
      // Slider (one product at a time): list rows, one per slide (layout stays 'carousel').
      listSlider: false,
      limit: 3,
      showReviews: false,
      showIfInCart: false,
      soldOutBehavior: 'replace', // replace (Shopify related, in stock) | hide
      sticky: false, // keep the section pinned (top / bottom of the list) while the cart scrolls
      manualRules: [],
    },
    countdownTimer: {
      enabled: false,
      mode: 'session',
      hours: 0,
      minutes: 15,
      label: 'Offer expires in',
      expiredLabel: 'Offer expired!',
      bgColor: '#fef2f2',
      textColor: '#991b1b',
      accentColor: '#dc2626',
      showOnProducts: true,
      showOnCoupons: true,
      couponCode: 'FLASH20',
      couponMode: 'manual',
    },
    // Cart Image Banner: placement values / rules in utils/cart-banner.shared.js.
    imageBanner: {
      enabled: false,
      desktopImage: '',
      mobileImage: '',
      placement: 'above_progress',
      alt: '',
      marginTop: 12,    // px of space above the banner (0-40)
      marginBottom: 12, // px of space below the banner (0-40)
    },
    emptyCart: {
      message: 'Your cart is empty',
      showContinueShopping: true,
      showRecommendations: true,
    },
  },
  footer: {
    checkoutButton: {
      text: 'Checkout',
      footerText: 'Shipping and taxes calculated at checkout',
      bgColor: '#000000',
      textColor: '#ffffff',
      borderRadius: 8,
      fontSize: 15, // px, storefront size (CHECKOUT_FONT_SIZES)
      paddingY: 16, // px above and below the text (CHECKOUT_PADDING_Y)
      mobileButtonType: 'standard',
      // "Continue shopping" next to Checkout (utils/continue-shopping.shared.js), off by default.
      continueShopping: { ...DEFAULT_CONTINUE_SHOPPING },
      // Drawer width + spacing per device (utils/drawer-layout.shared.js), Design → Layout.
      // Drag-and-drop order of the drawer's parts (utils/section-order.shared.js); null = each part's own position setting.
      sectionOrder: null,
      // Drawer colour theme (utils/drawer-theme.shared.js), Design → Colour theme; null = the white drawer.
      theme: null,
      phoneLayout: { ...DEFAULT_LAYOUT.phone },
      desktopLayout: { ...DEFAULT_LAYOUT.desktop },
    },
    // Rules and defaults: utils/cart-footer-extras.shared.js (saved in the
    // checkout_button_style blob, so no new columns).
    paymentCards: footerExtras.defaultCards(),
    trustBadges: footerExtras.defaultTrust(),
    customCSS: '',
    watermarkEnabled: true,
  },
};

export const SECTION_GROUPS = [
  {
    title: 'Settings',
    items: [
      { id: 'design', label: 'Design', icon: 'color' },
    ],
  },
  {
    title: 'Header',
    items: [
      { id: 'header', label: 'Header Style', icon: 'layout-header' },
    ],
  },
  {
    title: 'Body',
    items: [
      { id: 'announcements', label: 'Announcements', icon: 'megaphone', toggleable: true, enabledKey: 'announcements' },
      { id: 'imageBanner', label: 'Image Banner', icon: 'image', toggleable: true, enabledKey: 'imageBanner' },
      { id: 'progressBar', label: 'Progress Bar', icon: 'chart', toggleable: true, enabledKey: 'progressBar' },
      { id: 'couponSlider', label: 'Coupon Slider', icon: 'discount', toggleable: true, enabledKey: 'couponSlider' },
      { id: 'upsellProducts', label: 'Upsell Products', icon: 'product', toggleable: true, enabledKey: 'upsellProducts' },
      { id: 'countdownTimer', label: 'Countdown Timer', icon: 'chart', toggleable: true, enabledKey: 'countdownTimer' },
      { id: 'emptyCart', label: 'Empty Cart', icon: 'cart' },
    ],
  },
  {
    title: 'Footer',
    items: [
      { id: 'checkoutButton', label: 'Checkout Button', icon: 'cash' },
      { id: 'paymentCards', label: 'Cards', icon: 'cash' },
      { id: 'trustBadges', label: 'Trust Badges', icon: 'product' },
      { id: 'customCSS', label: 'Custom CSS', icon: 'code' },
    ],
  },
];
