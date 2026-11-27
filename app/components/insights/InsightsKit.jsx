import { useEffect, useState } from 'react';
import { Card, BlockStack, InlineStack, Text } from '@shopify/polaris';

// Series colours: fixed order from the validated reference palette (blue, orange, aqua). Combos are
// always blue, Packs orange and FBT aqua, on every chart. Validated all-pairs: CVD ΔE ≥ 9.2, normal ΔE ≥ 24.
// Aqua is under 3:1 contrast on white, so every chart that uses it also has a legend, tooltips and a table view.
export const SERIES = { combo: '#2a78d6', packs: '#eb6834', fbt: '#1baf7a' };
export const INK = { primary: '#0b0b0b', secondary: '#52514e', muted: '#8a8984', grid: '#ecebe8' };

// Charts measure their container, so they render after mount.
export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

export const formatPercent = (value) => (value == null ? '—' : `${value}%`);
export const formatInt = (value) => Number(value || 0).toLocaleString('en-US');

export function formatDay(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// One headline number. `hint` says where it comes from or what it is relative to.
export function KpiCard({ label, value, hint, accent }) {
  return (
    <Card padding="400">
      <BlockStack gap="100">
        <InlineStack gap="150" blockAlign="center">
          {accent && <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: accent, display: 'inline-block' }} />}
          <Text as="p" variant="bodySm" tone="subdued">{label}</Text>
        </InlineStack>
        <Text as="p" variant="headingLg">{value}</Text>
        {hint ? <Text as="p" variant="bodySm" tone="subdued">{hint}</Text> : null}
      </BlockStack>
    </Card>
  );
}

// Legend above a chart: always shown for two or more series, so colour is never the only cue.
export function ChartLegend({ items }) {
  return (
    <InlineStack gap="400" blockAlign="center" wrap>
      {items.map((item) => (
        <InlineStack key={item.label} gap="150" blockAlign="center">
          <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 2, background: item.color, display: 'inline-block', ...(item.dashed ? { background: 'repeating-linear-gradient(90deg,' + item.color + ' 0 4px,transparent 4px 7px)', height: 2, width: 14, borderRadius: 0 } : {}) }} />
          <Text as="span" variant="bodySm">{item.label}</Text>
        </InlineStack>
      ))}
    </InlineStack>
  );
}

// Hover tooltip for recharts. Values and labels use text tokens; the swatch carries identity.
export function ChartTooltip({ active, payload, label, format }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div style={{ background: '#fff', border: '1px solid #e1e3e5', borderRadius: 8, padding: '8px 10px', boxShadow: '0 4px 12px rgba(0,0,0,.08)', fontSize: 12, color: INK.primary, minWidth: 140 }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{label}</div>
      {payload.map((entry) => (
        <div key={entry.dataKey} style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'space-between' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: INK.secondary }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: entry.color, display: 'inline-block' }} />
            {entry.name}
          </span>
          <span style={{ fontWeight: 600 }}>{format ? format(entry.value, entry.dataKey) : entry.value}</span>
        </div>
      ))}
    </div>
  );
}
