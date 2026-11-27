import { useNavigate, useLoaderData } from 'react-router';
import { useCallback, useState, useRef } from 'react';
import { Frame, Toast } from '@shopify/polaris';
import { CartEditorProvider, useCartEditor } from '../context/CartEditorContext';
import { withoutLegacyBarColors } from '../utils/progress-bar-colors.shared.js';
import { announcementMessages, clampInterval } from '../utils/announcement.shared.js';
import { footerExtras } from '../utils/cart-footer-extras.shared.js';
import { sanitizeContinueShopping } from '../utils/continue-shopping.shared.js';
import { sanitizeDrawerLayout } from '../utils/drawer-layout.shared.js';
import { sanitizeSectionOrder } from '../utils/section-order.shared.js';
import { sanitizeDrawerTheme } from '../utils/drawer-theme.shared.js';
import { CartEditorSidebar } from './CartEditorSidebar';
import { CartPreview } from './CartPreview';
import AppSaveBar from './shared/AppSaveBar';
import '../styles/cart-editor.css';

// The Progress Bar save also reports whether the free reward products are really
// free at checkout (see services/reward-gift-shopify.server.js). Remembered here
// so handleSave can tell the merchant when they aren't yet.
let lastGiftDiscount = null;

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  const json = await res.json();
  if (!json.success) throw new Error(`${url} returned success:false — ${JSON.stringify(json)}`);
  if (url === '/api/progress-bar') lastGiftDiscount = json.giftDiscount ?? null;
  return json;
}

function CartEditorContent() {
  const navigate = useNavigate();
  const { isDirty, resetDirty, discardChanges, body, footer, status, settings, header } = useCartEditor();
  const [saveStatus, setSaveStatus] = useState('idle'); // idle | saving | saved | error
  const [giftNotice, setGiftNotice] = useState('');
  const savedTimerRef = useRef(null);

  const handleSave = useCallback(async () => {
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    setSaveStatus('saving');
    lastGiftDiscount = null;
    setGiftNotice('');
    const pb  = body.progressBar;
    const cs  = body.couponSlider;
    const up  = body.upsellProducts;
    const cb  = footer.checkoutButton;
    const ann = body.announcements || {};
    const ct  = body.countdownTimer || {};

    // ── 1. The drawer record: what the storefront drawer reads ───────────
    const drawerRecord = {
      cartStatus:          status === 'active' ? 1 : 0,
      progress_status:     pb.enabled ? 1 : 0,
      progress_data:       JSON.stringify(withoutLegacyBarColors(pb)),
      coupon_status:       cs.enabled ? 1 : 0,
      coupon_data:         JSON.stringify(cs),
      upsell_status:       up.enabled ? 1 : 0,
      upsell_data:         JSON.stringify(up),
      countdown_status:    ct.enabled ? 1 : 0,
      countdown_data:      JSON.stringify(ct),
      checkoutName:        cb.text,
      checkoutFooterText:  cb.footerText,
      customCSS:           footer.customCSS,
      watermark_enabled:   footer.watermarkEnabled !== false ? 1 : 0,
      checkout_button_style: JSON.stringify({
        backgroundColor:  cb.bgColor,
        textColor:        cb.textColor,
        borderRadius:     cb.borderRadius,
        fontSize:         cb.fontSize,
        paddingY:         cb.paddingY,
        mobileButtonType: cb.mobileButtonType,
        paymentCards:     footerExtras.cardsConfig(footer.paymentCards),
        trustBadges:      footerExtras.trustConfig(footer.trustBadges),
        continueShopping: sanitizeContinueShopping(cb.continueShopping),
        sectionOrder:     sanitizeSectionOrder(cb.sectionOrder),
        theme:            sanitizeDrawerTheme(cb.theme),
        phoneLayout:      sanitizeDrawerLayout(cb.phoneLayout, 'phone'),
        desktopLayout:    sanitizeDrawerLayout(cb.desktopLayout, 'desktop'),
      }),
    };

    // ── 2. The record + the per-section settings, all awaited ───────────
    try {
      await Promise.all([
        postJson('/api/cart-drawer-record', drawerRecord),

        postJson('/api/cart-drawer-config', {
          is_enabled:                         status === 'active' ? 1 : 0,
          checkout_button_text:               cb.text,
          checkout_footer_text:               cb.footerText,
          checkout_button_bg_color:           cb.bgColor,
          checkout_button_text_color:         cb.textColor,
          checkout_button_border_radius:      cb.borderRadius,
          custom_css:                         footer.customCSS,
          announcement_enabled:               ann.enabled ? 1 : 0,
          announcement_text:                  announcementMessages(ann)[0] || null,
          announcement_messages:              announcementMessages(ann),
          announcement_auto_rotate:           ann.autoRotate !== false ? 1 : 0,
          announcement_interval:              clampInterval(ann.interval ?? 4),
          announcement_show_arrows:           ann.showArrows !== false ? 1 : 0,
          announcement_bg_color:              ann.bgColor   || '#111827',
          announcement_text_color:            ann.textColor || '#ffffff',
          announcement_font_size:             ann.fontSize  || 13,
          announcement_bold:                  ann.bold ? 1 : 0,
          announcement_italic:                ann.italic ? 1 : 0,
          announcement_text_align:            ann.textAlign || 'center',
          open_on_add:                        settings?.general?.openOnAdd         !== false ? 1 : 0,
          open_on_icon_click:                 settings?.general?.openOnIconClick   !== false ? 1 : 0,
          position:                           settings?.general?.position          || 'right',
          header_title:                       header?.title        || 'Your Cart',
          header_close_style:                 header?.closeStyle   || 'icon',
          header_bg_color:                    header?.bgColor      || '#ffffff',
          header_text_color:                  header?.textColor    || '#1a1a1a',
          header_border_bottom:               header?.borderBottom !== false ? 1 : 0,
          design_width:                       settings?.design?.width               || 'normal',
          design_border_radius:               settings?.design?.borderRadius        ?? 8,
          design_shadow:                      settings?.design?.shadow              !== false ? 1 : 0,
          design_animation:                   settings?.design?.animation           || 'slide',
          empty_cart_message:                 body.emptyCart?.message               || 'Your cart is empty',
          empty_cart_show_continue_shopping:  body.emptyCart?.showContinueShopping  !== false ? 1 : 0,
          empty_cart_show_recommendations:    body.emptyCart?.showRecommendations   !== false ? 1 : 0,
          banner_enabled:                     body.imageBanner?.enabled ? 1 : 0,
          banner_desktop_image:               body.imageBanner?.desktopImage        || '',
          banner_mobile_image:                body.imageBanner?.mobileImage         || '',
          banner_placement:                   body.imageBanner?.placement           || 'above_progress',
          banner_alt:                         body.imageBanner?.alt                 || '',
          banner_margin_top:                  body.imageBanner?.marginTop           ?? 12,
          banner_margin_bottom:               body.imageBanner?.marginBottom        ?? 12,
        }),

        postJson('/api/progress-bar', {
          is_enabled:             pb.enabled ? 1 : 0,
          mode:                   pb.mode             || 'amount',
          show_on_empty:          pb.showWhenEmpty    ?? pb.showOnEmpty ?? 1,
          bar_background_color:   pb.colors?.background || pb.barBackgroundColor || '#e5e7eb',
          bar_foreground_color:   pb.colors?.fill       || pb.barForegroundColor || '#10b981',
          icon_color:             pb.colors?.icon       || pb.iconColor           || '#2563eb',
          border_radius:          pb.borderRadius       ?? 8,
          placement:              pb.position           || 'top',
          completion_text:        pb.completionMessage  || pb.completionText || "🎉 You've unlocked free shipping!",
          completion_text_color:  pb.colors?.message    || pb.completionTextColor || '#10b981',
          enable_confetti:        pb.confetti           ?? pb.enableConfetti ?? 1,
          tiers: (pb.tiers || []).map((t, i) => ({
            min_value:      t.minimumSpend  ?? t.minValue ?? 0,
            min_quantity:   t.minQuantity   ?? 0,
            description:    t.description   || 'Milestone',
            reward_type:    t.rewardType    || 'free_shipping',
            icon_type:      t.iconType      || 'preset',
            // ProgressBarSection's tier editor writes the selected icon key
            // under `icon` (see defaultTier.icon / updateTier(...{icon: v}))
            // — `iconPreset` is only ever populated by older normalized/AI
            // write paths, so it must be read first or every tier silently
            // saves as the 'gift' default regardless of what was picked.
            icon_preset:    t.icon || t.iconPreset || 'gift',
            icon_custom_svg: t.iconCustomSvg || null,
            products:       t.rewardProducts || t.products || [],
            reward_pricing: t.rewardPricing === 'free' ? 'free' : 'regular',
            reward_variants: t.rewardVariants || {},
            reward_badge_label: t.rewardBadgeLabel || '',
            reward_note:    t.rewardNote || '',
            sort_order:     i,
          })),
        }),

        postJson('/api/upsell-settings', {
          is_enabled:            up.enabled ? 1 : 0,
          title:                 up.title             || up.upsellTitle?.text || 'Recommended for you',
          title_color:           up.titleColor        || '#111827',
          show_on_empty_cart:    up.showWhenEmpty     ?? up.showOnEmptyCart ?? 0,
          layout:                up.layout            || 'grid',
          button_text:           up.buttonText        || 'Add to Cart',
          button_bg_color:       up.buttonColor       || '#111827',
          button_text_color:     up.buttonTextColor   || '#ffffff',
          button_border_radius:  up.buttonBorderRadius ?? 6,
          button_follow_checkout: up.useCheckoutButtonColors !== false ? 1 : 0,
          product_title_color:   up.productTitleColor || '#1e293b',
          price_color:           up.priceColor        || '#10b981',
          show_price:            up.showPrice !== false ? 1 : 0,
          position:              up.position          || 'bottom',
          display_limit:         up.limit             || up.displayLimit || 3,
          active_template:       up.activeTemplate    || up.layout || 'grid',
          manualRules:           up.manualRules       || [],
        }),

        // The shared coupon_slider_settings row: on/off, template, position
        // and layout there are the Coupon Banner's (the product page banner
        // reads them), so the drawer never writes them; its own live in
        // coupon_data above.
        postJson('/api/coupon-slider-settings', {
          title_text:        cs.sectionTitle      || cs.titleText || 'Apply Coupon',
          title_color:       cs.titleColor        || '#1e293b',
          title_font_size:   cs.titleFontSize     || 14,
          title_alignment:   cs.titleTextAlign    || cs.titleAlignment || 'left',
          selectedCoupons:   cs.selectedCoupons   || [],
        }),

        postJson('/api/countdown-timer', {
          enabled:        ct.enabled ? 1 : 0,
          mode:            ct.mode            || 'session',
          hours:           ct.hours           ?? 0,
          minutes:         ct.minutes         ?? 15,
          label:           ct.label           || 'Offer expires in',
          expiredLabel:    ct.expiredLabel    || 'Offer expired!',
          bgColor:         ct.bgColor         || '#fef2f2',
          textColor:       ct.textColor       || '#991b1b',
          accentColor:     ct.accentColor     || '#dc2626',
          showOnProducts:  ct.showOnProducts  !== false ? 1 : 0,
          showOnCoupons:   ct.showOnCoupons   !== false ? 1 : 0,
          couponCode:      ct.couponCode      || null,
          couponMode:      ct.couponMode      || 'manual',
        }),

      ]);

      resetDirty();
      // A free reward product that Shopify isn't confirmed to discount would be
      // charged at full price — say so instead of implying it is free.
      if (lastGiftDiscount && lastGiftDiscount.state !== 'not_needed' && !lastGiftDiscount.verified) {
        setGiftNotice(`Saved. Free reward products are not free at checkout yet: ${lastGiftDiscount.message}`);
      }
      setSaveStatus('saved');
      savedTimerRef.current = setTimeout(() => setSaveStatus('idle'), 3000);
    } catch (err) {
      console.error('[Save] error:', err.message);
      setSaveStatus('error');
      savedTimerRef.current = setTimeout(() => setSaveStatus('idle'), 4000);
      alert(`Save failed: ${err.message}`);
    }
  }, [body, footer, status, settings, header, resetDirty]);

  const handleDiscard = useCallback(() => {
    if (isDirty && !confirm('You have unsaved changes. Discard them?')) return;
    navigate('/app');
  }, [isDirty, navigate]);

  return (
    <Frame>
      <AppSaveBar id="cart-editor-save-bar" open={isDirty} onSave={handleSave} onDiscard={discardChanges} saving={saveStatus === 'saving'} />
      {saveStatus === 'saved' && (
        <Toast content="Saved" onDismiss={() => setSaveStatus('idle')} />
      )}
      {giftNotice && (
        <Toast content={giftNotice} duration={12000} onDismiss={() => setGiftNotice('')} />
      )}
      {saveStatus === 'error' && (
        <Toast content="Save failed" error onDismiss={() => setSaveStatus('idle')} />
      )}
      <div style={{ display: 'flex', flexDirection: 'row', width: '100%', height: '100vh', overflow: 'hidden', background: '#f6f6f7' }}>
        <div style={{ width: 460, minWidth: 460, flexShrink: 0, height: '100vh', overflow: 'hidden' }}>
          <CartEditorSidebar onDiscard={handleDiscard} />
        </div>
        <div style={{ flex: 1, minWidth: 0, height: '100vh', overflow: 'hidden' }}>
          <CartPreview onSave={handleSave} onDiscard={handleDiscard} isDirty={isDirty} saveStatus={saveStatus} />
        </div>
      </div>
    </Frame>
  );
}

export default function CartEditorPage() {
  const data          = useLoaderData();
  const coupons       = data?.coupons      ?? [];
  const allProducts   = data?.allProducts  ?? [];
  const initialStatus = data?.drawerEnabled === false ? 'inactive' : 'active';
  const cartRecord    = data?.cartRecord    ?? null;
  const configRecord  = data?.configRecord  ?? null;
  const pbRecord      = data?.pbRecord      ?? null;
  const csRecord      = data?.csRecord      ?? null;
  const upsellRecord  = data?.upsellRecord  ?? null;

  return (
    <CartEditorProvider
      availableCoupons={coupons}
      allProducts={allProducts}
      initialStatus={initialStatus}
      initialRecord={cartRecord}
      initialConfigRecord={configRecord}
      initialPbRecord={pbRecord}
      initialCsRecord={csRecord}
      initialUpsellRecord={upsellRecord}
    >
      <CartEditorContent />
    </CartEditorProvider>
  );
}
