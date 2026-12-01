/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
import { Button, Text, BlockStack, Tooltip } from '@shopify/polaris';
import { usePlan } from '../PlanContext';
import { PLANS, getRequiredPlan } from '../../config/plans';
import { SparkleIcon } from './icons';
import './plan.css';

// Upgrade markers used inside editors. Every one opens the same upgrade modal
// (PlanProvider's openUpgrade), which names the plans that unlock the feature.

function requiredPlanLabel(featureKey) {
  return PLANS[getRequiredPlan(featureKey)]?.label || 'Starter';
}

/** Small "✦ Lite" / "✦ Starter" pill that opens the upgrade modal. */
export function LockPill({ featureKey, label = null }) {
  const { openUpgrade, hasFeatureAccess } = usePlan();
  if (hasFeatureAccess(featureKey)) return null;
  return (
    <button
      type="button"
      className="bx-pill"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); openUpgrade(featureKey); }}
      aria-label={`${requiredPlanLabel(featureKey)} plan feature. See upgrade options`}
    >
      <SparkleIcon size={12} />
      {label || requiredPlanLabel(featureKey)}
    </button>
  );
}

/**
 * Wraps a section of the editor UI and softly fades it when the current plan
 * doesn't include featureKey, with an upgrade card on top.
 */
export function LockedOverlay({ featureKey, children, minHeight = 160 }) {
  const { canAccessFeature, openUpgrade } = usePlan();
  if (canAccessFeature(featureKey)) return children;

  return (
    <div className="bx-overlay" style={{ minHeight }}>
      <div className="bx-overlay-content" aria-hidden="true">{children}</div>
      <div className="bx-overlay-card">
        <span className="bx-chip"><SparkleIcon size={13} />{requiredPlanLabel(featureKey)} feature</span>
        <Text as="p" variant="bodyMd" fontWeight="semibold">Available on the {requiredPlanLabel(featureKey)} plan</Text>
        <Button variant="primary" onClick={() => openUpgrade(featureKey)}>See plans</Button>
      </div>
    </div>
  );
}

/**
 * Upgrade pill for live preview surfaces (e.g. CartPreview): the content stays
 * fully visible. Renders nothing when the plan includes the feature.
 */
export function PreviewLockBadge({ featureKey, inline = false }) {
  const { getFeatureState, openUpgrade } = usePlan();
  const state = getFeatureState(featureKey);
  if (state === 'enabled') return null;
  const label = state === 'preview' ? 'Try it free · upgrade to publish' : `${requiredPlanLabel(featureKey)} feature`;
  return (
    <button
      type="button"
      className="bx-pill"
      onClick={(e) => { e.stopPropagation(); openUpgrade(featureKey); }}
      style={inline ? undefined : { position: 'absolute', top: 6, right: 6, zIndex: 60 }}
    >
      <SparkleIcon size={12} />
      {label}
    </button>
  );
}

/**
 * For editor sections whose feature the plan doesn't include but whose
 * backend already refuses to publish it: renders children with the upgrade
 * pill above them (in its own row, so it never covers the section's toggle).
 */
export function CustomizableLockedSection({ featureKey, children }) {
  const { canPublishFeature } = usePlan();
  if (canPublishFeature(featureKey)) return children;
  return (
    <BlockStack gap="200">
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <PreviewLockBadge featureKey={featureKey} inline />
      </div>
      {children}
    </BlockStack>
  );
}

/**
 * Blurs a single inline value and shows a small marker next to it. Pass a
 * placeholder as `children` when locked (never the real value).
 */
export function LockedValue({ locked, children }) {
  if (!locked) return children;
  return (
    <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
      <span style={{ filter: 'blur(5px)', userSelect: 'none' }} aria-hidden="true">{children}</span>
      <span className="bx-dot is-accent"><SparkleIcon size={11} /></span>
    </span>
  );
}

/** Block-level LockedValue for chart areas. */
export function LockedChartArea({ locked, children, height = 200 }) {
  if (!locked) return children;
  return (
    <div style={{ position: 'relative', height }}>
      <div style={{ filter: 'blur(6px)', userSelect: 'none', pointerEvents: 'none', height: '100%' }} aria-hidden="true">{children}</div>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span className="bx-chip"><SparkleIcon size={13} />Upgrade to unlock</span>
      </div>
    </div>
  );
}

/**
 * Pill for next to a feature's enable toggle: the plan that unlocks it.
 * Renders nothing once the plan includes the feature.
 */
export function ProBadge({ featureKey }) {
  const { canPublishFeature, canPreviewFeature, openUpgrade } = usePlan();
  if (canPublishFeature(featureKey)) return null;
  const isPreview = canPreviewFeature(featureKey);
  return (
    <Tooltip content="See upgrade options">
      <button type="button" className="bx-pill" onClick={(e) => { e.stopPropagation(); openUpgrade(featureKey); }}>
        <SparkleIcon size={12} />
        {requiredPlanLabel(featureKey)}{isPreview ? ' · Try it free' : ''}
      </button>
    </Tooltip>
  );
}

/** "Try it free" pill for features that can be edited/saved but not published on the current plan. */
export function PreviewBadge({ featureKey }) {
  const { canPreviewFeature } = usePlan();
  if (!canPreviewFeature(featureKey)) return null;
  return <span className="bx-pill is-static"><SparkleIcon size={12} />Try it free</span>;
}

/** Card above a section's publish controls when the feature is preview-only on the current plan. */
export function PreviewPublishBanner({ featureKey }) {
  const { canPreviewFeature, openUpgrade } = usePlan();
  if (!canPreviewFeature(featureKey)) return null;
  return (
    <div className="bx-inline-card">
      <span className="bx-dot is-accent is-lg"><SparkleIcon size={16} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <Text as="p" variant="bodySm" fontWeight="semibold">Try it free</Text>
        <Text as="p" variant="bodyXs" tone="subdued">
          You can design and save this feature, but it won&apos;t appear on your storefront until you upgrade to {requiredPlanLabel(featureKey)}.
        </Text>
      </div>
      <Button onClick={() => openUpgrade(featureKey)}>Upgrade to publish</Button>
    </div>
  );
}
