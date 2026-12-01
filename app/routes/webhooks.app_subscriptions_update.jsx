import { authenticate } from "../shopify.server";
import { applySubscriptionWebhook } from "../services/plan-permissions.server";
import { applyPlanToShop } from "../services/plan-sync.server";

/**
 * Webhook: app_subscriptions/update — a subscription's status changed.
 *
 * The plan is set only from Shopify's own subscription state
 * (applySubscriptionWebhook in plan-permissions.server.js):
 *   ACTIVE                 → the shop gets that subscription's plan
 *   PENDING / ACCEPTED     → nothing (clicked, not approved: never unlocks)
 *   CANCELLED / DECLINED / EXPIRED / FROZEN of the subscription in force
 *                          → re-read from Shopify; no other ACTIVE one = Free
 *   the same for an old or never-approved subscription → ignored
 * Works whatever order Shopify delivers a plan switch's two events in.
 * When the plan changed, the checkout discounts follow it (plan-sync.server.js).
 */
export async function action({ request }) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  try {
    const { shop, payload, admin } = await authenticate.webhook(request);
    if (!shop) {
      console.error("[Webhook] No shop found");
      return new Response("Unauthorized", { status: 401 });
    }

    // Shopify nests the subscription under `app_subscription` (snake_case fields).
    const sub = payload?.app_subscription || payload || {};
    console.log(`[Webhook] app_subscriptions/update for ${shop}: status=${sub.status}, name=${sub.name}, id=${sub.admin_graphql_api_id}`);

    const result = await applySubscriptionWebhook(shop, sub, admin);
    console.log(`[Webhook] ${shop}: ${result.action} → plan ${result.previousPlanKey} → ${result.planKey}`);

    if (result.changed && admin) {
      const synced = await applyPlanToShop(admin, shop);
      console.log(`[Webhook] ${shop}: checkout discounts synced for ${synced.planKey}`);
    }

    return Response.json({ success: true, plan_key: result.planKey });
  } catch (error) {
    // A thrown Response is authenticate.webhook rejecting the request (bad HMAC).
    if (error instanceof Response) return error;
    console.error("[Webhook] Error:", error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}
