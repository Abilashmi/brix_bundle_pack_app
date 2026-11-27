import { authenticate } from "../shopify.server";

/**
 * GET /api/upsell: the store's first 50 products and collections, for the Cart Editor's
 * Upsell and Progress Bar product pickers (searching beyond them goes through
 * /api/product-search). Upsell rules themselves are saved by /api/upsell-settings.
 *
 * BRIX Convert's version also read and wrote an older three-rule `upsell_rules` table
 * that nothing in the Cart Editor uses any more; that part is not carried over.
 */
export async function loader({ request }) {
  try {
    const { admin } = await authenticate.admin(request);

    const [productsRes, collectionsRes] = await Promise.all([
      admin.graphql(`query { products(first:50) { edges { node { id title featuredImage { url } variants(first:1) { edges { node { price } } } } } } }`),
      admin.graphql(`query { collections(first:50) { edges { node { id title productsCount { count } } } } }`),
    ]);

    const productsData = await productsRes.json();
    const collectionsData = await collectionsRes.json();

    const allProducts = productsData.data?.products?.edges?.map(({ node }) => ({
      id: node.id, title: node.title,
      image: node.featuredImage?.url || "",
      price: node.variants.edges[0]?.node?.price || "0.00",
    })) || [];

    const allCollections = collectionsData.data?.collections?.edges?.map(({ node }) => ({
      id: node.id, title: node.title,
      productCount: node.productsCount?.count || 0,
    })) || [];

    return Response.json({ success: true, data: { allProducts, allCollections } });
  } catch (error) {
    if (error instanceof Response) throw error; // auth redirects
    console.error('[upsell loader]', String(error?.message || error).slice(0, 200));
    return Response.json({ success: false, error: 'Failed to load products' }, { status: 500 });
  }
}
