// The Cart Editor (/app/cartdrawer): sidebar of sections + live preview of the
// storefront drawer. The loader reads every settings table the editor writes;
// the action takes the Active / Inactive switch. Saves go to the /api/* routes
// (components/CartEditorPage.jsx handleSave).
import { useRouteError } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { authenticate } from '../shopify.server';
import CartEditorPage from '../components/CartEditorPage';
import { fetchCartDrawerRecord, persistCartDrawerRecord, truthyFlag } from '../services/cart-drawer-record.server';
import { fetchProgressBar } from '../services/cart-config-writes.server';
import { getDb } from '../services/db.server';

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const db = getDb();

  const [discountQuery, productsQuery, cartRecord, configRecord, pbRecord, csRecord, upsellRecord] = await Promise.all([
    admin.graphql(`
      query DiscountList {
        discountNodes(first: 100, reverse: true) {
          edges {
            node {
              id
              discount {
                ... on DiscountCodeBasic {
                  title
                  codes(first: 1) { edges { node { code } } }
                  status
                }
                ... on DiscountCodeBxgy {
                  title
                  codes(first: 1) { edges { node { code } } }
                  status
                }
                ... on DiscountCodeFreeShipping {
                  title
                  codes(first: 1) { edges { node { code } } }
                  status
                }
              }
            }
          }
        }
      }
    `),
    admin.graphql(`
      query getProducts {
        products(first: 50) {
          edges {
            node {
              id
              title
              featuredImage { url }
              variants(first: 25) {
                edges {
                  node { id title price availableForSale }
                }
              }
            }
          }
        }
      }
    `),
    fetchCartDrawerRecord(shop),
    db.execute('SELECT * FROM cart_drawer_config WHERE shop_domain = ? LIMIT 1', [shop])
      .then(([rows]) => rows[0] || null).catch(() => null),
    fetchProgressBar(db, shop).catch(() => null),
    db.execute('SELECT * FROM coupon_slider_settings WHERE shop_domain = ? LIMIT 1', [shop])
      .then(([rows]) => {
        const r = rows[0] || null;
        if (r) { try { r.selected_coupons = r.selected_coupons ? JSON.parse(r.selected_coupons) : []; } catch { r.selected_coupons = []; } }
        return r;
      }).catch(() => null),
    db.execute('SELECT * FROM upsell_widget_settings WHERE shop_domain = ? LIMIT 1', [shop])
      .then(([rows]) => {
        const r = rows[0] || null;
        if (r) { try { r.manual_rules = r.manual_rules ? JSON.parse(r.manual_rules) : []; } catch { r.manual_rules = []; } }
        return r;
      }).catch(() => null),
  ]);

  // discountQuery/productsQuery are live Shopify Admin GraphQL calls — an API
  // hiccup here shouldn't 500 the whole cart editor when
  // the merchant's actual saved config (cartRecord/configRecord/etc. above)
  // loaded fine; degrade to empty lists instead.
  const discountJson = await discountQuery.json().catch(() => ({}));
  const productsJson = await productsQuery.json().catch(() => ({}));

  const coupons = (discountJson.data?.discountNodes?.edges || [])
    .map(({ node }) => {
      const d = node.discount;
      if (!d) return null;
      const code = d.codes?.edges?.[0]?.node?.code || '';
      if (!code) return null;
      return { id: node.id, code, title: d.title || code, status: d.status || 'ACTIVE' };
    })
    .filter(Boolean)
    .filter((c) => c.status === 'ACTIVE');

  const allProducts = productsJson.data?.products?.edges?.map(({ node }) => {
    const variants = (node.variants?.edges || []).map(({ node: v }) => ({ id: v.id, title: v.title, price: v.price, available: v.availableForSale !== false }));
    // Like the storefront drawer: the first in-stock variant is the default.
    const pick = variants.find((v) => v.available) || variants[0];
    return {
      id: node.id,
      title: node.title,
      image: node.featuredImage?.url || '',
      price: pick?.price || '0.00',
      variants,
      available: variants.length ? variants.some((v) => v.available) : true,
    };
  }) || [];

  const drawerEnabled = cartRecord
    ? truthyFlag(cartRecord.cartStatus ?? cartRecord.cart_status)
    : true;

  return {
    coupons,
    allProducts,
    drawerEnabled,
    cartRecord: cartRecord ?? null,
    configRecord: configRecord,
    pbRecord: pbRecord ?? null,
    csRecord: csRecord ?? null,
    upsellRecord: upsellRecord ?? null,
    shop,
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const body = await request.json().catch(() => ({}));

  // The sidebar's Active / Inactive pill. The drawer record's cartStatus is the
  // storefront's on/off switch. (The editor's Save goes to /api/cart-drawer-record.)
  if (body?.intent === 'toggleDrawerStatus') {
    const enabled = Boolean(body?.enabled);
    const record = (await fetchCartDrawerRecord(shop)) || {};
    const result = await persistCartDrawerRecord(shop, { ...record, cartStatus: enabled ? 1 : 0 });
    return Response.json({
      intent: 'toggleDrawerStatus',
      success: result.ok,
      drawerEnabled: result.ok ? enabled : (record.cartStatus == null ? true : truthyFlag(record.cartStatus)),
      error: result.ok ? undefined : 'Could not update the cart drawer. Please try again.',
    });
  }

  return Response.json({ success: false, error: 'Unknown action' }, { status: 400 });
};

export default CartEditorPage;

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
