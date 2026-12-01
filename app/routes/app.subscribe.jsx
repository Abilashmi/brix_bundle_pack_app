import { useRouteError } from "react-router";
import { Page, BlockStack, Spinner, Text } from "@shopify/polaris";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getShopPlan, setPendingPlanKey } from "../services/plan-permissions.server";
import { isOfferedPlanKey, normalizeBillingInterval } from "../config/plans";

// /app/subscribe — "Plans". The app uses Shopify managed pricing: plans and
// prices live in the Partner Dashboard and merchants pick, change or cancel a
// plan on Shopify's own plan page. This route only sends them there:
//   /app/subscribe                       → Shopify's plan page
//   /app/subscribe?plan=lite&feature=…   → the same, remembering the plan they
//                                          clicked (the upgrade modal), so the
//                                          plan is re-checked as soon as they're back
//   /app/subscribe?billing=return        → back in the app (Home); the /app layout
//                                          confirms the plan with Shopify (charge_id)
// Nothing here changes a plan: that happens only once Shopify reports the
// subscription ACTIVE (plan-permissions.server.js).

let appHandle = null; // this app's handle in the Shopify admin, read once from Shopify

async function getAppHandle(admin) {
    if (appHandle) return appHandle;
    const res = await admin.graphql(`query BrixAppHandle { currentAppInstallation { app { handle } } }`);
    const data = await res.json();
    appHandle = data.data?.currentAppInstallation?.app?.handle || null;
    return appHandle;
}

export async function loader({ request }) {
    const { admin, session, redirect } = await authenticate.admin(request);
    const url = new URL(request.url);

    // An older welcome link: land on Home, where the plan is confirmed.
    if (url.searchParams.get("billing") === "return") return redirect("/app");

    const plan = url.searchParams.get("plan");
    if (isOfferedPlanKey(plan) && plan !== "free") {
        try {
            if (plan !== (await getShopPlan(session.shop))) {
                await setPendingPlanKey(session.shop, plan, normalizeBillingInterval(url.searchParams.get("interval")));
            }
        } catch (error) {
            // Tracking the plan a merchant intends to choose is only a
            // convenience for live sync. It must not block Shopify billing.
            console.warn("[Plan] Could not record the pending plan before redirecting:", error?.message || error);
        }
    }

    const handle = await getAppHandle(admin);
    if (!handle) throw new Response("Could not open Shopify's plan page. Please try again.", { status: 502 });
    // Leaves the app's iframe for Shopify's plan page (full page load or in-app navigation alike).
    return redirect(`shopify://admin/charges/${handle}/pricing_plans`, { target: "_top" });
}

// Only seen for a moment, if at all, while Shopify's plan page opens.
export default function Plans() {
    return (
        <Page>
            <BlockStack gap="300" inlineAlign="center">
                <Spinner size="small" accessibilityLabel="Opening Shopify plans" />
                <Text as="p" tone="subdued">Opening plans in Shopify…</Text>
            </BlockStack>
        </Page>
    );
}

// Also shows "Handling response" while App Bridge opens Shopify's plan page
// after an in-app navigation here.
export function ErrorBoundary() {
    return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
