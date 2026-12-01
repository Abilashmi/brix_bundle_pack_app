import { useEffect, useRef } from "react";
import { Outlet, useLoaderData, useRouteError, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider as ShopifyAppProvider } from "@shopify/shopify-app-react-router/react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { AppProvider as PolarisAppProvider } from "@shopify/polaris";
import enTranslations from "@shopify/polaris/locales/en.json";
import { authenticate } from "../shopify.server";
import { syncAppUrl } from "../services/app-url.server";
import { getShopCurrency } from "../utils/currency.server";
import { getShopPlan } from "../services/plan-permissions.server";
import { confirmBillingReturn } from "../services/plan-sync.server";
import { CurrencyProvider } from "../components/CurrencyContext";
import { PlanProvider } from "../components/PlanContext";
import { PLANS, hasFeatureAccess } from "../config/plans";

// Shared layout loader for every /app/* page. Plan and currency effectively never change
// mid-session, so child navigations do not re-run it (see shouldRevalidate below).
export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  // Let the storefront blocks find this app (never blocks or fails the page).
  syncAppUrl(admin, session.shop).catch(() => {});
  // Back from Shopify's plan page (managed pricing): Shopify adds charge_id to
  // whichever app page it sends the merchant to. Confirm the plan with Shopify
  // before this page renders, so the new features are there at once.
  const chargeId = new URL(request.url).searchParams.get("charge_id");
  const billing = chargeId ? await confirmBillingReturn(admin, session.shop, chargeId).catch(() => null) : null;
  const [currency, planKey] = await Promise.all([
    getShopCurrency(admin, session.shop).catch(() => ({ code: "USD", symbol: "$", locale: "en-US" })),
    getShopPlan(session.shop, admin).catch(() => "free"),
  ]);
  return {
    apiKey: process.env.SHOPIFY_API_KEY || "",
    currencySymbol: currency.symbol,
    currencyCode: currency.code,
    currencyLocale: currency.locale,
    planKey,
    shop: session.shop,
    billing: billing ? { outcome: billing.outcome, changed: billing.changed } : null,
  };
};

// One toast after returning from Shopify's plan page.
function BillingToast({ billing, planKey }) {
  const shopify = useAppBridge();
  const shown = useRef(false);
  useEffect(() => {
    if (!billing || shown.current) return;
    shown.current = true;
    const label = PLANS[planKey]?.label || "Free";
    if (billing.outcome === "approved" && billing.changed) {
      shopify.toast.show(planKey === "free" ? "You're on the Free plan now." : `You're on the ${label} plan. Your new features are unlocked.`, { duration: 5000 });
    } else if (billing.outcome === "not_approved") {
      shopify.toast.show(`No change: you're still on the ${label} plan and weren't charged.`, { duration: 5000 });
    } else if (billing.outcome === "error") {
      shopify.toast.show("We couldn't confirm your plan with Shopify yet. It updates as soon as Shopify confirms it.", { duration: 6000, isError: true });
    }
  }, [billing, planKey, shopify]);
  return null;
}

// The app's navigation: Home, Build a Combo, Packs, FBT, Cart Editor, Analytics, Plans.
// Every module stays visible; one the plan doesn't include carries a ✦ marker
// and opens its upgrade screen (the module's own loader never loads its editor).
const LOCK = " ✦";
function AppNav({ planKey }) {
  const lock = (feature) => (hasFeatureAccess(planKey, feature) ? "" : LOCK);
  return (
    <s-app-nav>
      <s-link href="/app">Home</s-link>
      <s-link href="/app/bundles">{`Build a Combo${lock("product_bundles")}`}</s-link>
      <s-link href="/app/packs">{`Packs${lock("product_packs")}`}</s-link>
      <s-link href="/app/fbt">{`FBT${lock("frequently_bought_together")}`}</s-link>
      <s-link href="/app/cartdrawer">Cart Editor</s-link>
      <s-link href="/app/analytics">Analytics</s-link>
      <s-link href="/app/subscribe">Plans</s-link>
    </s-app-nav>
  );
}

export default function App() {
  const { apiKey, currencySymbol, currencyCode, currencyLocale, planKey, shop, billing } = useLoaderData();
  const navigation = useNavigation();
  const isNavigating = navigation.state !== "idle";

  return (
    <ShopifyAppProvider embedded apiKey={apiKey}>
      <PolarisAppProvider i18n={enTranslations}>
        <CurrencyProvider symbol={currencySymbol} code={currencyCode} locale={currencyLocale}>
          <PlanProvider plan={planKey}>
            {isNavigating && (
              // Page-loading indicator: a round spinner in the centre of the screen.
              <div className="route-loader" role="progressbar" aria-label="Loading">
                <span className="route-loader-ring" />
              </div>
            )}
            <AppNav planKey={planKey} />
            <BillingToast billing={billing} planKey={planKey} />
            <Outlet context={{ currencySymbol, currencyCode, shop }} />
          </PlanProvider>
        </CurrencyProvider>
      </PolarisAppProvider>
    </ShopifyAppProvider>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);

// Skip re-running the layout loader on plain GET navigations between child routes; it still
// runs after form submissions and on a hard reload.
export function shouldRevalidate({ formMethod, defaultShouldRevalidate }) {
  if (formMethod) return defaultShouldRevalidate;
  return false;
}
