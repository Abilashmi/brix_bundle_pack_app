import { getCartDrawerStorefrontResponse, SHOP_RE } from '../services/cart-drawer-storefront.server';

/**
 * Storefront cart drawer settings: GET /api/cart-drawer-storefront?shopdomain=<shop>.myshopify.com
 * Read by the "BRIX Cart drawer" app embed (cart_drawer_inline.js). Read-only and public by
 * design: it returns what the storefront shows, with plan-gated features switched off.
 * Was BRIX Convert's save_cart_drawer.php GET. Logic in services/cart-drawer-storefront.server.js.
 */
const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, ngrok-skip-browser-warning',
};

// Where this app is reached from the storefront (the same address the theme blocks read
// from the brix.app_url metafield), for the banner image links.
function appUrlFor(request) {
  const configured = String(process.env.SHOPIFY_APP_URL || '').replace(/\/+$/, '');
  return configured || new URL(request.url).origin;
}

export async function loader({ request }) {
  // React Router hands OPTIONS (CORS preflight) to the loader, not the action.
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  const url = new URL(request.url);
  const shop = (url.searchParams.get('shopdomain') || url.searchParams.get('shop') || '').trim().toLowerCase();
  if (!SHOP_RE.test(shop)) {
    return new Response(JSON.stringify({ status: 'error', message: 'a valid shopdomain is required' }), { status: 400, headers: CORS_HEADERS });
  }
  const { status, body } = await getCartDrawerStorefrontResponse(shop, { appUrl: appUrlFor(request) });
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Cache-Control': status === 200 ? 'public, max-age=15' : 'no-store' },
  });
}

export async function action() {
  return new Response(JSON.stringify({ status: 'error', message: 'Method not allowed' }), { status: 405, headers: CORS_HEADERS });
}
