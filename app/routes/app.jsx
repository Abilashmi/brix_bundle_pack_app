import { Outlet, useLoaderData, useRouteError, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider as ShopifyAppProvider } from "@shopify/shopify-app-react-router/react";
import { AppProvider as PolarisAppProvider } from "@shopify/polaris";
import enTranslations from "@shopify/polaris/locales/en.json";
import { authenticate } from "../shopify.server";
import { syncAppUrl } from "../services/app-url.server";
import { getShopCurrency } from "../utils/currency.server";
import { getShopPlan } from "../services/plan-permissions.server";
import { CurrencyProvider } from "../components/CurrencyContext";
import { PlanProvider } from "../components/PlanContext";

// Shared layout loader for every /app/* page. Plan and currency effectively never change
// mid-session, so child navigations do not re-run it (see shouldRevalidate below).
export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  // Let the storefront blocks find this app (never blocks or fails the page).
  syncAppUrl(admin, session.shop).catch(() => {});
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
  };
};

// The app's navigation: Home, Build a Combo, Packs, FBT, Cart Editor, Analytics, Plans.
function AppNav() {
  return (
    <s-app-nav>
      <s-link href="/app">Home</s-link>
      <s-link href="/app/bundles">Build a Combo</s-link>
      <s-link href="/app/packs">Packs</s-link>
      <s-link href="/app/fbt">FBT</s-link>
      <s-link href="/app/cartdrawer">Cart Editor</s-link>
      <s-link href="/app/analytics">Analytics</s-link>
      <s-link href="/app/subscribe">Plans</s-link>
    </s-app-nav>
  );
}

export default function App() {
  const { apiKey, currencySymbol, currencyCode, currencyLocale, planKey, shop } = useLoaderData();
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
            <AppNav />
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
