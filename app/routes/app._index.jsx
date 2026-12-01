import { useLoaderData, useNavigate, useRouteError } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { Page, Card, BlockStack, InlineGrid, InlineStack, Text, Badge, Button, Divider, Banner } from '@shopify/polaris';
import { authenticate } from '../shopify.server';
import { getBundleStats, getPacksStats, getFbtStats, getCartDrawerStats } from '../services/overview.server';
import { loadModuleSales } from '../services/module-sales.server';
import { getEmbedStatus } from '../services/theme-embed.server';
import { COMBO_EMBED_HANDLE, comboEmbedEditorUrl } from '../config/theme-extension';
import { PLANS } from '../config/plans';
import { getMerchantPlan } from '../services/plan-permissions.server';
import { getCreditStatus } from '../services/ai-credits.server';
import { usePlan } from '../components/PlanContext';
import { LockPill } from '../components/plan/PlanGate';
import { useCurrency } from '../components/CurrencyContext';
import { KpiCard, SERIES, formatInt } from '../components/insights/InsightsKit';

const DAYS = 30;
const EMPTY_BUNDLE = { templates: { total: 0, active: 0 }, recent: [], views: 0, clicks: 0 };
const EMPTY_PACKS = { packs: { total: 0, active: 0, draft: 0 }, recent: [], discount: null };
const EMPTY_FBT = { configured: false, enabled: false, mode: 'manual', rules: { total: 0, manual: 0, ai: 0 }, recent: [], offer: { enabled: false, state: null, message: '' } };
const EMPTY_CART = {
  configured: false, enabled: true,
  sections: { progressBar: false, upsell: false, coupons: false, announcement: false, countdown: false, banner: false },
  freeGifts: { tiers: 0, state: null, message: '' }, clicks: { checkout: 0, coupon: 0 },
};
const UNCHECKED = { checked: false, enabled: true };
const CART_SECTIONS = [
  ['progressBar', 'Progress bar'], ['upsell', 'Upsells'], ['coupons', 'Coupons'],
  ['announcement', 'Announcement'], ['countdown', 'Countdown'], ['banner', 'Image banner'],
];

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const safe = (promise, fallback, what) => promise.catch((error) => {
    console.error(`[home] ${what} failed:`, String(error?.message || error).slice(0, 200));
    return fallback;
  });
  const [bundle, packs, fbt, cart, sales, comboEmbed, packsEmbed, fbtEmbed, cartEmbed] = await Promise.all([
    safe(getBundleStats(shop, DAYS), EMPTY_BUNDLE, 'bundle stats'),
    safe(getPacksStats(shop), EMPTY_PACKS, 'pack stats'),
    safe(getFbtStats(shop), EMPTY_FBT, 'fbt stats'),
    safe(getCartDrawerStats(shop, DAYS), EMPTY_CART, 'cart drawer stats'),
    safe(loadModuleSales(admin, shop, DAYS), { ok: false, reason: 'error' }, 'sales'),
    safe(getEmbedStatus(shop, session.accessToken, COMBO_EMBED_HANDLE), UNCHECKED, 'combo embed'),
    safe(getEmbedStatus(shop, session.accessToken, 'blocks/packs/'), UNCHECKED, 'packs embed'),
    safe(getEmbedStatus(shop, session.accessToken, 'blocks/fbt/'), UNCHECKED, 'fbt embed'),
    safe(getEmbedStatus(shop, session.accessToken, 'blocks/cart_drawer/'), UNCHECKED, 'cart drawer embed'),
  ]);
  // The plan card's details (the plan itself comes from the /app layout, which confirms it with Shopify).
  const [merchant, credits] = await Promise.all([
    safe(getMerchantPlan(shop), null, 'plan'),
    safe(getCreditStatus(shop), null, 'ai credits'),
  ]);
  const planInfo = merchant ? {
    planKey: merchant.planKey, legacyPlanLabel: merchant.legacyPlanLabel, interval: merchant.interval,
    trialEndsOn: merchant.trialEndsOn, currentPeriodEnd: merchant.currentPeriodEnd,
  } : null;
  return { shop, bundle, packs, fbt, cart, sales, comboEmbed, packsEmbed, fbtEmbed, cartEmbed, editorUrl: comboEmbedEditorUrl(shop), planInfo, credits };
};

// Dates arrive as ISO strings, MySQL DATETIME ('YYYY-MM-DD HH:MM:SS', UTC) or DATE ('YYYY-MM-DD').
function formatDate(value) {
  if (!value) return null;
  const text = String(value);
  const iso = text.includes('T') ? text : /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : `${text.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Current plan, status, billing, renewal and AI credits; changes happen on Shopify's plan page.
function PlanCard({ plan, planInfo, credits, onUpgrade, onPlans }) {
  const label = PLANS[plan]?.label || 'Free';
  const info = planInfo && planInfo.planKey === plan ? planInfo : null;
  const trialEnds = info?.trialEndsOn && new Date(`${String(info.trialEndsOn).slice(0, 10)}T23:59:59Z`) > new Date() ? formatDate(info.trialEndsOn) : null;
  const details = [];
  if (plan !== 'free' && info) {
    details.push(info.interval === 'annual' ? 'Billed yearly' : 'Billed monthly');
    const renews = formatDate(info.currentPeriodEnd);
    if (renews && !trialEnds) details.push(`Renews ${renews}`);
  }
  if (credits?.entitled) details.push(`${credits.remaining} of ${credits.allocated} AI credits left${credits.resetsAt ? ` · refresh ${formatDate(credits.resetsAt)}` : ''}`);
  details.push('Unlimited orders');
  const pitch = plan === 'free'
    ? 'Unlock Product Packs and Product Bundles with Lite ($9/month), or everything with Starter ($29/month).'
    : plan === 'lite' ? 'Add Frequently Bought Together, BRIX AI and 30 AI credits with Starter ($29/month).' : null;

  return (
    <Card>
      <InlineStack align="space-between" blockAlign="center" gap="300">
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h2" variant="headingMd">{info?.legacyPlanLabel ? `${info.legacyPlanLabel} plan` : `${label} plan`}</Text>
            {plan === 'free' ? <Badge>Free forever</Badge> : trialEnds ? <Badge tone="info">{`Trial until ${trialEnds}`}</Badge> : <Badge tone="success">Active</Badge>}
          </InlineStack>
          <Text as="p" tone="subdued">{details.join(' · ')}</Text>
          {pitch && <Text as="p" tone="subdued">{pitch}</Text>}
        </BlockStack>
        <InlineStack gap="200">
          {pitch && <Button variant="primary" onClick={onUpgrade}>Upgrade</Button>}
          <Button onClick={onPlans}>{plan === 'free' ? 'See plans' : 'Change plan'}</Button>
        </InlineStack>
      </InlineStack>
    </Card>
  );
}

// One line of the setup checklist: done, needs action, or unknown (we could not check).
function Step({ done, unknown, title, detail, action }) {
  return (
    <InlineStack align="space-between" blockAlign="center" gap="300" wrap={false}>
      <BlockStack gap="050">
        <InlineStack gap="200" blockAlign="center">
          <Text as="span" variant="bodyMd" fontWeight="semibold">{title}</Text>
          {done ? <Badge tone="success">Done</Badge> : unknown ? <Badge>Not checked</Badge> : <Badge tone="attention">Action needed</Badge>}
        </InlineStack>
        {detail ? <Text as="p" variant="bodySm" tone="subdued">{detail}</Text> : null}
      </BlockStack>
      {!done && action ? <Button onClick={action.onClick} url={action.url} target={action.url ? '_top' : undefined}>{action.label}</Button> : null}
    </InlineStack>
  );
}

function Stat({ label, value }) {
  return (
    <BlockStack gap="050">
      <Text as="p" variant="bodySm" tone="subdued">{label}</Text>
      <Text as="p" variant="headingMd">{value}</Text>
    </BlockStack>
  );
}

function RecentList({ title, items, empty, onOpen }) {
  return (
    <BlockStack gap="200">
      <Text as="h3" variant="headingSm">{title}</Text>
      {items.length === 0 ? <Text as="p" variant="bodySm" tone="subdued">{empty}</Text> : items.map((item) => (
        <InlineStack key={item.id} align="space-between" blockAlign="center" gap="200" wrap={false}>
          <InlineStack gap="200" blockAlign="center" wrap={false}>
            <Button variant="plain" onClick={() => onOpen(item)} textAlign="left">{item.label}</Button>
          </InlineStack>
          {item.badge}
        </InlineStack>
      ))}
    </BlockStack>
  );
}

export default function Home() {
  const { shop, bundle, packs, fbt, cart, sales, comboEmbed, packsEmbed, fbtEmbed, cartEmbed, editorUrl, planInfo, credits } = useLoaderData();
  const navigate = useNavigate();
  const { plan, hasFeatureAccess, openUpgrade } = usePlan();
  const { formatMoney } = useCurrency();
  const money = (v) => formatMoney(Number(v) || 0);
  const dash = (ok, fn) => (ok ? fn() : '—');
  // Every module stays visible; a locked one opens the upgrade modal instead of its editor.
  const bundlesOn = hasFeatureAccess('product_bundles');
  const packsOn = hasFeatureAccess('product_packs');
  const fbtOn = hasFeatureAccess('frequently_bought_together');
  const go = (feature, path) => () => (hasFeatureAccess(feature) ? navigate(path) : openUpgrade(feature));

  const comboDone = comboEmbed.checked && comboEmbed.enabled;
  const packsEmbedDone = packsEmbed.checked && packsEmbed.enabled;
  const fbtEmbedDone = fbtEmbed.checked && fbtEmbed.enabled;
  const fbtOfferOn = fbt.offer.enabled;
  const fbtOfferDone = fbtOfferOn && fbt.offer.state === 'active';
  const noPacks = packs.packs.total === 0;
  const discount = packs.discount;
  const discountDone = !noPacks && Boolean(discount && discount.verified);
  const cartEmbedDone = cartEmbed.checked && cartEmbed.enabled;
  const hasFreeGifts = cart.freeGifts.tiers > 0;
  const freeGiftsDone = hasFreeGifts && cart.freeGifts.state === 'active';
  const cartSectionsOn = CART_SECTIONS.filter(([key]) => cart.sections[key]);
  // The cart drawer is optional: its embed counts once the merchant has saved the Cart Editor.
  // Modules the plan doesn't include have nothing to set up.
  const allDone = (!bundlesOn || comboDone) && (!packsOn || (packsEmbedDone && (noPacks || discountDone)))
    && (!fbtOn || (fbtEmbedDone && (!fbtOfferOn || fbtOfferDone)))
    && (!cart.configured || cartEmbedDone) && (!hasFreeGifts || freeGiftsDone);

  return (
    <Page
      title="BRIX"
      titleMetadata={<Badge>{`${PLANS[plan]?.label || 'Free'} plan`}</Badge>}
      subtitle={`Bundles and Packs that lift your order value · ${shop}`}
    >
      <BlockStack gap="400">
        {!sales.ok && sales.reason === 'access_denied' && (
          <Banner tone="warning" title="Sales numbers need order access">
            <p>Shopify has not granted this app access to order data yet, so sales show as "—". Everything else on this page is real. To grant it: Dev Dashboard → this app → Settings → Access requests → Protected customer data → Manage, select Customer data with your reasons, and save (no review is needed for development stores).</p>
          </Banner>
        )}

        <PlanCard
          plan={plan}
          planInfo={planInfo}
          credits={credits}
          onUpgrade={() => openUpgrade(plan === 'free' ? 'product_packs' : 'frequently_bought_together')}
          onPlans={() => navigate('/app/subscribe')}
        />

        <InlineGrid columns={{ xs: 1, sm: 2, lg: 3 }} gap="300">
          <KpiCard accent={SERIES.combo} label={`Combo orders · ${DAYS} days`} value={dash(sales.ok, () => formatInt(sales.combo.orders))} hint="Paid orders from combos" />
          <KpiCard accent={SERIES.packs} label={`Pack orders · ${DAYS} days`} value={dash(sales.ok, () => formatInt(sales.packs.orders))} hint={sales.ok ? `${formatInt(sales.packs.units)} units sold` : undefined} />
          <KpiCard accent={SERIES.fbt} label={`FBT orders · ${DAYS} days`} value={dash(sales.ok, () => formatInt(sales.fbt.orders))} hint={sales.ok ? `${formatInt(sales.fbt.units)} units added through FBT` : undefined} />
          <KpiCard accent={SERIES.combo} label={`Combo revenue · ${DAYS} days`} value={dash(sales.ok, () => money(sales.combo.revenue))} />
          <KpiCard accent={SERIES.packs} label={`Pack revenue · ${DAYS} days`} value={dash(sales.ok, () => money(sales.packs.revenue))} />
          <KpiCard accent={SERIES.fbt} label={`FBT revenue · ${DAYS} days`} value={dash(sales.ok, () => money(sales.fbt.revenue))} />
        </InlineGrid>

        <InlineGrid columns={{ xs: 1, md: 2 }} gap="400">
          <Card>
            <BlockStack gap="400">
              <InlineStack align="space-between" blockAlign="center">
                <Text as="h2" variant="headingMd">Build a Combo</Text>
                {!bundlesOn ? <LockPill featureKey="product_bundles" />
                  : bundle.templates.total === 0 ? <Badge>No combos yet</Badge> : <Badge tone={bundle.templates.active ? 'success' : undefined}>{`${bundle.templates.active} active`}</Badge>}
              </InlineStack>
              <Text as="p" tone="subdued">Let shoppers build their own box or combo, with tiered discounts, on a page of your store.</Text>
              <InlineGrid columns={2} gap="300">
                <Stat label="Combos" value={formatInt(bundle.templates.total)} />
                <Stat label="Active" value={formatInt(bundle.templates.active)} />
                <Stat label={`Views · ${DAYS}d`} value={formatInt(bundle.views)} />
                <Stat label={`Clicks · ${DAYS}d`} value={formatInt(bundle.clicks)} />
              </InlineGrid>
              <Divider />
              <RecentList
                title="Recently edited"
                items={bundle.recent.map((t) => ({ id: t.id, label: t.name, badge: <Badge tone={t.active ? 'success' : undefined}>{t.active ? 'Active' : 'Off'}</Badge> }))}
                empty="Create your first combo to see it here."
                onOpen={(item) => go('product_bundles', `/app/bundles/customize?templateId=${item.id}`)()}
              />
              <InlineStack gap="200">
                {bundlesOn
                  ? <Button variant="primary" onClick={() => navigate('/app/bundles')}>{bundle.templates.total ? 'Manage combos' : 'Create a combo'}</Button>
                  : <Button variant="primary" onClick={() => openUpgrade('product_bundles')}>Unlock Product Bundles</Button>}
                <Button onClick={() => navigate('/app/analytics')}>Analytics</Button>
              </InlineStack>
            </BlockStack>
          </Card>

          <Card>
            <BlockStack gap="400">
              <InlineStack align="space-between" blockAlign="center">
                <Text as="h2" variant="headingMd">Packs</Text>
                {!packsOn ? <LockPill featureKey="product_packs" />
                  : noPacks ? <Badge>No Packs yet</Badge> : <Badge tone={packs.packs.active ? 'success' : undefined}>{`${packs.packs.active} active`}</Badge>}
              </InlineStack>
              <Text as="p" tone="subdued">Quantity offers on your product pages: buy more, save more, with the discount applied at checkout.</Text>
              <InlineGrid columns={2} gap="300">
                <Stat label="Packs" value={formatInt(packs.packs.total)} />
                <Stat label="Active" value={formatInt(packs.packs.active)} />
                <Stat label="Drafts" value={formatInt(packs.packs.draft)} />
                <Stat label="Units sold" value={dash(sales.ok, () => formatInt(sales.packs.units))} />
              </InlineGrid>
              <Divider />
              <RecentList
                title="Recently edited"
                items={packs.recent.map((p) => ({ id: p.id, label: p.title, badge: <Badge tone={p.status === 'active' ? 'success' : undefined}>{p.status === 'active' ? 'Active' : p.status}</Badge> }))}
                empty="Create your first Pack to see it here."
                onOpen={(item) => go('product_packs', `/app/packs/${item.id}/edit`)()}
              />
              <InlineStack gap="200">
                {packsOn ? (
                  <>
                    <Button variant="primary" onClick={() => navigate(noPacks ? '/app/packs/new' : '/app/packs')}>{noPacks ? 'Create a Pack' : 'Manage Packs'}</Button>
                    {!noPacks && <Button onClick={() => navigate('/app/packs/new')}>New Pack</Button>}
                  </>
                ) : <Button variant="primary" onClick={() => openUpgrade('product_packs')}>Unlock Product Packs</Button>}
              </InlineStack>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="400">
              <InlineStack align="space-between" blockAlign="center">
                <Text as="h2" variant="headingMd">Frequently Bought Together</Text>
                {!fbtOn ? <LockPill featureKey="frequently_bought_together" />
                  : !fbt.configured ? <Badge>Not set up</Badge> : <Badge tone={fbt.enabled ? 'success' : undefined}>{fbt.enabled ? 'On' : 'Off'}</Badge>}
              </InlineStack>
              <Text as="p" tone="subdued">Recommend products that go together on your product pages, with an optional bundle discount at checkout.</Text>
              <InlineGrid columns={2} gap="300">
                <Stat label="Rules" value={formatInt(fbt.rules.total)} />
                <Stat label="Mode" value={fbt.mode === 'ai' ? 'AI' : 'Manual'} />
                <Stat label="Bundle offer" value={fbt.offer.enabled ? (fbt.offer.state === 'active' ? 'Live' : 'On') : 'Off'} />
                <Stat label="Units sold" value={dash(sales.ok, () => formatInt(sales.fbt.units))} />
              </InlineGrid>
              <Divider />
              <RecentList
                title="Rules"
                items={fbt.recent.map((r) => ({ id: r.id, label: r.name, badge: <Badge>{r.source === 'ai' ? 'AI' : 'Manual'}</Badge> }))}
                empty="Add a rule so shoppers see what goes with a product."
                onOpen={go('frequently_bought_together', '/app/fbt')}
              />
              <InlineStack gap="200">
                {fbtOn
                  ? <Button variant="primary" onClick={() => navigate('/app/fbt')}>{fbt.configured ? 'Manage FBT' : 'Set up FBT'}</Button>
                  : <Button variant="primary" onClick={() => openUpgrade('frequently_bought_together')}>Unlock FBT</Button>}
              </InlineStack>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="400">
              <InlineStack align="space-between" blockAlign="center">
                <Text as="h2" variant="headingMd">Cart drawer</Text>
                {!cart.configured ? <Badge>Not set up</Badge> : <Badge tone={cart.enabled ? 'success' : undefined}>{cart.enabled ? 'On' : 'Off'}</Badge>}
              </InlineStack>
              <Text as="p" tone="subdued">Replace your theme's cart with a drawer that has a progress bar with free gifts, coupons, upsells and a countdown.</Text>
              <InlineGrid columns={2} gap="300">
                <Stat label="Sections on" value={formatInt(cartSectionsOn.length)} />
                <Stat label="Free gift milestones" value={formatInt(cart.freeGifts.tiers)} />
                <Stat label={`Checkout taps · ${DAYS}d`} value={formatInt(cart.clicks.checkout)} />
                <Stat label={`Coupon taps · ${DAYS}d`} value={formatInt(cart.clicks.coupon)} />
              </InlineGrid>
              <Divider />
              <BlockStack gap="200">
                <Text as="h3" variant="headingSm">Sections</Text>
                <InlineStack gap="150" wrap>
                  {CART_SECTIONS.map(([key, label]) => (
                    <Badge key={key} tone={cart.sections[key] ? 'success' : undefined}>{`${label}: ${cart.sections[key] ? 'On' : 'Off'}`}</Badge>
                  ))}
                </InlineStack>
              </BlockStack>
              <InlineStack gap="200">
                <Button variant="primary" onClick={() => navigate('/app/cartdrawer')}>{cart.configured ? 'Open Cart Editor' : 'Design your cart'}</Button>
              </InlineStack>
            </BlockStack>
          </Card>
        </InlineGrid>

        <Card>
          <BlockStack gap="300">
            <InlineStack align="space-between" blockAlign="center">
              <Text as="h2" variant="headingMd">Store setup</Text>
              {allDone ? <Badge tone="success">All set</Badge> : null}
            </InlineStack>
            {bundlesOn && (
              <>
                <Step
                  done={comboDone}
                  unknown={!comboEmbed.checked}
                  title="BRIX Combo pages app embed"
                  detail="Shows your published combo pages on the storefront."
                  action={{ label: 'Open theme editor', url: editorUrl }}
                />
                <Divider />
              </>
            )}
            {packsOn && (
              <>
                <Step
                  done={packsEmbedDone}
                  unknown={!packsEmbed.checked}
                  title="BRIX Packs app embed"
                  detail="Shows Pack offers on product pages."
                  action={{ label: 'Open theme editor', url: editorUrl }}
                />
                <Divider />
              </>
            )}
            {fbtOn && (
              <>
                <Step
                  done={fbtEmbedDone}
                  unknown={!fbtEmbed.checked}
                  title="BRIX FBT app embed"
                  detail="Shows the Frequently Bought Together widget on product pages."
                  action={{ label: 'Open theme editor', url: editorUrl }}
                />
                <Divider />
              </>
            )}
            {packsOn && (
              <>
                <Step
                  done={discountDone}
                  unknown={noPacks}
                  title="Packs checkout discount"
                  detail={noPacks ? 'Create a Pack first; the app then verifies its checkout discount.' : (discount ? discount.message || `Status: ${discount.state}` : 'Not verified yet. Open a Pack and save it to verify.')}
                  action={noPacks ? undefined : { label: 'Open Packs', onClick: () => navigate('/app/packs') }}
                />
                <Divider />
              </>
            )}
            {fbtOn && fbtOfferOn && (
              <>
                <Step
                  done={fbtOfferDone}
                  title="FBT bundle offer discount"
                  detail={fbt.offer.message || 'Not confirmed yet. Open FBT and save to sync the checkout discount.'}
                  action={{ label: 'Open FBT', onClick: () => navigate('/app/fbt') }}
                />
                <Divider />
              </>
            )}
            <Step
              done={cartEmbedDone}
              unknown={!cartEmbed.checked}
              title="BRIX Cart drawer app embed"
              detail={cart.configured
                ? "Replaces your theme's cart with the drawer you design in Cart Editor."
                : "Optional. Replaces your theme's cart with the drawer you design in Cart Editor."}
              action={{ label: 'Open theme editor', url: editorUrl }}
            />
            {hasFreeGifts && (
              <>
                <Divider />
                <Step
                  done={freeGiftsDone}
                  title="Free gift discount"
                  detail={cart.freeGifts.message || 'Not confirmed yet. Open Cart Editor and save the Progress Bar to sync the checkout discount.'}
                  action={{ label: 'Open Cart Editor', onClick: () => navigate('/app/cartdrawer') }}
                />
              </>
            )}
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
