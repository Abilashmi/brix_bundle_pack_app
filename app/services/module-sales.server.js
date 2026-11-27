// Real sales numbers for combos and Packs, read from the store's own orders in Shopify.
// Orders are the source of truth (BRIX marks its lines/orders, see module-sales.shared.js),
// so this works without any webhook or database copy of orders.
import { aggregateOrders, normalizeOrderNode } from '../utils/module-sales.shared.js';

const PAGE_SIZE = 30; // kept small: Shopify rejects queries whose calculated cost is too high
const MAX_PAGES = 10; // latest 300 orders in the window
const TTL_MS = 60_000;
const cache = new Map(); // `${shop}:${days}` -> { at, value }

const QUERY = `#graphql
  query BrixModuleSales($query: String!, $after: String) {
    orders(first: ${PAGE_SIZE}, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        createdAt
        cancelledAt
        displayFinancialStatus
        currentTotalPriceSet { shopMoney { amount } }
        customAttributes { key value }
        lineItems(first: 20) {
          nodes {
            title
            quantity
            discountedTotalSet { shopMoney { amount } }
            customAttributes { key value }
          }
        }
      }
    }
  }`;

function failure(reason, message) {
  return { ok: false, reason, message };
}

// Shopify refusing order data (protected customer data not granted, missing read_orders):
// the pages explain how to grant it instead of showing a raw error.
const ORDER_ACCESS_ERROR = /access|approved|permission|scope|protected/i;

// Shopify's words from a failed call. The Admin client throws a GraphqlQueryError for
// GraphQL errors (message = the first error, all of them in body.errors.graphQLErrors);
// an older client returns them as `errors` in the JSON instead.
function failureFrom(errors, fallback) {
  const text = (errors || []).map((e) => e?.message).filter(Boolean).join('; ') || String(fallback || 'Unknown error');
  return failure(ORDER_ACCESS_ERROR.test(text) ? 'access_denied' : 'error', text.slice(0, 300));
}

export async function loadModuleSales(admin, shop, days = 30, { now = new Date(), fresh = false } = {}) {
  const key = `${shop}:${days}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value;

  const since = new Date(now.getTime() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const query = `created_at:>=${since} status:any`;
  const orders = [];
  let after = null;
  let truncated = false;
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const response = await admin.graphql(QUERY, { variables: { query, after } });
      const json = await response.json();
      if (json.errors && json.errors.length) return failureFrom(json.errors);
      const connection = json?.data?.orders;
      for (const node of connection?.nodes || []) orders.push(normalizeOrderNode(node));
      if (!connection?.pageInfo?.hasNextPage) break;
      after = connection.pageInfo.endCursor;
      if (page === MAX_PAGES - 1) truncated = true;
    }
  } catch (error) {
    return failureFrom(error?.body?.errors?.graphQLErrors, error?.message || error);
  }

  const value = { ok: true, truncated, scanned: orders.length, ...aggregateOrders(orders, { days, now }) };
  cache.set(key, { at: Date.now(), value });
  return value;
}
