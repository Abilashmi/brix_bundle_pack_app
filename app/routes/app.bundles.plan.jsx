import { redirect } from 'react-router';

// Build a Combo (Product Bundles) is part of the Lite and Starter plans (see
// app/config/plans.js) rather than a separate subscription. This route no
// longer creates its own Shopify charge — it forwards merchants to the single
// Plans & billing page with Product Bundles highlighted.
export async function loader() {
  throw redirect('/app/subscribe?feature=product_bundles');
}
