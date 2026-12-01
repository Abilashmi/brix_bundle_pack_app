/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
import { createContext, useCallback, useContext, useMemo } from "react";
import { useNavigate } from "react-router";
import { Banner } from "@shopify/polaris";
import {
  PLANS,
  PLAN_KEYS,
  resolvePlanKey,
  planFeatureList,
  hasFeatureAccess as planHasFeatureAccess,
  checkFeaturePermission as planCheckFeaturePermission,
  getPlanUpgradeDetails as planGetUpgradeDetails,
  getRequiredPlan,
  isPlanUpgradeRequired,
  getFeatureState as configGetFeatureState,
  canAccessFeature as configCanAccessFeature,
  canPublishFeature as configCanPublishFeature,
  canPreviewFeature as configCanPreviewFeature,
} from "../config/plans";

// Client side of the permission system. The plan comes from the server (the
// /app layout loader reads the shop's verified subscription); these checks
// decide what the admin SHOWS. Every paid action is enforced again on the
// server (plan-permissions.server.js), so nothing here is a security boundary.

export const PLAN_RANK = PLAN_KEYS.reduce((acc, key, i) => ({ ...acc, [key]: i }), {});

const PlanContext = createContext({
  plan: 'free',
  canUse: () => true,
  getFeatureState: () => 'enabled',
  canAccessFeature: () => true,
  canPublishFeature: () => true,
  canPreviewFeature: () => false,
  hasFeatureAccess: () => true,
  checkFeaturePermission: () => ({ allowed: true }),
  getPlanUpgradeDetails: () => null,
  getRequiredPlan: () => null,
  getMerchantPlan: () => ({ planKey: 'free' }),
  openUpgrade: () => {},
  requireFeature: () => true,
  handleUpgradeRequired: () => false,
});

export function PlanProvider({ plan, children }) {
  const planKey = resolvePlanKey(plan);
  const navigate = useNavigate();

  // Locked features go to the single Plans module, which then opens Shopify's
  // billing page. Remember the cheapest plan that unlocks the requested feature.
  const openUpgrade = useCallback((featureKey) => {
    const details = planGetUpgradeDetails(featureKey, planKey);
    const params = new URLSearchParams({ feature: featureKey || "" });
    if (details?.plans?.[0]?.key) params.set("plan", details.plans[0].key);
    navigate(`/app/subscribe?${params}`);
  }, [navigate, planKey]);

  const value = useMemo(() => {
    const canUse = (minPlan) => (PLAN_RANK[planKey] ?? 0) >= (PLAN_RANK[minPlan] ?? 0);
    const hasFeatureAccess = (featureKey) => planHasFeatureAccess(planKey, featureKey);
    return {
      plan: planKey,
      isStarter: (PLAN_RANK[planKey] ?? 0) >= (PLAN_RANK.starter ?? 0),
      canUse,
      // The five permission functions, for the current merchant.
      getMerchantPlan: () => ({ planKey, label: PLANS[planKey].label, features: planFeatureList(planKey) }),
      hasFeatureAccess,
      getRequiredPlan,
      checkFeaturePermission: (featureKey) => planCheckFeaturePermission(planKey, featureKey),
      getPlanUpgradeDetails: (featureKey) => planGetUpgradeDetails(featureKey, planKey),
      // Upgrade experience.
      openUpgrade,
      // true when the feature is included; otherwise routes to Plans and returns false.
      requireFeature: (featureKey) => {
        if (hasFeatureAccess(featureKey)) return true;
        openUpgrade(featureKey);
        return false;
      },
      // A server answer of PLAN_UPGRADE_REQUIRED (structured 403) routes to Plans.
      handleUpgradeRequired: (body) => {
        if (!isPlanUpgradeRequired(body)) return false;
        openUpgrade(body.feature);
        return true;
      },
      // Older API (feature states).
      getFeatureState: (featureKey) => configGetFeatureState(planKey, featureKey),
      canAccessFeature: (featureKey) => configCanAccessFeature(planKey, featureKey),
      canPublishFeature: (featureKey) => configCanPublishFeature(planKey, featureKey),
      canPreviewFeature: (featureKey) => configCanPreviewFeature(planKey, featureKey),
    };
  }, [planKey, openUpgrade]);

  return (
    <PlanContext.Provider value={value}>
      {children}
    </PlanContext.Provider>
  );
}

export function usePlan() {
  return useContext(PlanContext);
}

export function ProUpgradeBanner({ minPlan = 'starter', featureKey }) {
  const { openUpgrade } = usePlan();
  const requiredPlan = featureKey ? (getRequiredPlan(featureKey) || minPlan) : minPlan;
  const planLabel = PLANS[requiredPlan]?.label || 'Starter';
  return (
    <Banner
      title={`This feature requires the ${planLabel} plan`}
      tone="warning"
      action={{ content: 'See upgrade options', onAction: () => openUpgrade(featureKey || 'brix_ai') }}
    >
      Upgrade to {planLabel} to unlock this feature.
    </Banner>
  );
}
