import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useFetcher } from 'react-router';
import { FormLayout, TextField, Select, BlockStack, Text, InlineStack, Button, Icon, Divider, Modal, Banner, Checkbox } from '@shopify/polaris';
import { MagicIcon, SettingsIcon, StoreIcon } from '@shopify/polaris-icons';
import { useCartEditor } from '../../context/CartEditorContext';
import ProductPickerBody from '../shared/ProductPickerBody';
import { FeatureToggle } from '../shared/FeatureToggle';
import { ColorField } from './ColorField';
import { CustomizableLockedSection, LockPill } from '../plan/PlanGate';
import { usePlan } from '../PlanContext';
import { useCurrency } from '../CurrencyContext';
import PairingAssistant from '../shared/PairingAssistant';
import { toUpsellRule, upsellRuleKey } from '../../utils/pairing.shared';

// Saved as useAI (true for ai / shopify, what older drawers read) + upsellMode.
const CONFIG_OPTIONS = [
  { value: 'ai', label: 'AI Recommendations', desc: 'Let AI automatically suggest relevant products based on cart contents', icon: MagicIcon },
  { value: 'shopify', label: 'Smart Recommendations', desc: 'Related products for what\u2019s in the cart, picked by Shopify. Covers every product, best for big stores, nothing to set up', icon: StoreIcon },
  { value: 'manual', label: 'Manual Selection', desc: 'Hand-pick exactly which products to show as upsells', icon: SettingsIcon },
];

const modeOf = (up) => (up.useAI ? (up.upsellMode === 'shopify' ? 'shopify' : 'ai') : 'manual');

const PRODUCT_CACHE_KEY = 'cached_products';

function ProductPickerModal({ open, onClose, onSave, initialSelectedIds, title }) {
  const { allProducts: contextProducts, addCatalogProducts } = useCartEditor();
  // Products a search found (outside the store's first 50): the picked ones
  // join the editor's catalogue on save, so the rules and preview show them.
  const found = useRef(new Map());
  const remember = useCallback((list) => { list.forEach((p) => found.current.set(p.id, p)); }, []);
  const { symbol: currencySymbol } = useCurrency();
  const [allProducts, setAllProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState(false);
  const [selectedIds, setSelectedIds] = useState(initialSelectedIds || []);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedIds(initialSelectedIds || []);
    if (initialized && allProducts.length > 0) return;
    if (contextProducts && contextProducts.length > 0) {
      setAllProducts(contextProducts);
      try { sessionStorage.setItem(PRODUCT_CACHE_KEY, JSON.stringify(contextProducts)); } catch {}
      setInitialized(true);
      return;
    }
    const cached = sessionStorage.getItem(PRODUCT_CACHE_KEY);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (parsed.length > 0) {
          setAllProducts(parsed);
          setInitialized(true);
          return;
        }
      } catch {}
    }
    setLoading(true);
    setFetchError(false);
    fetch('/api/upsell')
      .then(r => r.json())
      .then(data => {
        if (!data?.success) {
          setFetchError(true);
          setAllProducts([]);
          setLoading(false);
          setInitialized(true);
          return;
        }
        const products = data?.data?.allProducts || [];
        setAllProducts(products);
        if (products.length > 0) {
          try { sessionStorage.setItem(PRODUCT_CACHE_KEY, JSON.stringify(products)); } catch {}
        }
        setLoading(false);
        setInitialized(true);
      })
      .catch(() => {
        setFetchError(true);
        setLoading(false);
        setInitialized(true);
      });
  }, [open, initialSelectedIds, contextProducts]);

  return (
    <Modal open={open} onClose={onClose} title={title || 'Select Products'} size="large"
      primaryAction={{ content: 'Save Selection', onAction: () => { addCatalogProducts(selectedIds.map((id) => found.current.get(id)).filter(Boolean)); onSave(selectedIds); onClose(); } }}
      secondaryActions={[{ content: 'Cancel', onAction: onClose }]}
    >
      <Modal.Section>
        <BlockStack gap="400">
          <Text variant="bodyMd" tone="subdued">Select products.</Text>
          {loading ? (
            <Text as="p" variant="bodyMd">Loading products...</Text>
          ) : fetchError ? (
            <BlockStack gap="200">
              <Text as="p" variant="bodyMd" tone="critical">Failed to load products.</Text>
              <Button size="slim" onClick={() => { setLoading(true); setFetchError(false); fetch('/api/upsell').then(r=>r.json()).then(data=>{if (!data?.success) { setFetchError(true); setAllProducts([]); setLoading(false); return; } setAllProducts(data?.data?.allProducts || []); try { sessionStorage.setItem(PRODUCT_CACHE_KEY, JSON.stringify(data?.data?.allProducts || [])); } catch {} setLoading(false); }).catch(()=>{ setFetchError(true); setLoading(false); }) }}>Retry</Button>
            </BlockStack>
          ) : allProducts.length === 0 ? (
            <Text as="p" variant="bodyMd" tone="subdued">No products found. Make sure your store has products.</Text>
          ) : (
            <ProductPickerBody products={allProducts} selectedIds={selectedIds} setSelectedIds={setSelectedIds} currencySymbol={currencySymbol} resetKey={open} onFound={remember} />
          )}
        </BlockStack>
      </Modal.Section>
    </Modal>
  );
}

// "Joggers, Socks +2 more" from ids, using the rule's own saved details first.
function summarizeIds(ids, details, catalog) {
  const byId = new Map([...(catalog || []), ...(details || [])].map((p) => [String(p.id), p]));
  const titles = (ids || []).map((id) => byId.get(String(id))?.title).filter(Boolean);
  if (titles.length !== (ids || []).length || !titles.length) return '';
  return titles.length <= 2 ? titles.join(', ') : `${titles.slice(0, 2).join(', ')} +${titles.length - 2} more`;
}

function LimitPicker({ value, onChange }) {
  return (
    <BlockStack gap="100">
      <Text as="span" variant="bodySm">Max upsells to show</Text>
      <InlineStack gap="150">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            onClick={() => onChange(n)}
            style={{
              width: '32px', height: '32px', borderRadius: '6px', border: '1.5px solid',
              borderColor: value === n ? '#008060' : '#c9cccf',
              background: value === n ? '#008060' : '#ffffff',
              color: value === n ? '#ffffff' : '#202223',
              fontSize: '13px', fontWeight: 600, cursor: 'pointer',
            }}
          >
            {n}
          </button>
        ))}
      </InlineStack>
    </BlockStack>
  );
}

export function UpsellSection() {
  const { body, allProducts, updateUpsellProducts, addUpsellRule, removeUpsellRule, updateUpsellRule, resetDirty, isDirty } = useCartEditor();
  const { upsellProducts } = body;
  const [assistantTab, setAssistantTab] = useState(null); // null | 'describe' | 'orders'
  const [configMode, setConfigMode] = useState(modeOf(upsellProducts));
  const [pickerConfig, setPickerConfig] = useState(null);
  const aiFetcher = useFetcher();
  const [aiStatus, setAiStatus] = useState(null); // { type: 'success' | 'error', message }
  const appliedAiDataRef = useRef(null);
  // Nothing else unsaved when Generate was tapped (switching to AI from a
  // saved page counts as clean: the server saves the mode with the rules).
  const cleanAtGenerateRef = useRef(false);
  const cleanBeforeModeRef = useRef(false);

  const aiLoading = aiFetcher.state !== 'idle';
  const { requireFeature, handleUpgradeRequired, hasFeatureAccess } = usePlan();
  const aiAllowed = hasFeatureAccess('brix_ai');

  useEffect(() => {
    if (!aiFetcher.data || aiFetcher.data === appliedAiDataRef.current) return;
    appliedAiDataRef.current = aiFetcher.data;
    if (handleUpgradeRequired(aiFetcher.data)) return;

    if (aiFetcher.data.success) {
      // generateAiUpsellRules already wrote these directly to the DB (same
      // "click Regenerate, it's saved" behavior as FBT's AI Coverage Run) —
      // this just syncs the editor's local state to match what's now live,
      // replacing any previous AI-generated rules (a merchant's own manual
      // rules were already preserved server-side and are included here).
      // updateUpsellProducts always marks the page dirty (it has no way to
      // know this particular change is already saved), which lit up the
      // main Save button and made a regenerate that had genuinely already
      // saved look unsaved — resetDirty right after corrects that.
      // The server also saved AI mode with the rules (saveUpsellAiMode).
      updateUpsellProducts({ manualRules: aiFetcher.data.rules || [], useAI: true, upsellMode: 'ai' });
      setConfigMode('ai');
      // Only when nothing else was waiting: else the merchant's other edits
      // would look saved and be lost on refresh.
      if (cleanAtGenerateRef.current && aiFetcher.data.modeSaved) resetDirty();
      const { productsCovered, totalProducts, productsSkipped } = aiFetcher.data;
      setAiStatus({
        type: 'success',
        message: productsSkipped > 0
          ? `Generated real pairings for ${productsCovered} of ${totalProducts} products — the other ${productsSkipped} had no purchase history or shared collection to pair from yet, so no rule was invented for them.`
          : `Generated real pairings for all ${productsCovered} products, based on actual order history and collections.`,
      });
    } else {
      setAiStatus({ type: 'error', message: aiFetcher.data.error || 'Failed to generate suggestions.' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiFetcher.data]);

  const handleModeChange = (mode) => {
    // AI Recommendations are BRIX AI (Starter): other plans see the upgrade modal.
    if (mode === 'ai' && !requireFeature('brix_ai')) return;
    if (!isDirty) cleanBeforeModeRef.current = true;
    setConfigMode(mode);
    updateUpsellProducts({ useAI: mode !== 'manual', upsellMode: mode });
  };

  const addRule = () => {
    const newRule = {
      id: `rule-${Date.now()}`,
      // Same "no trigger selected → always show" default as the AI-suggested
      // rules above — until the merchant picks specific trigger products via
      // the picker (which sets triggerProductIds and makes this irrelevant),
      // the rule should match regardless of cart contents.
      triggerType: 'all',
      triggerProductCount: 1,
      triggerProductIds: [],
      upsellProductCount: 1,
      upsellProductIds: [],
    };
    addUpsellRule(newRule);
  };

  const closePicker = () => setPickerConfig(null);

  const handleGenerateAiSuggestions = () => {
    setAiStatus(null);
    cleanAtGenerateRef.current = !isDirty || cleanBeforeModeRef.current;
    // The catalog is fetched server-side against the real store now (same
    // as FBT's AI Coverage Run), so it no longer needs the client's product
    // list — `count` is products-per-trigger (reuses the same "Max upsells
    // to show" picker below), not a flat total.
    aiFetcher.submit(
      { count: upsellProducts.limit || 3 },
      { method: 'POST', action: '/api/upsell-ai-suggestions', encType: 'application/json' }
    );
  };

  return (
    <CustomizableLockedSection featureKey="ai_cart_upsell">
    <BlockStack gap="400">
      <FeatureToggle
        label="Enable Upsell Products"
        enabled={upsellProducts.enabled}
        onToggle={(v) => updateUpsellProducts({ enabled: v })}
      />
      <Text as="p" variant="bodyMd" tone="subdued">
        Configure how upsell products appear in the cart drawer.
      </Text>

      {upsellProducts.enabled && (
        <BlockStack gap="400">
          <BlockStack gap="200">
            <Text as="h3" variant="headingSm">Configuration Mode</Text>
            <BlockStack gap="200">
              {CONFIG_OPTIONS.map((opt) => (
                <div
                  key={opt.value}
                  onClick={() => handleModeChange(opt.value)}
                  style={{
                    padding: '14px 16px', borderRadius: '8px', cursor: 'pointer',
                    border: `1.5px solid ${configMode === opt.value ? '#008060' : '#e1e3e5'}`,
                    background: configMode === opt.value ? '#f1f8f5' : '#ffffff',
                    display: 'flex', alignItems: 'flex-start', gap: '12px',
                  }}
                >
                  <input type="radio" readOnly checked={configMode === opt.value} style={{ marginTop: '3px', accentColor: '#008060', cursor: 'pointer', flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                      <span style={{ display: 'flex', flexShrink: 0 }}><Icon source={opt.icon} /></span>
                      <span style={{ fontWeight: 600, fontSize: '14px', color: '#202223' }}>{opt.label}</span>
                      {opt.value === 'ai' && !aiAllowed && <LockPill featureKey="brix_ai" />}
                    </div>
                    <p style={{ margin: 0, fontSize: '13px', color: '#6d7175', lineHeight: '1.5' }}>{opt.desc}</p>
                  </div>
                </div>
              ))}
            </BlockStack>
          </BlockStack>

          <Divider />

          {configMode === 'ai' && (
            <BlockStack gap="300">
              <BlockStack gap="100">
                <Text as="h3" variant="headingSm">AI Settings</Text>
                <Text as="p" variant="bodyMd" tone="subdued">
                  Ranks each product&rsquo;s upsell by real order history first, then by shared collections — never an invented pairing. Generates one rule per product, matched to whatever&rsquo;s actually in the cart.
                </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  Pairings cover up to 300 products. A cart whose products have none (or too few) is filled with Shopify&rsquo;s own recommendations, so shoppers always see suggestions.
                </Text>
              </BlockStack>
              <LimitPicker value={upsellProducts.limit} onChange={(v) => updateUpsellProducts({ limit: v })} />
              <InlineStack gap="200">
                <Button variant="primary" onClick={handleGenerateAiSuggestions} loading={aiLoading}>
                  Regenerate Suggestions
                </Button>
              </InlineStack>
              {aiStatus && (
                <Banner tone={aiStatus.type === 'success' ? 'success' : 'critical'}>{aiStatus.message}</Banner>
              )}
            </BlockStack>
          )}

          {configMode === 'shopify' && (
            <BlockStack gap="300">
              <BlockStack gap="100">
                <Text as="h3" variant="headingSm">Smart Recommendations</Text>
                <Text as="p" variant="bodyMd" tone="subdued">
                  For each product in the cart, the drawer shows what Shopify recommends with it: your complementary products from the Shopify Search &amp; Discovery app first, then Shopify&rsquo;s related products. Works for any number of products, with no rules to keep up to date. Products already in the cart and sold-out products are left out.
                </Text>
              </BlockStack>
              <LimitPicker value={upsellProducts.limit} onChange={(v) => updateUpsellProducts({ limit: v })} />
              <Banner tone="info">The preview shows sample products from your store. The live drawer shows Shopify&rsquo;s picks for the shopper&rsquo;s cart.</Banner>
            </BlockStack>
          )}

          {configMode === 'manual' && (
            <BlockStack gap="300">
              <BlockStack gap="100">
                <Text as="h3" variant="headingSm">Manual Upsell Rules</Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  Configure product-specific recommendation rules. Rules are matched top-to-bottom.
                </Text>
              </BlockStack>
              <LimitPicker value={upsellProducts.limit} onChange={(v) => updateUpsellProducts({ limit: v })} />
              <BlockStack gap="150">
                <Text as="p" variant="bodySm" tone="subdued">Create rules from your own words or from what customers bought together:</Text>
                <InlineStack gap="200">
                  <Button icon={MagicIcon} onClick={() => setAssistantTab('describe')}>Describe in words</Button>
                  <Button onClick={() => setAssistantTab('orders')}>From past orders</Button>
                </InlineStack>
              </BlockStack>
              <Modal
                open={Boolean(assistantTab)}
                onClose={() => setAssistantTab(null)}
                title="Create upsell rules"
                size="large"
                primaryAction={{ content: 'Done', onAction: () => setAssistantTab(null) }}
              >
                <Modal.Section>
                  {assistantTab && (
                    <PairingAssistant
                      defaultTab={assistantTab}
                      maxOffers={upsellProducts.limit || 3}
                      existingKeys={new Set(upsellProducts.manualRules.map(upsellRuleKey))}
                      onAddRules={(rules) => rules.forEach((r) => addUpsellRule(toUpsellRule(r)))}
                    />
                  )}
                </Modal.Section>
              </Modal>
              <BlockStack gap="200">
                {upsellProducts.manualRules.map((rule, index) => (
                  <div key={rule.id} style={{ border: '1px solid #e1e3e5', borderRadius: '8px', overflow: 'hidden' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: '1px solid #e1e3e5', background: '#f9fafb' }}>
                      <Text as="span" variant="bodySm" fontWeight="semibold">Rule #{index + 1}</Text>
                      <Button variant="plain" tone="critical" size="slim" onClick={() => removeUpsellRule(rule.id)}>Remove</Button>
                    </div>
                    <div style={{ padding: '12px 14px' }}>
                      <BlockStack gap="200">
                        <div>
                          <Text as="p" variant="bodySm" tone="subdued">If this product is in cart:</Text>
                          <div style={{ marginTop: '6px', display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <div style={{ flex: 1, padding: '8px 12px', borderRadius: '6px', border: '1px solid #c9cccf', background: '#ffffff', fontSize: '13px', color: '#202223' }}>
                              {rule.triggerProductIds?.length > 0
                                ? (summarizeIds(rule.triggerProductIds, null, allProducts) || `${rule.triggerProductIds.length} product${rule.triggerProductIds.length !== 1 ? 's' : ''} selected`)
                                : `${rule.triggerProductCount} Trigger Product${rule.triggerProductCount !== 1 ? 's' : ''}`}
                            </div>
                            <Button size="slim" onClick={() => setPickerConfig({ ruleId: rule.id, type: 'trigger', selectedIds: rule.triggerProductIds || [] })}>Select</Button>
                          </div>
                        </div>
                        <div>
                          <Text as="p" variant="bodySm" tone="subdued">Then recommend these products:</Text>
                          <div style={{ marginTop: '6px', display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <div style={{ flex: 1, padding: '8px 12px', borderRadius: '6px', border: '1px solid #c9cccf', background: '#ffffff', fontSize: '13px', color: '#202223' }}>
                              {rule.upsellProductIds?.length > 0
                                ? (summarizeIds(rule.upsellProductIds, rule.upsellProductDetails, allProducts) || `${rule.upsellProductIds.length} product${rule.upsellProductIds.length !== 1 ? 's' : ''} selected`)
                                : `${rule.upsellProductCount} Upsell Product${rule.upsellProductCount !== 1 ? 's' : ''}`}
                            </div>
                            <Button size="slim" onClick={() => setPickerConfig({ ruleId: rule.id, type: 'upsell', selectedIds: rule.upsellProductIds || [] })}>Select</Button>
                          </div>
                        </div>
                      </BlockStack>
                    </div>
                  </div>
                ))}
                {upsellProducts.manualRules.length === 0 && (
                  <div style={{ padding: '20px', textAlign: 'center', border: '1px dashed #c9cccf', borderRadius: '8px' }}>
                    <Text as="p" variant="bodySm" tone="subdued">No rules yet. Add a rule to get started.</Text>
                  </div>
                )}
                <Button onClick={addRule}>Add new rule</Button>
              </BlockStack>
            </BlockStack>
          )}

          <Divider />

          <BlockStack gap="300">
            <Text as="h3" variant="headingSm">Upsell Settings</Text>
            <FormLayout>
              <FeatureToggle label="Show when cart is empty" enabled={upsellProducts.showWhenEmpty} onToggle={(v) => updateUpsellProducts({ showWhenEmpty: v })} />
              <FeatureToggle label="Show product reviews on upsells" enabled={upsellProducts.showReviews} onToggle={(v) => updateUpsellProducts({ showReviews: v })} />
              <Select
                label="When a product is sold out"
                options={[
                  { label: 'Show a similar product instead', value: 'replace' },
                  { label: 'Just hide it', value: 'hide' },
                ]}
                value={upsellProducts.soldOutBehavior === 'hide' ? 'hide' : 'replace'}
                onChange={(v) => updateUpsellProducts({ soldOutBehavior: v })}
                helpText="Similar products come from Shopify's own related-product suggestions and are always in stock. Products with sizes or colours get a dropdown, starting on an in-stock option."
              />
            </FormLayout>
          </BlockStack>

          <Divider />

          <BlockStack gap="300">
            <Text as="h3" variant="headingSm">Display Settings</Text>
            <FormLayout>
              <Select
                label="Upsell position"
                options={[
                  { label: 'Top of cart items', value: 'top' },
                  { label: 'Bottom of cart items', value: 'bottom' },
                ]}
                value={upsellProducts.position}
                onChange={(v) => updateUpsellProducts({ position: v })}
              />
              <Select
                label="Upsell direction"
                options={[
                  { label: 'Horizontal', value: 'horizontal' },
                  { label: 'Vertical', value: 'vertical' },
                ]}
                value={upsellProducts.direction}
                onChange={(v) => updateUpsellProducts({ direction: v })}
              />
              <Select
                label="Layout"
                // Slider = layout 'carousel' + listSlider (blob only, so the
                // upsell_widget_settings layout column only ever holds grid / carousel).
                options={[
                  { label: 'Carousel (Scrollable)', value: 'carousel' },
                  { label: 'Slider (one product at a time)', value: 'slider' },
                  { label: upsellProducts.direction === 'horizontal' ? 'Grid (2 Columns)' : 'Grid (1 Column)', value: 'grid' },
                ]}
                value={upsellProducts.layout === 'carousel' && upsellProducts.listSlider === true ? 'slider' : upsellProducts.layout}
                onChange={(v) => updateUpsellProducts(v === 'slider' ? { layout: 'carousel', listSlider: true } : { layout: v, listSlider: false })}
                helpText={upsellProducts.layout === 'carousel' && upsellProducts.listSlider === true
                  ? 'One product per slide as a row (picture, name and price, Add button), with arrows on both sides.'
                  : upsellProducts.direction === 'horizontal'
                    ? 'Carousel slides small cards sideways with arrows. Grid shows 2 per row.'
                    : 'Carousel slides tall product cards sideways with arrows. Grid stacks them in one column.'}
              />
              <Checkbox
                label="Sticky upsell"
                checked={upsellProducts.sticky === true}
                onChange={(v) => updateUpsellProducts({ sticky: v })}
                helpText="Keep the upsell pinned at the top or bottom of the cart while the cart items scroll."
              />
            </FormLayout>
          </BlockStack>

          <Divider />

          <BlockStack gap="300">
            <Text as="h3" variant="headingSm">Content</Text>
            <FormLayout>
              <TextField label="Upsell title" value={upsellProducts.title} onChange={(v) => updateUpsellProducts({ title: v })} autoComplete="off" />
              <Select
                label="Title alignment"
                options={[
                  { label: 'Left', value: 'left' },
                  { label: 'Center', value: 'center' },
                  { label: 'Right', value: 'right' },
                ]}
                value={upsellProducts.titleAlign}
                onChange={(v) => updateUpsellProducts({ titleAlign: v })}
              />
              <ColorField label="Title color" value={upsellProducts.titleColor} onChange={(v) => updateUpsellProducts({ titleColor: v })} />
              <TextField label="Button text" value={upsellProducts.buttonText} onChange={(v) => updateUpsellProducts({ buttonText: v })} autoComplete="off" />
            </FormLayout>
          </BlockStack>

          <Divider />

          <BlockStack gap="300">
            <Text as="h3" variant="headingSm">Colors</Text>
            <FormLayout>
              <InlineStack gap="300" wrap={false}>
                <ColorField label="Product title" value={upsellProducts.productTitleColor || '#1e293b'} onChange={(v) => updateUpsellProducts({ productTitleColor: v })} />
                <ColorField label="Price" value={upsellProducts.priceColor || '#10b981'} onChange={(v) => updateUpsellProducts({ priceColor: v })} />
              </InlineStack>
              <Checkbox
                label="Add button uses the checkout button colors"
                checked={upsellProducts.useCheckoutButtonColors !== false}
                onChange={(v) => updateUpsellProducts({ useCheckoutButtonColors: v })}
              />
              {upsellProducts.useCheckoutButtonColors === false && (
                <InlineStack gap="300" wrap={false}>
                  <ColorField label="Add button" value={upsellProducts.buttonColor || '#111827'} onChange={(v) => updateUpsellProducts({ buttonColor: v })} />
                  <ColorField label="Add button text" value={upsellProducts.buttonTextColor || '#ffffff'} onChange={(v) => updateUpsellProducts({ buttonTextColor: v })} />
                </InlineStack>
              )}
            </FormLayout>
          </BlockStack>
        </BlockStack>
      )}

      <ProductPickerModal
        open={pickerConfig !== null}
        onClose={closePicker}
        onSave={(selectedIds) => {
          if (pickerConfig) {
            const key = pickerConfig.type === 'trigger' ? 'triggerProductIds' : 'upsellProductIds';
            const countKey = pickerConfig.type === 'trigger' ? 'triggerProductCount' : 'upsellProductCount';
            updateUpsellRule(pickerConfig.ruleId, {
              [key]: selectedIds,
              [countKey]: selectedIds.length,
            });
          }
          closePicker();
        }}
        initialSelectedIds={pickerConfig?.selectedIds || []}
        title={pickerConfig?.type === 'trigger' ? 'Select Trigger Products' : 'Select Upsell Products'}
      />
    </BlockStack>
    </CustomizableLockedSection>
  );
}
