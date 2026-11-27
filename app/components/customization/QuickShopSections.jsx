// Sidebar sections of the box combo templates (Quantity / Weight / Value Box). Every setting
// is a flat qs_* key on the combo config; a missing key shows the default
// from the shared kit (app/utils/combo-quickshop.shared.js), which is also
// what the storefront and the preview fall back to.
import { memo, useMemo, useState } from 'react';
import { useAppBridge } from '@shopify/app-bridge-react';
import { BlockStack, Button, Checkbox, ChoiceList, Combobox, FormLayout, Icon, InlineStack, Listbox, Select, Tag, Text, TextField } from '@shopify/polaris';
import { SearchIcon } from '@shopify/polaris-icons';
import { SectionCard } from './SectionCard';
import { createComboWeightCore, defaultWeightPricing, fixedMeasureFor } from '../../utils/combo-weight.shared.js';
import { createQuickShopKit } from '../../utils/combo-quickshop.shared.js';
import { filterHiddenNote } from '../../utils/combo-filter-notes.shared.js';

const kit = createQuickShopKit(createComboWeightCore());
const val = (config, key) => kit.opt(config, key);
const isOn = (config, key) => kit.on(config, key);

/**
 * Pick one of the built-in SVG icons (no emoji), or paste an https image link.
 * fallback = what the page draws when the value isn't an icon name.
 */
function IconPicker({ label, value, onChange, fallback = 'gift' }) {
  const isUrl = /^https:\/\//.test(value || '');
  const current = isUrl ? '' : kit.iconName(value, fallback);
  return (
    <div>
      <Text as="p" variant="bodySm">{label}</Text>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' }} role="radiogroup" aria-label={label}>
        {kit.ICON_NAMES.map((name) => {
          const on = current === name;
          return (
            <button
              key={name} type="button" role="radio" aria-checked={on} aria-label={name} title={name}
              onClick={() => onChange(name)}
              style={{ width: 34, height: 34, padding: 7, borderRadius: 8, cursor: 'pointer', border: `1px solid ${on ? '#2563eb' : '#d1d5db'}`, background: on ? '#eff6ff' : '#fff', color: on ? '#2563eb' : '#374151' }}
              // eslint-disable-next-line react/no-danger -- the kit's own fixed SVG markup
              dangerouslySetInnerHTML={{ __html: kit.svgIcon(name) }}
            />
          );
        })}
      </div>
      <TextField
        label="Or an image link" value={isUrl ? value : ''} placeholder="https://… (optional)" autoComplete="off"
        onChange={(v) => onChange(v.trim() ? v.trim() : current || fallback)}
      />
    </div>
  );
}

/** One icon per tier, kept as qs_tier_icons ("gift, truck, …"); off = no icons. */
function TierIcons({ config, updateConfig }) {
  const tiers = config.weight_pricing?.tiers || [];
  const saved = String(val(config, 'qs_tier_icons') || '').split(',').map((s) => s.trim());
  const enabled = saved.some(Boolean);
  const count = Math.max(tiers.length, 1);
  const iconAt = (i) => saved[i] || kit.TIER_ICON_ORDER[i % kit.TIER_ICON_ORDER.length];
  const setAt = (i, icon) => {
    const next = Array.from({ length: Math.max(count, saved.length) }, (_, j) => iconAt(j));
    next[i] = icon;
    updateConfig('qs_tier_icons', next.join(', '));
  };
  return (
    <BlockStack gap="300">
      <Checkbox
        label="Icons on the milestones" checked={enabled}
        onChange={(v) => updateConfig('qs_tier_icons', v ? kit.DEFAULTS.qs_tier_icons : '')}
      />
      {enabled && Array.from({ length: count }, (_, i) => (
        <IconPicker
          key={tiers[i]?.id || i} fallback={i}
          label={`Tier ${i + 1}${tiers[i]?.label ? ` · ${tiers[i].label}` : ''}`}
          value={iconAt(i)} onChange={(icon) => setAt(i, icon)}
        />
      ))}
    </BlockStack>
  );
}

/** A row of small visual thumbnails to pick a style from. */
export function StylePicker({ label, value, options, onChange }) {
  return (
    <BlockStack gap="150">
      <Text as="span" variant="bodyMd">{label}</Text>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: 8 }} role="radiogroup" aria-label={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.value)}
              style={{
                border: on ? '2px solid #2563eb' : '1px solid #d1d5db', borderRadius: 10, background: on ? '#eff6ff' : '#fff',
                padding: '8px 6px 6px', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 6,
              }}
            >
              <div style={{ height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{o.preview}</div>
              <span style={{ fontSize: 12, fontWeight: on ? 700 : 500, color: '#111827' }}>{o.label}</span>
            </button>
          );
        })}
      </div>
    </BlockStack>
  );
}

const track = { height: 5, borderRadius: 9, background: '#e5e7eb', position: 'relative', width: '100%' };
const fill = (w, color = '#2563eb') => ({ position: 'absolute', left: 0, top: 0, bottom: 0, width: w, borderRadius: 9, background: color });
const dot = (left, on) => ({ position: 'absolute', left, top: '50%', width: 11, height: 11, margin: '-5.5px 0 0 -5.5px', borderRadius: '50%', background: on ? '#16a34a' : '#fff', border: `2px solid ${on ? '#16a34a' : '#cbd5e1'}` });

const TOP_STYLES = [
  { value: 'milestones', label: 'Milestones', preview: <div style={track}><div style={fill('55%')} /><span style={dot('40%', true)} /><span style={dot('90%', false)} /></div> },
  { value: 'bar', label: 'Bar + ticks', preview: <div style={track}><div style={fill('60%')} /><span style={{ ...dot('50%', true), width: 7, height: 7, margin: '-3.5px 0 0 -3.5px' }} /></div> },
  { value: 'steps', label: 'Steps', preview: <div style={{ display: 'flex', gap: 3, width: '100%' }}><div style={{ ...track, background: '#16a34a' }} /><div style={track}><div style={fill('40%')} /></div><div style={track} /></div> },
  { value: 'text', label: 'Text only', preview: <span style={{ fontSize: 11, color: '#16a34a', fontWeight: 700 }}>Add 2 more…</span> },
  { value: 'none', label: 'Hidden', preview: <span style={{ fontSize: 11, color: '#9ca3af' }}>—</span> },
];

const BAR_STYLES = [
  { value: 'full', label: 'Message + items', preview: <div style={{ width: '100%' }}><div style={{ fontSize: 9, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 3 }}><span style={{ width: 10, height: 10, borderRadius: '50%', background: '#16a34a' }} />You unlocked</div><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span style={{ fontSize: 9 }}>5 Items</span><span style={{ background: '#2563eb', borderRadius: 4, width: 26, height: 10 }} /></div></div> },
  { value: 'slim', label: 'Slim line', preview: <div style={{ width: '100%' }}><div style={track}><div style={fill('60%')} /></div><div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 5 }}><span style={{ fontSize: 9 }}>5 Items</span><span style={{ background: '#2563eb', borderRadius: 4, width: 26, height: 10 }} /></div></div> },
  { value: 'ring', label: 'Ring', preview: <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', justifyContent: 'space-between' }}><span style={{ width: 20, height: 20, borderRadius: '50%', border: '3px solid #2563eb', borderRightColor: '#e5e7eb', fontSize: 8, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>5</span><span style={{ background: '#2563eb', borderRadius: 4, width: 26, height: 10 }} /></div> },
  { value: 'compact', label: 'Compact', preview: <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}><span style={{ fontSize: 9 }}>5 · ₹999</span><span style={{ background: '#2563eb', borderRadius: 4, width: 26, height: 10 }} /></div> },
  // Quantity boxes only: one box per item of the next offer.
  { value: 'slots', label: 'Slots', quantityOnly: true, preview: <div style={{ width: '100%' }}><div style={{ fontSize: 8, fontWeight: 700, textAlign: 'center', marginBottom: 3 }}>Add 2 more</div><div style={{ display: 'flex', gap: 3, justifyContent: 'center' }}>{[1, 0, 0].map((f, i) => <span key={i} style={{ width: 12, height: 12, borderRadius: 3, border: `1.5px solid ${f ? '#2563eb' : '#cbd5e1'}`, background: f ? '#dbeafe' : '#fff', fontSize: 9, lineHeight: '10px', color: '#94a3b8', textAlign: 'center' }}>{f ? '' : '+'}</span>)}</div></div> },
];

function Colors({ config, updateConfig, ColorPickerField, fields }) {
  if (!ColorPickerField) return null;
  return (
    <div className="cst-grid-2">
      {fields.map(([key, label]) => (
        <ColorPickerField key={key} label={label} value={val(config, key)} onChange={(v) => updateConfig(key, v)} />
      ))}
    </div>
  );
}

function Px({ PxField, config, updateConfig, keyName, label, min = 0, max = 40 }) {
  if (!PxField) return null;
  return <PxField label={label} value={Number(val(config, keyName))} min={min} max={max} onChange={(v) => updateConfig(keyName, v)} />;
}

/* ── Layout tab ─────────────────────────────────────────────────────────── */

// The page's collections (col_1..col_N), as the storefront lists them.
function pageHandles(config) {
  const out = [];
  for (let i = 1; i <= Number(config.tab_count || 1); i++) {
    const h = config[`col_${i}`];
    if (h && !out.includes(h)) out.push(h);
  }
  return out;
}

// Picture collection bar: look, size and an optional picture per collection.
function CollectionPictures({ config, updateConfig, collections = [], PxField }) {
  const own = config.qs_chip_images && typeof config.qs_chip_images === 'object' ? config.qs_chip_images : {};
  const handles = pageHandles(config);
  const setImage = (handle, url) => {
    const next = { ...own };
    if (url) next[handle] = url; else delete next[handle];
    updateConfig('qs_chip_images', next);
  };
  return (
    <BlockStack gap="300">
      <div className="cst-grid-2">
        <Select
          label="Picture shape"
          options={[{ label: 'Circle', value: 'circle' }, { label: 'Rounded square', value: 'rounded' }, { label: 'Square', value: 'square' }]}
          value={val(config, 'qs_chip_image_shape')} onChange={(v) => updateConfig('qs_chip_image_shape', v)}
        />
        <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_chip_image_size" label="Picture size" min={40} max={120} />
      </div>
      {handles.map((h) => {
        const col = collections.find((c) => c.handle === h);
        const value = own[h] || '';
        const bad = value && !kit.httpsUrl(value);
        return (
          <TextField
            key={h}
            label={`${col?.title || h} picture`}
            value={value}
            onChange={(v) => setImage(h, v.trim())}
            placeholder="https://… (optional)"
            autoComplete="off"
            error={bad ? 'Use an https:// image link.' : undefined}
            helpText={value ? undefined : col?.image ? 'Empty = the collection\'s own image.' : 'Empty = the first product\'s image (this collection has no image in Shopify).'}
          />
        );
      })}
    </BlockStack>
  );
}

const GROUP_STYLES = [{ label: 'Dropdown', value: 'dropdown' }, { label: 'Row of chips', value: 'chips' }];
const GROUP_MAX = 5;
const GROUP_OPTION_MAX = 15;

/** Search the store's collections by name (or handle) and pick one. */
function CollectionSearch({ collections, onPick, placeholder }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = (q
    ? collections.filter((c) => String(c.title || '').toLowerCase().includes(q) || String(c.handle || '').includes(q))
    : collections).slice(0, 50);
  return (
    <Combobox
      activator={(
        <Combobox.TextField
          prefix={<Icon source={SearchIcon} tone="subdued" />}
          label="Add a collection" labelHidden placeholder={placeholder}
          value={query} onChange={setQuery} autoComplete="off"
        />
      )}
    >
      <Listbox onSelect={(handle) => { if (handle) { onPick(handle); setQuery(''); } }}>
        {matches.length ? matches.map((c) => (
          <Listbox.Option key={c.handle} value={c.handle} accessibilityLabel={c.title || c.handle}>
            <Listbox.TextOption>{c.title || c.handle}</Listbox.TextOption>
          </Listbox.Option>
        )) : (
          <Listbox.Option value="" disabled>
            <Listbox.TextOption disabled>{q ? 'No collection matches' : 'No more collections'}</Listbox.TextOption>
          </Listbox.Option>
        )}
      </Listbox>
    </Combobox>
  );
}

/**
 * Collection filter groups (qs_filter_groups): each is one filter, e.g.
 * "Weight" with the 250 g / 500 g / 1 kg / 2 kg collections, "Years" with
 * age collections. Any store collection can be an option; the page shows an
 * option only when some of its products are in that collection.
 */
function CollectionFilterGroups({ config, updateConfig, collections = [] }) {
  const groups = Array.isArray(config.qs_filter_groups) ? config.qs_filter_groups : [];
  const save = (next) => updateConfig('qs_filter_groups', next);
  const setGroup = (i, patch) => save(groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  const titleOf = (handle) => collections.find((c) => c.handle === handle)?.title || handle;
  const addGroup = () => save([...groups, { id: `g${Date.now().toString(36)}`, label: '', style: 'dropdown', options: [] }]);
  return (
    <BlockStack gap="300">
      {groups.map((group, i) => {
        const options = Array.isArray(group.options) ? group.options : [];
        const setOptions = (next) => setGroup(i, { options: next });
        const move = (k, by) => {
          const next = [...options];
          const [item] = next.splice(k, 1);
          next.splice(k + by, 0, item);
          setOptions(next);
        };
        const unused = collections.filter((c) => !options.some((o) => o.handle === c.handle));
        return (
          <div key={group.id || i} style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: 12 }}>
            <BlockStack gap="200">
              <div className="cst-grid-2">
                <TextField
                  label="Filter name" value={group.label || ''} onChange={(v) => setGroup(i, { label: v })}
                  placeholder="e.g. Weight" autoComplete="off" maxLength={40}
                  error={!String(group.label || '').trim() ? 'Name it, e.g. Weight or Age' : undefined}
                />
                <Select label="Shown as" options={GROUP_STYLES} value={group.style === 'chips' ? 'chips' : 'dropdown'} onChange={(v) => setGroup(i, { style: v })} />
              </div>
              {options.map((option, k) => (
                <InlineStack key={option.handle} gap="150" blockAlign="end" wrap={false}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <TextField
                      label={titleOf(option.handle)} value={option.label || ''} placeholder={`Shown as: ${titleOf(option.handle)}`} autoComplete="off" maxLength={40}
                      onChange={(v) => setOptions(options.map((o, m) => (m === k ? { ...o, label: v } : o)))}
                    />
                  </div>
                  <Button variant="plain" disabled={k === 0} onClick={() => move(k, -1)} accessibilityLabel={`Move ${titleOf(option.handle)} up`}>↑</Button>
                  <Button variant="plain" tone="critical" onClick={() => setOptions(options.filter((_, m) => m !== k))}>Remove</Button>
                </InlineStack>
              ))}
              {options.length < GROUP_OPTION_MAX && (
                <CollectionSearch
                  collections={unused}
                  placeholder={options.length ? 'Search to add another collection…' : 'Search collections to add…'}
                  onPick={(handle) => setOptions([...options, { handle, label: '' }])}
                />
              )}
              {!options.length && <Text as="p" variant="bodySm" tone="critical">Add at least one collection, or this filter won&apos;t show.</Text>}
              <InlineStack align="end">
                <Button variant="plain" tone="critical" onClick={() => save(groups.filter((_, j) => j !== i))}>Delete this filter</Button>
              </InlineStack>
            </BlockStack>
          </div>
        );
      })}
      {groups.length < GROUP_MAX && <Button onClick={addGroup}>Add a collection filter</Button>}
      <Text as="p" variant="bodySm" tone="subdued">
        Each filter lists collections you pick, e.g. Weight: 250 g, 500 g, 1 kg, 2 kg. Shoppers pick one per filter; picking in two filters shows products in both. An option shows only when products on this page are in that collection.
      </Text>
    </BlockStack>
  );
}

/* ── Products on the page (include / exclude) ───────────────────────────── */

const PICK_MAX = 50;

/** A titled list of picked products or collections with Add (Shopify picker) and remove. */
function PickedList({ title, help, items, type, onChange, shopify, max = PICK_MAX }) {
  const pick = async () => {
    try {
      const selected = await shopify.resourcePicker({ type, multiple: true, selectionIds: items.map((x) => ({ id: x.id })) });
      if (!selected) return;
      onChange(selected.slice(0, max).map((r) => ({ id: r.id, title: r.title, handle: r.handle })));
    } catch {
      shopify.toast.show('Could not open the picker. Please try again.', { isError: true });
    }
  };
  return (
    <BlockStack gap="150">
      <InlineStack align="space-between" blockAlign="center">
        <Text as="h6" variant="headingSm">{title}</Text>
        <Button size="slim" onClick={pick}>{items.length ? 'Change' : type === 'collection' ? 'Choose collections' : 'Choose products'}</Button>
      </InlineStack>
      <Text as="p" variant="bodySm" tone="subdued">{help}</Text>
      {items.length > 0 && (
        <InlineStack gap="100">
          {items.map((x) => <Tag key={x.id} onRemove={() => onChange(items.filter((y) => y.id !== x.id))}>{x.title || x.handle || x.id}</Tag>)}
        </InlineStack>
      )}
    </BlockStack>
  );
}

/**
 * Include / exclude on the box page. Extra products and "not part of the box
 * offer" live in weight_pricing.qualify (they change the price, so the
 * checkout discount syncs them); hidden products / collections only change
 * the page (box_hide_product_ids, box_hide_collections).
 */
function ProductsSectionComponent({ config, updateConfig, expanded, onToggle }) {
  const shopify = useAppBridge();
  const titles = config.weight_qualify_titles || {};
  const named = (ids) => (ids || []).map((id) => ({ id, title: titles[id] || '' }));
  const pricing = config.weight_pricing || defaultWeightPricing(fixedMeasureFor(config.layout) || 'weight');
  const qualify = pricing.qualify || {};
  const remember = (list) => updateConfig('weight_qualify_titles', { ...titles, ...Object.fromEntries(list.map((x) => [x.id, x.title])) });
  const setQualify = (key, list) => {
    updateConfig('weight_pricing', { ...pricing, qualify: { ...qualify, [key]: list.map((x) => x.id) } });
    remember(list);
  };
  const extra = named(qualify.extra_product_ids);
  const noOffer = named(qualify.exclude_product_ids);
  const hidden = named(config.box_hide_product_ids);
  const hiddenCols = Array.isArray(config.box_hide_collections) ? config.box_hide_collections : [];
  const count = extra.length + noOffer.length + hidden.length + hiddenCols.length;
  return (
    <SectionCard title="Products on the page" expanded={expanded} onToggle={onToggle} badge={count ? String(count) : undefined}>
      <BlockStack gap="400">
        <PickedList
          title="Add more products" type="product" items={extra} shopify={shopify}
          help="Shown on the page beyond its collections, and they count toward the box offer."
          onChange={(list) => setQualify('extra_product_ids', list)}
        />
        <PickedList
          title="Hide products" type="product" items={hidden} shopify={shopify} max={200}
          help="Left off the page even though they're in its collections."
          onChange={(list) => { updateConfig('box_hide_product_ids', list.map((x) => x.id)); remember(list); }}
        />
        <PickedList
          title="Hide collections" type="collection" items={hiddenCols} shopify={shopify} max={20}
          help="Every product that's also in one of these collections is left off the page (e.g. a Damaged or Gift card collection)."
          onChange={(list) => updateConfig('box_hide_collections', list.map((x) => ({ id: x.id, handle: x.handle, title: x.title })))}
        />
        <PickedList
          title="Not part of the box offer" type="product" items={noOffer} shopify={shopify}
          help="Still on the page and can be added, but never count toward the box price (cards say “Not part of the box offer”)."
          onChange={(list) => setQualify('exclude_product_ids', list)}
        />
        <Text as="p" variant="bodySm" tone="subdued">Changes to “Add more products” and “Not part of the box offer” update the checkout discount when you save.</Text>
      </BlockStack>
    </SectionCard>
  );
}

const WEIGHT_RANGE_MAX = 8;
const STARTER_RANGES = [{ min: 0, max: 500, label: '' }, { min: 500, max: 1000, label: '' }, { min: 1000, max: null, label: '' }];

/**
 * Weight filter (qs_filter_weight*): from the products' Shopify variant
 * weights, one option per weight on the page or the merchant's ranges (grams).
 */
function WeightFilterOptions({ config, updateConfig }) {
  const mode = val(config, 'qs_filter_weight_mode');
  const ranges = Array.isArray(config.qs_filter_weight_ranges) ? config.qs_filter_weight_ranges : [];
  const setRanges = (next) => updateConfig('qs_filter_weight_ranges', next);
  const setRange = (i, patch) => setRanges(ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const grams = (v) => (v === '' ? '' : Math.max(0, Math.round(Number(v)) || 0));
  const named = kit.weightRanges(config);
  return (
    <BlockStack gap="200">
      <div className="cst-grid-2">
        <Select
          label="Options"
          options={[
            { label: 'Each weight on the page', value: 'auto' },
            { label: 'Weight ranges I set', value: 'ranges' },
            { label: 'Slider (from – to)', value: 'slider' },
          ]}
          value={mode}
          onChange={(v) => {
            updateConfig('qs_filter_weight_mode', v);
            if (v === 'ranges' && !ranges.length) setRanges(STARTER_RANGES);
          }}
        />
        {mode !== 'slider' && <Select label="Shown as" options={GROUP_STYLES} value={val(config, 'qs_filter_weight_style')} onChange={(v) => updateConfig('qs_filter_weight_style', v)} />}
      </div>
      {mode === 'slider' && (
        <Text as="p" variant="bodySm" tone="subdued">Shoppers drag two handles between the lightest and heaviest variant on the page (e.g. 500 g – 2 kg). Each product shows its variant in that span.</Text>
      )}
      {mode === 'auto' && (
        <Text as="p" variant="bodySm" tone="subdued">Lists every variant weight of the products on the page (e.g. 250 g, 500 g, 1 kg). Picking one shows each product&apos;s variant of that weight.</Text>
      )}
      {mode === 'ranges' && (
        <BlockStack gap="200">
          {ranges.map((r, i) => {
            const bad = r.max !== null && r.max !== '' && r.max !== undefined && Number(r.max) <= Number(r.min || 0);
            return (
              // eslint-disable-next-line react/no-array-index-key -- ranges have no ids; rows only change at the end or by Remove
              <InlineStack key={i} gap="150" blockAlign="end" wrap={false}>
                <div style={{ width: 84 }}><TextField label="From (g)" type="number" min={0} value={String(r.min ?? 0)} onChange={(v) => setRange(i, { min: grams(v) || 0 })} autoComplete="off" /></div>
                <div style={{ width: 84 }}>
                  <TextField
                    label="To (g)" type="number" min={0} placeholder="and up" value={r.max === null || r.max === undefined ? '' : String(r.max)}
                    onChange={(v) => setRange(i, { max: v === '' ? null : grams(v) })} autoComplete="off" error={bad ? 'Above From' : undefined}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <TextField
                    label="Shown as" value={r.label || ''} maxLength={40} autoComplete="off"
                    placeholder={named.find((n) => n.min === Number(r.min || 0) && n.max === (r.max === '' || r.max === undefined ? null : r.max))?.label || ''}
                    onChange={(v) => setRange(i, { label: v })}
                  />
                </div>
                <Button variant="plain" tone="critical" onClick={() => setRanges(ranges.filter((_, j) => j !== i))}>Remove</Button>
              </InlineStack>
            );
          })}
          {ranges.length < WEIGHT_RANGE_MAX && (
            <InlineStack><Button onClick={() => setRanges([...ranges, { min: 0, max: null, label: '' }])}>Add a range</Button></InlineStack>
          )}
          <Text as="p" variant="bodySm" tone="subdued">In grams (1 kg = 1000 g). From is included, To is not, so 500–1000 holds 500 g but not 1 kg. Empty To = and above. A range shows only when products on the page have a variant in it.</Text>
        </BlockStack>
      )}
    </BlockStack>
  );
}

/** A text size field: unset shows the old size (what the page draws), any change saves it. */
function SizeField({ PxField, config, updateConfig, keyName, label, fallback, min = 6, max = 40 }) {
  if (!PxField) return null;
  const v = config[keyName];
  const value = v === null || v === undefined || v === '' ? fallback : Number(v);
  return <PxField label={label} value={value} min={min} max={max} onChange={(n) => updateConfig(keyName, n)} />;
}

function FiltersSectionComponent({ config, updateConfig, expanded, onToggle, collections, PxField, pageProducts }) {
  const source = val(config, 'qs_chips_source');
  // The different product types / vendors / typed tags among the page's products (null = not loaded).
  const pageValues = useMemo(() => {
    const pool = Object.values(pageProducts || {}).flat().filter(Boolean);
    if (!pool.length) return null;
    const uniq = (list) => [...new Set(list.map((v) => String(v || '').trim()).filter(Boolean))];
    const typed = String(config.qs_filter_custom_tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const hasTag = (p, t) => (p.tags || []).some((x) => String(x).toLowerCase() === t.toLowerCase());
    return {
      type: uniq(pool.map((p) => p.productType)),
      brand: uniq(pool.map((p) => p.vendor)),
      custom: typed.filter((t) => pool.some((p) => hasTag(p, t))),
    };
  }, [pageProducts, config.qs_filter_custom_tags]);
  const hiddenNote = (key) => {
    const kind = { qs_filter_type: 'type', qs_filter_brand: 'brand', qs_filter_custom: 'custom' }[key];
    return kind && isOn(config, key) && pageValues ? filterHiddenNote(kind, pageValues[kind], config.qs_filter_custom_tags) : null;
  };
  const toggleWithLabel = (key, labelKey, title, help, styleKey = null) => (
    <BlockStack gap="100">
      <Checkbox label={title} checked={isOn(config, key)} onChange={(v) => updateConfig(key, v)} helpText={help} />
      {hiddenNote(key) && <Text as="p" variant="bodySm" tone="caution">{hiddenNote(key)}</Text>}
      {isOn(config, key) && (
        <TextField label="Label" labelHidden value={val(config, labelKey)} onChange={(v) => updateConfig(labelKey, v)} autoComplete="off" />
      )}
      {/* Type / Brand / own tag / Sort: each a dropdown or a row of chips ('' = the old all-in-one setting). */}
      {isOn(config, key) && styleKey && (
        <Select
          label="Shown as" options={GROUP_STYLES}
          value={val(config, styleKey) || val(config, 'qs_filter_dd_style') || 'dropdown'}
          onChange={(v) => updateConfig(styleKey, v)}
        />
      )}
    </BlockStack>
  );
  return (
    <SectionCard title="Filters" expanded={expanded} onToggle={onToggle}>
      <FormLayout>
        <ChoiceList
          title="Filter chips"
          choices={[
            { label: 'One chip per collection', value: 'collections', helpText: 'Needs two or more collections.' },
            { label: 'Chips from product tags I choose', value: 'tags' },
            { label: 'No chips', value: 'none' },
          ]}
          selected={[source]}
          onChange={([v]) => updateConfig('qs_chips_source', v)}
        />
        {source === 'collections' && (
          <ChoiceList
            title="Collection chips look"
            choices={[
              { label: 'Text chips', value: 'text' },
              { label: 'Pictures with names', value: 'images', helpText: 'A row shoppers swipe to switch collections.' },
            ]}
            selected={[val(config, 'qs_chip_style')]}
            onChange={([v]) => updateConfig('qs_chip_style', v)}
          />
        )}
        {source === 'collections' && val(config, 'qs_chip_style') === 'images' && (
          <CollectionPictures config={config} updateConfig={updateConfig} collections={collections} PxField={PxField} />
        )}
        {source !== 'none' && (
          <Select
            label="Chips alignment"
            options={[{ label: 'Left', value: 'left' }, { label: 'Centre', value: 'center' }, { label: 'Right', value: 'right' }]}
            value={val(config, 'qs_chips_align')}
            onChange={(v) => updateConfig('qs_chips_align', v)}
            helpText="The chip row (and the picture bar). When there are more chips than fit, the row scrolls from the start."
          />
        )}
        {source === 'tags' && (
          <TextField
            label="Tags to show as chips" value={config.qs_chip_tags || ''} onChange={(v) => updateConfig('qs_chip_tags', v)}
            placeholder="Boneless, Curry Cut, Drumstick" helpText="Separate with commas. A chip shows products with that Shopify tag." autoComplete="off"
          />
        )}
        {source !== 'none' && (
          <BlockStack gap="100">
            <Checkbox label="“All” chip first" checked={isOn(config, 'qs_show_all_chip')} onChange={(v) => updateConfig('qs_show_all_chip', v)} />
            {isOn(config, 'qs_show_all_chip') && <TextField label="All chip label" labelHidden value={val(config, 'qs_all_label')} onChange={(v) => updateConfig('qs_all_label', v)} autoComplete="off" />}
          </BlockStack>
        )}
        <div className="cst-section-divider"><Text variant="headingSm" as="h6">Collection filters</Text></div>
        <CollectionFilterGroups config={config} updateConfig={updateConfig} collections={collections} />
        <div className="cst-section-divider"><Text variant="headingSm" as="h6">Dropdown filters</Text></div>
        {toggleWithLabel('qs_filter_type', 'qs_filter_type_label', 'Product type', 'Lists the Shopify product types on the page.', 'qs_filter_type_style')}
        {toggleWithLabel('qs_filter_brand', 'qs_filter_brand_label', 'Brand (vendor)', 'Lists the vendors on the page.', 'qs_filter_brand_style')}
        {toggleWithLabel('qs_filter_custom', 'qs_filter_custom_label', 'Your own tag filter', 'Tags you choose, e.g. Cut: Boneless, With skin.', 'qs_filter_custom_style')}
        {isOn(config, 'qs_filter_custom') && (
          <TextField
            label="Tags in this dropdown" value={config.qs_filter_custom_tags || ''} onChange={(v) => updateConfig('qs_filter_custom_tags', v)}
            placeholder="Boneless, With skin" helpText="Separate with commas." autoComplete="off"
          />
        )}
        {toggleWithLabel('qs_filter_weight', 'qs_filter_weight_label', 'Weight', 'From your products\' Shopify variant weights, e.g. 250 g, 500 g, 1 kg.')}
        {isOn(config, 'qs_filter_weight') && <WeightFilterOptions config={config} updateConfig={updateConfig} />}
        {toggleWithLabel('qs_filter_price', 'qs_filter_price_label', 'Price slider', 'Shoppers drag from – to between the cheapest and dearest product on the page.')}
        {toggleWithLabel('qs_filter_sort', 'qs_filter_sort_label', 'Sort', 'Price, biggest discount, name.', 'qs_filter_sort_style')}
        {toggleWithLabel('qs_filter_instock', 'qs_filter_instock_label', '“In stock” chip', 'Hides sold-out products when on.')}
        <Text as="p" variant="bodySm" tone="subdued">A filter only shows when the products on the page have at least two values for it.</Text>
        <div className="cst-section-divider"><Text variant="headingSm" as="h6">Filter look</Text></div>
        <Select
          label="Where filters show on desktop"
          options={[{ label: 'Above the products', value: 'top' }, { label: 'In a column on the left', value: 'left' }]}
          value={val(config, 'qs_filter_position')} onChange={(v) => updateConfig('qs_filter_position', v)}
          helpText="Phones always show them above the products."
        />
        {(isOn(config, 'qs_filter_price') || (isOn(config, 'qs_filter_weight') && val(config, 'qs_filter_weight_mode') === 'slider')) && (
          <Select
            label="Sliders shown as"
            options={[{ label: 'Their own row', value: 'row' }, { label: 'A dropdown with the slider inside', value: 'dropdown' }]}
            value={val(config, 'qs_slider_look')} onChange={(v) => updateConfig('qs_slider_look', v)}
          />
        )}
        <div className="cst-grid-2">
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_filter_font_size" label="Filter text size" fallback={15} max={24} />
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_filter_font_size_m" label="On phones" fallback={14} max={24} />
        </div>
      </FormLayout>
    </SectionCard>
  );
}

const cardThumb = (children) => <div style={{ width: 34, height: 30, border: '1px solid #d1d5db', borderRadius: 5, position: 'relative', background: '#fff', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', padding: 2, boxSizing: 'border-box' }}>{children}</div>;
const CARD_LAYOUTS = [
  { value: 'quick_add', label: 'Quick add', preview: cardThumb(<span style={{ position: 'absolute', top: 2, right: 2, width: 10, height: 10, borderRadius: 3, border: '1.5px solid #2563eb', color: '#2563eb', fontSize: 9, lineHeight: '8px', textAlign: 'center', fontWeight: 800 }}>+</span>) },
  { value: 'normal', label: 'Add button', preview: cardThumb(<span style={{ height: 7, borderRadius: 2, background: '#2563eb' }} />) },
];

function CardsSectionComponent({ config, updateConfig, expanded, onToggle, PxField }) {
  return (
    <SectionCard title="Product cards" expanded={expanded} onToggle={onToggle} badge={CARD_LAYOUTS.find((c) => c.value === val(config, 'qs_card_layout'))?.label}>
      <FormLayout>
        <StylePicker label="Card layout" value={val(config, 'qs_card_layout')} options={CARD_LAYOUTS} onChange={(v) => updateConfig('qs_card_layout', v)} />
        {val(config, 'qs_card_layout') === 'normal' && (
          <TextField label="Add button text" value={config.qs_add_label ?? val(config, 'qs_add_label')} onChange={(v) => updateConfig('qs_add_label', v)} autoComplete="off" maxLength={24} />
        )}
        <div className="cst-grid-2">
          <Select label="Columns (desktop)" options={['2', '3', '4', '5', '6'].map((v) => ({ label: v, value: v }))} value={String(val(config, 'qs_columns_desktop'))} onChange={(v) => updateConfig('qs_columns_desktop', Number(v))} />
          <Select label="Columns (phone)" options={['1', '2', '3'].map((v) => ({ label: v, value: v }))} value={String(val(config, 'qs_columns_mobile'))} onChange={(v) => updateConfig('qs_columns_mobile', Number(v))} />
        </div>
        <Select
          label="Image shape"
          options={[{ label: 'Square', value: 'square' }, { label: 'Portrait (4:5)', value: 'portrait' }, { label: 'Tall (2:3)', value: 'tall' }, { label: 'Landscape (4:3)', value: 'landscape' }]}
          value={val(config, 'qs_image_ratio')} onChange={(v) => updateConfig('qs_image_ratio', v)}
          helpText="Pick the shape of your product photos so they fill the card. Most clothing photos are Tall (2:3)."
        />
        <Select
          label="Picture fit"
          options={[{ label: 'Show the whole picture', value: 'contain' }, { label: 'Fill the frame (trims the edges)', value: 'cover' }]}
          value={val(config, 'qs_image_fit')} onChange={(v) => updateConfig('qs_image_fit', v)}
          helpText="Whole picture leaves empty bands when the photo's shape differs from the card's."
        />
        <TextField
          label="Small line above the title" value={config.qs_card_eyebrow || ''} onChange={(v) => updateConfig('qs_card_eyebrow', v)}
          placeholder="e.g. 8 MINS or Freshly cut" helpText="Leave empty to hide." autoComplete="off" maxLength={40}
        />
        <Checkbox
          label="Open a product popup on tap"
          helpText="Tapping a card's picture or name shows the product's pictures with thumbnails, full description, options and Add."
          checked={isOn(config, 'qs_product_popup')}
          onChange={(v) => updateConfig('qs_product_popup', v)}
        />
        <Checkbox
          label="Hide decimals in prices"
          helpText="₹1708 instead of ₹1708.20 on cards, the popup, the bottom bar and offer messages. Display only: checkout charges the exact price."
          checked={isOn(config, 'qs_hide_decimals')}
          onChange={(v) => updateConfig('qs_hide_decimals', v)}
        />
        <Checkbox label="Short description under the title" checked={isOn(config, 'qs_show_subtitle')} onChange={(v) => updateConfig('qs_show_subtitle', v)} />
        <Checkbox label="Selling price" helpText="Untick to hide the price on the cards (the product popup still shows it)." checked={isOn(config, 'qs_show_price')} onChange={(v) => updateConfig('qs_show_price', v)} />
        <Checkbox label="“% OFF” from the compare-at price" checked={isOn(config, 'qs_show_off')} onChange={(v) => updateConfig('qs_show_off', v)} />
        <Checkbox label="Struck-through compare-at price" checked={isOn(config, 'qs_show_compare')} onChange={(v) => updateConfig('qs_show_compare', v)} />
        <Checkbox label="Weight when a product has one variant" checked={isOn(config, 'qs_show_weight')} onChange={(v) => updateConfig('qs_show_weight', v)} />
        <div className="cst-grid-2">
          <TextField label="Badge for products tagged" value={val(config, 'qs_badge_tag')} onChange={(v) => updateConfig('qs_badge_tag', v)} autoComplete="off" helpText="A Shopify tag. Empty = no badge." />
          <TextField label="Badge text" value={val(config, 'qs_badge_text')} onChange={(v) => updateConfig('qs_badge_text', v)} autoComplete="off" />
        </div>
        <div className="cst-grid-2">
          <TextField
            label="Max of each product" type="number" min={1} max={99} placeholder="No limit" autoComplete="off"
            value={config.qs_max_per_product ? String(config.qs_max_per_product) : ''}
            onChange={(v) => {
              const n = Math.floor(Number(v));
              updateConfig('qs_max_per_product', v === '' || !Number.isFinite(n) || n < 1 ? null : Math.min(n, 99));
            }}
            helpText="All its sizes / variants together. Empty = no limit."
          />
          <TextField
            label="Products shown at first" type="number" min={12} max={200} placeholder="40" autoComplete="off"
            // Kept as typed (the kit holds it to 12-200), so typing "40" never jumps to the minimum at "4".
            value={config.qs_page_size ? String(config.qs_page_size) : ''}
            onChange={(v) => {
              const n = Math.floor(Number(v));
              updateConfig('qs_page_size', v === '' || !Number.isFinite(n) || n < 1 ? null : Math.min(n, 200));
            }}
            helpText="A “Show more” button adds the next lot. Filters always search every product."
          />
        </div>
        <TextField
          label="“Show more” button text" autoComplete="off" maxLength={40}
          value={config.qs_more_text ?? val(config, 'qs_more_text')}
          onChange={(v) => updateConfig('qs_more_text', v)}
        />
        {Number(config.qs_max_per_product) > 0 && (
          <TextField
            label="Message when a shopper reaches it" autoComplete="off" maxLength={120}
            value={config.qs_max_per_product_text ?? val(config, 'qs_max_per_product_text')}
            onChange={(v) => updateConfig('qs_max_per_product_text', v)}
            helpText="{{max}} = your number."
          />
        )}
        <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_card_radius" label="Card corners" />
        <div className="cst-section-divider"><Text variant="headingSm" as="h6">Text sizes</Text></div>
        <div className="cst-grid-2">
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_card_title_size" label="Title" fallback={17} />
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_card_title_size_m" label="Title on phones" fallback={14} />
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_card_price_size" label="Price" fallback={19} />
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_card_price_size_m" label="Price on phones" fallback={16} />
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_card_text_size" label="Other text" fallback={14} />
          <SizeField PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_card_text_size_m" label="Other text on phones" fallback={13} />
        </div>
        <Text as="p" variant="bodySm" tone="subdued">Other text = the short description, option / weight and % OFF. The struck-through price follows the price size.</Text>
      </FormLayout>
    </SectionCard>
  );
}

/* ── Style tab ──────────────────────────────────────────────────────────── */

/** What the text under the bar shows (offer name, amount needed) and its sizes. */
function LabelOptions({ config, updateConfig, PxField }) {
  const name = isOn(config, 'qs_top_show_name');
  const amount = isOn(config, 'qs_top_show_amount');
  return (
    <BlockStack gap="200">
      <Checkbox label="Offer name (e.g. 10% OFF)" checked={name} onChange={(v) => updateConfig('qs_top_show_name', v)} />
      <Checkbox label="Amount needed (e.g. ₹999, 2 kg, 3 items)" checked={amount} onChange={(v) => updateConfig('qs_top_show_amount', v)} />
      {(name || amount) && (
        <div className="cst-grid-2">
          {name && <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_top_label_size" label="Name text size" min={6} max={22} />}
          {name && PxField && (
            <PxField
              label="Name text size on phones" min={6} max={22}
              value={Number(config.qs_top_label_size_m) || Number(val(config, 'qs_top_label_size'))}
              onChange={(v) => updateConfig('qs_top_label_size_m', v)}
            />
          )}
          {amount && <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_top_sub_size" label="Amount text size" min={6} max={20} />}
        </div>
      )}
    </BlockStack>
  );
}

function ProgressSectionComponent({ config, updateConfig, expanded, onToggle, ColorPickerField, PxField }) {
  const style = val(config, 'qs_top_style');
  return (
    <SectionCard title="Top progress" expanded={expanded} onToggle={onToggle} badge={TOP_STYLES.find((s) => s.value === style)?.label}>
      <FormLayout>
        <StylePicker label="Style" value={style} options={TOP_STYLES} onChange={(v) => updateConfig('qs_top_style', v)} />
        {style !== 'none' && (
          <>
            <TextField label="Heading" value={val(config, 'qs_top_title')} onChange={(v) => updateConfig('qs_top_title', v)} autoComplete="off" helpText="Empty = no heading. The message under it comes from Advanced → Offer." />
            <Checkbox label="Stays at the top while scrolling" checked={isOn(config, 'qs_top_sticky')} onChange={(v) => updateConfig('qs_top_sticky', v)} />
            {isOn(config, 'qs_top_sticky') && (
              <>
                <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_top_offset" label="Space from the top of the screen" max={300} />
                <Text as="p" variant="bodySm" tone="subdued">On your store it stays just below your theme&apos;s sticky header by itself (also when the header hides while scrolling). This is the least space it keeps; leave 0 unless something still covers it.</Text>
              </>
            )}
            {style !== 'text' && (
              <>
                <Checkbox label="Text under the bar" checked={isOn(config, 'qs_top_show_labels')} onChange={(v) => updateConfig('qs_top_show_labels', v)} />
                {isOn(config, 'qs_top_show_labels') && <LabelOptions config={config} updateConfig={updateConfig} PxField={PxField} />}
                {style === 'milestones' && <TierIcons config={config} updateConfig={updateConfig} />}
                {style === 'milestones' && (
                  <>
                    <div className="cst-grid-2">
                      <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_mile_icon_size" label="Icon size" min={12} max={48} />
                      {PxField && <PxField label="Icon size on phones" value={Number(config.qs_mile_icon_size_m) || Number(val(config, 'qs_mile_icon_size'))} min={12} max={48} onChange={(v) => updateConfig('qs_mile_icon_size_m', v)} />}
                    </div>
                    <Text as="p" variant="bodySm" tone="subdued">The circle is 16px bigger than the icon. With many tiers on a small screen, circles shrink so they never overlap.</Text>
                  </>
                )}
                <div className="cst-grid-2">
                  <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_top_height" label="Bar thickness" min={2} max={24} />
                  <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_top_radius" label="Bar corners" max={999} />
                </div>
              </>
            )}
            <Colors
              config={config} updateConfig={updateConfig} ColorPickerField={ColorPickerField}
              fields={[['qs_top_bg', 'Background'], ['qs_top_text', 'Text'], ['qs_top_track', 'Empty bar'], ['qs_top_fill', 'Filled bar'], ['qs_top_done', 'Unlocked']]}
            />
          </>
        )}
      </FormLayout>
    </SectionCard>
  );
}

function BarSectionComponent({ config, updateConfig, expanded, onToggle, ColorPickerField, PxField }) {
  const measure = fixedMeasureFor(config.layout) || config.weight_pricing?.measure || 'weight';
  const styles = BAR_STYLES.filter((s) => !s.quantityOnly || measure === 'quantity');
  // A saved Slots bar on a weight / value box is drawn as the full bar.
  const style = val(config, 'qs_bar_style') === 'slots' && measure !== 'quantity' ? 'full' : val(config, 'qs_bar_style');
  return (
    <SectionCard title="Bottom bar" expanded={expanded} onToggle={onToggle} badge={BAR_STYLES.find((s) => s.value === style)?.label}>
      <FormLayout>
        <StylePicker label="Style" value={style} options={styles} onChange={(v) => updateConfig('qs_bar_style', v)} />
        {style === 'slots' && (
          <Text as="p" variant="bodySm" tone="subdued">One box per item the next offer needs: added items show their picture (tap to take one out), the rest a +. Shown before anything is added. The message on top is the one under Advanced → Offer (e.g. &quot;Select {'{{remaining}}'} more to get {'{{tier}}'}&quot;).</Text>
        )}
        {style !== 'compact' && (
          <>
            <Checkbox label="Unlock message" checked={isOn(config, 'qs_bar_show_message')} onChange={(v) => updateConfig('qs_bar_show_message', v)} />
            {style !== 'ring' && style !== 'slots' && <Checkbox label="Item pictures" checked={isOn(config, 'qs_bar_show_thumbs')} onChange={(v) => updateConfig('qs_bar_show_thumbs', v)} />}
            {style !== 'slots' && <Checkbox label="Savings line" checked={isOn(config, 'qs_bar_show_saved')} onChange={(v) => updateConfig('qs_bar_show_saved', v)} helpText="Compare-at savings plus the box discount (only while the box discount is live)." />}
          </>
        )}
        <Checkbox label="Prices in the box list" helpText="The list that opens from the bottom bar, one line per product in the box. Untick to show only names, sizes and quantities." checked={isOn(config, 'qs_sheet_show_price')} onChange={(v) => updateConfig('qs_sheet_show_price', v)} />
        {isOn(config, 'qs_bar_show_saved') && style !== 'compact' && style !== 'slots' && (
          <div className="cst-grid-2">
            <TextField label="Savings, more tiers to go" value={val(config, 'qs_saved_text')} onChange={(v) => updateConfig('qs_saved_text', v)} autoComplete="off" helpText="{{saved}} = amount saved" />
            <TextField label="Savings, all unlocked" value={val(config, 'qs_saved_done_text')} onChange={(v) => updateConfig('qs_saved_done_text', v)} autoComplete="off" />
          </div>
        )}
        {style === 'full' && isOn(config, 'qs_bar_show_message') && (
          <BlockStack gap="300">
            <IconPicker label="Icon when unlocked" value={val(config, 'qs_bar_icon_done')} fallback="party" onChange={(v) => updateConfig('qs_bar_icon_done', v)} />
            <IconPicker label="Icon before" value={val(config, 'qs_bar_icon_locked')} fallback="gift" onChange={(v) => updateConfig('qs_bar_icon_locked', v)} />
          </BlockStack>
        )}
        <Checkbox label="Celebrate when a tier unlocks" checked={isOn(config, 'qs_bar_celebrate')} onChange={(v) => updateConfig('qs_bar_celebrate', v)} />
        <div className="cst-section-divider"><Text variant="headingSm" as="h6">Button</Text></div>
        <TextField label="Button text" value={val(config, 'qs_btn_label')} onChange={(v) => updateConfig('qs_btn_label', v)} autoComplete="off" maxLength={30} />
        <div className="cst-grid-2">
          {PxField && <PxField label="Text size" value={Number(config.qs_btn_font_size) || 16} min={12} max={24} onChange={(v) => updateConfig('qs_btn_font_size', v)} />}
          <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_btn_font_size_m" label="Text size on phones" min={11} max={22} />
          <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_btn_pad_y" label="Padding top and bottom" min={6} max={28} />
          <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_btn_pad_x" label="Padding left and right" min={8} max={48} />
        </div>
        <Select
          label="Button goes to"
          options={[{ label: 'Checkout', value: 'checkout' }, { label: 'Cart page', value: 'cart' }]}
          value={val(config, 'qs_btn_action')} onChange={(v) => updateConfig('qs_btn_action', v)}
          helpText="The box discount applies at checkout either way."
        />
        <Checkbox
          label="Only allow checkout once the first tier is unlocked" checked={isOn(config, 'qs_require_first_tier')}
          onChange={(v) => updateConfig('qs_require_first_tier', v)}
        />
        <Colors
          config={config} updateConfig={updateConfig} ColorPickerField={ColorPickerField}
          fields={[['qs_bar_bg', 'Bar background'], ['qs_bar_text', 'Bar text'], ['qs_bar_save', 'Savings text'], ['qs_bar_icon_bg', 'Icon circle'], ['qs_btn_bg', 'Button'], ['qs_btn_text_color', 'Button text']]}
        />
        <div className="cst-grid-2">
          <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_bar_radius" label="Bar corners" />
          <Px PxField={PxField} config={config} updateConfig={updateConfig} keyName="qs_btn_radius" label="Button corners" />
        </div>
      </FormLayout>
    </SectionCard>
  );
}

function ColorsSectionComponent({ config, updateConfig, expanded, onToggle, ColorPickerField }) {
  return (
    <SectionCard title="Page colours" expanded={expanded} onToggle={onToggle}>
      <FormLayout>
        <Colors
          config={config} updateConfig={updateConfig} ColorPickerField={ColorPickerField}
          fields={[['qs_page_bg', 'Page background'], ['qs_card_bg', 'Card background'], ['qs_text_color', 'Text'], ['qs_accent', 'Accent (+ button, chips)'], ['qs_off_color', '% OFF text'], ['qs_badge_bg', 'Badge']]}
        />
      </FormLayout>
    </SectionCard>
  );
}

export const QuickShopProductsSection = memo(ProductsSectionComponent);
export const QuickShopFiltersSection = memo(FiltersSectionComponent);
export const QuickShopCardsSection = memo(CardsSectionComponent);
export const QuickShopProgressSection = memo(ProgressSectionComponent);
export const QuickShopBarSection = memo(BarSectionComponent);
export const QuickShopColorsSection = memo(ColorsSectionComponent);
