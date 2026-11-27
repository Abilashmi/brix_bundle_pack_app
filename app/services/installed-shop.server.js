// Is this shop one of ours (an offline session exists, i.e. the app is installed)?
// Used by public storefront endpoints that WRITE (analytics events), so a request
// naming some other shop records nothing. Cached so a page view costs no lookup.
import { sessionStorage } from '../shopify.server';

const YES_MS = 10 * 60_000;
const NO_MS = 60_000;
const cache = new Map(); // shop -> { installed, expiresAt }

export async function isShopInstalled(shop) {
  const hit = cache.get(shop);
  if (hit && hit.expiresAt > Date.now()) return hit.installed;
  let installed = false;
  try {
    const sessions = await sessionStorage.findSessionsByShop(shop);
    installed = (sessions || []).some((s) => s && !s.isOnline && s.accessToken);
  } catch (error) {
    console.error('[installed-shop] session lookup failed:', String(error?.message || error).slice(0, 200));
  }
  cache.set(shop, { installed, expiresAt: Date.now() + (installed ? YES_MS : NO_MS) });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return installed;
}
