import { Outlet, useRouteError, useLoaderData } from 'react-router';
import '../components/customization/customization.css';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { authenticate } from '../shopify.server';
import { getDb } from '../services/db.server';
import { syncComboWeightIfNeeded } from '../services/combo-weight-shopify.server';
import { lockedModuleState, denyUnlessFeature } from '../services/plan-permissions.server';
import LockedModule from '../components/plan/LockedModule';

// Product Bundles (Build a Combo) are in Lite and Starter: on Free the upgrade
// screen shows instead of the builder, and the nested loaders return
// { locked: true } before loading anything.
export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  return (await lockedModuleState(session.shop, 'product_bundles', admin)) || { locked: false };
};

export const action = async ({ request }) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const denied = await denyUnlessFeature(shop, 'product_bundles', { admin });
  if (denied) return denied;
  const formData = await request.formData();
  const intent = formData.get('intent');
  const id = formData.get('id');

  try {
    const db = getDb();
    const readConfig = async () => {
      const [rows] = await db.execute('SELECT customization_data FROM combo_templates WHERE id = ? AND shop_domain = ?', [Number(id), shop]);
      return rows?.[0]?.customization_data || null;
    };
    if (intent === 'delete' && id) {
      const config = await readConfig();
      await db.execute(
        'DELETE FROM combo_templates WHERE id = ? AND shop_domain = ?',
        [Number(id), shop]
      );
      await syncComboWeightIfNeeded(admin, shop, config);
      return { success: true, message: 'Template deleted.' };
    }
    if (intent === 'toggle_active' && id) {
      const active = formData.get('active') === 'true' ? 1 : 0;
      await db.execute(
        'UPDATE combo_templates SET is_active = ? WHERE id = ? AND shop_domain = ?',
        [active, Number(id), shop]
      );
      await syncComboWeightIfNeeded(admin, shop, await readConfig());
      return { success: true, message: active ? 'Template activated.' : 'Template deactivated.' };
    }
  } catch (e) {
    console.error('[bundles layout action]', e.message);
    return { success: false, error: e.message };
  }
  return { success: true, message: 'Done.' };
};

export default function AppBundlesLayout() {
  const { locked } = useLoaderData();
  if (locked) return <LockedModule title="Build a Combo" featureKey="product_bundles" />;
  return <Outlet />;
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
