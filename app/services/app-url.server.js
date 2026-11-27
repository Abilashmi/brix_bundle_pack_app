// Publishes this app's own address to the shop so the storefront (theme blocks) can reach it
// without any hard-coded host. The theme blocks read it as `app.metafields.brix.app_url`.
//
// Runs when the merchant opens the app. In `shopify app dev` SHOPIFY_APP_URL is the dev tunnel,
// so the storefront follows the tunnel automatically.
const written = new Map(); // shop -> url last written by this process

const INSTALLATION = `#graphql
  query BrixAppInstallation { currentAppInstallation { id } }`;

const SET = `#graphql
  mutation BrixSetAppUrl($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields { key }
      userErrors { field message }
    }
  }`;

export async function syncAppUrl(admin, shop) {
  const url = String(process.env.SHOPIFY_APP_URL || '').replace(/\/+$/, '');
  if (!url || !shop || written.get(shop) === url) return false;
  try {
    const installation = await (await admin.graphql(INSTALLATION)).json();
    const ownerId = installation?.data?.currentAppInstallation?.id;
    if (!ownerId) return false;
    const result = await (await admin.graphql(SET, {
      variables: { metafields: [{ ownerId, namespace: 'brix', key: 'app_url', type: 'single_line_text_field', value: url }] },
    })).json();
    const errors = result?.data?.metafieldsSet?.userErrors || [];
    if (errors.length) {
      console.error('[app-url] could not publish the app address:', errors.map((e) => e.message).join('; '));
      return false;
    }
    written.set(shop, url);
    return true;
  } catch (error) {
    console.error('[app-url] could not publish the app address:', String(error?.message || error).slice(0, 200));
    return false;
  }
}
