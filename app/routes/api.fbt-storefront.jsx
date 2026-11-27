import { getFbtStorefrontResponse } from '../services/fbt-storefront.server';

/**
 * Storefront FBT config endpoint: GET /api/fbt-storefront?shopdomain=<shop>.myshopify.com
 * Read-only and public by design (the theme widget needs it; it returns what the storefront shows).
 * Logic lives in services/fbt-storefront.server.js.
 */
export async function loader({ request }) {
  const url = new URL(request.url);
  const shopDomain = url.searchParams.get('shopdomain') || url.searchParams.get('shopDomain');

  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=15',
  };

  if (!shopDomain || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shopDomain)) {
    return new Response(JSON.stringify({ status: 'error', message: 'a valid shopdomain is required' }), { status: 400, headers });
  }

  const { status, body } = await getFbtStorefrontResponse(shopDomain.toLowerCase());
  return new Response(JSON.stringify(body), { status, headers });
}
