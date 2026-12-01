import { Outlet, isRouteErrorResponse, useRouteError, useNavigate, useLoaderData } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { Page, Card, BlockStack, Text, Button, Banner } from '@shopify/polaris';
import { authenticate } from '../shopify.server';
import { lockedModuleState } from '../services/plan-permissions.server';
import LockedModule from '../components/plan/LockedModule';

// Layout route for /app/packs/*. It renders <Outlet /> so the nested routes
// (app.packs._index = list, app.packs.new = builder, app.packs.$id = detail)
// actually mount — a flat-route parent WITHOUT an Outlet swallows its children
// and only ever shows itself. Mirrors app.bundles.jsx.
// Product Packs are in Lite and Starter: on Free the upgrade screen shows
// instead of the editor (the nested loaders return { locked: true } too, so
// no Pack data is loaded).
export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  return (await lockedModuleState(session.shop, 'product_packs', admin)) || { locked: false };
};

export default function AppPacksLayout() {
  const { locked } = useLoaderData();
  if (locked) return <LockedModule title="Packs" featureKey="product_packs" />;
  return <Outlet />;
}

const FRIENDLY_STATUSES = new Set([400, 404, 500, 502, 503]);

export function ErrorBoundary() {
  const error = useRouteError();
  const navigate = useNavigate();
  // Auth / expired-session responses keep Shopify's own handling.
  if (!isRouteErrorResponse(error) || !FRIENDLY_STATUSES.has(error.status)) return boundary.error(error);
  const message = typeof error.data === 'string' && error.data ? error.data : 'This page could not be loaded.';
  return (
    <Page title="Packs" backAction={{ content: 'Packs', onAction: () => navigate('/app/packs') }}>
      <Card>
        <BlockStack gap="300">
          <Banner tone="critical" title={error.status === 404 ? 'Pack not found' : 'Packs could not be loaded'}><p>{message}</p></Banner>
          <Text as="p" tone="subdued">If this keeps happening, contact BRIX support with the time it occurred.</Text>
          <div><Button onClick={() => navigate('/app/packs')}>Back to Packs</Button> <Button variant="plain" onClick={() => navigate(0)}>Try again</Button></div>
        </BlockStack>
      </Card>
    </Page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
