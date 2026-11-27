import { useState, useEffect, useRef, useCallback } from 'react';
import { useCartEditor } from '../context/CartEditorContext';
import { Icon, Button } from '@shopify/polaris';
import {
  CartIcon, DesktopIcon, MobileIcon,
  GiftCardFilledIcon, DeliveryFilledIcon, StarFilledIcon, RewardIcon,
} from '@shopify/polaris-icons';
import { PreviewLockBadge } from './plan/PlanGate';
import PreviewCartItems from './PreviewCartItems';
import { AnnouncementRotator } from './AnnouncementRotator';
import { getUnlockedRewards, getPreviewTotals } from '../utils/preview-cart';
import { useCurrency } from './CurrencyContext';
import { fillPriceTags } from '../utils/price-tags.shared';
import { sanitizeContinueShopping, continueShoppingStyle } from '../utils/continue-shopping.shared.js';
import { sanitizeDrawerLayout } from '../utils/drawer-layout.shared.js';
import { couponIconHtml, couponSubtitleStyle, drawerCouponLayout, RUPEE_GLYPH_PATHS, RUPEE_GLYPH_VIEWBOX } from '../utils/coupon-style.shared.js';
import { bannerSlot, bannerSources, bannerVisible } from '../utils/cart-banner.shared';
import { footerExtras } from '../utils/cart-footer-extras.shared';
import { drawerThemeCss, sanitizeDrawerTheme } from '../utils/drawer-theme.shared.js';
import { SECTION_LABELS as ARRANGE_LABELS, deriveSectionOrder, moveSection, sanitizeSectionOrder } from '../utils/section-order.shared.js';
import { milestonePositions, progressFill, fillMoneyTag } from '../utils/progress-layout.shared.js';
// The storefront drawer's own stylesheet for item rows, pricing summary and the
// image banner, so the preview draws them exactly like the live drawer. Linked
// from the app's /brix_cart_ui.css route, never imported from extensions/
// (see app/routes/brix_cart_ui[.]css.jsx for why).
const CART_UI_STYLESHEET = '/brix_cart_ui.css';


const SECTION_LABELS = {
  design: 'Design',
  general: 'General',
  header: 'Header',
  announcements: 'Announcements',
  imageBanner: 'Image Banner',
  progressBar: 'Progress Bar',
  couponSlider: 'Coupon Slider',
  upsellProducts: 'Upsell Products',
  countdownTimer: 'Countdown Timer',
  emptyCart: 'Empty Cart',
  checkoutButton: 'Checkout Button',
  paymentCards: 'Cards',
  trustBadges: 'Trust Badges',
  customCSS: 'Custom CSS',
};

const POSITIONED_SECTIONS = {
  progressBar: 'position',
  couponSlider: 'position',
  upsellProducts: 'position',
};

function getPositionLabel(position) {
  if (position === 'top') return 'Top';
  if (position === 'bottom') return 'Bottom';
  return '';
}

function getSectionLabel(section, body) {
  const baseLabel = SECTION_LABELS[section] ?? section;
  const positionKey = POSITIONED_SECTIONS[section];
  if (!positionKey) return baseLabel;

  const sectionState = body?.[section];
  const positionLabel = getPositionLabel(sectionState?.[positionKey]);
  return positionLabel ? `${baseLabel} - ${positionLabel}` : baseLabel;
}

// Polaris' icon set has no actual gem/diamond icon, so the storefront widget
// (extensions/brix-storefront/assets/cart_drawer.js, CC_ICON_PRESETS.diamond)
// ships its own diamond-shaped path. Mirror that exact path here so the
// admin preview matches what customers actually see.
function DiamondIcon({ width = '13', height = '13', fill = 'currentColor' }) {
  return (
    <svg viewBox="0 0 24 24" width={width} height={height} fill={fill}>
      <path d="M19 3H5L2 9l10 12L22 9l-3-6zM9.62 8l1.5-3h1.76l1.5 3H9.62zM11 10v6.68L5.44 10H11zm2 0h5.56L13 16.68V10zM19.26 8h-2.65l-1.5-3h2.65l1.5 3zM6.24 5h2.65l-1.5 3H4.74l1.5-3z" />
    </svg>
  );
}

// The ₹ sign: the same paths as the storefront's CC_ICON_PRESETS.rupee.
function RupeeIcon({ width = '13', height = '13', fill = 'currentColor' }) {
  // eslint-disable-next-line react/no-danger -- fixed built-in SVG paths
  return <svg viewBox={RUPEE_GLYPH_VIEWBOX} width={width} height={height} fill={fill} dangerouslySetInnerHTML={{ __html: RUPEE_GLYPH_PATHS }} />;
}

export const TIER_ICON_MAP = {
  gift: GiftCardFilledIcon,
  shipping: DeliveryFilledIcon,
  star: StarFilledIcon,
  trophy: RewardIcon,
  diamond: DiamondIcon,
  rupee: RupeeIcon,
};

const MOCK_PREVIEW_COUPONS = [
  {
    id: 'preview-1', code: 'SAVE20', labelText: 'SAVE20', description: '20% off your order',
    bgColor: '#1a9de0', textColor: '#ffffff', icon: 'discount', borderRadius: 8,
    buttonText: 'Copy', buttonBgColor: '#000000', buttonTextColor: '#ffffff',
  },
  {
    id: 'preview-2', code: 'FREESHIP', labelText: 'FREESHIP', description: 'Free shipping',
    bgColor: '#059669', textColor: '#ffffff', icon: 'shipping', borderRadius: 8,
    buttonText: 'Copy', buttonBgColor: '#000000', buttonTextColor: '#ffffff',
  },
];

const CART_TOTAL = 489;

const BRAND = '#1a9de0';

// One part of the drawer in the "Arrange sections" mode: it carries its CSS
// `order` (when the merchant has arranged them) and, while arranging, can be
// dragged onto another part of the same area (top bars / body / footer).
function ArrangeItem({ zone, k, lists, order, dragRef, onMove, children, style }) {
  const [dragging, setDragging] = useState(false);
  const num = order ? order[zone].indexOf(k) + 1 : undefined;
  return (
    <div
      draggable
      data-arrange-key={k}
      onDragStart={(e) => { dragRef.current = { zone, key: k }; setDragging(true); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', k); } catch (err) { /* some browsers refuse; the drag still works */ } }}
      // Live sorting: the part moves as soon as the pointer passes the middle of
      // another part, so there is no exact drop spot to hit (thin parts like the
      // announcement bar are as easy as tall ones).
      onDragOver={(e) => {
        const d = dragRef.current;
        if (!d || d.zone !== zone) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (d.key === k) return;
        const list = lists[zone];
        const from = list.indexOf(d.key);
        const to = list.indexOf(k);
        const r = e.currentTarget.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        if ((from < to && e.clientY >= mid) || (from > to && e.clientY <= mid)) onMove(zone, d.key, k);
      }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); dragRef.current = null; setDragging(false); }}
      onDragEnd={() => { dragRef.current = null; setDragging(false); }}
      style={{ order: num, flexShrink: 0, position: 'relative', opacity: dragging ? 0.5 : 1, ...style }}
    >
      {children}
    </div>
  );
}

function HighlightZone({ sectionId, activeSection, label, children, className, style, onSectionClick }) {
  const [hovered, setHovered] = useState(false);
  const ids = Array.isArray(sectionId) ? sectionId : [sectionId];
  const primaryId = ids[0];
  const isActive = activeSection !== '' && ids.includes(activeSection);
  const highlightLabel = label ?? SECTION_LABELS[activeSection] ?? activeSection;
  const hoverLabel = SECTION_LABELS[primaryId] ?? primaryId;

  return (
    <div
      className={className ?? ''}
      style={{
        position: 'relative',
        cursor: 'pointer',
        outline: isActive
          ? `2px solid ${BRAND}`
          : hovered ? `2px dashed ${BRAND}` : '2px solid transparent',
        outlineOffset: -2,
        background: isActive
          ? `rgba(26,157,224,0.06)`
          : hovered ? `rgba(26,157,224,0.03)` : undefined,
        transition: 'outline 0.12s, background 0.12s',
        ...style,
      }}
      onClick={(e) => { e.stopPropagation(); onSectionClick?.(primaryId); }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Section label: a normal-flow row above the content, not an absolute
          overlay. An overlay either sits on top of the section's own text
          (hides it, e.g. "Recommended For You") or — if pushed outside the
          box to avoid that — gets clipped whenever the section is scrolled
          to the very top of the drawer's scroll area (no room above it to
          render into). A real in-flow row has neither problem: it always
          pushes content down instead of covering it, and it can't be
          clipped by a scroll boundary since it's part of the same
          scrollable content, on every device and preview size. */}
      {(isActive || hovered) && (
        <div style={{ background: isActive ? BRAND : 'rgba(26,157,224,0.9)', color: '#fff', fontSize: 9, fontWeight: 700, padding: '3px 7px', lineHeight: '14px', letterSpacing: '0.5px', textTransform: 'uppercase', pointerEvents: 'none' }}>
          {isActive ? highlightLabel : hoverLabel}
        </div>
      )}

      {children}
    </div>
  );
}

function CouponTimerDisplay({ coupon }) {
  const totalSeconds = (coupon.timerHours ?? 0) * 3600 + (coupon.timerMinutes ?? 15) * 60;
  const [remaining, setRemaining] = useState(totalSeconds);

  useEffect(() => { setRemaining(totalSeconds); }, [totalSeconds]);

  useEffect(() => {
    if (remaining <= 0) return;
    const interval = setInterval(() => setRemaining((r) => Math.max(0, r - 1)), 1000);
    return () => clearInterval(interval);
  }, [remaining]);

  const h = Math.floor(remaining / 3600);
  const m = Math.floor((remaining % 3600) / 60);
  const s = remaining % 60;
  const pad = (n) => String(n).padStart(2, '0');
  const expired = remaining <= 0;

  const bgColor = coupon.timerBgColor ?? '#fef2f2';
  const textColor = coupon.timerTextColor ?? '#991b1b';
  const accentColor = coupon.timerAccentColor ?? '#dc2626';
  const timerLabel = coupon.timerLabel ?? 'Offer expires in';
  const expiredLabel = coupon.timerExpiredLabel ?? 'Offer expired!';

  return (
    <div style={{ marginTop: '5px', backgroundColor: bgColor, borderRadius: '4px', padding: '3px 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
      <span style={{ fontSize: '8px', color: textColor, fontWeight: 500, lineHeight: 1.3 }}>
        {expired ? expiredLabel : timerLabel}
      </span>
      {!expired && (
        <span style={{ fontSize: '9px', color: accentColor, fontWeight: 700, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
          {h > 0 && `${pad(h)}:`}{pad(m)}:{pad(s)}
        </span>
      )}
    </div>
  );
}

// Mirrors extensions/brix-storefront/assets/cart_drawer_inline.js's
// #cc-countdown-bar + startCountdownTicker(): a fixed bar below the
// announcement, showing hours only once nonzero, ticking down every second.
// 'loop' mode starts again from the full duration each time it hits zero.
// padY: Phone layout's countdown padding in the phone frame.
function CountdownTimerPreview({ countdown, padY = 8 }) {
  const totalSeconds = (countdown.hours ?? 0) * 3600 + (countdown.minutes ?? 15) * 60;
  const isLoop = countdown.mode === 'loop';
  const [remaining, setRemaining] = useState(totalSeconds);

  useEffect(() => { setRemaining(totalSeconds); }, [totalSeconds, isLoop]);

  useEffect(() => {
    if (remaining <= 0) return;
    const interval = setInterval(() => setRemaining((r) => (r <= 1 && isLoop ? totalSeconds : Math.max(0, r - 1))), 1000);
    return () => clearInterval(interval);
  }, [remaining, isLoop, totalSeconds]);

  const h = Math.floor(remaining / 3600);
  const m = Math.floor((remaining % 3600) / 60);
  const s = remaining % 60;
  const pad = (n) => String(n).padStart(2, '0');
  const expired = remaining <= 0;

  return (
    <div style={{ padding: `${padY}px 16px`, backgroundColor: countdown.bgColor, color: countdown.textColor, fontSize: '13px', textAlign: 'center', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', flexWrap: 'wrap' }}>
      <span>{expired ? countdown.expiredLabel : countdown.label}</span>
      {!expired && (
        <span style={{ color: countdown.accentColor, fontWeight: 800, letterSpacing: '0.5px', fontVariantNumeric: 'tabular-nums' }}>
          {h > 0 && `${pad(h)}:`}{pad(m)}:{pad(s)}
        </span>
      )}
      {countdown.couponMode === 'manual' && countdown.couponCode && (
        <span style={{ opacity: 0.85 }}>· Use code <strong>{countdown.couponCode}</strong></span>
      )}
    </div>
  );
}

// How long a tier's own completion message stays on screen (replacing the
// "You're X left..." progress message, plus that tier's confetti if
// enabled) before auto-advancing to the next incomplete tier. Mirrors the
// storefront widget's own celebration queue exactly (extensions/brix-storefront/
// assets/cart_drawer_inline.js) — kept as one named constant in each file
// since the two run in genuinely separate JS runtimes (this is a bundled
// React admin page; that's a standalone script tag on the storefront) and
// can't literally share a module.
const TIER_CELEBRATION_DURATION_MS = 2500;

// Fills a merchant-authored Progress Message template with the current
// remaining amount/item count/target. Unrecognized placeholders (or none at
// all) are left exactly as typed — never throws. Same as the storefront's
// fillProgressMessageTemplate: a sign typed before {amount} isn't doubled.
function fillProgressMessageTemplate(template, { amountStr, itemsStr, targetStr }) {
  return fillMoneyTag(fillMoneyTag(template, '{amount}', amountStr), '{target}', targetStr)
    .replace(/\{items\}/g, itemsStr);
}

// phone: Design → Layout for the device shown; the message is drawn at the
// preview's text scale (13px for the storefront's 14 on phones, 15 on desktop).
function ProgressBarPreview({ pb, lockBadge, cartTotal, cartCount, phone = null, headBase = 14 }) {
  const headSize = phone ? `${Math.round(phone.progressHeadingSize * 13 / headBase)}px` : '13px';
  const { symbol: currencySymbol, formatMoney } = useCurrency();
  const isCount = pb.mode === 'count';
  // A tier with no (or zero/negative) minimum spend can't be placed on the
  // track — it would divide-by-zero the fill % and stack every marker at
  // the same position, producing an overlapping, garbled render. Treat
  // those as "not configured yet" rather than rendering a broken bar.
  // Sorted ascending: positioning below assumes the last tier holds the
  // highest threshold (maxThreshold), and caps every tier's % at 100 — if
  // tiers aren't already in ascending order (e.g. an earlier tier was
  // edited to a value at/above the "last" one), multiple markers clamp to
  // the same 100% spot and their labels overlap. The storefront widget
  // already sorts tiers before rendering; mirror that here.
  const tiers = (pb.tiers || [])
    .filter((t) => Number(t.minimumSpend) > 0)
    .slice()
    .sort((a, b) => a.minimumSpend - b.minimumSpend);
  const currentValue = isCount ? cartCount : cartTotal;

  // Per-tier completion celebration: the moment a tier is newly crossed, its
  // own completion message (+ confetti, if enabled for that tier) briefly
  // replaces the "You're X left..." progress message, then auto-advances to
  // the next incomplete tier. Declared before the early return below since
  // hooks must run unconditionally on every render. Keyed off a stable
  // signature (not the `tiers` array reference, which is rebuilt fresh every
  // render) so the effect only re-evaluates when a tier's id or threshold
  // actually changes.
  const tiersSignature = tiers.map((t) => `${t.id}:${t.minimumSpend}`).join('|');
  const hasNextTier = tiers.some((t) => currentValue < t.minimumSpend);
  const [celebratingTierId, setCelebratingTierId] = useState(null);
  const celebratedRef = useRef(new Set());
  const queueRef = useRef([]);

  useEffect(() => {
    const newlyCompleted = tiers.filter((t) => currentValue >= t.minimumSpend && !celebratedRef.current.has(t.id));
    newlyCompleted.forEach((t) => {
      celebratedRef.current.add(t.id);
      if (celebratingTierId !== t.id && !queueRef.current.includes(t.id)) queueRef.current.push(t.id);
    });
    // A tier whose target the merchant just raised past the mock cart total
    // drops out of "completed" — clear it (and its celebration, if it's the
    // one currently showing) so crossing it again later re-celebrates
    // instead of staying silently marked as already-shown.
    Array.from(celebratedRef.current).forEach((id) => {
      const t = tiers.find((x) => x.id === id);
      if (t && currentValue < t.minimumSpend) {
        celebratedRef.current.delete(id);
        if (celebratingTierId === id) setCelebratingTierId(null);
      }
    });
    if (!celebratingTierId && queueRef.current.length > 0) {
      setCelebratingTierId(queueRef.current.shift());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiersSignature, currentValue]);

  // Only auto-advances while there's a genuine next incomplete tier to move
  // on to — if this is the last tier overall (nothing left to unlock), its
  // completion message becomes the permanent resting state instead of a
  // transient one (matches "Completion Message belongs to each individual
  // Tier": there's no separate bar-level "all done" message to fall back
  // to), so no timer is set here and only a cart-value change (the effect
  // above) clears it.
  useEffect(() => {
    if (!celebratingTierId || !hasNextTier) return undefined;
    const timer = setTimeout(() => {
      setCelebratingTierId(queueRef.current.length > 0 ? queueRef.current.shift() : null);
    }, TIER_CELEBRATION_DURATION_MS);
    return () => clearTimeout(timer);
  }, [celebratingTierId, hasNextTier]);

  if (!tiers.length) {
    return (
      <div className="cart-preview-progress">
        <div style={{ textAlign: 'center', padding: '16px 12px', border: '1.5px dashed #d1d5db', borderRadius: '8px', background: '#f9fafb' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#6b7280' }}>Progress bar needs setup</div>
          <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px' }}>
            Add a {isCount ? 'minimum item count' : `minimum spend (${currencySymbol})`} greater than {isCount ? '0' : `${currencySymbol}0`} to at least one reward tier to preview it here.
          </div>
        </div>
      </div>
    );
  }

  const colors = pb.colors || {};
  const bgColor = colors.background || '#e5e7eb';
  const fillColor = colors.fill || '#10b981';
  const iconColor = colors.icon || '#2563eb';
  const msgColor = colors.message || '#10b981';
  // Milestones at least 20% apart, the fill drawn against the same positions
  // (like the storefront drawer): close targets used to pile up.
  const msTargets = tiers.map((t) => t.minimumSpend);
  const msPos = milestonePositions(msTargets, 0, 100, 20);
  const fillPct = progressFill(currentValue, msTargets, msPos);
  const nextTier = tiers.find((t) => currentValue < t.minimumSpend);
  // Math.ceil (not round) plus a floor of 1: a fractional remainder like
  // 0.4 must never display as "0 left" while the tier genuinely isn't
  // reached yet.
  const remaining = nextTier ? Math.max(1, Math.ceil(nextTier.minimumSpend - currentValue)) : 0;
  // Money left to spend is shown exactly (e.g. $4.10), like the storefront drawer.
  const remainingSpend = nextTier ? Math.max(0, nextTier.minimumSpend - currentValue) : 0;
  const nextTierLabel = nextTier ? (nextTier.title || nextTier.description || 'your next reward') : '';
  // {amount}/{items}/{target} — {amount} and {items} both resolve to the
  // same remaining value (currency-formatted vs. a bare number respectively;
  // the merchant's own text supplies the unit word for {items}, e.g. "{items}
  // items away"), so using the "wrong" one for the configured progress mode
  // still shows a real number, never breaks. {target} is the tier's full
  // configured threshold, not the remaining amount.
  const progressMessageText = nextTier ? fillProgressMessageTemplate(
    nextTier.progressMessage || `You're {amount} away from unlocking ${nextTierLabel}!`,
    {
      amountStr: isCount ? String(remaining) : formatMoney(remainingSpend),
      itemsStr: String(remaining),
      targetStr: isCount ? String(nextTier.minimumSpend) : formatMoney(nextTier.minimumSpend),
    }
  ) : '';
  const radius = pb.borderRadius;
  // The tier labels below the track need two lines whenever a tier has a
  // title/description — shown both before and after that tier is reached
  // (locked: amount pill + description; unlocked: REACHED pill +
  // description) — otherwise it's a single line (just the pill). Sizing
  // the track's bottom padding to whichever is actually needed avoids
  // reserving dead space for a second line that isn't there.
  const hasTwoLineLabel = tiers.some((t) => t.title || t.description);
  const trackBottomPadding = Math.max(0, (hasTwoLineLabel ? 38 : 26) + (phone ? phone.progressLabelGap - 10 : 0));

  const celebratingTier = celebratingTierId ? tiers.find((t) => t.id === celebratingTierId) : null;

  return (
    <div className="cart-preview-progress" style={{ ...(pb.sticky ? { position: 'sticky', [pb.position === 'bottom' ? 'bottom' : 'top']: 0, zIndex: 5, background: '#fff' } : {}), ...(phone ? { paddingTop: phone.progressPadding, paddingBottom: phone.progressPadding } : {}) }}>
      {/* Badge sits in its own flex row above the message (a sibling in
          normal flow, not an overlay) so it can never render on top of the
          centered message text below it. */}
      {lockBadge && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '6px' }}>{lockBadge}</div>
      )}
      <div style={{ textAlign: 'center', marginBottom: phone ? phone.progressHeadingGap : 8 }}>
        {celebratingTier ? (
          <div style={{ fontSize: headSize, fontWeight: 700, color: msgColor, lineHeight: 1.5 }}>
            {celebratingTier.completionMessage || `Congratulations! You've unlocked ${celebratingTier.title || celebratingTier.description || 'your reward'}!`}
          </div>
        ) : nextTier ? (
          <div style={{ fontSize: headSize, fontWeight: 500, color: msgColor, lineHeight: 1.5 }}>
            {progressMessageText}
          </div>
        ) : (
          <div style={{ fontSize: headSize, fontWeight: 700, color: msgColor }}>{pb.completionMessage || "🎉 You've unlocked free shipping!"}</div>
        )}
      </div>

      <div style={{ position: 'relative', paddingBottom: `${trackBottomPadding}px`, margin: '0 36px' }}>
        <div style={{ height: '8px', borderRadius: `${radius}px`, backgroundColor: bgColor, position: 'relative', overflow: 'visible' }}>
          <div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${fillPct}%`, backgroundColor: fillColor, borderRadius: `${radius}px`, transition: 'width 0.3s ease' }} />
        </div>

        {tiers.map((tier, idx) => {
          const pct = msPos[idx];
          // Label as wide as the space to the nearest milestone allows.
          const gapPct = Math.min(idx > 0 ? pct - msPos[idx - 1] : 100, idx < tiers.length - 1 ? msPos[idx + 1] - pct : 100);
          const labelWidth = Math.max(56, Math.min(90, Math.floor(gapPct * 2.6) - 4));
          const unlocked = currentValue >= tier.minimumSpend;
          const IconComp = TIER_ICON_MAP[tier.icon] ?? GiftCardFilledIcon;
          return (
            <div key={tier.id} style={{ position: 'absolute', left: `${pct}%`, top: '4px', transform: 'translate(-50%, -50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', zIndex: 1 }}>
              <div style={{ width: '24px', height: '24px', borderRadius: '50%', background: unlocked ? fillColor : '#ffffff', border: `2px solid ${fillColor}`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 4px rgba(0,0,0,0.15)', flexShrink: 0 }}>
                <span style={{ color: unlocked ? '#ffffff' : iconColor, display: 'flex', lineHeight: 0 }}>
                  <IconComp width="13" height="13" fill="currentColor" />
                </span>
              </div>
              {/* left:50% + translateX(-50%) centres the label under the icon's midpoint, preventing edge-tier overflow */}
              <div style={{ position: 'absolute', top: '100%', left: '50%', transform: 'translateX(-50%)', marginTop: '6px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                {unlocked ? (
                  <div style={{ fontSize: '7px', fontWeight: 700, color: '#059669', background: '#d1fae5', padding: '1px 5px', borderRadius: '3px', whiteSpace: 'nowrap', letterSpacing: '0.3px' }}>REACHED</div>
                ) : (
                  // "Hide milestone amount" only affects this locked-state
                  // pill — the title/description label below is unaffected.
                  !pb.hideMilestoneAmount && (
                    <div style={{ fontSize: '9px', color: '#374151', background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: '5px', padding: '2px 6px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                      {isCount ? `${tier.minimumSpend}` : formatMoney(tier.minimumSpend)}
                    </div>
                  )
                )}
                {/* Shown in both states now — a merchant's tier title/description is
                    the point of the milestone, not just a post-unlock reward blurb.
                    Full text, wrapped onto as many lines as it needs — never
                    truncated. Needs its own explicit width: this wrapper is a flex
                    column with align-items:center, which shrink-fits children to
                    their content instead of stretching them, so without a width
                    here the text has no real box to wrap against. */}
                {(tier.title || tier.description) && (
                  <div style={{ width: `${labelWidth}px`, fontSize: '8px', color: iconColor, fontWeight: 600, whiteSpace: 'normal', overflowWrap: 'break-word', lineHeight: 1.3, textAlign: 'center' }}>
                    {tier.title || tier.description}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// A coupon card's icon (built-in SVG or own image, size, colour, or hidden),
// the same as the storefront's ccCouponIcon.
function CouponIcon({ coupon, size, color, wrapStyle }) {
  const html = couponIconHtml(coupon, { size, color, defaultIcon: coupon.icon || 'discount' });
  if (!html) return null;
  // eslint-disable-next-line react/no-danger -- built-in SVG or a checked https image
  return <span style={{ display: 'flex', lineHeight: 0, flexShrink: 0, ...wrapStyle }} dangerouslySetInnerHTML={{ __html: html }} />;
}

// Long labels wrap instead of being cut off (same as the storefront).
const WRAP_TEXT = { whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'break-word' };

function CouponCard({ coupon, template, isVertical, minHeight }) {
  const timer = coupon.timerEnabled ? <CouponTimerDisplay coupon={coupon} /> : null;

  if (template === 'minimal-card') {
    return (
      <div style={{ backgroundColor: '#ffffff', borderRadius: `${coupon.borderRadius}px`, border: '1px solid #e5e7eb', borderLeft: `3px solid ${coupon.bgColor}`, padding: '10px 9px', display: 'flex', flexDirection: 'column', gap: '5px', minWidth: 0, flex: 1, minHeight: minHeight || undefined, boxSizing: 'border-box' }}>
        {timer}
        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
          <CouponIcon coupon={coupon} size={14} color={coupon.bgColor} />
          <span style={{ fontSize: '10px', fontWeight: 700, color: coupon.bgColor, letterSpacing: '0.5px', lineHeight: 1.3, ...WRAP_TEXT, flex: 1, minWidth: 0 }}>{coupon.labelText}</span>
        </div>
        {!isVertical && <div style={couponSubtitleStyle(coupon, { fontSize: '9px', color: '#6b7280', lineHeight: 1.3, flex: 1 })}>{coupon.description}</div>}
        {!coupon.textOnly && (<button style={{ marginTop: 'auto', alignSelf: 'center', padding: '3px 4px', borderRadius: '4px', border: `1px solid ${coupon.bgColor}`, backgroundColor: 'transparent', color: coupon.bgColor, fontSize: '9px', fontWeight: 600, cursor: 'pointer', width: '68%', textAlign: 'center' }}>
          {(!coupon.buttonText || coupon.buttonText === 'Apply') ? 'Copy' : coupon.buttonText}
        </button>)}
      </div>
    );
  }

  if (template === 'bold-vibrant') {
    return (
      <div style={{ backgroundColor: coupon.bgColor, borderRadius: `${coupon.borderRadius}px`, padding: '10px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px', minWidth: 0, textAlign: 'center', boxShadow: `0 2px 8px ${coupon.bgColor}55`, flex: 1, minHeight: minHeight || undefined, boxSizing: 'border-box' }}>
        {timer}
        <CouponIcon coupon={coupon} size={20} color={coupon.textColor} />
        <div style={{ fontSize: '11px', fontWeight: 800, color: coupon.textColor, letterSpacing: '1px', lineHeight: 1.3, ...WRAP_TEXT, width: '100%' }}>{coupon.labelText}</div>
        {!isVertical && <div style={couponSubtitleStyle(coupon, { fontSize: '8px', color: coupon.textColor, opacity: 0.85, lineHeight: 1.3, flex: 1 })}>{coupon.description}</div>}
        {!coupon.textOnly && (<button style={{ marginTop: 'auto', padding: '4px 6px', borderRadius: '4px', border: 'none', backgroundColor: coupon.buttonBgColor, color: coupon.buttonTextColor, fontSize: '9px', fontWeight: 700, cursor: 'pointer', width: '68%', textAlign: 'center', letterSpacing: '0.5px' }}>
          {(!coupon.buttonText || coupon.buttonText === 'Apply') ? 'Copy' : coupon.buttonText}
        </button>)}
      </div>
    );
  }

  // classic-banner (default)
  return (
    <div style={{ backgroundColor: coupon.bgColor, color: coupon.textColor, borderRadius: `${coupon.borderRadius}px`, padding: '10px 9px', display: 'flex', flexDirection: 'column', gap: '5px', minWidth: 0, flex: 1, minHeight: minHeight || undefined, boxSizing: 'border-box' }}>
      {timer}
      <div style={{ display: 'flex', flexDirection: isVertical ? 'column' : 'row', alignItems: isVertical ? 'center' : 'flex-start', gap: '5px' }}>
        <CouponIcon coupon={coupon} size={isVertical ? 18 : 14} color={coupon.textColor} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.5px', lineHeight: 1.3, ...WRAP_TEXT }}>{coupon.labelText}</div>
          {!isVertical && <div style={couponSubtitleStyle(coupon, { fontSize: '9px', opacity: 0.85, lineHeight: 1.3 })}>{coupon.description}</div>}
        </div>
      </div>
      {!coupon.textOnly && (<button style={{ marginTop: 'auto', padding: '3px 4px', borderRadius: '4px', border: 'none', backgroundColor: coupon.buttonBgColor, color: coupon.buttonTextColor, fontSize: '9px', fontWeight: 600, cursor: 'pointer', flexShrink: 0, alignSelf: 'center', width: '60%', textAlign: 'center' }}>
        {(!coupon.buttonText || coupon.buttonText === 'Apply') ? 'Copy' : coupon.buttonText}
      </button>)}
    </div>
  );
}

// One coupon on its own fills the full width as a row (icon, label +
// description, button on the right) in its style's colours — nothing to
// slide, so no arrows. Mirrors cart_drawer_inline.js's singleCouponHtml.
function SingleCouponCard({ coupon, template }) {
  const isMinimal = template === 'minimal-card';
  const textColor = isMinimal ? '#111827' : coupon.textColor;
  const accent = isMinimal ? coupon.bgColor : coupon.textColor;
  const cardStyle = isMinimal
    ? { backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderLeft: `3px solid ${coupon.bgColor}` }
    : { backgroundColor: coupon.bgColor, boxShadow: template === 'bold-vibrant' ? `0 2px 8px ${coupon.bgColor}55` : undefined };
  const buttonStyle = isMinimal
    ? { border: `1px solid ${coupon.bgColor}`, backgroundColor: 'transparent', color: coupon.bgColor }
    : { border: 'none', backgroundColor: coupon.buttonBgColor, color: coupon.buttonTextColor };
  return (
    <div style={{ ...cardStyle, color: textColor, borderRadius: `${coupon.borderRadius}px`, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '6px', width: '100%', minWidth: 0, boxSizing: 'border-box' }}>
      {coupon.timerEnabled ? <CouponTimerDisplay coupon={coupon} /> : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
        <CouponIcon coupon={coupon} size={18} color={accent} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '11px', fontWeight: 800, letterSpacing: '0.5px', color: isMinimal ? coupon.bgColor : textColor, lineHeight: 1.3, ...WRAP_TEXT }}>{coupon.labelText}</div>
          {coupon.description && <div style={couponSubtitleStyle(coupon, { fontSize: '9px', opacity: 0.85, lineHeight: 1.35, marginTop: '1px' })}>{coupon.description}</div>}
        </div>
        {!coupon.textOnly && (<button style={{ ...buttonStyle, flexShrink: 0, maxWidth: '45%', padding: '5px 10px', borderRadius: '5px', fontSize: '10px', fontWeight: 700, cursor: 'pointer', lineHeight: 1.25, ...WRAP_TEXT }}>
          {(!coupon.buttonText || coupon.buttonText === 'Apply') ? 'Copy' : coupon.buttonText}
        </button>)}
      </div>
    </div>
  );
}

function CouponSliderPreview({ cs }) {
  const displayCoupons = cs.selectedCoupons.length > 0 ? cs.selectedCoupons : MOCK_PREVIEW_COUPONS;
  const isGrid = drawerCouponLayout(cs) === 'grid';
  const isVertical = cs.alignment === 'vertical';
  const isSingle = displayCoupons.length === 1;
  // Merchant's card size (storefront: cart_drawer_inline.js renderCouponSection).
  const cardWidth = Math.max(100, Math.min(360, Number(cs.cardWidth) || 132));
  const cardMinHeight = Math.max(0, Math.min(200, Number(cs.cardMinHeight) || 0));

  const containerStyle = isSingle
    ? { display: 'flex' }
    : isGrid
      ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }
      : { display: 'flex', gap: '6px', flexWrap: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none' };

  return (
    <div className="cart-preview-coupon-section">
      {cs.sectionTitle && (
        <div style={{ fontSize: `${cs.titleFontSize}px`, fontWeight: 600, color: cs.titleColor, textAlign: cs.titleTextAlign, marginBottom: '8px' }}>
          {cs.sectionTitle}
        </div>
      )}
      <div style={containerStyle}>
        {isSingle ? <SingleCouponCard coupon={displayCoupons[0]} template={cs.template} /> : displayCoupons.map((coupon) => (
          <div key={coupon.id} style={{ minWidth: 0, width: isGrid ? undefined : `${cardWidth}px`, maxWidth: isGrid ? undefined : '85%', flexShrink: isGrid ? undefined : 0, display: 'flex', flexDirection: 'column' }}>
            <CouponCard coupon={coupon} template={cs.template} isVertical={isVertical} minHeight={cardMinHeight} />
          </div>
        ))}
      </div>
    </div>
  );
}

// Resolves the merchant's actual saved product IDs against the real store
// catalog fetched by the loader — the preview must show real products
// (or fall back to the real catalog itself), never generic placeholder items.
function findProductsByIds(allProducts, ids) {
  if (!ids || !ids.length) return [];
  return ids.map((id) => allProducts.find((p) => p.id === id)).filter(Boolean);
}

// "Show product reviews on upsells" has no real review data source anywhere
// in this app (no reviews-app integration, no rating metafield lookup) — the
// toggle is a purely visual cue. Derive a stable-per-product placeholder
// rating from the product id (not Math.random()) so it doesn't reshuffle on
// every re-render.
function mockRating(productId) {
  const str = String(productId || '');
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  const stars = 4 + (hash % 2); // 4 or 5 filled stars
  const count = 8 + (hash % 240);
  return { stars, count };
}

function UpsellReviewStars({ productId }) {
  const { stars, count } = mockRating(productId);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '3px', marginTop: '2px' }}>
      <span style={{ color: '#f5a623', fontSize: '10px', letterSpacing: '1px', lineHeight: 1 }} aria-hidden="true">
        {'★'.repeat(stars)}{'☆'.repeat(5 - stars)}
      </span>
      <span style={{ fontSize: '9px', color: '#6b7280' }}>({count})</span>
    </div>
  );
}

// Variant dropdown on an upsell card, like the storefront's
// (cart_drawer_inline.js ccUpsellVariantSelect): sold-out options are listed
// but can't be picked.
function UpsellVariantSelect({ product, value, onChange, small }) {
  const variants = product.variants || [];
  if (variants.length < 2) return null;
  return (
    <select
      aria-label={`Choose an option for ${product.title}`}
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      style={{ width: '100%', height: small ? 22 : 26, margin: '3px 0', padding: '0 4px', fontSize: small ? 9 : 11, border: '1px solid #d1d5db', borderRadius: 5, background: '#fff', color: '#1e293b' }}
    >
      {variants.map((v) => (
        <option key={v.id} value={v.id} disabled={!v.available}>{v.title}{v.available ? '' : ' (Sold out)'}</option>
      ))}
    </select>
  );
}

function UpsellPreview({ upsell, checkoutBg, checkoutText, allProducts, lockBadge, onAdd, phone = false }) {
  const { formatMoney } = useCurrency();
  // Chosen variant per product; default = first in-stock variant.
  const [picked, setPicked] = useState({});
  const rowRef = useRef(null);
  const variantOf = (product) => {
    const variants = product.variants || [];
    return variants.find((v) => v.id === picked[product.id]) || variants.find((v) => v.available) || variants[0] || null;
  };
  const addProduct = (product) => (e) => { e.stopPropagation(); onAdd?.({ ...product, price: variantOf(product)?.price ?? product.price }); };
  const pickVariant = (product) => (id) => setPicked((prev) => ({ ...prev, [product.id]: id }));
  // Manual rules show every selected product; only AI mode is capped by limit.
  // Mirror the storefront so the preview count matches what customers see.
  // Shopify recommendations mode has no picks: sample store products stand in
  // for what Shopify would recommend (the preview can't ask Shopify).
  const manualIds = upsell.useAI && upsell.upsellMode === 'shopify'
    ? []
    : (upsell.manualRules || []).flatMap((r) => r.upsellProductIds || r.upsellProducts || []);
  const count = upsell.useAI ? (upsell.limit || 3) : (manualIds.length || upsell.limit || 3);
  const resolved = findProductsByIds(allProducts, manualIds);
  // No specific selection yet (e.g. AI mode, or rule not configured) — show
  // real catalog products instead of the merchant's actual pick, still real
  // store data rather than a fake placeholder.
  // Sold-out picks: hidden, or (default) their spot filled. The storefront
  // fills it with Shopify's related products; the preview can't ask Shopify
  // for those, so it shows other in-stock store products in their place.
  const inStock = (p) => p.available !== false;
  let products = (resolved.length ? resolved : allProducts.filter(inStock)).slice(0, Math.max(1, count));
  if (products.some((p) => !inStock(p))) {
    const kept = products.filter(inStock);
    if (upsell.soldOutBehavior !== 'hide') {
      const fill = allProducts.filter((p) => inStock(p) && !kept.some((k) => k.id === p.id) && !manualIds.includes(p.id));
      products = kept.concat(fill.slice(0, products.length - kept.length));
    } else {
      products = kept;
    }
  }
  const isHorizontal = upsell.direction === 'horizontal';
  const isGrid = upsell.layout === 'grid';
  // Slider (one product at a time): storefront cc-upsell-card--row.
  const isListSlider = upsell.layout === 'carousel' && upsell.listSlider === true;
  const formatPrice = (p) => formatMoney(Number(p || 0));
  // Same colours as the storefront (cart_drawer_inline.js renderUpsell).
  const ownButton = upsell.useCheckoutButtonColors === false;
  const btnBg = ownButton ? (upsell.buttonColor || '#111827') : checkoutBg;
  const btnText = ownButton ? (upsell.buttonTextColor || '#ffffff') : checkoutText;
  const titleColor = upsell.productTitleColor || '#1e293b';
  const priceColor = upsell.priceColor || '#10b981';

  // Slider in the phone view: no arrows, full width, moves on its own like
  // the storefront (cart_drawer_inline.js ccAutoSlideUpsell); a touch pauses it.
  const autoSlide = phone && isListSlider && products.length >= 2;
  const pausedUntil = useRef(0);
  useEffect(() => {
    if (!autoSlide) return undefined;
    const t = setInterval(() => {
      const el = rowRef.current;
      if (!el || Date.now() < pausedUntil.current) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 5) return;
      const step = el.clientWidth + 8;
      el.scrollTo({ left: el.scrollLeft + step > max + 5 ? 0 : el.scrollLeft + step, behavior: 'smooth' });
    }, 3500);
    return () => clearInterval(t);
  }, [autoSlide]);

  return (
    <div className="cart-preview-upsell-section">
      {/* Title always gets its own full-width row so its alignment (left/
          center/right) isn't fighting for space with the badge — sharing a
          row with the badge made the title's available width shrink
          unpredictably and forced awkward wraps. The badge gets its own row
          underneath instead, so both stay legible regardless of title
          length or alignment. */}
      <div className="cart-preview-upsell-title" style={{ color: upsell.titleColor, textAlign: upsell.titleAlign || 'left' }}>{upsell.title}</div>
      {lockBadge && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>{lockBadge}</div>
      )}
      {isListSlider ? (
        // One full-width row per slide (picture, name + price + size, Add),
        // arrows outside it in the side padding; mirrors cart_drawer_inline.js.
        <div style={{ position: 'relative', padding: products.length >= 2 && !phone ? '0 22px' : 0 }}>
          {products.length >= 2 && !phone && ['left', 'right'].map((side) => (
            <button
              key={side}
              type="button"
              aria-label={side === 'left' ? 'Scroll left' : 'Scroll right'}
              onClick={(e) => { e.stopPropagation(); const el = rowRef.current; if (el) el.scrollBy({ left: (side === 'left' ? -1 : 1) * (el.clientWidth + 8), behavior: 'smooth' }); }}
              style={{ position: 'absolute', top: '50%', transform: 'translateY(-50%)', [side]: -4, zIndex: 2, width: 24, height: 24, borderRadius: '50%', border: '1px solid #e2e8f0', background: '#fff', color: '#64748b', fontSize: 12, lineHeight: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, boxShadow: '0 1px 3px rgba(0,0,0,.08)' }}
            >{side === 'left' ? '←' : '→'}</button>
          ))}
          <div ref={rowRef} data-upsell-slider="list" onPointerDown={() => { pausedUntil.current = Date.now() + 6000; }} style={{ display: 'flex', gap: '8px', flexWrap: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none', scrollSnapType: 'x mandatory' }}>
            {products.map((product) => (
              <div key={product.id} data-upsell-card="row" style={{ flex: '0 0 100%', minWidth: 0, scrollSnapAlign: 'start', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: '9px', padding: '7px 8px', background: '#fff', border: '1px solid #e1e3e5', borderRadius: '9px' }}>
                <div style={{ width: '44px', height: '44px', flexShrink: 0, borderRadius: '6px', backgroundColor: '#f1f2f3', ...(product.image ? { backgroundImage: `url(${product.image})`, backgroundSize: 'contain', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' } : {}) }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '11px', fontWeight: 600, lineHeight: 1.3, color: titleColor, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{product.title}</div>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: priceColor, marginTop: '2px' }}>{formatPrice(variantOf(product)?.price ?? product.price)}</div>
                  <UpsellVariantSelect product={product} value={variantOf(product)?.id} onChange={pickVariant(product)} small />
                  {upsell.showReviews && <UpsellReviewStars productId={product.id} />}
                </div>
                <button onClick={addProduct(product)} style={{ flexShrink: 0, padding: '6px 10px', borderRadius: '6px', border: 'none', fontSize: '10px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', backgroundColor: btnBg, color: btnText }}>
                  {upsell.buttonText}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : isHorizontal ? (
        <div style={{ position: 'relative' }}>
        {/* ‹ › on the left and right edges of the row (like the storefront), only when it can scroll */}
        {!isGrid && products.length > 2 && ['left', 'right'].map((side) => (
          <button
            key={side}
            type="button"
            aria-label={side === 'left' ? 'Scroll left' : 'Scroll right'}
            onClick={(e) => { e.stopPropagation(); rowRef.current?.scrollBy({ left: side === 'left' ? -120 : 120, behavior: 'smooth' }); }}
            style={{ position: 'absolute', top: '50%', transform: 'translateY(-50%)', [side]: -8, zIndex: 2, width: 24, height: 24, borderRadius: '50%', border: '1px solid #e2e8f0', background: '#fff', color: '#64748b', fontSize: 12, lineHeight: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, boxShadow: '0 1px 3px rgba(0,0,0,.08)' }}
          >{side === 'left' ? '←' : '→'}</button>
        ))}
        <div ref={rowRef} style={isGrid ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px' } : { display: 'flex', gap: '7px', flexWrap: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none' }}>
          {products.map((product) => (
            <div key={product.id} style={{ flexShrink: isGrid ? undefined : 0, width: isGrid ? undefined : '100px', border: '1px solid #e1e3e5', borderRadius: '7px', overflow: 'hidden', backgroundColor: '#fff', display: 'flex', flexDirection: 'column' }}>
              <div style={{ height: '70px', backgroundColor: '#f1f2f3', backgroundImage: product.image ? `url(${product.image})` : undefined, backgroundSize: 'contain', backgroundRepeat: 'no-repeat', backgroundPosition: 'center', flexShrink: 0 }} />
              <div style={{ padding: '5px 6px', display: 'flex', flexDirection: 'column', flex: 1 }}>
                <div style={{ fontSize: '10px', fontWeight: 500, lineHeight: 1.3, marginBottom: '3px', color: titleColor, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{product.title}</div>
                <div style={{ fontSize: '11px', color: priceColor, fontWeight: 700 }}>{formatPrice(variantOf(product)?.price ?? product.price)}</div>
                <UpsellVariantSelect product={product} value={variantOf(product)?.id} onChange={pickVariant(product)} small />
                {upsell.showReviews && <UpsellReviewStars productId={product.id} />}
                <button onClick={addProduct(product)} style={{ marginTop: 'auto', paddingTop: '5px', width: '100%', padding: '4px', borderRadius: '4px', border: 'none', backgroundColor: btnBg, color: btnText, fontSize: '10px', fontWeight: 600, cursor: 'pointer' }}>
                  {upsell.buttonText}
                </button>
              </div>
            </div>
          ))}
        </div>
        </div>
      ) : isGrid ? (
        // Vertical + Grid = the storefront's one column of cards
        // (cart_drawer_inline.js cc-layout-grid: picture on top, name, size,
        // price and Add on one row), at the preview's two-thirds scale.
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '8px' }}>
          {products.map((product) => (
            <div key={product.id} data-upsell-card="grid" style={{ border: '1px solid #e1e3e5', borderRadius: '8px', background: '#fff', padding: '8px', display: 'flex', flexDirection: 'column' }}>
              <div style={{ width: '66px', height: '66px', marginBottom: '6px', backgroundColor: '#f8fafc', borderRadius: '6px', flexShrink: 0, ...(product.image ? { backgroundImage: `url(${product.image})`, backgroundSize: 'contain', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' } : {}) }} />
              <div style={{ fontSize: '10px', fontWeight: 700, lineHeight: 1.2, marginBottom: '4px', color: titleColor }}>{product.title}</div>
              <UpsellVariantSelect product={product} value={variantOf(product)?.id} onChange={pickVariant(product)} small />
              {upsell.showReviews && <UpsellReviewStars productId={product.id} />}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '4px' }}>
                <div style={{ fontSize: '11px', fontWeight: 800, color: priceColor }}>{formatPrice(variantOf(product)?.price ?? product.price)}</div>
                <button onClick={addProduct(product)} style={{ padding: '3px 8px', borderRadius: '4px', border: 'none', fontSize: '9px', fontWeight: 600, cursor: 'pointer', backgroundColor: btnBg, color: btnText }}>
                  {upsell.buttonText}
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        // Vertical + Carousel = the storefront's tall product cards sliding
        // sideways (cart_drawer_inline.js cc-upsell-card--v: 176px cards,
        // 100px picture, centred name and price, full-width button at the
        // bottom), at the preview's two-thirds scale, with the edge arrows.
        <div style={{ position: 'relative' }}>
          {products.length >= 2 && ['left', 'right'].map((side) => (
            <button
              key={side}
              type="button"
              aria-label={side === 'left' ? 'Scroll left' : 'Scroll right'}
              onClick={(e) => { e.stopPropagation(); rowRef.current?.scrollBy({ left: side === 'left' ? -126 : 126, behavior: 'smooth' }); }}
              style={{ position: 'absolute', top: '50%', transform: 'translateY(-50%)', [side]: -8, zIndex: 2, width: 24, height: 24, borderRadius: '50%', border: '1px solid #e2e8f0', background: '#fff', color: '#64748b', fontSize: 12, lineHeight: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, boxShadow: '0 1px 3px rgba(0,0,0,.08)' }}
            >{side === 'left' ? '←' : '→'}</button>
          ))}
          <div ref={rowRef} data-upsell-slider="vertical" style={{ display: 'flex', gap: '9px', flexWrap: 'nowrap', overflowX: 'auto', scrollbarWidth: 'none', scrollSnapType: 'x proximity', padding: '2px 1px 4px' }}>
            {products.map((product) => (
              <div key={product.id} data-upsell-card="vertical" style={{ width: '118px', minHeight: '196px', flexShrink: 0, scrollSnapAlign: 'start', boxSizing: 'border-box', padding: '10px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: '11px', boxShadow: '0 2px 7px rgba(0,0,0,.06)', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
                <div style={{ width: '66px', height: '66px', marginBottom: '8px', flexShrink: 0, backgroundColor: '#f1f2f3', borderRadius: '6px', ...(product.image ? { backgroundImage: `url(${product.image})`, backgroundSize: 'contain', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' } : {}) }} />
                <div style={{ fontSize: '10px', fontWeight: 600, lineHeight: 1.3, color: titleColor, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', width: '100%' }}>{product.title}</div>
                <div style={{ fontSize: '11px', fontWeight: 800, color: priceColor, marginTop: '4px' }}>{formatPrice(variantOf(product)?.price ?? product.price)}</div>
                <UpsellVariantSelect product={product} value={variantOf(product)?.id} onChange={pickVariant(product)} small />
                {upsell.showReviews && <UpsellReviewStars productId={product.id} />}
                <div style={{ flex: 1 }} />
                <button onClick={addProduct(product)} style={{ width: '100%', marginTop: '6px', padding: '6px 4px', borderRadius: '999px', border: 'none', fontSize: '10px', fontWeight: 700, cursor: 'pointer', backgroundColor: btnBg, color: btnText }}>
                  {upsell.buttonText}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Cart Image Banner in the preview. Same markup and stylesheet as the
// storefront (cart_drawer_inline.js renderBannerHtml); the preview has no real
// screen size, so the device switch picks the desktop or mobile image.
function PreviewImageBanner({ banner, device, editing }) {
  const src = bannerVisible(banner) ? bannerSources(banner.desktopImage, banner.mobileImage) : null;
  if (!src) {
    if (!editing) return null;
    return (
      <div style={{ margin: '8px 10px', padding: '18px 12px', border: '1.5px dashed #c9cccf', borderRadius: 12, textAlign: 'center', fontSize: 12, color: '#6d7175', background: '#fafbfb' }}>
        {banner.enabled ? 'Add an image to show the banner here' : 'Image banner is off'}
      </div>
    );
  }
  return (
    <div style={{ padding: `${banner.marginTop ?? 12}px 10px ${banner.marginBottom ?? 12}px` }}>
      <div className="bxcd-banner">
        <img src={device === 'mobile' ? src.mobile : src.desktop} alt={banner.alt || ''} />
      </div>
    </div>
  );
}

export function CartPreview({ onSave, onDiscard, isDirty, saveStatus = 'idle' }) {
  const { previewMode, setPreviewMode, previewDevice, setPreviewDevice, activeSection, navigateToSection, header, body, footer, settings, allProducts } = useCartEditor();
  const cardsHtml = footerExtras.cardsHtml(footerExtras.cardsConfig(footer.paymentCards));
  const trustCfg = footerExtras.trustConfig(footer.trustBadges);
  const trustHtml = footerExtras.trustHtml(trustCfg);
  const trustAbove = trustCfg.placement === 'above';
  // The preview draws the drawer smaller than the storefront (13px text and
  // 11px padding for the storefront's 15 / 16); the Checkout button's text
  // size and height keep that ratio.
  const checkoutPreview = (() => {
    const cb = footer.checkoutButton;
    const font = Math.max(12, Math.min(22, Number(cb.fontSize) || 15));
    const padY = Math.max(8, Math.min(28, Number(cb.paddingY) || 16));
    return {
      font: Math.round(font * 13 / 15 * 10) / 10,
      padY: Math.round(padY * 11 / 16),
      swipeH: Math.round((20 + padY * 2) * 44 / 52),
      swipeFont: Math.round((Math.max(12, font - 2)) * 12 / 13 * 10) / 10,
    };
  })();
  // "Continue shopping" next to Checkout (Checkout Button section), at the
  // preview's 13/15 scale; the gap is on the side facing Checkout.
  const continueShopping = sanitizeContinueShopping(footer.checkoutButton.continueShopping);
  const continueButton = (
    <button
      type="button"
      onClick={(e) => e.stopPropagation()}
      style={{ ...continueShoppingStyle(continueShopping, 13 / 15), [continueShopping.placement === 'above' ? 'marginBottom' : 'marginTop']: 8 }}
    >
      {continueShopping.text}
    </button>
  );
  const { symbol: currencySymbol, formatMoney } = useCurrency();

  const designTheme = settings.design?.theme;
  const isDarkTheme = designTheme === "dark";
  // Colour theme (Design → Colour theme): the drawer's background, one colour or a mix.
  const themeCss = drawerThemeCss(sanitizeDrawerTheme(footer.checkoutButton.theme));
  const drawerBg = themeCss ? themeCss.background : (isDarkTheme ? "#1a1a2e" : "#ffffff");
  const drawerTextColor = themeCss ? themeCss.color : (isDarkTheme ? "#e0e0e0" : "#1a1a1a");
  const previewRootRef = useRef(null);
  const isDesktop = previewDevice === 'desktop';
  const isEmpty = previewMode === 'empty';
  // Design → Layout for the device shown (drawer-layout.shared.js), drawn
  // like the storefront; folded price details open on Details. The desktop
  // frame is too narrow for the drawer's px width, so only the phone width (%)
  // is drawn.
  const lay = sanitizeDrawerLayout(isDesktop ? footer.checkoutButton.desktopLayout : footer.checkoutButton.phoneLayout, isDesktop ? 'desktop' : 'phone');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const showDetails = !lay.foldSummary || summaryOpen;
  const activeSectionLabel = getSectionLabel(activeSection, body);

  // Replay animation each time the animation setting changes
  const [animKey, setAnimKey] = useState(0);
  const prevAnimRef = useRef(settings.design?.animation);
  useEffect(() => {
    if (settings.design?.animation !== prevAnimRef.current) {
      prevAnimRef.current = settings.design?.animation;
      setAnimKey((k) => k + 1);
    }
  }, [settings.design?.animation]);

  const replayAnimation = useCallback(() => setAnimKey((k) => k + 1), []);

  const animation = settings.design?.animation ?? 'slide';
  const animClass = animation !== 'none' ? `cart-preview-anim-${animation}` : '';

  const pb = body.progressBar;
  const cs = body.couponSlider;
  const up = body.upsellProducts;

  // Arrange sections: drag the drawer's parts into the order the merchant wants
  // (saved as checkout_button_style.sectionOrder; null = each part's own position).
  const { updateCheckoutButton } = useCartEditor();
  const dragRef = useRef(null);
  const savedOrder = sanitizeSectionOrder(footer.checkoutButton.sectionOrder);

  const showProgressBar = pb.enabled && (!isEmpty || pb.showWhenEmpty);
  const showCouponSlider = cs.enabled && (!isEmpty || cs.showWhenEmpty);
  const showUpsell = up.enabled && (!isEmpty || up.showWhenEmpty);

  // Image banner: rendered once, in the slot its placement resolves to (the
  // same rule the storefront uses, utils/cart-banner.shared.js).
  const banner = body.imageBanner;
  const bannerAt = bannerSlot(banner.placement, { progressShown: showProgressBar, progressPosition: pb.position });
  const bannerEditing = activeSection === 'imageBanner';
  const derivedOrder = deriveSectionOrder({
    progressPos: pb.position, couponPos: cs.position, upsellPos: up.position, bannerSlot: bannerAt,
    trustPlacement: trustCfg.placement, continuePlacement: continueShopping.placement,
  });
  const effectiveOrder = savedOrder || derivedOrder;
  const onMoveSection = (zone, from, to) => {
    const start = savedOrder || deriveSectionOrder({
      progressPos: pb.position, couponPos: cs.position, upsellPos: up.position, bannerSlot: bannerAt,
      trustPlacement: trustCfg.placement, continuePlacement: continueShopping.placement,
    });
    updateCheckoutButton({ sectionOrder: moveSection(start, zone, from, to) });
  };
  // Wraps one part: carries its order and, in Arrange mode, the drag handle.
  const arr = (zone, k, node, style) => (
    <ArrangeItem key={`${zone}-${k}`} zone={zone} k={k} order={savedOrder} lists={effectiveOrder} dragRef={dragRef} onMove={onMoveSection} style={style}>{node}</ArrangeItem>
  );
  // Sticky upsell at the bottom sits right on the footer (storefront:
  // margin-top:auto, and over the list's bottom padding when nothing follows it).
  const afterBottomUpsell = (showProgressBar && pb.position === 'bottom')
    || (showCouponSlider && cs.position === 'bottom')
    || (['beforeBottomBar', 'afterBottomBar', 'end'].includes(bannerAt) && (bannerVisible(banner) || bannerEditing))
    || (isEmpty && body.emptyCart.showRecommendations && !up.showWhenEmpty);
  // Header, announcement and countdown: above the body while they lead the list, inside it once dragged below a body part.
  const TOP_KEYS = ['header', 'announcement', 'countdown'];
  const mainList = effectiveOrder.main;
  let leadN = 0;
  while (leadN < mainList.length && TOP_KEYS.includes(mainList[leadN])) leadN += 1;
  const fixedTop = mainList.slice(0, leadN);
  const renderTop = (k) => {
    if (k === 'header') {
      return arr('main', 'header', <HighlightZone sectionId="header" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `${lay.headerPadding}px ${isDesktop ? 18 : 14}px`, backgroundColor: header.bgColor, color: header.textColor, borderBottom: header.borderBottom ? '1px solid #e1e3e5' : 'none', flexShrink: 0 }}>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: header.textColor }}>{header.title} {!isEmpty ? `(${itemCount})` : '(0)'}</h3>
                    <button style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: header.textColor, padding: 0, lineHeight: 1 }}>
                      {header.closeStyle === 'icon' ? '×' : 'Close'}
                    </button>
                  </div>
                </HighlightZone>);
    }
    if (k === 'announcement') {
      return (body.announcements.enabled || activeSection === 'announcements') ? arr('main', 'announcement', (
                  <HighlightZone sectionId="announcements" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                    <AnnouncementRotator
                      ann={body.announcements}
                      placeholder="Your announcement text here…"
                      className={body.announcements.enabled ? 'cart-preview-announcement' : 'cart-preview-announcement cart-preview-announcement--disabled'}
                      style={{ paddingTop: lay.announcementPadding, paddingBottom: lay.announcementPadding, backgroundColor: body.announcements.bgColor, color: body.announcements.textColor, fontSize: `${body.announcements.fontSize}px`, textAlign: body.announcements.textAlign || 'center', fontWeight: body.announcements.bold ? 700 : 400, fontStyle: body.announcements.italic ? 'italic' : 'normal' }}
                    />
                  </HighlightZone>
                )) : null;
    }
    if (k === 'countdown') {
      return (body.countdownTimer.enabled && !isEmpty) ? arr('main', 'countdown', (
                  <HighlightZone sectionId="countdownTimer" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                    <CountdownTimerPreview countdown={body.countdownTimer} padY={lay.countdownPadding} />
                  </HighlightZone>
                )) : null;
    }
    return null;
  };
  const renderBanner = (slot) => (slot === bannerAt && (bannerVisible(banner) || bannerEditing) ? arr('main', 'banner', (
    <HighlightZone sectionId="imageBanner" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
      <PreviewImageBanner banner={banner} device={previewDevice} editing={bannerEditing} />
    </HighlightZone>
  )) : null);

  // Live preview cart: the sample product plus whatever the merchant "adds"
  // from the upsell / recommended lists. The progress bar reads THIS cart, and
  // every milestone it reaches puts that milestone's reward products in it —
  // FREE-tagged when the reward price is free — like the storefront drawer.
  const [added, setAdded] = useState([]);
  const addToPreviewCart = useCallback((product) => {
    setAdded((prev) => [...prev, { uid: `${product.id}-${Date.now()}-${prev.length}`, product }]);
    setPreviewMode('items');
  }, [setPreviewMode]);
  const removeFromPreviewCart = useCallback((uid) => setAdded((prev) => prev.filter((item) => item.uid !== uid)), []);
  const resetPreviewCart = useCallback(() => setAdded([]), []);

  const paidTotalNow = getPreviewTotals({ baseTotal: CART_TOTAL, added, rewards: [] });
  const rewards = pb.enabled
    ? getUnlockedRewards({ tiers: pb.tiers, mode: pb.mode === 'count' ? 'count' : 'amount', total: paidTotalNow.paidTotal, count: paidTotalNow.paidCount, allProducts })
    : [];
  const { paidTotal, paidCount, subtotal } = getPreviewTotals({ baseTotal: CART_TOTAL, added, rewards });
  // Price tags in the Checkout text, like the storefront (cart_drawer_inline.js
  // ccCheckoutText); the preview has no prepaid offer, so {prepaid_price} = {price} = the total.
  const checkoutLabel = fillPriceTags(footer.checkoutButton.text || 'Checkout Now', { price: subtotal, prepaid_price: subtotal }, formatMoney);
  const itemCount = 1 + added.length + rewards.length;

  useEffect(() => {
    if (!activeSection || !previewRootRef.current) return;

    const activeZone = previewRootRef.current.querySelector('.preview-highlight-zone.is-active');
    if (!activeZone) return;

    const scrollActiveZoneIntoView = () => {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      activeZone.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    };

    const frameId = window.requestAnimationFrame(scrollActiveZoneIntoView);
    return () => window.cancelAnimationFrame(frameId);
  }, [
    activeSection,
    previewDevice,
    previewMode,
    pb.position,
    cs.position,
    up.position,
    showProgressBar,
    showCouponSlider,
    showUpsell,
  ]);

  return (
    <div ref={previewRootRef} style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', overflow: 'hidden', background: '#f0f1f3' }}>
      <link rel="stylesheet" href={CART_UI_STYLESHEET} />
      <style>{'.bxcd-root[data-themed="1"] .cart-preview-progress, .bxcd-root[data-themed="1"] .cart-preview-coupon-section, .bxcd-root[data-themed="1"] .cart-preview-upsell-section { background: transparent !important; } .bxcd-root[data-themed="1"] .bxcd-theme-text, .bxcd-root[data-themed="1"] .bxcd-summary__label:not(.bxcd-summary__label--saving), .bxcd-root[data-themed="1"] .bxcd-summary__value:not(.bxcd-summary__value--saving) { color: var(--bxcd-theme-text) !important; } .bxcd-root [data-arrange-key], .bxcd-root [data-arrange-key] * { cursor: grab !important; user-select: none; } .bxcd-root [data-arrange-key]:active, .bxcd-root [data-arrange-key]:active * { cursor: grabbing !important; }'}</style>

      {/* ── Preview header ── */}
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 10px', background: '#f0f1f3', borderBottom: '1px solid #e1e3e5', gap: 8 }}>
        <span title="Drag any part of the drawer to change its order" style={{ fontSize: 11, fontWeight: 700, color: '#6d7175', textTransform: 'uppercase', letterSpacing: '0.5px', flexShrink: 0 }}>Live Preview · drag to reorder</span>
        <div style={{ display: 'flex', border: '1px solid #c9cccf', borderRadius: 6, overflow: 'hidden', flexShrink: 0 }}>
          {[{ key: 'desktop', src: DesktopIcon }, { key: 'mobile', src: MobileIcon }].map(({ key, src }) => (
            <button key={key} onClick={() => setPreviewDevice(key)}
              style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '3px 10px', border: 'none', fontSize: 11, fontWeight: 500, cursor: 'pointer', background: previewDevice === key ? '#202223' : '#fff', color: previewDevice === key ? '#fff' : '#6d7175', borderLeft: key === 'mobile' ? '1px solid #c9cccf' : 'none' }}
            >
              <Icon source={src} />
              {key.charAt(0).toUpperCase() + key.slice(1)}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 5, flexShrink: 0, alignItems: 'center' }}>
          {animation !== 'none' && (
            <button onClick={replayAnimation} title="Replay animation" style={{ padding: '3px 8px', border: '1px solid #c9cccf', borderRadius: 5, background: '#fff', fontSize: 10, fontWeight: 600, cursor: 'pointer', color: '#6d7175', letterSpacing: '0.3px' }}>
              ▶ Replay
            </button>
          )}
          {savedOrder && (
            <Button size="slim" onClick={() => updateCheckoutButton({ sectionOrder: null })}>Reset order</Button>
          )}
          <Button onClick={onDiscard} disabled={saveStatus === 'saving' || !isDirty} size="slim">Discard</Button>
          <span data-tour="cart-save" style={{ display: 'inline-flex' }}>
            <Button
              variant="primary"
              onClick={onSave}
              disabled={saveStatus === 'saving' || saveStatus === 'saved' || !isDirty}
              loading={saveStatus === 'saving'}
              size="slim"
            >
              Save
            </Button>
          </span>
        </div>
      </div>

      {/* ── Stage: centers the device frame ── */}
      {/* Always fills whatever vertical room is actually available (no
          forced min-height) — a fixed floor would make the stage scroll on
          a short window, and the requirement here is the opposite: the
          whole device frame must be visible without scrolling. */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'stretch', justifyContent: 'center', padding: '8px 12px', overflow: 'hidden', minHeight: 0 }}>

        {/* ── Device frame ── */}
        <div style={{ width: isDesktop ? 360 : 320, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: isDesktop ? 10 : 36, border: isDesktop ? '1px solid #d0d0d0' : '3px solid #1a1a1a', background: '#f9f9f9', boxShadow: '0 8px 40px rgba(0,0,0,0.18)' }}>

          {/* Browser chrome (desktop) */}
          {isDesktop && (
            <div style={{ flexShrink: 0, height: 36, background: '#e8e8e8', display: 'flex', alignItems: 'center', padding: '0 12px', gap: 10, borderBottom: '1px solid #d0d0d0' }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#ff6f61', display: 'block' }} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#ffca55', display: 'block' }} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#3ddc84', display: 'block' }} />
              </div>
              <div style={{ flex: 1, height: 20, background: '#fff', borderRadius: 4, border: '1px solid #ccc' }} />
            </div>
          )}

          {/* Phone top chrome (mobile) */}
          {!isDesktop && <div className="cart-preview-phone-chrome top" />}

          {/* ── Screen area ── */}
          <div style={{ flex: 1, position: 'relative', overflow: 'hidden', background: '#f8f8f8' }}>
              {/* Store grid background */}
              <div style={{ position: 'absolute', inset: 0, backgroundImage: 'repeating-linear-gradient(0deg,transparent,transparent 39px,#e8e8e8 39px,#e8e8e8 40px),repeating-linear-gradient(90deg,transparent,transparent 39px,#e8e8e8 39px,#e8e8e8 40px)', opacity: 0.4 }} />

              {/* Cart Drawer */}
              <div key={animKey} className={`${animClass} bxcd-root ${isDesktop ? 'bxcd-root--desktop' : 'bxcd-root--mobile'}`} data-themed={themeCss ? '1' : undefined} style={{ ...(themeCss ? { '--bxcd-theme-text': themeCss.color } : {}), [isDesktop ? '--bxcd-d-item-pad' : '--bxcd-m-item-pad']: `${lay.itemPadding}px`, [isDesktop ? '--bxcd-d-item-gap' : '--bxcd-m-item-gap']: `${lay.itemGap}px`, [isDesktop ? '--bxcd-d-img' : '--bxcd-m-img']: `${lay.itemImageSize}px`, [isDesktop ? '--bxcd-d-title' : '--bxcd-m-title']: `${lay.itemTitleSize}px`, [isDesktop ? '--bxcd-d-price' : '--bxcd-m-price']: `${lay.itemPriceSize}px`, [isDesktop ? '--bxcd-d-total' : '--bxcd-m-total']: `${lay.itemTotalSize}px`, position: 'absolute', top: 0, right: 0, bottom: 0, width: isDesktop ? '100%' : `${lay.drawerWidth}%`, display: 'flex', flexDirection: 'column', background: drawerBg, color: drawerTextColor, boxShadow: '-4px 0 20px rgba(0,0,0,0.12)', overflow: 'hidden' }}>

                {/* Design/CSS global overlay */}
                {['design', 'customCSS'].includes(activeSection) && (
                  <div style={{ position: 'absolute', inset: 0, border: `2px solid ${BRAND}`, background: `rgba(26,157,224,0.08)`, pointerEvents: 'none', zIndex: 100 }}>
                    <span style={{ position: 'absolute', top: 0, left: 0, background: BRAND, color: '#fff', fontSize: 9, fontWeight: 700, padding: '2px 7px', lineHeight: '15px', letterSpacing: '0.5px', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{activeSectionLabel}</span>
                  </div>
                )}

                {/* The leading header / announcement / countdown stay above the scrolling
                    body (like the storefront); one dragged below a body part moves into it. */}
                {fixedTop.map((k) => renderTop(k))}

                {/* ── BODY (scrollable) ── */}
                <div style={{ flex: 1, order: 10, overflowY: 'auto', overflowX: 'hidden', padding: lay.bodyPadding, display: 'flex', flexDirection: 'column', gap: lay.sectionGap }}>
                  {TOP_KEYS.filter((k) => !fixedTop.includes(k)).map((k) => renderTop(k))}

                  {renderBanner('top')}

                  {/* Progress Bar — TOP */}
                  {showProgressBar && pb.position === 'top' && arr('main', 'progress', (
                    <HighlightZone sectionId="progressBar" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                      <ProgressBarPreview pb={pb} cartTotal={paidTotal} cartCount={paidCount} phone={lay} headBase={isDesktop ? 15 : 14} lockBadge={<PreviewLockBadge featureKey="progress_bar" inline />} />
                    </HighlightZone>
                  ))}

                  {renderBanner('afterTopBar')}

                  {/* Coupon Slider — TOP */}
                  {showCouponSlider && cs.position === 'top' && arr('main', 'coupons', (
                    <HighlightZone sectionId="couponSlider" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                      <CouponSliderPreview cs={cs} />
                    </HighlightZone>
                  ))}

                  {/* Upsell — TOP */}
                  {showUpsell && up.position === 'top' && arr('main', 'upsell', (
                    <HighlightZone sectionId="upsellProducts" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                      <UpsellPreview phone={!isDesktop} upsell={up} checkoutBg={footer.checkoutButton.bgColor} checkoutText={footer.checkoutButton.textColor} allProducts={allProducts} currencySymbol={currencySymbol} onAdd={addToPreviewCart} lockBadge={<PreviewLockBadge featureKey="ai_cart_upsell" inline />} />
                    </HighlightZone>
                  ), up.sticky ? { position: 'sticky', top: 0, zIndex: 5, background: '#fff', boxShadow: '0 6px 8px -8px rgba(15,23,42,.25)' } : undefined)}

                  {renderBanner('beforeProducts')}

                  {/* Empty state OR Cart items */}
                  {arr('main', 'items', isEmpty ? (
                    <HighlightZone sectionId="emptyCart" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '40px 20px', textAlign: 'center', gap: 10 }}>
                        <div style={{ fontSize: 40, color: '#c9cccf' }}><Icon source={CartIcon} /></div>
                        <h4 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: '#202223' }}>{body.emptyCart.message}</h4>
                        <p style={{ margin: 0, fontSize: 13, color: '#6d7175' }}>Add items to unlock rewards</p>
                        {body.emptyCart.showContinueShopping && (
                          <button onClick={(e) => { e.stopPropagation(); setPreviewMode('items'); }} style={{ marginTop: 4, padding: '8px 18px', border: '1px solid #c9cccf', borderRadius: 7, background: '#fff', fontSize: 13, cursor: 'pointer', color: '#202223' }}>Continue shopping</button>
                        )}
                      </div>
                    </HighlightZone>
                  ) : (
                    <PreviewCartItems
                      showHeading={lay.showItemsHeading}
                      baseTotal={CART_TOTAL}
                      added={added}
                      rewards={rewards}
                      currencySymbol={currencySymbol}
                      onRemove={removeFromPreviewCart}
                      onReset={resetPreviewCart}
                    />
                  ))}

                  {renderBanner('afterProducts')}

                  {/* Upsell — BOTTOM */}
                  {showUpsell && up.position === 'bottom' && arr('main', 'upsell', (
                    <HighlightZone sectionId="upsellProducts" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                      <UpsellPreview phone={!isDesktop} upsell={up} checkoutBg={footer.checkoutButton.bgColor} checkoutText={footer.checkoutButton.textColor} allProducts={allProducts} currencySymbol={currencySymbol} onAdd={addToPreviewCart} lockBadge={<PreviewLockBadge featureKey="ai_cart_upsell" inline />} />
                    </HighlightZone>
                  ), up.sticky ? { position: 'sticky', bottom: -lay.bodyPadding, marginTop: 'auto', marginBottom: afterBottomUpsell ? 0 : -lay.bodyPadding, zIndex: 5, background: '#fff', boxShadow: '0 -6px 8px -8px rgba(15,23,42,.25)' } : undefined)}

                  {/* Empty cart recommendations */}
                  {isEmpty && body.emptyCart.showRecommendations && !up.showWhenEmpty && (
                    <div style={{ padding: '12px 18px', borderTop: '1px solid #e1e3e5' }}>
                      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Recommended For You</div>
                      {allProducts.slice(0, 2).map((product) => (
                        <div key={product.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0' }}>
                          <div style={{ width: 40, height: 40, borderRadius: 7, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f2f3', backgroundImage: product.image ? `url(${product.image})` : 'linear-gradient(135deg,#f1f2f3,#e8e9eb)', backgroundSize: 'cover', backgroundPosition: 'center' }}>
                            {!product.image && (
                              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#b0b3b8" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" />
                              </svg>
                            )}
                          </div>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 12, fontWeight: 500 }}>{product.title}</div>
                            <div style={{ fontSize: 11, color: '#6d7175' }}>{formatMoney(Number(product.price || 0))}</div>
                          </div>
                          <button onClick={(e) => { e.stopPropagation(); addToPreviewCart(product); }} style={{ padding: '5px 12px', borderRadius: 5, border: 'none', fontSize: 12, fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap', backgroundColor: footer.checkoutButton.bgColor, color: footer.checkoutButton.textColor }}>Add</button>
                        </div>
                      ))}
                    </div>
                  )}

                  {renderBanner('beforeBottomBar')}

                  {/* Progress Bar — BOTTOM */}
                  {showProgressBar && pb.position === 'bottom' && arr('main', 'progress', (
                    <HighlightZone sectionId="progressBar" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                      <ProgressBarPreview pb={pb} cartTotal={paidTotal} cartCount={paidCount} phone={lay} headBase={isDesktop ? 15 : 14} lockBadge={<PreviewLockBadge featureKey="progress_bar" inline />} />
                    </HighlightZone>
                  ))}

                  {renderBanner('afterBottomBar')}

                  {/* Coupon Slider — BOTTOM */}
                  {showCouponSlider && cs.position === 'bottom' && arr('main', 'coupons', (
                    <HighlightZone sectionId="couponSlider" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection}>
                      <CouponSliderPreview cs={cs} />
                    </HighlightZone>
                  ))}

                  {renderBanner('end')}
                </div>

                {/* ── FOOTER ── */}
                {!isEmpty && (
                  <HighlightZone sectionId="checkoutButton" activeSection={activeSection} label={activeSectionLabel} onSectionClick={navigateToSection} style={{ order: 20 }}>
                    <div style={{ padding: `${lay.footerPadding}px ${isDesktop ? 18 : 12}px`, borderTop: themeCss ? `1px solid ${themeCss.dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.08)'}` : '1px solid #e1e3e5', flexShrink: 0, background: themeCss ? 'transparent' : drawerBg, ...(savedOrder ? { display: 'flex', flexDirection: 'column' } : {}) }}>
                      {/* Pricing summary: labels left, amounts right (brix_cart_ui.css, same as the storefront) */}
                      {arr('footer', 'summary', (
                      <div className="bxcd-summary" style={{ marginBottom: lay.summaryGap, rowGap: lay.summaryRowGap }}>
                        {showDetails && (
                          <>
                            <span className="bxcd-summary__label">Subtotal</span>
                            <span className="bxcd-summary__value">{formatMoney(subtotal)}</span>
                            {rewards.some((r) => r.pricing === 'free' && r.product) && (
                              <>
                                <span className="bxcd-summary__label bxcd-summary__label--saving">Free gift savings</span>
                                <span className="bxcd-summary__value bxcd-summary__value--saving">{formatMoney(rewards.filter((r) => r.pricing === 'free').reduce((sum, r) => sum + (Number(r.product?.price) || 0), 0))} saved</span>
                              </>
                            )}
                            <span className="bxcd-summary__divider" aria-hidden="true" />
                          </>
                        )}
                        <span className="bxcd-summary__label bxcd-summary__label--total">
                          Total
                          {lay.foldSummary && (
                            <button
                              type="button"
                              className="bxcd-summary__toggle"
                              aria-expanded={summaryOpen}
                              onClick={(e) => { e.stopPropagation(); setSummaryOpen((v) => !v); }}
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 8, padding: '2px 8px', border: '1px solid #e2e8f0', borderRadius: 999, background: '#f8fafc', color: '#475569', fontFamily: 'inherit', fontSize: 10, fontWeight: 600, lineHeight: 1.4, verticalAlign: 'middle', cursor: 'pointer' }}
                            >
                              Details
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: summaryOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s ease' }}><path d="m6 9 6 6 6-6" /></svg>
                            </button>
                          )}
                        </span>
                        <span className="bxcd-summary__value bxcd-summary__value--total">{formatMoney(subtotal)}</span>
                      </div>
                      ))}
                      {continueShopping.enabled && (savedOrder || continueShopping.placement === 'above') && arr('footer', 'continue', continueButton)}
                      {(savedOrder || trustAbove) && trustHtml && arr('footer', 'trust', <div onClick={(e) => { e.stopPropagation(); navigateToSection('trustBadges'); }} style={{ cursor: 'pointer' }} dangerouslySetInnerHTML={{ __html: trustHtml }} />)}
                      {arr('footer', 'checkout', (
                      <>
                      {!isDesktop && footer.checkoutButton.mobileButtonType === 'swipe' ? (
                        <div style={{ background: footer.checkoutButton.bgColor, borderRadius: `${footer.checkoutButton.borderRadius}px`, height: checkoutPreview.swipeH, display: 'flex', alignItems: 'center', overflow: 'hidden', position: 'relative', cursor: 'pointer' }}>
                          <div style={{ width: checkoutPreview.swipeH - 6, height: checkoutPreview.swipeH - 6, margin: 3, borderRadius: `${Math.max(footer.checkoutButton.borderRadius - 2, 4)}px`, background: 'rgba(255,255,255,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 4px rgba(0,0,0,0.18)', flexShrink: 0, zIndex: 1, position: 'relative' }}>
                            <span style={{ color: footer.checkoutButton.bgColor, fontSize: 16, lineHeight: 1 }}>›</span>
                          </div>
                          <span style={{ position: 'absolute', left: 0, right: 0, textAlign: 'center', color: footer.checkoutButton.textColor, fontSize: checkoutPreview.swipeFont, fontWeight: 600, letterSpacing: '0.3px', pointerEvents: 'none' }}>{checkoutLabel} →</span>
                        </div>
                      ) : (
                        <button style={{ width: '100%', padding: `${checkoutPreview.padY}px 11px`, border: 'none', borderRadius: `${footer.checkoutButton.borderRadius}px`, fontSize: checkoutPreview.font, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: footer.checkoutButton.bgColor, color: footer.checkoutButton.textColor }}>
                          {checkoutLabel} →
                        </button>
                      )}
                      </>
                      ))}
                      {/* Cards + trust badges: the storefront's own HTML (cart-footer-extras.shared.js) */}
                      {cardsHtml && arr('footer', 'cards', <div onClick={(e) => { e.stopPropagation(); navigateToSection('paymentCards'); }} style={{ cursor: 'pointer' }} dangerouslySetInnerHTML={{ __html: cardsHtml }} />)}
                      {!savedOrder && !trustAbove && trustHtml && arr('footer', 'trust', <div onClick={(e) => { e.stopPropagation(); navigateToSection('trustBadges'); }} style={{ cursor: 'pointer' }} dangerouslySetInnerHTML={{ __html: trustHtml }} />)}
                      {continueShopping.enabled && !savedOrder && continueShopping.placement !== 'above' && arr('footer', 'continue', continueButton)}
                      {/* Footer note */}
                      {showDetails && lay.showFooterNote && <div style={{ textAlign: 'center', fontSize: 11, color: '#8c9196', marginTop: 6, order: 100 }} className="bxcd-theme-text">{footer.checkoutButton.footerText}</div>}
                    </div>
                  </HighlightZone>
                )}
              </div>{/* end cart-preview-drawer */}
          </div>{/* end screen area */}

          {!isDesktop && <div className="cart-preview-phone-chrome bottom" />}
        </div>{/* end device frame */}
      </div>{/* end stage */}

    </div>
  );
}
