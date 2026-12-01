import { authenticate } from '../shopify.server';
import { getFeatureState } from '../config/plans';
import { getShopPlan } from './plan-permissions.server';
import { getShopCurrency } from '../utils/currency.server';
import { PackError } from './packs.server';

/**
 * Shared loader prelude for every /app/packs* route: authenticates the admin
 * request (never bypassed), resolves the shop's REAL plan state and currency.
 * `locked: true` = the plan doesn't include Product Packs: the route loader
 * must return { locked: true } without loading anything (the app.packs layout
 * shows the upgrade screen instead of the editor).
 */
export async function packsRouteContext(request) {
  const { admin, session } = await authenticate.admin(request);
  const planKey = await getShopPlan(session.shop, admin);
  const planState = getFeatureState(planKey, 'packs');
  if (planState === 'locked') return { locked: true, admin, shop: session.shop, planKey, planState };
  const currency = await getShopCurrency(admin, session.shop);
  return {
    locked: false,
    admin,
    shop: session.shop,
    planKey,
    planState,
    currency: { code: currency.code, locale: currency.locale, symbol: currency.symbol },
  };
}

/** Loader helper: PackErrors become route error responses the Packs ErrorBoundary can explain. */
export function throwPackResponse(error) {
  if (error instanceof Response) throw error;
  if (error instanceof PackError) throw new Response(error.message, { status: error.status, statusText: error.code });
  console.error('[packs route] unexpected loader error:', String(error?.message || error).slice(0, 300));
  throw new Response('Something went wrong loading this page. Please try again.', { status: 500 });
}
