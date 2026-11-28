import { recordCartDrawerEvent, SHOP_RE } from '../services/cart-drawer-storefront.server';
import { isShopInstalled } from '../services/installed-shop.server';

/**
 * Storefront analytics from the cart drawer: POST /api/cart-drawer-events?kind=click|session
 *   click   { domain, event_type: checkout_click | coupon_click | upsell_click, session_id, shop_id }
 *   session { domain, session_id, page_type }
 * Public (the storefront has no credentials), so it only accepts shops that have this app
 * installed, known event types and short ids. Was BRIX Convert's click.php / session_ping.php.
 */
const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, ngrok-skip-browser-warning',
  'Cache-Control': 'no-store',
};
const send = (status, body) => new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });

// React Router hands OPTIONS to the loader, not the action. The drawer's JSON POST makes
// the browser send that preflight first; anything but a 2xx here blocks the POST.
export async function loader({ request }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  return send(405, { status: 'error', message: 'Method not allowed' });
}

export async function action({ request }) {
  if (request.method !== 'POST') return send(405, { status: 'error', message: 'Method not allowed' });

  const kind = new URL(request.url).searchParams.get('kind') || '';
  const text = await request.text().catch(() => '');
  if (text.length > 2000) return send(413, { status: 'error', message: 'Payload too large' });
  let payload;
  try { payload = JSON.parse(text || '{}'); } catch { return send(400, { status: 'error', message: 'Invalid JSON' }); }

  const shop = String(payload?.domain || '').trim().toLowerCase();
  if (!SHOP_RE.test(shop)) return send(400, { status: 'error', message: 'a valid domain is required' });
  if (!(await isShopInstalled(shop))) return send(404, { status: 'error', message: 'This store is not connected to BRIX.' });

  const { status, body } = await recordCartDrawerEvent(kind, payload);
  return send(status, body);
}
