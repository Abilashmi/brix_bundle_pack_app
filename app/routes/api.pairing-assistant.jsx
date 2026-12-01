import { authenticate } from '../shopify.server';
import { createAiCreditSession, getCreditStatus } from '../services/ai-credits.server';
import { checkFeaturePermission, planUpgradeResponse } from '../services/plan-permissions.server';
import { loadOrderPairs, suggestRulesFromPrompt } from '../services/pairing-assistant.server';

// Backs the Pairing Assistant on the FBT page and in the Cart Editor's
// Upsell section (components/shared/PairingAssistant.jsx). Read-only: it
// returns suggested rules / order pairs, and the page adds the ones the
// merchant picks to its own manual rules, which its normal Save publishes.
//   { intent: 'orders', days, fresh }  → products bought together in past
//       orders (no AI; part of Cart Upsell, every plan)
//   { intent: 'prompt', prompt, maxOffers, requestId } → rules from the
//       merchant's own words: an AI prompt-based update (Starter), 1 AI credit,
//       charged only when the AI's reply became rules. `requestId` is the
//       idempotency key: the same request retried is charged once.
export async function action({ request }) {
  if (request.method !== 'POST') {
    return Response.json({ success: false, error: 'Method not allowed' }, { status: 405 });
  }
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
  }

  try {
    if (body.intent === 'orders') {
      const result = await loadOrderPairs(admin, shop, { days: body.days, fresh: Boolean(body.fresh) });
      return Response.json({ success: true, intent: 'orders', ...result });
    }
    if (body.intent === 'prompt') {
      const permission = await checkFeaturePermission(shop, 'ai_update_credits', admin);
      if (!permission.allowed) return planUpgradeResponse('ai_update_credits', permission.currentPlan);

      const maxOffers = Math.min(Math.max(parseInt(body.maxOffers, 10) || 3, 1), 10);
      const aiCredit = createAiCreditSession(shop, { requestKey: body.requestId, feature: 'pairing_prompt' });
      const result = await suggestRulesFromPrompt(admin, shop, body.prompt, { maxOffers, aiCredit });
      const code = aiCredit.outcome?.code || null;
      const aiCredits = await getCreditStatus(shop).catch(() => aiCredit.outcome?.status || null);
      return Response.json({
        success: true,
        intent: 'prompt',
        ...result,
        aiCredits,
        // CHARGED (1 credit used) | RELEASED (AI didn't produce rules: given back) |
        // AI_CREDITS_EXHAUSTED (none left: read without AI) | DUPLICATE_REQUEST | null (no AI configured)
        aiCreditCode: code,
      });
    }
    return Response.json({ success: false, error: 'Unknown intent.' }, { status: 400 });
  } catch (e) {
    console.error('[pairing-assistant]', body.intent, e);
    return Response.json({ success: false, intent: body.intent, error: 'Something went wrong. Please try again. No AI credit was used.' }, { status: 502 });
  }
}
