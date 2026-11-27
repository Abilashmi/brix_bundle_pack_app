import { useMemo } from 'react';
import { useLoaderData, useNavigate, useRouteError } from 'react-router';
import { boundary } from '@shopify/shopify-app-react-router/server';
import { Page, Card, BlockStack, InlineGrid, InlineStack, Text, Select, Banner, DataTable } from '@shopify/polaris';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { authenticate } from '../shopify.server';
import { getBundleStats, getPacksStats } from '../services/overview.server';
import { loadModuleSales } from '../services/module-sales.server';
import { percent, share } from '../utils/module-sales.shared.js';
import { useCurrency } from '../components/CurrencyContext';
import { KpiCard, ChartLegend, ChartTooltip, SERIES, INK, useMounted, formatDay, formatInt, formatPercent } from '../components/insights/InsightsKit';

const RANGES = [7, 30, 90];
const EMPTY_BUNDLE = { templates: { total: 0, active: 0 }, recent: [], names: {}, views: 0, clicks: 0, daily: [], perTemplate: {}, discountCodes: [] };
const EMPTY_PACKS = { packs: { total: 0, active: 0, draft: 0 }, recent: [], titles: {}, discount: null };

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const asked = Number(new URL(request.url).searchParams.get('range'));
  const days = RANGES.includes(asked) ? asked : 30;
  const safe = (promise, fallback, what) => promise.catch((error) => {
    console.error(`[analytics] ${what} failed:`, String(error?.message || error).slice(0, 200));
    return fallback;
  });
  const [bundle, packs, sales] = await Promise.all([
    safe(getBundleStats(shop, days), EMPTY_BUNDLE, 'bundle stats'),
    safe(getPacksStats(shop), EMPTY_PACKS, 'pack stats'),
    safe(loadModuleSales(admin, shop, days), { ok: false, reason: 'error', message: 'Could not load orders.' }, 'sales'),
  ]);
  return { days, bundle, packs, sales };
};

function SalesBanner({ sales }) {
  if (sales.ok) {
    return sales.truncated ? (
      <Banner tone="info">Based on the latest {formatInt(sales.scanned)} orders in this period. Choose a shorter range for complete numbers.</Banner>
    ) : null;
  }
  if (sales.reason === 'access_denied') {
    return (
      <Banner tone="warning" title="Order data isn't available to this app yet">
        <p>Shopify has not granted this app access to order data, so combo, Pack and FBT sales cannot be shown. Page views and clicks below are still real. To grant it: Dev Dashboard → this app → Settings → Access requests → Protected customer data → Manage, select Customer data with your reasons, and save (no review is needed for development stores). Sales then fill in automatically.</p>
      </Banner>
    );
  }
  return (
    <Banner tone="critical" title="Sales could not be loaded">
      <p>{sales.message || 'Please try again in a moment.'}</p>
    </Banner>
  );
}

function RevenueChart({ daily, formatMoney, symbol }) {
  const mounted = useMounted();
  const data = daily.map((d) => ({ label: formatDay(d.date), combo: d.comboRevenue, packs: d.packRevenue, fbt: d.fbtRevenue }));
  const hasData = data.some((d) => d.combo > 0 || d.packs > 0 || d.fbt > 0);
  if (!hasData) return <Text as="p" tone="subdued">No combo, Pack or FBT sales in this period yet.</Text>;
  return (
    <div role="img" aria-label="Daily revenue from combos, Packs and FBT, stacked by day" style={{ width: '100%', height: 260 }}>
      {mounted && (
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={INK.grid} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: INK.muted, fontSize: 11 }} />
            <YAxis tickLine={false} axisLine={false} width={52} tick={{ fill: INK.muted, fontSize: 11 }} tickFormatter={(v) => `${symbol}${Number(v).toLocaleString('en-US')}`} />
            <Tooltip cursor={{ fill: 'rgba(0,0,0,0.04)' }} content={<ChartTooltip format={(v) => formatMoney(v)} />} />
            <Bar dataKey="combo" name="Combos" stackId="rev" fill={SERIES.combo} stroke="#fff" strokeWidth={2} maxBarSize={18} />
            <Bar dataKey="packs" name="Packs" stackId="rev" fill={SERIES.packs} stroke="#fff" strokeWidth={2} maxBarSize={18} />
            <Bar dataKey="fbt" name="FBT" stackId="rev" fill={SERIES.fbt} stroke="#fff" strokeWidth={2} maxBarSize={18} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

// A label at the last point of a line, so the series is named on the chart as well as in the legend.
const endLabel = (text, color, lastIndex) => ({ x, y, index }) => (index === lastIndex
  ? <text x={x + 8} y={y + 4} fill={INK.secondary} fontSize={11} fontWeight={600}><tspan fill={color}>●</tspan> {text}</text>
  : null);

function EngagementChart({ daily }) {
  const mounted = useMounted();
  const data = daily.map((d) => ({ label: formatDay(d.date), views: d.views, clicks: d.clicks }));
  const hasData = data.some((d) => d.views > 0 || d.clicks > 0);
  if (!hasData) return <Text as="p" tone="subdued">No combo page visits recorded in this period yet.</Text>;
  const last = data.length - 1;
  return (
    <div role="img" aria-label="Daily combo page views and checkout clicks" style={{ width: '100%', height: 240 }}>
      {mounted && (
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: 70, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={INK.grid} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} tick={{ fill: INK.muted, fontSize: 11 }} />
            <YAxis tickLine={false} axisLine={false} width={36} allowDecimals={false} tick={{ fill: INK.muted, fontSize: 11 }} />
            <Tooltip content={<ChartTooltip format={(v) => formatInt(v)} />} />
            <Line type="monotone" dataKey="views" name="Page views" stroke={SERIES.combo} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} label={endLabel('Views', SERIES.combo, last)} />
            <Line type="monotone" dataKey="clicks" name="Checkout clicks" stroke={SERIES.combo} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} label={endLabel('Clicks', SERIES.combo, last)} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

export default function Analytics() {
  const { days, bundle, packs, sales } = useLoaderData();
  const navigate = useNavigate();
  const { formatMoney, symbol } = useCurrency();
  const money = (v) => formatMoney(Number(v) || 0);

  const comboOrders = sales.ok ? sales.combo.orders : null;
  const packOrders = sales.ok ? sales.packs.orders : null;
  const fbtOrders = sales.ok ? sales.fbt.orders : null;
  const allOrders = sales.ok ? sales.totals.orders : 0;
  const ctr = percent(bundle.clicks, bundle.views);
  const conversion = sales.ok ? percent(comboOrders, bundle.views) : null;
  const dash = (v, fn) => (v == null ? '—' : fn(v));

  const comboRows = useMemo(() => {
    const ids = new Set([...Object.keys(bundle.perTemplate), ...(sales.ok ? Object.keys(sales.combo.byTemplate) : [])]);
    return [...ids].map((id) => {
      const ev = bundle.perTemplate[id] || { views: 0, clicks: 0 };
      const sold = sales.ok ? sales.combo.byTemplate[id] || { orders: 0, revenue: 0 } : null;
      return { id, name: id === 'unknown' ? 'Combo orders without a template' : (bundle.names[id] || `Combo #${id} (deleted)`), views: ev.views, clicks: ev.clicks, orders: sold ? sold.orders : null, revenue: sold ? sold.revenue : null };
    }).filter((r) => r.views || r.clicks || r.orders || r.revenue)
      .sort((a, b) => (b.revenue || 0) - (a.revenue || 0) || b.views - a.views).slice(0, 10);
  }, [bundle, sales]);

  const packRows = useMemo(() => {
    if (!sales.ok) return [];
    return Object.entries(sales.packs.byPack).map(([id, r]) => ({ id, name: packs.titles[id] || `Pack #${id} (deleted)`, ...r }))
      .sort((a, b) => b.revenue - a.revenue).slice(0, 10);
  }, [packs, sales]);

  const fbtRows = useMemo(() => {
    if (!sales.ok) return [];
    return Object.entries(sales.fbt.byProduct).map(([name, r]) => ({ name, ...r })).sort((a, b) => b.revenue - a.revenue).slice(0, 10);
  }, [sales]);

  const dailyRows = sales.ok ? sales.daily.filter((d) => d.comboOrders || d.packOrders || d.fbtOrders).map((d) => [formatDay(d.date), formatInt(d.comboOrders), money(d.comboRevenue), formatInt(d.packOrders), money(d.packRevenue), formatInt(d.fbtOrders), money(d.fbtRevenue)]) : [];

  return (
    <Page title="Analytics" subtitle="How your combos and Packs are selling">
      <BlockStack gap="400">
        <InlineStack align="space-between" blockAlign="center" gap="300">
          <Text as="p" tone="subdued">{`Last ${days} days`}</Text>
          <div style={{ minWidth: 180 }}>
            <Select label="Period" labelHidden options={RANGES.map((d) => ({ label: `Last ${d} days`, value: String(d) }))} value={String(days)} onChange={(v) => navigate(`/app/analytics?range=${v}`)} />
          </div>
        </InlineStack>

        <SalesBanner sales={sales} />

        <InlineGrid columns={{ xs: 1, sm: 2, lg: 3 }} gap="300">
          <KpiCard accent={SERIES.combo} label="Combo orders" value={dash(comboOrders, formatInt)} hint={sales.ok ? `${formatPercent(share(comboOrders, allOrders))} of ${formatInt(allOrders)} paid orders` : 'Needs order access'} />
          <KpiCard accent={SERIES.packs} label="Pack orders" value={dash(packOrders, formatInt)} hint={sales.ok ? `${formatInt(sales.packs.units)} units sold` : 'Needs order access'} />
          <KpiCard accent={SERIES.fbt} label="FBT orders" value={dash(fbtOrders, formatInt)} hint={sales.ok ? `${formatInt(sales.fbt.units)} units added through FBT` : 'Needs order access'} />
          <KpiCard accent={SERIES.combo} label="Combo revenue" value={dash(sales.ok ? sales.combo.revenue : null, money)} hint="Order totals of combo orders" />
          <KpiCard accent={SERIES.packs} label="Pack revenue" value={dash(sales.ok ? sales.packs.revenue : null, money)} hint="Pack lines, after discounts" />
          <KpiCard accent={SERIES.fbt} label="FBT revenue" value={dash(sales.ok ? sales.fbt.revenue : null, money)} hint="FBT lines, after discounts" />
        </InlineGrid>

        <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="300">
          <KpiCard label="Combo page views" value={formatInt(bundle.views)} hint="Recorded on your storefront" />
          <KpiCard label="Checkout clicks" value={formatInt(bundle.clicks)} hint="From combo pages" />
          <KpiCard label="Click-through" value={formatPercent(ctr)} hint="Clicks ÷ page views" />
          <KpiCard label="Combo conversion" value={formatPercent(conversion)} hint="Combo orders ÷ page views" />
        </InlineGrid>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">Revenue by day</Text>
            <ChartLegend items={[{ label: 'Combos', color: SERIES.combo }, { label: 'Packs', color: SERIES.packs }, { label: 'FBT', color: SERIES.fbt }]} />
            <RevenueChart daily={sales.ok ? sales.daily : []} formatMoney={money} symbol={symbol} />
            {dailyRows.length > 0 && (
              <details>
                <summary style={{ cursor: 'pointer', color: INK.secondary, fontSize: 13 }}>View as a table</summary>
                <div style={{ marginTop: 8 }}>
                  <DataTable columnContentTypes={['text', 'numeric', 'numeric', 'numeric', 'numeric', 'numeric', 'numeric']} headings={['Day', 'Combo orders', 'Combo revenue', 'Pack orders', 'Pack revenue', 'FBT orders', 'FBT revenue']} rows={dailyRows} />
                </div>
              </details>
            )}
            <Text as="p" variant="bodySm" tone="subdued">Paid orders only; cancelled orders are not counted. An order that contains more than one of these appears in each.</Text>
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">Combo page activity</Text>
            <ChartLegend items={[{ label: 'Page views', color: SERIES.combo }, { label: 'Checkout clicks', color: SERIES.combo, dashed: true }]} />
            <EngagementChart daily={bundle.daily} />
          </BlockStack>
        </Card>

        <InlineGrid columns={{ xs: 1, lg: 2 }} gap="400">
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Top combos</Text>
              {comboRows.length ? (
                <DataTable
                  columnContentTypes={['text', 'numeric', 'numeric', 'numeric', 'numeric', 'numeric']}
                  headings={['Combo', 'Views', 'Clicks', 'Orders', 'Revenue', 'Conversion']}
                  rows={comboRows.map((r) => [r.name, formatInt(r.views), formatInt(r.clicks), dash(r.orders, formatInt), dash(r.revenue, money), formatPercent(r.orders == null ? null : percent(r.orders, r.views))])}
                />
              ) : <Text as="p" tone="subdued">No combo activity in this period yet.</Text>}
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Pack performance</Text>
              {packRows.length ? (
                <DataTable
                  columnContentTypes={['text', 'numeric', 'numeric', 'numeric']}
                  headings={['Pack', 'Orders', 'Units', 'Revenue']}
                  rows={packRows.map((r) => [r.name, formatInt(r.orders), formatInt(r.units), money(r.revenue)])}
                />
              ) : <Text as="p" tone="subdued">{sales.ok ? 'No Pack sales in this period yet.' : 'Pack sales need order access.'}</Text>}
            </BlockStack>
          </Card>
        </InlineGrid>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">Frequently Bought Together</Text>
            {fbtRows.length ? (
              <DataTable
                columnContentTypes={['text', 'numeric', 'numeric', 'numeric']}
                headings={['Product added through FBT', 'Orders', 'Units', 'Revenue']}
                rows={fbtRows.map((r) => [r.name, formatInt(r.orders), formatInt(r.units), money(r.revenue)])}
              />
            ) : <Text as="p" tone="subdued">{sales.ok ? 'No sales from the FBT widget in this period yet. Lines added through it are marked, so they show here once ordered.' : 'FBT sales need order access.'}</Text>}
          </BlockStack>
        </Card>

        {bundle.discountCodes.length > 0 && (
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Discount codes used on combos</Text>
              <DataTable columnContentTypes={['text', 'numeric', 'numeric']} headings={['Code', 'Uses', 'Revenue']} rows={bundle.discountCodes.map((c) => [c.code, formatInt(c.uses), money(c.revenue)])} />
            </BlockStack>
          </Card>
        )}
      </BlockStack>
    </Page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
