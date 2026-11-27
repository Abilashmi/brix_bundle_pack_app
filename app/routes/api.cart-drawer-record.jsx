import { authenticate } from '../shopify.server';
import { saveDrawerRecordFromEditor } from '../services/cart-drawer-record.server';

/**
 * Cart Editor → Save, the drawer record (`cart_drawer`): on/off, the progress bar /
 * coupon / upsell / countdown blobs, checkout texts and button style, custom CSS.
 * This is what the storefront drawer reads, so the editor waits for it like its
 * other saves (it used to be fire-and-forget, so a failed save still showed "Saved").
 */
export async function action({ request }) {
  const { session } = await authenticate.admin(request);
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
  }
  const result = await saveDrawerRecordFromEditor(session.shop, body);
  if (!result.ok) return Response.json({ success: false, error: result.error }, { status: 500 });
  return Response.json({ success: true });
}
