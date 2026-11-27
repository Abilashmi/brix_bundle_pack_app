import { getCartBannerImage } from '../services/cart-drawer-storefront.server';

/**
 * Cart Image Banner picture: GET /api/cart-banner-image?shop=<shop>.myshopify.com&slot=desktop|mobile&v=<hash>
 * Serves an image the merchant uploaded in the Cart Editor (stored as a data URL) as a real
 * image file, so the drawer's settings never carry the image data. The settings link here with
 * v = the image's hash, so a link always names one exact image and is cached for a year; an
 * https image link is redirected to. Public and read-only, like the drawer settings.
 * Was BRIX Convert's cart_banner_image.php.
 */
function fail(status) {
  return new Response(status === 404 ? 'Not found' : 'Bad request', {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function loader({ request }) {
  const url = new URL(request.url);
  const shop = (url.searchParams.get('shop') || '').trim().toLowerCase();
  const slot = url.searchParams.get('slot') || '';
  const image = await getCartBannerImage(shop, slot, url.searchParams.get('v') || '');
  if (image.status) return fail(image.status);
  if (image.redirect) {
    return new Response(null, { status: 302, headers: { Location: image.redirect, 'Cache-Control': 'public, max-age=300' } });
  }
  return new Response(image.bytes, {
    headers: {
      'Content-Type': image.contentType,
      'Content-Length': String(image.bytes.length),
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      // A link to an older version still gets the current image, briefly cached.
      'Cache-Control': image.current ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
    },
  });
}
