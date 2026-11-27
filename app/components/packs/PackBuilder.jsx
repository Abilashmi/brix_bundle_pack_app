/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAppBridge } from '@shopify/app-bridge-react';
import { Page, Layout, Card, BlockStack, InlineStack, Text, Button, ButtonGroup, TextField, Select, InlineError, Banner, Tabs, Divider, Badge, Box, Thumbnail, SkeletonBodyText, Spinner, Icon, RangeSlider } from '@shopify/polaris';
import { DesktopIcon, MobileIcon, SearchIcon, PersonIcon, CartIcon, DeleteIcon, PlusIcon, TextBlockIcon, PaintBrushFlatIcon, TextFontIcon, LayoutBlockIcon, DiscountIcon, ImageIcon, LayoutBuyButtonIcon, ButtonIcon, StarIcon, CashDollarIcon, MegaphoneIcon } from '@shopify/polaris-icons';
import PackPreview from './PackPreview';
import usePackDraft, { draftKey } from './usePackDraft';
import { formatMoney } from '../../utils/currency.shared';
import {
  CUSTOMIZATION_SCHEMA, PACK_TYPES, PACK_DESIGNS, MAX_TIERS, MAX_EXTRA_PRODUCTS, COMBO_MAX_ITEMS, COMBO_MAX_ITEM_QUANTITY, validateExtraProducts, validateComboTiers, comboTierQuantity, applyDesign, calculateTier, calculateComboTier, defaultCustomization, mergeCustomization, normalizeTiers, sanitizeCustomization, validateTiers, validateVariantCoverage, isSharedPack, sanitizeAppliesTo, MAX_APPLIES_PRODUCTS, MAX_APPLIES_COLLECTIONS,
} from '../../utils/packs.shared.js';

const PREVIEW_ZOOM = 0.8;
// Badge shapes (customization.badge.style), drawn live by packs_widget.js.
const BADGE_STYLES = [['pill', 'Pill'], ['square', 'Square'], ['outline', 'Outline'], ['ribbon', 'Ribbon'], ['tag', 'Tag'], ['seal', 'Seal']];
const STEPS = ['Product', 'Pack type', 'Configure', 'Template', 'Customize', 'Review'];
const STEP_KEYS = ['product', 'type', 'configure', 'design', 'customize', 'review'];
const REVIEW_STEP = STEPS.length - 1;

// Sample offers/variants for the template thumbnails, used only until the
// merchant's own product and tiers are available (then those are shown).
const SAMPLE_TIERS = [
  { quantity: 1, name: 'Buy 1', badge: '', discountType: 'none', discountValue: 0, savings: 0, subtotal: 40, price: 40 },
  { quantity: 2, name: 'Buy 2', badge: 'Popular', discountType: 'percentage', discountValue: 10, savings: 8, subtotal: 80, price: 72 },
  { quantity: 3, name: 'Buy 3', badge: '', discountType: 'percentage', discountValue: 15, savings: 18, subtotal: 120, price: 102 },
];
const sampleShirt = (fill) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><rect width="300" height="300" fill="#f3f3f1"/><path d="M80 95h140l25 40-38 18v82c0 9-7 16-16 16h-82c-9 0-16-7-16-16v-82l-38-18z" fill="${fill}"/><path d="M125 95q25 22 50 0" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="5"/></svg>`)}`;
const SAMPLE_OPTIONS = ['Size', 'Color'];
const SAMPLE_VARIANTS = [
  { id: 'sample-1', title: 'M / Black', options: ['M', 'Black'], price: 40, availableForSale: true, image: sampleShirt('#1f1f1f') },
  { id: 'sample-2', title: 'M / Blue', options: ['M', 'Blue'], price: 40, availableForSale: true, image: sampleShirt('#2f5f9e') },
  { id: 'sample-3', title: 'L / White', options: ['L', 'White'], price: 40, availableForSale: true, image: sampleShirt('#e9e9e6') },
  { id: 'sample-4', title: 'L / Black', options: ['L', 'Black'], price: 40, availableForSale: true, image: sampleShirt('#1f1f1f') },
];

const blankTier = (quantity, discountType = 'none', discountValue = '') => ({ name: '', quantity: String(quantity), discountType, discountValue: String(discountValue), badge: '' });
const DEFAULT_TIERS = [blankTier(1), blankTier(2, 'percentage', 5), blankTier(3, 'percentage', 10)];
// Fixed Combo: a pack = this product + `items` (other products' exact variants); quantity follows them.
const comboTier = (discountType = 'none', discountValue = '') => ({ ...blankTier(1, discountType, discountValue), items: [] });
// The variant menu's "Shoppers choose" value for a Fixed Combo product.
const PICK_VARIANT = 'shopper-chooses';
const comboFormItem = (item) => ({ productId: String(item.productId), variantId: String(item.variantId), quantity: Number(item.quantity) || 1, handle: item.handle || '', title: item.title || '', variantTitle: item.pick ? '' : (item.variantTitle || ''), image: item.image || '', ...(item.pick ? { pick: true } : {}) });

function emptyForm() {
  return {
    productId: '', productTitle: '', productImage: '', template: 'same_variant', packType: 'same_variant', variantScope: 'all', allowedVariantIds: [],
    // Other products a Mix & Match Pack draws from, and the extra product pages it is shown on.
    extraProducts: [], showOn: [], showOnTitles: {},
    // More products / collections this Pack is used on (each page sells its own product).
    appliesTo: { products: [], collections: [], excluded: [] },
    tiers: DEFAULT_TIERS.map((tier) => ({ ...tier })), customization: defaultCustomization(),
  };
}

function packToForm(pack) {
  return {
    productId: pack.productId, productTitle: pack.productTitle, productImage: pack.productImage || '', template: pack.template,
    packType: pack.packType || (pack.template === 'choose_each_item' ? 'mix_match' : 'same_variant'),
    variantScope: pack.variantScope || 'selected',
    allowedVariantIds: pack.variantScope === 'all' ? [] : pack.allowedVariantIds || [pack.variantId],
    extraProducts: (pack.extraProducts || []).map((item) => ({ productId: item.productId, handle: item.handle || '', title: item.title || '', image: item.image || '', variantScope: item.variantScope === 'all' ? 'all' : 'selected', allowedVariantIds: item.variantScope === 'all' ? [] : item.allowedVariantIds || [] })),
    showOn: pack.showOn || [],
    showOnTitles: {},
    appliesTo: sanitizeAppliesTo(pack.appliesTo, pack.productId),
    tiers: pack.tiers.map((tier) => ({
      name: tier.name || '', quantity: String(tier.quantity), discountType: tier.discountType || 'none', discountValue: tier.discountType === 'none' ? '' : String(tier.discountValue ?? ''), badge: tier.badge || '',
      ...(pack.packType === 'combo' ? { items: (tier.items || []).map(comboFormItem) } : {}),
    })),
    customization: mergeCustomization(pack.customization),
  };
}

async function api(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw Object.assign(new Error('Could not reach the server. Check your connection and try again.'), { code: 'network_error' });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.success === false) {
    throw Object.assign(new Error(data?.error || 'The server returned an unexpected response. Please try again.'), { code: data?.code, details: data?.details });
  }
  return data;
}

function ColorField({ label, value, onChange, error }) {
  const valid = /^#[0-9a-fA-F]{6}$/.test(value);
  return (
    <div className="pz-color">
      <label className="pz-swatch" style={{ background: /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value) ? value : '#fff' }}>
        <input type="color" aria-label={`${label} picker`} value={valid ? value : '#000000'} onChange={(event) => onChange(event.target.value)} />
      </label>
      <span className="pz-color-label">{label}</span>
      <div className="pz-hex">
        <TextField label={label} labelHidden value={value} onChange={onChange} autoComplete="off" error={error} monospaced size="slim" />
      </div>
    </div>
  );
}

function Toggle({ label, helpText, checked, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="pz-toggle" onClick={() => onChange(!checked)}>
      <span style={{ minWidth: 0 }}>
        <span className="pz-toggle-label">{label}</span>
        {helpText && <span className="pz-toggle-help">{helpText}</span>}
      </span>
      <span className={`pz-switch${checked ? ' pz-switch--on' : ''}`} aria-hidden="true"><span /></span>
    </button>
  );
}

function Segmented({ label, options, value, onChange, disabled }) {
  return (
    <div style={{ opacity: disabled ? 0.5 : 1 }}>
      <Text as="span" variant="bodyMd">{label}</Text>
      <div className="pc-seg" role="group" aria-label={label}>
        {options.map(([optionValue, optionLabel]) => (
          <button key={String(optionValue)} type="button" disabled={disabled} aria-pressed={value === optionValue} onClick={() => onChange(optionValue)}>{optionLabel}</button>
        ))}
      </div>
    </div>
  );
}

function FieldGroup({ title, children }) {
  return (
    <div className="pz-group">
      <div className="pz-group-title">{title}</div>
      <BlockStack gap="300">{children}</BlockStack>
    </div>
  );
}

export default function PackBuilder({ mode, pack, currency, planState, shop, initialStep = 0 }) {
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const isEdit = mode === 'edit';
  const initialForm = useMemo(() => (pack ? packToForm(pack) : emptyForm()), [pack]);
  const [form, setForm] = useState(initialForm);
  const [step, setStep] = useState(Math.min(Math.max(initialStep, 0), STEPS.length - 1));
  const [packId, setPackId] = useState(pack?.id || null);
  const [productData, setProductData] = useState({ status: 'idle', product: null, error: '' });
  const [reloadKey, setReloadKey] = useState(0);
  const [review, setReview] = useState({ status: 'idle', data: null, error: '' });
  const [reviewKey, setReviewKey] = useState(0);
  const [error, setError] = useState(null); // { message, code, details }
  const [saving, setSaving] = useState(null); // 'draft' | 'active' | 'keep' | null
  const [notice, setNotice] = useState('');
  const [previewViewport, setPreviewViewport] = useState('desktop'); // 'desktop' | 'mobile'
  const [customizeTab, setCustomizeTab] = useState('content');
  const [justChanged, setJustChanged] = useState(false);

  // The preview sits apart from the fields, so a single edit can be easy to
  // miss in it — flash a highlight ring around the whole preview every time
  // customization actually changes, so it's obvious what just moved.
  useEffect(() => {
    setJustChanged(true);
    const timer = setTimeout(() => setJustChanged(false), 900);
    return () => clearTimeout(timer);
  }, [form.customization, form.template]);

  const fmt = useCallback((value) => formatMoney(value, { currencyCode: currency.code, locale: currency.locale }), [currency.code, currency.locale]);
  const draft = usePackDraft(draftKey(shop, packId || pack?.id), form, initialForm, pack?.updatedAt ? new Date(pack.updatedAt).getTime() : null);

  // ── product data (always fetched fresh from the server) ────────────────────
  useEffect(() => {
    if (!form.productId) { setProductData({ status: 'idle', product: null, error: '' }); return undefined; }
    let cancelled = false;
    setProductData((current) => ({ status: 'loading', product: current.product?.id === form.productId ? current.product : null, error: '' }));
    api(`/api/packs?product=${encodeURIComponent(form.productId)}`)
      .then((data) => {
        if (cancelled) return;
        setProductData({ status: 'ready', product: data.product, error: '' });
        setForm((current) => {
          if (current.productId !== data.product.id) return current;
          // Drop any previously-selected variant that no longer exists on the
          // product (e.g. deleted in Shopify since this Pack was last saved).
          const liveIds = new Set(data.product.variants.map((variant) => variant.id));
          const allowedVariantIds = current.allowedVariantIds.filter((id) => liveIds.has(id));
          return { ...current, productTitle: data.product.title, productImage: data.product.image, allowedVariantIds };
        });
      })
      .catch((loadError) => { if (!cancelled) setProductData({ status: 'error', product: null, error: loadError.message }); });
    return () => { cancelled = true; };
  }, [form.productId, reloadKey]);

  // ── extra products (Mix & Match): live variants for each, fetched fresh like the main product ──
  const [extraData, setExtraData] = useState({}); // productId -> { status, product, error }
  // Fixed Combo: every product in any pack is loaded the same way (live prices, variants, stock).
  const extraKey = [...new Set([
    ...form.extraProducts.map((item) => item.productId),
    // Products this Pack is also used on: loaded for their live prices (the per-product price table).
    ...(form.appliesTo?.products || []).map((item) => item.productId),
    ...(form.packType === 'combo' ? form.tiers.flatMap((tier) => (tier.items || []).map((item) => item.productId)) : []),
  ])].join(',');
  useEffect(() => {
    let cancelled = false;
    const ids = extraKey ? extraKey.split(',') : [];
    ids.forEach((id) => {
      setExtraData((current) => (current[id]?.status === 'ready' || current[id]?.status === 'loading' ? current : { ...current, [id]: { status: 'loading', product: null, error: '' } }));
      api(`/api/packs?product=${encodeURIComponent(id)}`)
        .then((data) => { if (!cancelled) setExtraData((current) => ({ ...current, [id]: { status: 'ready', product: data.product, error: '' } })); })
        .catch((loadError) => { if (!cancelled) setExtraData((current) => ({ ...current, [id]: { status: 'error', product: null, error: loadError.message } })); });
    });
    return () => { cancelled = true; };
  }, [extraKey, reloadKey]);

  // Titles of the pages the Pack is shown on, for a Pack loaded from the server (a fresh pick brings its own).
  const showOnKey = form.showOn.filter((id) => !form.showOnTitles[id]).join(',');
  useEffect(() => {
    if (!showOnKey) return undefined;
    let cancelled = false;
    fetch(`/api/product-search?ids=${encodeURIComponent(showOnKey.split(',').map((id) => `gid://shopify/Product/${id}`).join(','))}`)
      .then((response) => response.json())
      .then((data) => {
        if (cancelled || !Array.isArray(data?.products)) return;
        setForm((current) => ({ ...current, showOnTitles: { ...current.showOnTitles, ...Object.fromEntries(data.products.map((item) => [String(item.id).split('/').pop(), item.title])) } }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [showOnKey]);

  // ── One Pack on more products / collections ──
  // Products that already have a Pack of their own (they keep it; this Pack doesn't show there).
  const [ownPackIds, setOwnPackIds] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api(`/api/packs?ownPacks=1${packId ? `&exclude=${encodeURIComponent(packId)}` : ''}`)
      .then((data) => { if (!cancelled) setOwnPackIds(new Set(data.productIds || [])); })
      .catch(() => { if (!cancelled) setOwnPackIds(new Set()); });
    return () => { cancelled = true; };
  }, [packId]);
  // Each collection's first products with their prices (collectionId -> { status, collection, error }).
  const [collectionData, setCollectionData] = useState({});
  const collectionKey = (form.appliesTo?.collections || []).map((item) => item.collectionId).join(',');
  useEffect(() => {
    let cancelled = false;
    (collectionKey ? collectionKey.split(',') : []).forEach((id) => {
      setCollectionData((current) => (current[id]?.status === 'ready' || current[id]?.status === 'loading' ? current : { ...current, [id]: { status: 'loading', collection: null, error: '' } }));
      api(`/api/packs?collection=${encodeURIComponent(id)}${packId ? `&exclude=${encodeURIComponent(packId)}` : ''}`)
        .then((data) => {
          if (cancelled) return;
          setCollectionData((current) => ({ ...current, [id]: { status: 'ready', collection: data.collection, error: '' } }));
          // Started from a collection: its first product without a Pack of its own becomes the Pack's product.
          setForm((current) => {
            if (current.productId) return current;
            const first = (data.collection.products || []).find((item) => !item.hasPack && ['ACTIVE', 'UNLISTED'].includes(item.status));
            return first ? { ...current, productId: first.productId, productTitle: first.title, productImage: first.image || '', variantScope: 'all', allowedVariantIds: [] } : current;
          });
        })
        .catch((loadError) => { if (!cancelled) setCollectionData((current) => ({ ...current, [id]: { status: 'error', collection: null, error: loadError.message } })); });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionKey, reloadKey]);

  const variants = productData.product?.variants || [];
  // The variants this Pack actually applies to: every variant ('all'), or the
  // merchant-curated subset ('selected'). Base pricing previews off the first
  // one — the real storefront always prices off whichever variant the shopper
  // has selected (see packs_widget.js / PackPreview's variant switcher).
  const applicableVariants = form.variantScope === 'all' ? variants : variants.filter((variant) => form.allowedVariantIds.includes(variant.id));
  // Anchor on the first in-stock variant (same rule as verifyPackCoverage), so
  // sold-out variants never block a Pack that still has stock to sell.
  const anchorVariant = applicableVariants.find((variant) => variant.availableForSale) || applicableVariants[0] || null;
  const soldOutCount = applicableVariants.filter((variant) => !variant.availableForSale).length;
  const basePrice = anchorVariant?.price ?? null;

  const coverageCheck = useMemo(
    () => (productData.status === 'ready' ? validateVariantCoverage({ packType: form.packType, variantScope: form.variantScope, allowedVariantIds: form.allowedVariantIds }, variants.map((variant) => variant.id)) : { valid: false, errors: [{ field: 'variantScope', message: 'Loading product variants…' }] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [productData.status, form.packType, form.variantScope, form.allowedVariantIds, variants.length]
  );
  // Extra products the Pack really draws from (Mix & Match only), with the variants picked for each.
  const extraEnabled = form.packType === 'mix_match' && form.extraProducts.length > 0;
  const extraEntries = form.packType === 'mix_match' ? form.extraProducts.map((item) => {
    const data = extraData[item.productId];
    const all = data?.product?.variants || [];
    const applicable = item.variantScope === 'all' ? all : all.filter((variant) => item.allowedVariantIds.includes(variant.id));
    return { ...item, status: data?.status || 'loading', error: data?.error || '', allVariants: all, applicable, options: data?.product?.options, handle: data?.product?.handle || item.handle };
  }) : [];
  // A fixed discount is checked against the cheapest variant of ANY product the Pack can be filled with.
  const priceFloor = extraEnabled ? Math.min(...[...applicableVariants, ...extraEntries.flatMap((item) => item.applicable)].map((variant) => variant.price).filter((price) => price !== null && price !== undefined), basePrice ?? Infinity) : basePrice;
  // Fixed Combo: each item's live variant (price, stock), from the product loaded for it.
  const isCombo = form.packType === 'combo';
  // A "shoppers choose" item is shown and priced at its cheapest in-stock variant (whatever variants it has now).
  const comboChoices = (item) => (extraData[item.productId]?.product?.variants || []).filter((variant) => variant.price !== null && variant.price !== undefined);
  const comboVariant = (item) => {
    if (item.pick) {
      const choices = comboChoices(item);
      const open = choices.filter((variant) => variant.availableForSale !== false);
      return (open.length ? open : choices).reduce((best, variant) => (!best || variant.price < best.price ? variant : best), null);
    }
    return (extraData[item.productId]?.product?.variants || []).find((variant) => String(variant.id) === String(item.variantId)) || null;
  };
  const comboItemPrices = {};
  // Prices as the server checks them: a "shoppers choose" item at its cheapest variant.
  if (isCombo) form.tiers.forEach((tier) => (tier.items || []).forEach((item) => {
    if (item.pick) { const prices = comboChoices(item).map((variant) => variant.price); comboItemPrices[String(item.variantId)] = prices.length ? Math.min(...prices) : null; return; }
    const live = comboVariant(item); comboItemPrices[String(item.variantId)] = live && live.price !== null ? live.price : null;
  }));
  const comboPricesKey = JSON.stringify(comboItemPrices);
  // A fixed discount must fit even with this product's cheapest covered variant (as the server checks).
  const comboMainFloor = applicableVariants.map((variant) => variant.price).filter((price) => Number.isFinite(price));
  const comboMainPrice = comboMainFloor.length ? Math.min(...comboMainFloor) : null;
  const tierCheck = useMemo(() => {
    if (!isCombo) return validateTiers(form.tiers, { basePrice: Number.isFinite(priceFloor) ? priceFloor : null, currencyCode: currency.code, sharedPrices: isSharedPack(form) });
    const prices = JSON.parse(comboPricesKey);
    const subtotals = form.tiers.map((tier) => {
      if (comboMainPrice === null) return null;
      let sum = comboMainPrice;
      for (const item of tier.items || []) {
        const price = prices[String(item.variantId)];
        if (price === null || price === undefined) return null;
        sum += price * (Number(item.quantity) || 1);
      }
      return sum;
    });
    const base = validateTiers(form.tiers.map((tier) => ({ ...tier, quantity: String(comboTierQuantity(tier)) })), { currencyCode: currency.code, packType: 'combo', tierSubtotals: subtotals, sharedPrices: isSharedPack(form) });
    const errors = [...base.errors, ...validateComboTiers(form.tiers, form.productId).errors];
    // An item whose product loaded but whose variant is gone (deleted in Shopify since it was picked).
    form.tiers.forEach((tier, index) => (tier.items || []).forEach((item) => {
      const data = extraData[item.productId];
      const gone = item.pick ? !comboChoices(item).length : !(data?.product?.variants || []).some((variant) => String(variant.id) === String(item.variantId));
      if (data?.status === 'error' || (data?.status === 'ready' && gone)) {
        errors.push({ index, field: 'items', message: `${item.title || 'A product'}${item.variantTitle ? ` (${item.variantTitle})` : ''} is no longer in Shopify. Remove it and pick it again.` });
      }
    }));
    if (form.tiers.every((tier) => !(tier.items || []).length)) errors.push({ index: null, field: 'tiers', message: 'Add the other products to at least one pack.' });
    return { valid: errors.length === 0, errors };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCombo, form.tiers, form.productId, form.appliesTo, priceFloor, currency.code, comboPricesKey, comboMainPrice, extraData]);
  const extraCheck = useMemo(() => validateExtraProducts({ packType: form.packType, productId: form.productId, extraProducts: form.packType === 'mix_match' ? form.extraProducts : [] }), [form.packType, form.productId, form.extraProducts]);
  const customCheck = useMemo(() => sanitizeCustomization(form.customization), [form.customization]);
  const tierErrors = (index, field) => tierCheck.errors.find((item) => item.index === index && item.field === field)?.message;

  // Fixed Combo: what the storefront widget draws for a pack's items (packs_widget.js tier.comboItems).
  const comboItemsFor = (tier) => (tier.items || []).map((item) => {
    const live = comboVariant(item);
    const product = extraData[item.productId]?.product;
    const shape = (variant) => ({ id: String(variant.id), title: variant.title, price: variant.price ?? 0, availableForSale: variant.availableForSale !== false, maxQuantity: variant.maxQuantity ?? null, image: variant.image || item.image || product?.image || '', productTitle: product?.title || item.title, optionValues: [] });
    const options = product?.options || [];
    return {
      variant: live ? shape(live) : { id: String(item.variantId), title: item.variantTitle, price: 0, availableForSale: true, maxQuantity: null, image: item.image || product?.image || '', productTitle: product?.title || item.title, optionValues: [] },
      quantity: Number(item.quantity) || 1,
      title: product?.title || item.title,
      variantTitle: item.pick ? '' : item.variantTitle,
      ...(item.pick ? { pick: true, productId: String(item.productId), variants: comboChoices(item).map(shape), optionName: options.length === 1 ? String(options[0]?.name || options[0] || '') : '' } : {}),
    };
  });
  const previewTiers = useMemo(() => {
    if (basePrice === null || !tierCheck.valid) return [];
    const money = { currencyCode: currency.code, locale: currency.locale };
    if (!isCombo) return normalizeTiers(form.tiers).map((tier) => ({ ...tier, ...calculateTier(basePrice, tier, money) }));
    const prices = JSON.parse(comboPricesKey);
    const priced = normalizeTiers(form.tiers).map((tier) => {
      const calc = calculateComboTier(basePrice, tier, prices, money);
      return calc ? { ...tier, ...calc, comboItems: comboItemsFor(tier) } : null;
    });
    return priced.every(Boolean) ? priced : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.tiers, basePrice, tierCheck.valid, currency.code, currency.locale, isCombo, comboPricesKey, extraData]);
  // "Kurta + Dupatta (Red) + 2 × Palazzo"
  const comboContents = (tier) => [form.productTitle || 'This product', ...(tier.items || []).map((item) => `${Number(item.quantity) > 1 ? `${item.quantity} × ` : ''}${item.title}${item.pick ? ' (shopper\'s choice)' : item.variantTitle ? ` (${item.variantTitle})` : ''}`)].join(' + ');

  const update = (patch) => setForm((current) => ({ ...current, ...patch }));
  const updateTier = (index, patch) => setForm((current) => ({ ...current, tiers: current.tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)) }));
  const updateCustom = (group, key, value) => setForm((current) => ({ ...current, customization: { ...current.customization, [group]: { ...current.customization[group], [key]: value } } }));
  const sortTiers = () => setForm((current) => ({ ...current, tiers: [...current.tiers].sort((a, b) => (Number(a.quantity) || Infinity) - (Number(b.quantity) || Infinity)) }));
  const toggleVariant = (variantId) => setForm((current) => ({ ...current, allowedVariantIds: current.allowedVariantIds.includes(variantId) ? current.allowedVariantIds.filter((id) => id !== variantId) : [...current.allowedVariantIds, variantId] }));

  // ── step gating ────────────────────────────────────────────────────────────
  const blocker = (target) => {
    if (target > 0 && !form.productId) return 'Choose a Shopify product first.';
    if (target > 2 && !coverageCheck.valid) return `Fix variant coverage first: ${coverageCheck.errors[0]?.message}`;
    if (target > 2 && !extraCheck.valid) return `Fix the other products first: ${extraCheck.errors[0]?.message}`;
    if (target > 2 && !tierCheck.valid) return `Fix the Pack tiers first: ${tierCheck.errors[0]?.message}`;
    if (target > 4 && customCheck.errors.length > 0) return `Fix the customization first: ${customCheck.errors[0]}`;
    return null;
  };
  const goTo = (target) => {
    const reason = blocker(target);
    if (reason && target > step) { setError({ message: reason }); return; }
    setError(null);
    setStep(target);
  };

  // ── review: server-side calculation ────────────────────────────────────────
  // Priced against the anchor variant only — an illustrative preview; the
  // storefront always prices off whichever variant the shopper actually has
  // selected (see displayedTier in packs_widget.js).
  useEffect(() => {
    if (step !== REVIEW_STEP || !form.productId || !anchorVariant) return undefined;
    let cancelled = false;
    setReview({ status: 'loading', data: null, error: '' });
    api('/api/packs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'preview', productId: form.productId, variantId: anchorVariant.id, packType: form.packType, tiers: form.tiers }) })
      .then((data) => { if (!cancelled) setReview({ status: 'ready', data, error: '' }); })
      .catch((loadError) => { if (!cancelled) setReview({ status: 'error', data: null, error: loadError.message }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, reviewKey]);

  // ── actions ────────────────────────────────────────────────────────────────
  async function chooseProduct() {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'product', multiple: false, action: 'select' });
      const selected = result?.[0];
      if (!selected?.id) return;
      const numeric = String(selected.id).split('/').pop();
      if (numeric === form.productId) return;
      update({ productId: numeric, productTitle: selected.title || '', productImage: selected.images?.[0]?.originalSrc || '', variantScope: 'all', allowedVariantIds: [] });
    } catch {
      setError({ message: 'Could not open the Shopify product picker. Please try again.' });
    }
  }

  // Other products for a Mix & Match Pack. The picker returns the whole selection, so what was already
  // chosen keeps its variant settings and anything un-ticked is removed.
  async function addExtraProducts() {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'product', multiple: MAX_EXTRA_PRODUCTS + 1, action: 'select', filter: { variants: false }, selectionIds: [form.productId, ...form.extraProducts.map((item) => item.productId)].filter(Boolean).map((id) => ({ id: `gid://shopify/Product/${id}` })) });
      if (!result) return;
      setForm((current) => {
        const kept = new Map(current.extraProducts.map((item) => [item.productId, item]));
        const next = [];
        for (const picked of result) {
          const id = String(picked.id).split('/').pop();
          if (id === current.productId || next.some((item) => item.productId === id)) continue;
          next.push(kept.get(id) || { productId: id, handle: picked.handle || '', title: picked.title || '', image: picked.images?.[0]?.originalSrc || '', variantScope: 'all', allowedVariantIds: [] });
        }
        return { ...current, extraProducts: next.slice(0, MAX_EXTRA_PRODUCTS) };
      });
    } catch {
      setError({ message: 'Could not open the Shopify product picker. Please try again.' });
    }
  }
  const updateExtra = (productId, patch) => setForm((current) => ({ ...current, extraProducts: current.extraProducts.map((item) => (item.productId === productId ? { ...item, ...patch } : item)) }));
  const removeExtra = (productId) => setForm((current) => ({ ...current, extraProducts: current.extraProducts.filter((item) => item.productId !== productId) }));
  const toggleExtraVariant = (productId, variantId) => setForm((current) => ({ ...current, extraProducts: current.extraProducts.map((item) => (item.productId !== productId ? item : { ...item, allowedVariantIds: item.allowedVariantIds.includes(variantId) ? item.allowedVariantIds.filter((id) => id !== variantId) : [...item.allowedVariantIds, variantId] })) }));
  async function pickShowOn() {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'product', multiple: true, action: 'select', filter: { variants: false }, selectionIds: form.showOn.map((id) => ({ id: `gid://shopify/Product/${id}` })) });
      if (!result) return;
      setForm((current) => {
        const ids = result.map((picked) => String(picked.id).split('/').pop()).filter((id) => id !== current.productId);
        const titles = { ...current.showOnTitles, ...Object.fromEntries(result.map((picked) => [String(picked.id).split('/').pop(), picked.title || ''])) };
        return { ...current, showOn: [...new Set(ids)], showOnTitles: titles };
      });
    } catch {
      setError({ message: 'Could not open the Shopify product picker. Please try again.' });
    }
  }
  const removeShowOn = (productId) => setForm((current) => ({ ...current, showOn: current.showOn.filter((id) => id !== productId) }));

  // More products / collections. The picker returns the whole selection: un-ticked ones are removed.
  const updateApplies = (patch) => setForm((current) => ({ ...current, appliesTo: { ...current.appliesTo, ...patch(current.appliesTo, current) } }));
  async function addAppliesProducts() {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'product', multiple: MAX_APPLIES_PRODUCTS, action: 'select', filter: { variants: false }, selectionIds: (form.appliesTo.products || []).map((item) => ({ id: `gid://shopify/Product/${item.productId}` })) });
      if (!result) return;
      updateApplies((applies, current) => ({
        products: result.map((picked) => ({ productId: String(picked.id).split('/').pop(), handle: picked.handle || '', title: picked.title || '', image: picked.images?.[0]?.originalSrc || '' }))
          .filter((item, index, list) => item.productId !== current.productId && list.findIndex((other) => other.productId === item.productId) === index)
          .slice(0, MAX_APPLIES_PRODUCTS),
      }));
    } catch {
      setError({ message: 'Could not open the Shopify product picker. Please try again.' });
    }
  }
  async function addAppliesCollection() {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'collection', multiple: MAX_APPLIES_COLLECTIONS, action: 'select', selectionIds: (form.appliesTo.collections || []).map((item) => ({ id: `gid://shopify/Collection/${item.collectionId}` })) });
      if (!result) return;
      updateApplies((applies) => {
        const kept = new Map((applies.collections || []).map((item) => [item.collectionId, item]));
        return {
          collections: result.map((picked) => {
            const collectionId = String(picked.id).split('/').pop();
            return kept.get(collectionId) || { collectionId, handle: picked.handle || '', title: picked.title || '', productsCount: Number(picked.productsCount) || null, sync: true };
          }).slice(0, MAX_APPLIES_COLLECTIONS),
        };
      });
    } catch {
      setError({ message: 'Could not open the Shopify collection picker. Please try again.' });
    }
  }
  const removeAppliesProduct = (productId) => updateApplies((applies) => ({ products: applies.products.filter((item) => item.productId !== productId) }));
  const removeAppliesCollection = (collectionId) => updateApplies((applies) => ({ collections: applies.collections.filter((item) => item.collectionId !== collectionId) }));
  const setCollectionSync = (collectionId, sync) => updateApplies((applies) => ({ collections: applies.collections.map((item) => (item.collectionId === collectionId ? { ...item, sync } : item)) }));
  const toggleExcluded = (productId) => updateApplies((applies) => ({ excluded: applies.excluded.includes(productId) ? applies.excluded.filter((id) => id !== productId) : [...applies.excluded, productId] }));

  // "Create Packs for a collection" on the Packs list opens the builder with ?start=collection.
  useEffect(() => {
    if (isEdit || typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('start') === 'collection') addAppliesCollection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(status) {
    setError(null);
    setNotice('');
    setSaving(status);
    try {
      const data = await api('/api/packs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', id: packId, productId: form.productId, packType: form.packType, variantScope: form.variantScope, allowedVariantIds: form.allowedVariantIds, extraProducts: form.packType === 'mix_match' ? form.extraProducts : [], showOn: form.packType === 'mix_match' ? form.showOn : [], appliesTo: form.appliesTo, template: form.template, tiers: form.tiers, customization: form.customization, status }) });
      draft.clearKey(draftKey(shop, 'new'));
      draft.markSaved(form);
      setPackId(data.pack.id);
      navigate(`/app/packs/${data.pack.id}`, { replace: true, state: { saved: true, warning: data.warning?.message || null, checkoutDiscount: data.checkoutDiscount || null } });
    } catch (saveError) {
      setError({ message: saveError.message, code: saveError.code, details: saveError.details });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(null);
    }
  }

  function leave() {
    if (draft.dirty && !window.confirm('You have unsaved Pack changes. Leave without saving?')) return;
    navigate(isEdit ? `/app/packs/${pack.id}` : '/app/packs');
  }

  function restoreDraft() {
    const stored = draft.takeDraft();
    if (!stored) return;
    setForm({ ...emptyForm(), ...stored.form, customization: mergeCustomization(stored.form.customization) });
    setNotice('Draft restored. It stays local to this browser until you save the Pack.');
  }

  // ── step content ───────────────────────────────────────────────────────────
  const checkSvg = (size = 11, color = '#fff') => (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8.5L6.5 12L13 4.5" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  // Every product the Pack sells on (its own product first), with the lowest price Shopify has for it:
  // the per-pack table shows what each one pays. Products with their own Pack are left out (they keep it).
  const shared = isSharedPack(form);
  const appliesRows = useMemo(() => {
    if (!shared) return [];
    const own = ownPackIds || new Set();
    const excluded = new Set(form.appliesTo.excluded || []);
    const seen = new Set();
    const rows = [];
    const add = (row) => { if (!row.productId || seen.has(row.productId)) return; seen.add(row.productId); rows.push(row); };
    if (form.productId) add({ productId: form.productId, title: form.productTitle || 'This product', price: comboMainPrice ?? basePrice, main: true });
    for (const item of form.appliesTo.products || []) {
      if (own.has(item.productId)) continue;
      const prices = (extraData[item.productId]?.product?.variants || []).map((variant) => variant.price).filter((price) => Number.isFinite(price));
      add({ productId: item.productId, title: extraData[item.productId]?.product?.title || item.title, price: prices.length ? Math.min(...prices) : null });
    }
    for (const item of form.appliesTo.collections || []) {
      for (const product of collectionData[item.collectionId]?.collection?.products || []) {
        if (excluded.has(product.productId) || product.hasPack || own.has(product.productId)) continue;
        add({ productId: product.productId, title: product.title, price: Number.isFinite(product.minPrice) ? product.minPrice : null, collection: item.title });
      }
    }
    return rows;
  }, [shared, ownPackIds, form.appliesTo, form.productId, form.productTitle, comboMainPrice, basePrice, extraData, collectionData]);
  // What one product pays for a pack (lowest variant price). Null = price not known yet.
  const packPriceFor = (tier, price) => {
    if (!Number.isFinite(price)) return null;
    let full = price * (isCombo ? 1 : Number(tier.quantity) || 0);
    if (isCombo) for (const item of tier.items || []) { const itemPrice = comboItemPrices[String(item.variantId)]; if (!Number.isFinite(itemPrice)) return null; full += itemPrice * (Number(item.quantity) || 1); }
    const value = Number(tier.discountValue);
    let now = full;
    if (tier.discountType === 'percentage' && Number.isFinite(value)) now = full * (1 - value / 100);
    else if (tier.discountType === 'fixed' && Number.isFinite(value)) now = Math.max(0, full - value);
    else if (tier.discountType === 'set' && Number.isFinite(value)) now = value;
    return { full, now, save: full - now };
  };
  const ownPackNote = (productId) => (ownPackIds && ownPackIds.has(productId) ? <Badge tone="info">Has its own Pack</Badge> : null);
  const appliesCount = appliesRows.filter((row) => !row.main).length;

  const appliesCard = form.productId ? (
    <Card>
      <BlockStack gap="400">
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h2" variant="headingMd">Use this Pack on more products</Text>
            {shared && <Badge>{`${appliesCount}${(form.appliesTo.collections || []).some((item) => item.sync !== false) ? '+' : ''} more product${appliesCount === 1 ? '' : 's'}`}</Badge>}
          </InlineStack>
          <Text as="p" tone="subdued">Optional. Each product here shows the same packs and design, and sells its own product in them. A product that already has its own Pack keeps it.</Text>
        </BlockStack>
        <InlineStack gap="200">
          <Button icon={PlusIcon} onClick={addAppliesProducts}>Add products</Button>
          <Button icon={PlusIcon} onClick={addAppliesCollection}>Add a collection</Button>
        </InlineStack>
        {(form.appliesTo.collections || []).map((item) => {
          const data = collectionData[item.collectionId];
          const products = data?.collection?.products || [];
          const total = data?.collection?.productsCount ?? item.productsCount;
          return (
            <div key={item.collectionId} className="pa-coll">
              <div className="pa-coll-head">
                <BlockStack gap="050">
                  <Text as="span" fontWeight="semibold">{data?.collection?.title || item.title || 'Collection'}</Text>
                  <Text as="span" variant="bodySm" tone="subdued">{`Collection${Number.isFinite(total) ? ` · ${total} product${total === 1 ? '' : 's'}` : ''}${(form.appliesTo.excluded || []).length ? ` · ${products.filter((product) => form.appliesTo.excluded.includes(product.productId)).length} left out` : ''}`}</Text>
                </BlockStack>
                <Button variant="plain" tone="critical" onClick={() => removeAppliesCollection(item.collectionId)}>Remove</Button>
              </div>
              <div className="pa-coll-body">
                <Toggle label="Add new products from this collection automatically" helpText="A product added to the collection later gets this Pack too. Off: only the products in it now." checked={item.sync !== false} onChange={(value) => setCollectionSync(item.collectionId, value)} />
                {data?.status === 'loading' && <InlineStack gap="200" blockAlign="center"><Spinner size="small" /><Text as="span" tone="subdued">Loading the collection…</Text></InlineStack>}
                {data?.status === 'error' && <Banner tone="critical"><p>{data.error}</p></Banner>}
                {products.length > 0 && (
                  <div className="pa-list">
                    {products.map((product) => {
                      const left = (form.appliesTo.excluded || []).includes(product.productId);
                      const own = product.hasPack || (ownPackIds && ownPackIds.has(product.productId));
                      return (
                        <div key={product.productId} className={`pa-row${left || own ? ' pa-row--off' : ''}`}>
                          <Thumbnail size="extraSmall" alt="" source={product.image || ImageIcon} />
                          <span className="pa-name"><strong>{product.title}</strong>{Number.isFinite(product.minPrice) ? <span>{fmt(product.minPrice)}{product.maxPrice > product.minPrice ? ` – ${fmt(product.maxPrice)}` : ''}</span> : null}</span>
                          {own ? <Badge tone="info">Has its own Pack</Badge> : product.productId === form.productId ? <Badge>This Pack&apos;s product</Badge>
                            : <Button variant="plain" onClick={() => toggleExcluded(product.productId)}>{left ? 'Include' : 'Leave out'}</Button>}
                        </div>
                      );
                    })}
                    {Number.isFinite(total) && total > products.length && <Text as="p" variant="bodySm" tone="subdued">{`Showing the first ${products.length} of ${total}. The rest get the Pack too.`}</Text>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {(form.appliesTo.products || []).length > 0 && (
          <div className="pa-list">
            {form.appliesTo.products.map((item) => {
              const live = extraData[item.productId]?.product;
              const prices = (live?.variants || []).map((variant) => variant.price).filter((price) => Number.isFinite(price));
              return (
                <div key={item.productId} className={`pa-row${ownPackIds && ownPackIds.has(item.productId) ? ' pa-row--off' : ''}`}>
                  <Thumbnail size="extraSmall" alt="" source={live?.image || item.image || ImageIcon} />
                  <span className="pa-name"><strong>{live?.title || item.title}</strong>{prices.length ? <span>{fmt(Math.min(...prices))}{Math.max(...prices) > Math.min(...prices) ? ` – ${fmt(Math.max(...prices))}` : ''}</span> : null}</span>
                  {ownPackNote(item.productId)}
                  <Button variant="plain" tone="critical" onClick={() => removeAppliesProduct(item.productId)}>Remove</Button>
                </div>
              );
            })}
          </div>
        )}
        {shared && <Text as="p" variant="bodySm" tone="subdued">Every variant of these products can be bought in the Pack. Variant choices on the next steps apply to this Pack&apos;s own product.</Text>}
      </BlockStack>
    </Card>
  ) : null;

  const productStep = (
    <Layout>
      <Layout.Section>
        <Card>
          <BlockStack gap="400">
            <BlockStack gap="100">
              <Text as="h2" variant="headingMd">Select product</Text>
              <Text as="p" tone="subdued">Choose the Shopify product this Pack applies to. You&apos;ll choose which variants it covers next — price and stock are always read live from Shopify.</Text>
            </BlockStack>
            <InlineStack gap="300" blockAlign="center">
              <Button onClick={chooseProduct}>{form.productId ? 'Change product' : 'Choose product'}</Button>
              {!form.productId && <Button onClick={addAppliesCollection}>Start from a collection</Button>}
              {isEdit && form.productId && <Text as="span" tone="subdued" variant="bodySm">Changing the product changes which storefront page shows this Pack.</Text>}
            </InlineStack>
            {productData.status === 'loading' && <BlockStack gap="200"><InlineStack gap="200" blockAlign="center"><Spinner size="small" /><Text as="span" tone="subdued">Loading product from Shopify…</Text></InlineStack><SkeletonBodyText lines={2} /></BlockStack>}
            {productData.status === 'error' && <Banner tone="critical" title="Could not load this product" action={{ content: 'Retry', onAction: () => setReloadKey((key) => key + 1) }}><p>{productData.error}</p></Banner>}
            {productData.status === 'ready' && (
              <Box background="bg-surface-secondary" padding="400" borderRadius="300">
                <BlockStack gap="400">
                  <InlineStack gap="300" blockAlign="center" wrap={false}>
                    {productData.product.image ? <Thumbnail source={productData.product.image} alt="" size="large" /> : <div style={{ width: 60, height: 60, borderRadius: 10, background: '#e3e5e8', flexShrink: 0 }} />}
                    <BlockStack gap="100">
                      <Text as="span" variant="headingSm">{productData.product.title}</Text>
                      <Text as="span" tone="subdued" variant="bodySm">{variants.length} variant{variants.length === 1 ? '' : 's'}</Text>
                      {productData.product.status === 'UNLISTED' && <Badge tone="info">Unlisted: shoppers reach it by direct link</Badge>}
                      {!['ACTIVE', 'UNLISTED'].includes(productData.product.status) && <Badge tone="warning">{`Product is ${productData.product.status.toLowerCase()}`}</Badge>}
                    </BlockStack>
                  </InlineStack>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {variants.map((variant) => (
                      <span key={variant.id} style={{ padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600, background: variant.availableForSale ? '#f3f4f6' : '#fbe9e9', color: variant.availableForSale ? '#3b3f45' : '#a11919' }}>
                        {variant.title} — {fmt(variant.price)}{variant.availableForSale ? '' : ' · out of stock'}
                      </span>
                    ))}
                  </div>
                </BlockStack>
              </Box>
            )}
          </BlockStack>
        </Card>
        {appliesCard && <div style={{ marginTop: 16 }}>{appliesCard}</div>}
      </Layout.Section>
      <Layout.Section variant="oneThird">
        <Card>
          <BlockStack gap="400">
            <InlineStack align="space-between" blockAlign="center">
              <Text as="h3" variant="headingSm">Checklist</Text>
              <Badge tone={form.productId ? 'success' : 'info'}>{`${form.productId ? 1 : 0} of 1 done`}</Badge>
            </InlineStack>
            <div style={{ height: 6, borderRadius: 999, background: '#e3e5e8', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${form.productId ? 100 : 0}%`, background: '#008060', borderRadius: 999, transition: 'width .2s ease' }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {form.productId ? <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: '50%', flexShrink: 0, margin: 0, background: '#008060', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{checkSvg()}</span> : <span style={{ width: 20, height: 20, borderRadius: '50%', border: '2px solid #c9cccf', flexShrink: 0 }} />}
                <Text as="span" tone={form.productId ? 'success' : 'subdued'} fontWeight={form.productId ? 'medium' : 'regular'}>Product selected</Text>
              </div>
              <div style={{ paddingLeft: 28 }}>
                <Text as="span" variant="bodySm" tone="subdued">{form.productId ? (productData.product?.title || form.productTitle) : 'Pick the Shopify product this Pack applies to.'}</Text>
              </div>
            </div>
          </BlockStack>
        </Card>
      </Layout.Section>
    </Layout>
  );

  const currentType = PACK_TYPES.find((type) => type.id === form.packType) || PACK_TYPES[0];
  const chooseType = (type) => setForm((current) => {
    const toCombo = type.id === 'combo';
    const wasCombo = current.packType === 'combo';
    let tiers = current.tiers;
    if (toCombo && !wasCombo) tiers = [comboTier(), comboTier('percentage', '10')];
    else if (!toCombo && wasCombo) tiers = DEFAULT_TIERS.map((tier) => ({ ...tier }));
    return { ...current, packType: type.id, template: type.defaultTemplate, tiers };
  });
  const typeStep = (
    <Card>
      <BlockStack gap="500">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">Pack type</Text>
          <Text as="p" tone="subdued">This changes how shoppers build their Pack. Same Variant and Mix &amp; Match use this product&apos;s variants; Fixed Combo adds other products you choose.</Text>
        </BlockStack>
        <div role="radiogroup" aria-label="Pack type" style={{ display: 'grid', gap: 20, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {PACK_TYPES.map((type) => {
            const selected = currentType.id === type.id;
            // Example text comes from the merchant's own product/variants, not a fixed apparel sample.
            const vt = variants.map((variant) => variant.title).filter((title) => title && title !== 'Default Title');
            const mainTitle = form.productTitle || 'This product';
            const addOn = (form.tiers.flatMap((tier) => tier.items || []).find((item) => item.title) || {}).title || 'Add-on product';
            const sample = type.id === 'same_variant' ? [vt[0] || mainTitle, vt[0] || mainTitle, vt[0] || mainTitle]
              : type.id === 'combo' ? [mainTitle, addOn]
              : [vt[0] || mainTitle, vt[1] || vt[0] || mainTitle, vt[2] || vt[0] || mainTitle];
            const example = type.id === 'same_variant' ? `${vt[0] || mainTitle} × 3`
              : type.id === 'combo' ? `${mainTitle} + ${addOn}`
              : [vt[0], vt[1], vt[2]].filter(Boolean).join(' + ') || `${mainTitle} (different variants)`;
            return (
              <button key={type.id} type="button" role="radio" aria-checked={selected} onClick={() => { if (!selected) chooseType(type); }}
                style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer', background: selected ? '#f3f3f3' : '#fff', border: `2px solid ${selected ? '#111111' : '#e3e5e8'}`, borderRadius: 14, padding: 24 }}>
                <BlockStack gap="400">
                  <InlineStack align="space-between" blockAlign="center"><Text as="span" variant="headingMd">{type.name}</Text>{selected && <Badge>Selected</Badge>}</InlineStack>
                  <Text as="p" tone="subdued">{type.description}</Text>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {sample.map((label, index) => (
                      <span key={index} style={{ padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600, background: selected ? '#e8e8e8' : '#f3f4f6', color: '#303030' }}>{index + 1} · {label}</span>
                    ))}
                  </div>
                  <Text as="span" variant="bodySm" tone="subdued">Example: {example}</Text>
                </BlockStack>
              </button>
            );
          })}
        </div>
      </BlockStack>
    </Card>
  );

  // Picking a layout only changes structure (and the shape/spacing that suits
  // it) — the merchant's colors are carried over, so switching never repaints.
  const withLayout = (designId) => ({ ...applyDesign(form.customization, designId), colors: form.customization.colors });
  const chooseLayout = (designId) => update({ customization: withLayout(designId), template: form.template === 'visual_offer' ? 'same_variant' : form.template });
  // Thumbnails show this Pack's real product, variants, options and tiers once
  // they're loaded (samples before that), as Mix & Match so every template's
  // item picking is visible, with one item already chosen.
  const useRealData = applicableVariants.length > 0;
  const thumbVariants = useRealData ? applicableVariants : SAMPLE_VARIANTS;
  const thumbOptions = useRealData ? productData.product?.options : SAMPLE_OPTIONS;
  const thumbTiers = previewTiers.length > 1 ? previewTiers : SAMPLE_TIERS;
  const designStep = (
    <Card>
      <BlockStack gap="500">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">Choose a template</Text>
          <Text as="p" tone="subdued">Templates differ in how shoppers choose a pack and the items in it. Stack Cards suits products with one variant. Your colors stay the same, and you can fine-tune everything in the next step.</Text>
        </BlockStack>
        <div role="radiogroup" aria-label="Pack template" className="pd-grid">
          {PACK_DESIGNS.map((design) => {
            const selected = form.customization.design.preset === design.id;
            const styled = withLayout(design.id);
            const thumb = { ...styled, content: { ...styled.content, promoText: '', subheading: '' } };
            return (
              <button key={design.id} type="button" role="radio" aria-checked={selected} aria-label={design.name} onClick={() => chooseLayout(design.id)} className={`pd-card${selected ? ' pd-card--on' : ''}`}>
                <div className="pd-stage" aria-hidden="true" inert="">
                  <div style={{ zoom: 0.56, width: '100%', pointerEvents: 'none' }}>
                    <PackPreview template="choose_each_item" packType="mix_match" customization={thumb} tiers={thumbTiers} variants={thumbVariants} productOptions={thumbOptions} productImage={form.productImage || (useRealData ? '' : SAMPLE_VARIANTS[0].image)} productTitle={form.productTitle || 'Classic Tee'} currency={currency} demo />
                  </div>
                </div>
                <div className="pd-meta">
                  <span className={`pd-radio${selected ? ' pd-radio--on' : ''}`} aria-hidden="true">{selected && checkSvg(10)}</span>
                  <BlockStack gap="150">
                    <Text as="span" fontWeight="semibold">{design.name}</Text>
                    <Text as="span" variant="bodySm" tone="subdued">{design.description}</Text>
                    <span className="pd-tags">{design.highlights.map((item) => <span key={item} className="pd-tag">{item}</span>)}</span>
                  </BlockStack>
                </div>
              </button>
            );
          })}
        </div>
      </BlockStack>
    </Card>
  );

  // ── Configure step: variant coverage + tier ladder on the left, a sticky
  // live pricing summary on the right so the merchant always sees what each
  // tier will actually cost while editing it.
  const builderStyles = (
    <style>{`
.pc-options{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.pc-option{display:flex;gap:12px;align-items:flex-start;text-align:left;font:inherit;cursor:pointer;padding:16px;border:1.5px solid #e3e5e8;border-radius:12px;background:#fff;transition:border-color .15s ease,background .15s ease,box-shadow .15s ease}
.pc-option:hover{border-color:#9a9a9a}
.pc-option--on{border-color:#111111;background:#f3f3f3;box-shadow:0 4px 14px rgba(17,17,17,.12)}
.pc-radio{width:18px;height:18px;border-radius:50%;border:2px solid #c9cccf;flex-shrink:0;margin-top:2px;display:flex;align-items:center;justify-content:center;background:#fff}
.pc-option--on .pc-radio{border-color:#111111}
.pc-option--on .pc-radio::after{content:'';width:8px;height:8px;border-radius:50%;background:#111111}
.pc-variants{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(190px,1fr))}
.pc-variant{display:flex;align-items:center;gap:10px;text-align:left;font:inherit;cursor:pointer;padding:10px 12px;border:1.5px solid #e3e5e8;border-radius:10px;background:#fff;transition:border-color .15s ease,background .15s ease}
.pc-variant:hover{border-color:#9a9a9a}
.pc-variant--on{border-color:#111111;background:#f3f3f3}
.pc-check{width:18px;height:18px;border-radius:5px;border:2px solid #c9cccf;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:#fff}
.pc-variant--on .pc-check{border-color:#111111;background:#111111}
.pc-tier{border:1px solid #e3e5e8;border-radius:14px;background:#fff;overflow:hidden;transition:border-color .15s ease}
.pc-tier--error{border-color:#e4a5a0}
.pc-tier-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;background:#fafafb;border-bottom:1px solid #eef0f2}
.pc-tier-num{width:30px;height:30px;border-radius:50%;background:#111111;color:#fff;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.pc-tier-body{padding:16px;display:flex;flex-direction:column;gap:14px}
.pc-row{display:grid;gap:12px;grid-template-columns:110px minmax(0,1fr) 150px;align-items:start}
.pc-row--combo{grid-template-columns:minmax(0,1fr) 150px}
.pc-combo{display:flex;flex-direction:column;gap:10px;margin-bottom:14px;padding:12px;border:1px solid #e1e3e5;border-radius:12px;background:#fafafa}
.pc-combo-row{display:grid;grid-template-columns:40px minmax(0,1fr) 92px 32px;gap:10px;align-items:center}
.pc-combo-row--main{grid-template-columns:40px minmax(0,1fr) auto}
.pc-combo-img{width:40px;height:40px;border-radius:8px;object-fit:cover;background:#eceef0;display:block}
.pc-combo-name{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:13px}
.pc-combo-name strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pc-combo-name>span{font-size:12px;color:#6d7175}
.pc-row2{display:grid;gap:12px;grid-template-columns:1fr 1fr}
.pc-seg{display:flex;border:1px solid #c9cccf;border-radius:8px;overflow:hidden;margin-top:4px;height:36px}
.pc-seg button{flex:1;font:inherit;font-size:13px;font-weight:500;border:0;border-right:1px solid #e3e5e8;background:#fff;color:#3b3f45;cursor:pointer;padding:0 8px;white-space:nowrap;transition:background .15s ease,color .15s ease}
.pc-seg button:last-child{border-right:0}
.pc-seg button:hover{background:#f6f6f7}
.pc-seg button[aria-pressed=true]{background:#111111;color:#fff}
.pc-price{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:10px;background:#f6f6f7;border:1px solid #e6e6e6}
.pc-pill{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}
.pc-pill--save{background:#e3f5ec;color:#0c6b44}
.pc-pill--badge{background:#111111;color:#fff}
.pc-pill--muted{background:#f1f2f4;color:#6d7175}
.pc-add{width:100%;display:flex;align-items:center;justify-content:center;gap:6px;font:inherit;font-size:14px;font-weight:600;color:#111111;background:#fff;border:1.5px dashed #b5b5b5;border-radius:12px;padding:14px;cursor:pointer;transition:background .15s ease,border-color .15s ease}
.pc-add:hover:not(:disabled){background:#f3f3f3;border-color:#111111}
.pc-add:disabled{color:#a3a7ad;border-color:#e3e5e8;cursor:not-allowed}
.pc-ladder{display:flex;flex-direction:column;gap:8px}
.pa-coll{border:1px solid #e3e5e8;border-radius:12px;overflow:hidden}
.pa-coll-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;background:#fafafb;border-bottom:1px solid #eef0f2}
.pa-coll-body{padding:12px 14px;display:flex;flex-direction:column;gap:12px}
.pa-list{display:flex;flex-direction:column;max-height:340px;overflow:auto}
.pa-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:10px;align-items:center;padding:6px 0;border-top:1px solid #f1f2f4}
.pa-row:first-child{border-top:0}
.pa-row--off .pa-name{opacity:.55}
.pa-name{display:flex;flex-direction:column;min-width:0}
.pa-name strong{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pa-name span{font-size:12px;color:#6d7175}
.pa-table-wrap{display:flex;flex-direction:column;gap:8px;overflow-x:auto}
.pa-table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;min-width:420px}
.pa-table th{text-align:left;font-weight:600;color:#6d7175;font-size:12px;padding:6px 8px;border-bottom:1px solid #e3e5e8}
.pa-table td{padding:6px 8px;border-bottom:1px solid #f1f2f4}
.pa-table .r{text-align:right}
.pa-table tr.bad td{background:#fde8e4;color:#8e1f0b}
.pc-ladder-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:#fafafb;border:1px solid #eef0f2}
.pz-nav{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.pz-nav-item{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;font:inherit;font-size:12px;font-weight:600;color:#4a4f55;background:#fafafb;border:1.5px solid #eceef0;border-radius:12px;padding:12px 6px;cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease}
.pz-nav-item:hover{border-color:#9a9a9a;background:#fff}
.pz-nav-item--on{background:#f3f3f3;border-color:#111111;color:#111111}
.pz-nav-icon{width:20px;height:20px;display:inline-flex}
.pz-nav-error{position:absolute;top:8px;right:8px;width:8px;height:8px;border-radius:50%;background:#d82c0d}
.pz-panel-head{padding-bottom:12px;border-bottom:1px solid #eef0f2;display:flex;flex-direction:column;gap:2px}
.pz-group{display:flex;flex-direction:column;gap:10px}
.pz-group-title{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#8a8f97}
.pz-colors{display:flex;flex-direction:column;border:1px solid #eceef0;border-radius:10px;overflow:hidden}
.pz-badge-styles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.pz-badge-style{display:flex;flex-direction:column;align-items:center;gap:8px;padding:12px 6px;font:inherit;background:#fff;border:1px solid #c9cccf;border-radius:10px;cursor:pointer}
.pz-badge-style:hover{background:#f6f6f7}
.pz-badge-style[aria-pressed=true]{border-color:#111111;box-shadow:inset 0 0 0 1px #111111}
.pz-badge-style-label{font-size:12px;font-weight:600;color:#3b3f45}
.pz-badge-sample{display:inline-block;padding:2px 9px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.2px;text-transform:uppercase;line-height:1.4}
.pz-badge-sample[data-badge-style="square"]{border-radius:3px}
.pz-badge-sample[data-badge-style="outline"]{background:transparent!important;padding:0}
.pz-badge-sample[data-badge-style="ribbon"]{border-radius:0;padding:3px 16px 3px 9px;clip-path:polygon(0 0,100% 0,calc(100% - 8px) 50%,100% 100%,0 100%)}
.pz-badge-sample[data-badge-style="tag"]{border-radius:3px 0 0 3px;padding:3px 14px 3px 9px;clip-path:polygon(0 0,calc(100% - 9px) 0,100% 50%,calc(100% - 9px) 100%,0 100%)}
.pz-badge-sample[data-badge-style="seal"]{padding:4px 12px;transform:rotate(-6deg);box-shadow:0 2px 6px rgba(0,0,0,.25)}
.pz-color{display:flex;align-items:center;gap:10px;padding:8px 10px;background:#fff;border-bottom:1px solid #f1f2f4}
.pz-color:last-child{border-bottom:0}
.pz-swatch{position:relative;width:28px;height:28px;border-radius:8px;border:1px solid rgba(0,0,0,.14);box-shadow:inset 0 0 0 2px #fff;flex-shrink:0;cursor:pointer;overflow:hidden}
.pz-swatch input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer;border:0;padding:0}
.pz-color-label{flex:1;min-width:0;font-size:13px;color:#303030}
.pz-hex{width:104px;flex-shrink:0}
.pz-slider-value{display:inline-block;min-width:40px;text-align:right;font-size:12px;font-weight:600;color:#4a4f55;font-variant-numeric:tabular-nums}
.pz-toggle{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;text-align:left;font:inherit;background:#fafafb;border:1px solid #eceef0;border-radius:10px;padding:12px 14px;cursor:pointer}
.pz-toggle:hover{border-color:#c9c9c9}
.pz-toggle-label{display:block;font-size:13px;font-weight:600;color:#303030}
.pz-toggle-help{display:block;font-size:12px;color:#6d7175;margin-top:2px}
.pz-switch{position:relative;width:38px;height:22px;border-radius:999px;background:#c9cccf;flex-shrink:0;transition:background .15s ease}
.pz-switch span{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .15s ease}
.pz-switch--on{background:#111111}
.pz-switch--on span{transform:translateX(16px)}
.pc-seg button:disabled{cursor:not-allowed}
.pd-grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.pd-card{display:flex;flex-direction:column;text-align:left;font:inherit;cursor:pointer;background:#fff;border:2px solid #e3e5e8;border-radius:16px;padding:0;overflow:hidden;transition:border-color .15s ease,box-shadow .15s ease,transform .15s ease}
.pd-card:hover{border-color:#9a9a9a;transform:translateY(-2px);box-shadow:0 8px 22px rgba(15,23,42,.08)}
.pd-card--on,.pd-card--on:hover{border-color:#111111;box-shadow:0 8px 24px rgba(17,17,17,.18)}
.pd-stage{height:300px;overflow:hidden;padding:16px;background:#f4f5f6;border-bottom:1px solid #eceef0;display:flex;align-items:flex-start}
.pd-card--on .pd-stage{background:#efefef}
.pd-tags{display:flex;flex-wrap:wrap;gap:4px}
.pd-tag{padding:2px 8px;border-radius:999px;background:#f1f2f4;color:#4a4f55;font-size:11px;font-weight:600}
.pc-extra{border:1px solid #e1e3e5;border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:12px}
.pd-meta{display:flex;gap:12px;align-items:flex-start;padding:14px 16px}
.pd-radio{width:20px;height:20px;border-radius:50%;border:2px solid #c9cccf;flex-shrink:0;margin-top:1px;display:flex;align-items:center;justify-content:center}
.pd-radio--on{border-color:#111111;background:#111111}
@media (max-width: 640px){.pc-row{grid-template-columns:1fr}.pc-row2{grid-template-columns:1fr}}
    `}</style>
  );

  const coverageSelected = form.variantScope === 'selected';
  const coverageError = coverageCheck.errors.find((item) => item.field === 'allowedVariantIds');
  const coverageStep = (
    <Card>
      <BlockStack gap="400">
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h2" variant="headingMd">Variant coverage</Text>
            {productData.status === 'ready' && <Badge tone={coverageCheck.valid ? 'success' : 'critical'}>{form.variantScope === 'all' ? `All ${variants.length}` : `${form.allowedVariantIds.length} of ${variants.length}`}</Badge>}
          </InlineStack>
          <Text as="p" tone="subdued">{currentType.id === 'mix_match' ? 'Which variants can customers choose from when building their Pack?' : "Choose which of this product's variants this Pack applies to. Shoppers see the Pack whenever one of these is selected."}</Text>
        </BlockStack>
        {productData.status === 'loading' && <InlineStack gap="200" blockAlign="center"><Spinner size="small" /><Text as="span" tone="subdued">Loading variants…</Text></InlineStack>}
        {productData.status !== 'ready' && productData.status !== 'loading' && <Text as="p" tone="subdued" variant="bodySm">Pick a product first.</Text>}
        {productData.status === 'ready' && (
          <>
            <div role="radiogroup" aria-label="Apply Pack to" className="pc-options">
              {[
                ['all', 'All variants', `Every variant of this product (${variants.length}), including ones you add later.`],
                ['selected', 'Selected variants', currentType.id === 'mix_match' ? 'Choose exactly which variants customers can combine.' : 'Choose exactly which variants this Pack applies to.'],
              ].map(([value, label, help]) => {
                const on = form.variantScope === value;
                return (
                  <button key={value} type="button" role="radio" aria-checked={on} className={`pc-option${on ? ' pc-option--on' : ''}`} onClick={() => update({ variantScope: value })}>
                    <span className="pc-radio" aria-hidden="true" />
                    <BlockStack gap="050"><Text as="span" fontWeight="semibold">{label}</Text><Text as="span" variant="bodySm" tone="subdued">{help}</Text></BlockStack>
                  </button>
                );
              })}
            </div>
            {coverageSelected && (
              <BlockStack gap="300">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="span" variant="bodySm" tone="subdued">{form.allowedVariantIds.length} of {variants.length} selected</Text>
                  <Button variant="plain" onClick={() => update({ allowedVariantIds: form.allowedVariantIds.length === variants.length ? [] : variants.map((variant) => variant.id) })}>
                    {form.allowedVariantIds.length === variants.length ? 'Deselect all' : 'Select all'}
                  </Button>
                </InlineStack>
                <div className="pc-variants">
                  {variants.map((variant) => {
                    const on = form.allowedVariantIds.includes(variant.id);
                    return (
                      <button key={variant.id} type="button" role="checkbox" aria-checked={on} className={`pc-variant${on ? ' pc-variant--on' : ''}`} onClick={() => toggleVariant(variant.id)}>
                        <span className="pc-check" aria-hidden="true">{on && checkSvg(10)}</span>
                        <span style={{ minWidth: 0, flex: 1 }}>
                          <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#303030', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{variant.title}</span>
                          <span style={{ display: 'block', fontSize: 12, color: variant.availableForSale ? '#6d7175' : '#a11919' }}>{fmt(variant.price)}{variant.availableForSale ? '' : ' · out of stock'}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                {coverageError && <Banner tone="critical"><p>{coverageError.message}</p></Banner>}
              </BlockStack>
            )}
          </>
        )}
      </BlockStack>
    </Card>
  );

  // Fixed Combo: pick products (and exact variants) for one pack. A product ticked whole adds its
  // first in-stock variant only; open it in the picker to choose particular ones.
  // The picker's selection as pack items added to `existing` (this product itself is never one).
  const pickedComboItems = (result, existing, mainProductId) => {
    const items = [...existing];
    let skippedMain = false;
    for (const product of result) {
      const productId = String(product.id).split('/').pop();
      if (productId === mainProductId) { skippedMain = true; continue; }
      const chosen = Array.isArray(product.variants) ? product.variants.filter((variant) => variant?.id) : [];
      const total = Number(product.totalVariants);
      const some = Number.isFinite(total) && total > 0 && chosen.length < total;
      // A whole product with several variants (a blouse in sizes): shoppers choose its variant.
      if (!some && (total > 1 || chosen.length > 1)) {
        const stand = chosen.find((variant) => variant.availableForSale !== false) || chosen[0];
        if (stand && items.length < COMBO_MAX_ITEMS && !items.some((item) => item.pick && item.productId === productId)) {
          items.push(comboFormItem({ productId, variantId: String(stand.id).split('/').pop(), quantity: 1, handle: product.handle, title: product.title, image: product.images?.[0]?.originalSrc || stand.image?.originalSrc || '', pick: true }));
        }
        continue;
      }
      const picks = some ? chosen : [chosen.find((variant) => variant.availableForSale !== false) || chosen[0]].filter(Boolean);
      for (const variant of picks) {
        const variantId = String(variant.id).split('/').pop();
        if (items.length >= COMBO_MAX_ITEMS || items.some((item) => item.variantId === variantId)) continue;
        items.push(comboFormItem({ productId, variantId, quantity: 1, handle: product.handle, title: product.title, variantTitle: variant.title && variant.title !== 'Default Title' ? variant.title : '', image: variant.image?.originalSrc || product.images?.[0]?.originalSrc || '' }));
      }
    }
    return { items, skippedMain };
  };
  const SKIPPED_MAIN = 'This product is already in every pack (shoppers pick its variant), so it was not added again.';
  async function addComboItems(index) {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'product', multiple: true, action: 'select' });
      if (!result) return;
      const picked = pickedComboItems(result, form.tiers[index]?.items || [], form.productId);
      setForm((current) => ({ ...current, tiers: current.tiers.map((tier, i) => (i !== index ? tier : { ...tier, items: picked.items })) }));
      if (picked.skippedMain) setNotice(SKIPPED_MAIN);
    } catch {
      setError({ message: 'Could not open the Shopify product picker. Please try again.' });
    }
  }
  // One product (e.g. a dupatta) added to every pack at once.
  async function addComboItemToAll() {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'product', multiple: false, action: 'select' });
      if (!result) return;
      let skippedMain = false;
      setForm((current) => ({ ...current, tiers: current.tiers.map((tier) => {
        const picked = pickedComboItems(result, tier.items || [], current.productId);
        if (picked.skippedMain) skippedMain = true;
        return { ...tier, items: picked.items };
      }) }));
      if (skippedMain) setNotice(SKIPPED_MAIN);
    } catch {
      setError({ message: 'Could not open the Shopify product picker. Please try again.' });
    }
  }
  // "Add pack" on a Fixed Combo: choose the new pack's products first; the pack is added with them
  // (cancelled, or only this product picked = no new pack).
  async function addComboPack() {
    setError(null);
    try {
      const result = await shopify.resourcePicker({ type: 'product', multiple: true, action: 'select' });
      if (!result) return;
      const picked = pickedComboItems(result, [], form.productId);
      if (picked.skippedMain) setNotice(SKIPPED_MAIN);
      if (!picked.items.length) return;
      setForm((current) => (current.tiers.length >= MAX_TIERS ? current : { ...current, tiers: [...current.tiers, { ...comboTier(), items: picked.items }] }));
    } catch {
      setError({ message: 'Could not open the Shopify product picker. Please try again.' });
    }
  }
  const updateComboItem = (index, variantId, patch) => setForm((current) => ({ ...current, tiers: current.tiers.map((tier, i) => (i !== index ? tier : { ...tier, items: (tier.items || []).map((item) => (item.variantId === variantId ? { ...item, ...patch } : item)) })) }));
  const removeComboItem = (index, variantId) => setForm((current) => ({ ...current, tiers: current.tiers.map((tier, i) => (i !== index ? tier : { ...tier, items: (tier.items || []).filter((item) => item.variantId !== variantId) })) }));
  const changeComboVariant = (index, item, variantId) => {
    const tier = form.tiers[index];
    if (variantId === PICK_VARIANT) {
      if ((tier.items || []).some((other) => other !== item && other.productId === item.productId)) return;
      updateComboItem(index, item.variantId, { pick: true, variantTitle: '' });
      return;
    }
    const live = (extraData[item.productId]?.product?.variants || []).find((variant) => String(variant.id) === String(variantId));
    if (!live) return;
    if ((tier.items || []).some((other) => other !== item && !other.pick && other.variantId === String(variantId))) return;
    updateComboItem(index, item.variantId, { pick: false, variantId: String(live.id), variantTitle: live.title && live.title !== 'Default Title' ? live.title : '', image: live.image || item.image });
  };

  const addTier = () => { if (isCombo) { addComboPack(); return; } const last = Math.max(0, ...form.tiers.map((tier) => Number(tier.quantity) || 0)); setForm((current) => ({ ...current, tiers: [...current.tiers, blankTier(last + 1)] })); };
  const discountOptions = [['none', 'None'], ['percentage', '% off'], ['fixed', 'Amount off'], ['set', 'Set price']];
  const savingsPercent = (calc) => (calc && calc.subtotal > 0 ? Math.round((calc.savings / calc.subtotal) * 100) : 0);

  const tiersCard = (
    <Card>
      <BlockStack gap="400">
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h2" variant="headingMd">Pack tiers</Text>
            <Badge>{`${form.tiers.length} of ${MAX_TIERS}`}</Badge>
          </InlineStack>
          <Text as="p" tone="subdued">
            {currentType.id === 'combo'
              ? 'Each pack is this product (shoppers pick its size or colour) plus the products you add to it. Shoppers choose a pack, and every item goes into the cart together at the pack price.'
              : currentType.id === 'mix_match'
                ? 'Each tier is a Pack size — shoppers combine that many variants from the list above (repeats allowed).'
                : 'Each tier is a quantity of the selected variant sold at a set discount. Prices update automatically per variant on your storefront.'}
          </Text>
        </BlockStack>
        {tierCheck.errors.filter((item) => item.index === null).map((item) => <Banner key={item.message} tone="critical"><p>{item.message}</p></Banner>)}
        {isCombo && (
          <InlineStack gap="200" blockAlign="center">
            <Button icon={PlusIcon} onClick={addComboItemToAll}>Add a product to every pack</Button>
            <Text as="span" variant="bodySm" tone="subdued">For example the same add-on product with every pack.</Text>
          </InlineStack>
        )}
        {form.tiers.map((tier, index) => {
          const valid = !tierCheck.errors.some((item) => item.index === index);
          const tierMoney = { currencyCode: currency.code, locale: currency.locale };
          const tierCount = isCombo ? comboTierQuantity(tier) : Number(tier.quantity) || 0;
          const calc = !valid || basePrice === null ? null : isCombo
            ? calculateComboTier(basePrice, { items: tier.items, discountType: tier.discountType, discountValue: Number(tier.discountValue) }, comboItemPrices, tierMoney)
            : calculateTier(basePrice, { quantity: Number(tier.quantity), discountType: tier.discountType, discountValue: Number(tier.discountValue) }, tierMoney);
          const pct = savingsPercent(calc);
          return (
            <div key={index} className={`pc-tier${valid ? '' : ' pc-tier--error'}`}>
              <div className="pc-tier-head">
                <InlineStack gap="300" blockAlign="center" wrap={false}>
                  <span className="pc-tier-num" aria-hidden="true">{index + 1}</span>
                  <BlockStack gap="0">
                    <Text as="h3" variant="headingSm">{tier.name.trim() || `Buy ${(isCombo ? tierCount : Number(tier.quantity)) || '—'}`}</Text>
                    <Text as="span" variant="bodySm" tone="subdued">{isCombo ? `Pack ${index + 1}` : `Tier ${index + 1}`} · {tierCount} item{tierCount === 1 ? '' : 's'}</Text>
                  </BlockStack>
                  {tier.badge.trim() && <span className="pc-pill pc-pill--badge">{tier.badge.trim()}</span>}
                </InlineStack>
                <Button variant="tertiary" tone="critical" icon={DeleteIcon} disabled={form.tiers.length <= 1} onClick={() => setForm((current) => ({ ...current, tiers: current.tiers.filter((_, i) => i !== index) }))} accessibilityLabel={`Remove tier ${index + 1}`} />
              </div>
              <div className="pc-tier-body">
                {isCombo && (
                  <div className="pc-combo" role="group" aria-label={`Products in pack ${index + 1}`}>
                    <InlineStack align="space-between" blockAlign="center">
                      <Text as="span" variant="bodyMd" fontWeight="medium">Products in this pack</Text>
                      <Text as="span" variant="bodySm" tone="subdued">{`${(tier.items || []).length} of ${COMBO_MAX_ITEMS} added`}</Text>
                    </InlineStack>
                    <div className="pc-combo-row pc-combo-row--main">
                      {form.productImage ? <img className="pc-combo-img" src={form.productImage} alt="" /> : <span className="pc-combo-img" />}
                      <span className="pc-combo-name"><strong>{form.productTitle || 'This product'}</strong><span>Shoppers pick its variant</span></span>
                      <span className="pc-pill pc-pill--muted">1 ×</span>
                    </div>
                    {(tier.items || []).map((item) => {
                      const product = extraData[item.productId];
                      const live = comboVariant(item);
                      const productVariants = product?.product?.variants || [];
                      return (
                        <div key={item.variantId} className="pc-combo-row">
                          {live?.image || item.image ? <img className="pc-combo-img" src={live?.image || item.image} alt="" /> : <span className="pc-combo-img" />}
                          <span className="pc-combo-name">
                            <strong>{product?.product?.title || item.title}</strong>
                            {productVariants.length > 1 ? (
                              <Select label="Variant" labelHidden value={item.pick ? PICK_VARIANT : String(item.variantId)} onChange={(value) => changeComboVariant(index, item, value)}
                                options={[
                                  { value: PICK_VARIANT, label: `Shoppers choose${live ? ` — from ${fmt(live.price)}` : ''}` },
                                  ...productVariants.map((variant) => ({ value: String(variant.id), label: `${variant.title} — ${variant.price === null ? '—' : fmt(variant.price)}${variant.availableForSale ? '' : ' · sold out'}`, disabled: (item.pick || String(variant.id) !== String(item.variantId)) && (tier.items || []).some((other) => other !== item && !other.pick && other.variantId === String(variant.id)) })),
                                ]} />
                            ) : (
                              <span>{product?.status === 'loading' ? 'Loading…' : live ? `${fmt(live.price)}${live.availableForSale ? '' : ' · sold out'}` : ''}</span>
                            )}
                          </span>
                          <div className="pc-combo-qty">
                            <TextField label="Quantity" labelHidden type="number" min={1} max={COMBO_MAX_ITEM_QUANTITY} value={String(item.quantity)} autoComplete="off"
                              onChange={(value) => updateComboItem(index, item.variantId, { quantity: Math.min(COMBO_MAX_ITEM_QUANTITY, Math.max(1, Math.round(Number(value)) || 1)) })} prefix="×" />
                          </div>
                          <Button variant="tertiary" icon={DeleteIcon} onClick={() => removeComboItem(index, item.variantId)} accessibilityLabel={`Remove ${item.title} from pack ${index + 1}`} />
                        </div>
                      );
                    })}
                    <InlineStack gap="200" blockAlign="center">
                      <Button icon={PlusIcon} disabled={(tier.items || []).length >= COMBO_MAX_ITEMS} onClick={() => addComboItems(index)}>Add products</Button>
                      <Text as="span" variant="bodySm" tone="subdued">A product with sizes or colours: shoppers choose theirs. To always add one, pick it in the menu next to the product.</Text>
                    </InlineStack>
                    {tierCheck.errors.filter((item) => item.index === index && (item.field === 'items' || item.field === 'quantity')).map((item) => <InlineError key={item.message} message={item.message} fieldID={`pc-combo-${index}`} />)}
                  </div>
                )}
                <div className={isCombo ? 'pc-row pc-row--combo' : 'pc-row'}>
                  {!isCombo && <TextField label="Quantity" type="number" min={1} max={100} value={tier.quantity} onChange={(value) => updateTier(index, { quantity: value })} onBlur={sortTiers} autoComplete="off" error={tierErrors(index, 'quantity')} />}
                  <div>
                    <Text as="span" variant="bodyMd">Discount</Text>
                    <div className="pc-seg" role="group" aria-label={`Tier ${index + 1} discount type`}>
                      {discountOptions.map(([value, label]) => (
                        <button key={value} type="button" aria-pressed={tier.discountType === value} onClick={() => updateTier(index, { discountType: value, discountValue: value === 'none' ? '' : tier.discountValue })}>{label}</button>
                      ))}
                    </div>
                  </div>
                  <TextField label={tier.discountType === 'set' ? 'Pack price' : 'Value'} type="number" min={0} disabled={tier.discountType === 'none'} value={tier.discountValue} onChange={(value) => updateTier(index, { discountValue: value })} suffix={tier.discountType === 'percentage' ? '%' : tier.discountType === 'fixed' || tier.discountType === 'set' ? currency.code : undefined} placeholder={tier.discountType === 'none' ? '—' : '0'} autoComplete="off" error={tierErrors(index, 'discountValue')} />
                </div>
                <div className="pc-row2">
                  <TextField label="Display name" value={tier.name} maxLength={60} onChange={(value) => updateTier(index, { name: value })} placeholder={isCombo ? `e.g. ${form.productTitle || 'Main product'} + add-on` : `Buy ${Number(tier.quantity) || ''}`.trim()} helpText="Optional" autoComplete="off" error={tierErrors(index, 'name')} />
                  <TextField label="Badge" value={tier.badge} maxLength={24} onChange={(value) => updateTier(index, { badge: value })} placeholder="e.g. Best value" helpText="Optional" autoComplete="off" error={tierErrors(index, 'badge')} />
                </div>
                {shared && tier.discountType !== 'none' && appliesRows.length > 0 && (() => {
                  const priced = appliesRows.map((row) => ({ row, result: packPriceFor(tier, row.price) }));
                  const noSaving = priced.filter((item) => item.result && !(item.result.save > 0.004));
                  return (
                    <div className="pa-table-wrap">
                      <table className="pa-table">
                        <thead><tr><th>Product</th><th className="r">Full price</th><th className="r">Shopper pays</th><th className="r">Result</th></tr></thead>
                        <tbody>
                          {priced.slice(0, 12).map(({ row, result }) => {
                            const bad = result && !(result.save > 0.004);
                            return (
                              <tr key={row.productId} className={bad ? 'bad' : ''}>
                                <td>{row.title}{row.main ? ' (this Pack’s product)' : ''}</td>
                                <td className="r">{result ? fmt(result.full) : '…'}</td>
                                <td className="r">{result ? (bad ? '—' : fmt(result.now)) : '…'}</td>
                                <td className="r">{!result ? 'Loading…' : bad ? 'No saving: not shown' : `Save ${fmt(result.save)}`}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {priced.length > 12 && <Text as="p" variant="bodySm" tone="subdued">{`And ${priced.length - 12} more products.`}</Text>}
                      {noSaving.length > 0 && (
                        <Banner tone="warning">
                          <p>{`${noSaving.length === 1 ? noSaving[0].row.title : `${noSaving.length} products`}: no saving at this price, so this pack won’t show on ${noSaving.length === 1 ? 'that page' : 'those pages'}. Lower the price, or use Amount off so every product saves the same.`}</p>
                        </Banner>
                      )}
                      <Text as="p" variant="bodySm" tone="subdued">Prices are each product&apos;s lowest variant price. Shoppers pay by the variant they pick.</Text>
                    </div>
                  );
                })()}
                {calc ? (
                  <div className="pc-price">
                    <BlockStack gap="050">
                      <Text as="span" variant="bodySm" tone="subdued">Pack price</Text>
                      <InlineStack gap="200" blockAlign="baseline">
                        <Text as="span" variant="headingLg">{calc.formatted.price}</Text>
                        {calc.savings > 0 && <span style={{ fontSize: 13, color: '#8a8f97', textDecoration: 'line-through' }}>{calc.formatted.subtotal}</span>}
                      </InlineStack>
                    </BlockStack>
                    <InlineStack gap="200" blockAlign="center" wrap>
                      {!isCombo && <span className="pc-pill pc-pill--muted">{calc.formatted.effectiveUnitPrice} / item</span>}
                      {calc.savings > 0 ? <span className="pc-pill pc-pill--save">Save {calc.formatted.savings}{pct > 0 ? ` (${pct}%)` : ''}</span> : <span className="pc-pill pc-pill--muted">Full price</span>}
                    </InlineStack>
                  </div>
                ) : <Text as="p" tone="subdued" variant="bodySm">{basePrice === null ? 'Choose variant coverage above to preview prices.' : valid && isCombo ? 'Loading prices from Shopify…' : isCombo ? 'Fix the highlighted fields above to see this pack’s price.' : 'Fix the highlighted fields to preview this tier’s price.'}</Text>}
              </div>
            </div>
          );
        })}
        <button type="button" className="pc-add" disabled={form.tiers.length >= MAX_TIERS} onClick={addTier}>
          <span style={{ width: 18, height: 18, display: 'inline-flex' }}><Icon source={PlusIcon} tone="inherit" /></span>
          {form.tiers.length >= MAX_TIERS ? `Maximum of ${MAX_TIERS} ${isCombo ? 'packs' : 'tiers'} reached` : isCombo ? 'Add pack' : 'Add tier'}
        </button>
      </BlockStack>
    </Card>
  );

  const pricingSummary = (
    <Card>
      <BlockStack gap="400">
        <BlockStack gap="100">
          <Text as="h3" variant="headingSm">Pricing summary</Text>
          <Text as="p" variant="bodySm" tone="subdued">
            Previewed with “{anchorVariant ? anchorVariant.title : 'the first variant'}” at {basePrice === null ? '—' : fmt(basePrice)} each.
          </Text>
        </BlockStack>
        {previewTiers.length > 0 ? (
          <div className="pc-ladder">
            {previewTiers.map((tier, ladderIndex) => {
              const pct = savingsPercent(tier);
              return (
                <div key={ladderIndex} className="pc-ladder-row">
                  <BlockStack gap="0">
                    <InlineStack gap="150" blockAlign="center">
                      <Text as="span" fontWeight="semibold">{tier.name || `Buy ${tier.quantity}`}</Text>
                      {tier.badge && <span className="pc-pill pc-pill--badge" style={{ fontSize: 10, padding: '1px 7px' }}>{tier.badge}</span>}
                    </InlineStack>
                    <Text as="span" variant="bodySm" tone="subdued">{isCombo ? comboContents(tier) : `${tier.formatted.effectiveUnitPrice} / item`}</Text>
                  </BlockStack>
                  <BlockStack gap="050" inlineAlign="end">
                    <Text as="span" fontWeight="bold">{tier.formatted.price}</Text>
                    {pct > 0 ? <span className="pc-pill pc-pill--save" style={{ fontSize: 11, padding: '1px 8px' }}>−{pct}%</span> : <Text as="span" variant="bodySm" tone="subdued">No discount</Text>}
                  </BlockStack>
                </div>
              );
            })}
          </div>
        ) : (
          <Box background="bg-surface-secondary" padding="300" borderRadius="200">
            <Text as="p" variant="bodySm" tone="subdued">{basePrice === null ? 'Choose variant coverage to see prices.' : 'Fix the highlighted tier fields to see the full pricing ladder.'}</Text>
          </Box>
        )}
        <Divider />
        <Text as="p" variant="bodySm" tone="subdued">Tip: a “Popular” or “Best value” badge on your middle or top tier nudges shoppers toward the bigger Pack. Final prices always come from Shopify at checkout.</Text>
      </BlockStack>
    </Card>
  );

  // ── Mix & Match only: more products in the Pack, and the pages it shows on ──
  const extraProductsCard = form.packType === 'mix_match' && form.productId ? (
    <Card>
      <BlockStack gap="400">
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h2" variant="headingMd">Products in this Pack</Text>
            <Badge>{`${1 + form.extraProducts.length} product${form.extraProducts.length ? 's' : ''}`}</Badge>
          </InlineStack>
          <Text as="p" tone="subdued">Optional. Let customers fill the Pack from other products as well, for example &ldquo;any 3 from these soaps&rdquo;. The discount applies to every item.</Text>
        </BlockStack>
        <InlineStack gap="300" blockAlign="center" wrap={false}>
          <Thumbnail size="small" alt="" source={form.productImage || ImageIcon} />
          <BlockStack gap="050">
            <Text as="span" fontWeight="semibold">{form.productTitle || 'Main product'}</Text>
            <Text as="span" variant="bodySm" tone="subdued">Main product · {form.variantScope === 'all' ? 'all variants' : `${form.allowedVariantIds.length} variants`}</Text>
          </BlockStack>
        </InlineStack>
        {extraEntries.map((item) => (
          <div key={item.productId} className="pc-extra">
            <InlineStack align="space-between" blockAlign="center" wrap={false}>
              <InlineStack gap="300" blockAlign="center" wrap={false}>
                <Thumbnail size="small" alt="" source={item.image || ImageIcon} />
                <BlockStack gap="050">
                  <Text as="span" fontWeight="semibold">{item.title || `Product ${item.productId}`}</Text>
                  <Text as="span" variant="bodySm" tone="subdued">
                    {item.status === 'loading' ? 'Loading variants…' : item.status === 'error' ? item.error : `${item.variantScope === 'all' ? 'All' : item.allowedVariantIds.length} of ${item.allVariants.length} variants`}
                  </Text>
                </BlockStack>
              </InlineStack>
              <Button variant="tertiary" tone="critical" icon={DeleteIcon} accessibilityLabel={`Remove ${item.title || 'product'}`} onClick={() => removeExtra(item.productId)} />
            </InlineStack>
            {item.status === 'ready' && (
              <BlockStack gap="200">
                <InlineStack gap="200">
                  <Button pressed={item.variantScope === 'all'} onClick={() => updateExtra(item.productId, { variantScope: 'all', allowedVariantIds: [] })}>All variants</Button>
                  <Button pressed={item.variantScope === 'selected'} onClick={() => updateExtra(item.productId, { variantScope: 'selected', allowedVariantIds: item.allowedVariantIds.length ? item.allowedVariantIds : item.allVariants.map((variant) => variant.id) })}>Selected variants</Button>
                </InlineStack>
                {item.variantScope === 'selected' && (
                  <div className="pc-variants">
                    {item.allVariants.map((variant) => {
                      const on = item.allowedVariantIds.includes(variant.id);
                      return (
                        <button key={variant.id} type="button" role="checkbox" aria-checked={on} className={`pc-variant${on ? ' pc-variant--on' : ''}`} onClick={() => toggleExtraVariant(item.productId, variant.id)}>
                          <span className="pc-check" aria-hidden="true">{on && checkSvg(10)}</span>
                          <span style={{ minWidth: 0, flex: 1 }}>
                            <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#303030', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{variant.title}</span>
                            <span style={{ display: 'block', fontSize: 12, color: variant.availableForSale ? '#6d7175' : '#a11919' }}>{fmt(variant.price)}{variant.availableForSale ? '' : ' · out of stock'}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </BlockStack>
            )}
          </div>
        ))}
        {!extraCheck.valid && <Banner tone="critical"><p>{extraCheck.errors[0].message}</p></Banner>}
        <InlineStack gap="200">
          <Button icon={PlusIcon} onClick={addExtraProducts} disabled={form.extraProducts.length >= MAX_EXTRA_PRODUCTS}>{form.extraProducts.length ? 'Change products' : 'Add products'}</Button>
          <Text as="span" variant="bodySm" tone="subdued">Up to {MAX_EXTRA_PRODUCTS} other products. They must be active and on your Online Store.</Text>
        </InlineStack>
      </BlockStack>
    </Card>
  ) : null;

  const showOnCard = form.packType === 'mix_match' && form.productId ? (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">Show this Pack on</Text>
          <Text as="p" tone="subdued">It always shows on {form.productTitle || 'the main product'}&apos;s page. Optionally show it on other product pages too, such as the products you added.</Text>
        </BlockStack>
        {form.showOn.length > 0 && (
          <BlockStack gap="150">
            {form.showOn.map((id) => (
              <InlineStack key={id} align="space-between" blockAlign="center">
                <Text as="span">{form.showOnTitles[id] || `Product ${id}`}</Text>
                <Button variant="tertiary" tone="critical" icon={DeleteIcon} accessibilityLabel={`Stop showing on ${form.showOnTitles[id] || id}`} onClick={() => removeShowOn(id)} />
              </InlineStack>
            ))}
          </BlockStack>
        )}
        <InlineStack gap="200"><Button icon={PlusIcon} onClick={pickShowOn}>{form.showOn.length ? 'Change pages' : 'Choose pages'}</Button></InlineStack>
      </BlockStack>
    </Card>
  ) : null;

  const configureStep = (
    <Layout>
      <Layout.Section>
        <BlockStack gap="400">
          {coverageStep}
          {extraProductsCard}
          {showOnCard}
          {tiersCard}
        </BlockStack>
      </Layout.Section>
      <Layout.Section variant="oneThird">
        <div className="pb-scroll-pane">{pricingSummary}</div>
      </Layout.Section>
    </Layout>
  );

  const contentField = (key, label, maxLength, helpText) => <TextField label={label} value={form.customization.content[key]} maxLength={maxLength} showCharacterCount helpText={helpText} onChange={(value) => updateCustom('content', key, value)} autoComplete="off" />;
  // Sizes are sliders bounded by the same schema the server validates
  // against, so every position the merchant can drag to is a valid value.
  // One choice instead of many switches: the theme's buttons, BRIX's own,
  // or the theme's own buttons under the Pack (the Pack draws none; they buy the selected Pack).
  const buttonChoice = (() => {
    const c = form.customization.content;
    if (c.showThemeButtons === true && c.themeAddsPack !== false) return 'under';
    return c.buttonMode === 'brix' ? 'brix' : 'theme';
  })();
  const setButtonChoice = (choice) => {
    if (choice === 'under') {
      updateCustom('content', 'showThemeButtons', true); updateCustom('content', 'themeAddsPack', true);
      return;
    }
    updateCustom('content', 'showThemeButtons', false);
    updateCustom('content', 'showAddToCart', true); updateCustom('content', 'showBuyNow', true);
    updateCustom('content', 'buttonMode', choice); updateCustom('content', 'matchThemeButtons', choice === 'theme');
  };
  const sizeField = (group, key, label) => {
    const { min, max } = CUSTOMIZATION_SCHEMA[group][key];
    const current = Number(form.customization[group][key]);
    return (
      <RangeSlider
        label={label}
        min={min}
        max={max}
        value={Number.isFinite(current) ? current : min}
        onChange={(value) => updateCustom(group, key, Number(value))}
        suffix={<span className="pz-slider-value">{Number.isFinite(current) ? current : min}px</span>}
        error={customCheck.errors.find((message) => message.startsWith(`${group}.${key} `))}
      />
    );
  };
  const colorField = (key, label, group = 'colors') => <ColorField key={key} label={label} value={form.customization[group][key]} onChange={(value) => updateCustom(group, key, value)} error={customCheck.errors.find((message) => message.startsWith(`${group}.${key} `))} />;
  const capitalize = (value) => value[0].toUpperCase() + value.slice(1);

  // ── Customize step: one focused panel at a time. An icon grid at the top
  // (with an error dot per section) makes every section reachable in one
  // click, and Previous/Next at the bottom walks through them in order.
  const CUSTOMIZE_TABS = [
    { id: 'content', label: 'Content', icon: TextBlockIcon, description: 'The heading, subtext and promo text shoppers read.', prefixes: ['content.heading', 'content.subheading', 'content.promoText'] },
    { id: 'colors', label: 'Colors', icon: PaintBrushFlatIcon, description: 'Match the widget to your brand and theme.', prefixes: ['colors.'] },
    { id: 'typography', label: 'Typography', icon: TextFontIcon, description: 'Text sizes, weight and heading alignment.', prefixes: ['typography.'] },
    { id: 'layout', label: 'Layout', icon: LayoutBlockIcon, description: 'Corners, borders, shadow and spacing.', prefixes: ['borders.', 'spacing.', 'content.hideVariants'] },
    { id: 'buttons', label: 'Buttons', icon: ButtonIcon, description: 'Choose which buttons show (Add to Cart, Buy Now) and style them.', prefixes: ['buttons.', 'colors.button', 'spacing.buttonSpacing', 'content.cta', 'content.buyNow', 'content.showBuyNow', 'content.showAddToCart', 'content.showThemeButtons', 'content.themeAddsPack', 'content.matchThemeButtons', 'content.buttonMode', 'content.theme'] },
    { id: 'badge', label: 'Badges', icon: StarIcon, description: 'The label on a pack ("Most Popular"): shape, corner, colors and text.', prefixes: ['badge.', 'colors.badge'] },
    { id: 'band', label: 'Offer band', icon: MegaphoneIcon, description: 'A strip of moving text ("Limited time offer") wrapped round a pack.', prefixes: ['band.'] },
    { id: 'savings', label: 'Savings', icon: DiscountIcon, description: 'How the discount is called out on each offer.', prefixes: ['savings.'] },
    { id: 'price', label: 'Amounts', icon: CashDollarIcon, description: 'How prices are drawn: weight, struck-through price, and your own words.', prefixes: ['price.'] },
    { id: 'image', label: 'Image', icon: ImageIcon, description: 'Photo size and position in the item slots.', prefixes: ['images.'] },
    { id: 'placement', label: 'Placement', icon: LayoutBuyButtonIcon, description: 'Where the Pack appears on the product page.', prefixes: ['placement.'] },
  ];
  const tabHasError = (tab) => customCheck.errors.some((message) => tab.prefixes.some((prefix) => message.startsWith(prefix)));

  const previewNavLinks = ['Home', 'Shop', 'Collections', 'About'];
  const dot = (color) => <span style={{ width: 10, height: 10, borderRadius: '50%', background: color, display: 'inline-block' }} />;

  // Shared mock product page used by both the Customize step's live preview and
  // the Review step's storefront preview, so a Pack always looks the same way
  // in both places instead of the Review step showing a bare, context-less widget.
  const storefrontPreviewCard = (tiersForPreview) => (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="start" wrap>
          <BlockStack gap="050">
            <InlineStack gap="200" blockAlign="center">
              <Text as="h3" variant="headingSm">Storefront preview</Text>
              <span aria-live="polite" style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.02em', textTransform: 'uppercase', color: '#111111', background: '#f3f3f3', padding: '2px 8px', borderRadius: 999, opacity: justChanged ? 1 : 0, transition: 'opacity .25s ease' }}>
                Updated
              </span>
            </InlineStack>
            <Text as="span" variant="bodySm" tone="subdued">See how your Pack looks on the product page</Text>
          </BlockStack>
          <InlineStack gap="200" blockAlign="center">
            <Button variant="plain" onClick={() => update({ customization: applyDesign(form.customization, form.customization.design.preset) })}>Reset styling</Button>
            <ButtonGroup variant="segmented">
              <Button icon={DesktopIcon} pressed={previewViewport === 'desktop'} onClick={() => setPreviewViewport('desktop')}>Desktop</Button>
              <Button icon={MobileIcon} pressed={previewViewport === 'mobile'} onClick={() => setPreviewViewport('mobile')}>Mobile</Button>
            </ButtonGroup>
          </InlineStack>
        </InlineStack>
        <div style={{ background: '#f1f2f4', borderRadius: 12, padding: 14, display: 'flex', justifyContent: 'center', overflow: 'hidden' }}>
          <div style={{
            // Rendered at 80% (zoom) so the whole mock page fits the column at a
            // glance; the width is scaled up to match so it still fills the space.
            zoom: PREVIEW_ZOOM, width: `${100 / PREVIEW_ZOOM}%`, maxWidth: previewViewport === 'mobile' ? 375 : 900, background: '#fff', borderRadius: 10, overflow: 'hidden', border: '1px solid #e3e5e8',
            boxShadow: justChanged ? '0 0 0 3px rgba(17,17,17,.45), 0 8px 30px rgba(15,23,42,.12)' : '0 8px 30px rgba(15,23,42,.12)',
            transition: 'box-shadow .25s ease',
          }}>
            {previewViewport === 'desktop' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: '#f6f6f7', borderBottom: '1px solid #e3e5e8' }}>
                {dot('#ff5f57')}{dot('#febc2e')}{dot('#28c840')}
                <div style={{ flex: 1, marginLeft: 10, padding: '5px 12px', background: '#fff', border: '1px solid #e3e5e8', borderRadius: 6, fontSize: 11, color: '#8a8f97' }}>yourstore.com</div>
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, padding: previewViewport === 'mobile' ? '12px 16px' : '16px 28px', borderBottom: '1px solid #f0f0f0' }}>
              <Text as="span" fontWeight="bold">Your Store</Text>
              {previewViewport === 'desktop' && <InlineStack gap="400">{previewNavLinks.map((link) => <Text as="span" key={link} variant="bodySm" tone="subdued">{link}</Text>)}</InlineStack>}
              <InlineStack gap="300" blockAlign="center">
                <span style={{ width: 18, height: 18, display: 'inline-flex' }}><Icon source={SearchIcon} tone="subdued" /></span>
                <span style={{ width: 18, height: 18, display: 'inline-flex' }}><Icon source={PersonIcon} tone="subdued" /></span>
                <span style={{ width: 18, height: 18, display: 'inline-flex' }}><Icon source={CartIcon} tone="subdued" /></span>
              </InlineStack>
            </div>
            <div style={{ padding: previewViewport === 'mobile' ? 16 : 22, display: previewViewport === 'mobile' ? 'block' : 'grid', gridTemplateColumns: previewViewport === 'mobile' ? undefined : 'minmax(150px, 200px) 1fr', gap: 22 }}>
              <div style={{ maxWidth: previewViewport === 'mobile' ? 180 : 200, margin: previewViewport === 'mobile' ? '0 auto' : undefined }}>
                <div style={{ width: '100%', aspectRatio: '1 / 1', borderRadius: 8, background: '#f1f2f4', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {form.productImage ? <img src={form.productImage} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Text as="span" tone="subdued" variant="bodySm">Product image</Text>}
                </div>
                {previewViewport === 'desktop' && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    {[0, 1, 2, 3].map((i) => <div key={i} style={{ width: 40, height: 40, borderRadius: 6, background: '#f1f2f4', border: '1px solid #e3e5e8' }} />)}
                  </div>
                )}
              </div>
              <div style={{ marginTop: previewViewport === 'mobile' ? 16 : 0 }}>
                <Text as="h2" variant="headingMd">{form.productTitle || 'Product title'}</Text>
                <div style={{ margin: '6px 0 12px' }}>
                  <Text as="span" variant="headingSm">{basePrice === null ? '$0.00' : fmt(basePrice)}</Text>
                </div>
                <Text as="p" tone="subdued" variant="bodySm">A short product description goes here, giving shoppers context about this item before they see the Pack offer below.</Text>
                <div style={{ margin: '16px 0' }}>
                  <PackPreview template={form.template} packType={form.packType} variants={applicableVariants} productOptions={productData.product?.options} extraProducts={extraEnabled ? extraEntries.filter((item) => item.status === 'ready' && item.applicable.length).map((item) => ({ productId: item.productId, title: item.title, image: item.image, variants: item.applicable })) : undefined} customization={form.customization} tiers={tiersForPreview} productImage={form.productImage} productTitle={form.productTitle} currency={currency} />
                </div>
              </div>
            </div>
            <div style={{ borderTop: '1px solid #f0f0f0', padding: previewViewport === 'mobile' ? '14px 16px' : '16px 28px' }}>
              <Text as="span" fontWeight="medium">Product details</Text>
            </div>
          </div>
        </div>
        <Text as="p" variant="bodySm" tone="subdued">This mock product page shows how the Pack sits alongside your theme. Switch to Mobile to catch cramped layouts before you save. Final prices always come from Shopify at checkout.</Text>
      </BlockStack>
    </Card>
  );

  const customizeTabPanels = {
    content: (
      <BlockStack gap="400">
        <FieldGroup title="Header">
          {contentField('heading', 'Heading', 80, 'Shown above the Pack offers.')}
          {contentField('subheading', 'Subheading', 160)}
        </FieldGroup>
        <FieldGroup title="Call to action">
          {contentField('promoText', 'Promotional text', 160, 'Shown just above the buttons. Button labels are under Buttons.')}
        </FieldGroup>
      </BlockStack>
    ),
    buttons: (
      <BlockStack gap="400">
        <FieldGroup title="Which buttons should the Pack show?">
          <Segmented label="Buttons" options={[['theme', "My theme's buttons"], ['brix', 'BRIX buttons'], ['under', 'Below the Pack']]} value={buttonChoice} onChange={setButtonChoice} />
          <Text as="p" variant="bodySm" tone="subdued">
            {buttonChoice === 'theme' && "Add to cart and Buy it now are taken from your theme, so they look exactly like the rest of your product page, and they add the selected Pack. If your theme has no such button, BRIX's own is used. The preview shows your text and colors; the theme's own look appears on your store."}
            {buttonChoice === 'brix' && "BRIX's own Add to Cart and Buy Now, styled below."}
            {buttonChoice === 'under' && "The Pack shows only the Pack choices. Your theme's own Add to cart and Buy it now buttons stay under it and buy the selected Pack. Your theme's quantity box is hidden."}
          </Text>
          {form.customization.content.showThemeButtons === true && buttonChoice !== 'under' && (
            <Toggle label="Keep my theme's own buttons visible (older setting)" helpText="Shows the theme's own buttons next to the Pack, adding a single item. Turn off to use the choice above." checked onChange={() => updateCustom('content', 'showThemeButtons', false)} />
          )}
        </FieldGroup>
        {buttonChoice === 'theme' && (
          <FieldGroup title="Customize theme buttons (optional)">
            <Text as="p" variant="bodySm" tone="subdued">Leave empty to keep exactly what your theme uses. Fill in only what you want to change.</Text>
            <Text as="h3" variant="headingSm">Add to cart</Text>
            <TextField label="Button text" value={form.customization.content.themeAddLabel || ''} maxLength={40} placeholder="Your theme's text" helpText="Amount tags you can use: {price} (Pack total), {was} (before discount), {saving}, {each} (per item), {quantity}, {pack} (offer name). Example: Buy now · {price}." onChange={(value) => updateCustom('content', 'themeAddLabel', value)} autoComplete="off" />
            <div className="pz-colors">{colorField('themeAddBg', 'Background', 'content')}{colorField('themeAddText', 'Text', 'content')}{colorField('themeAddBorder', 'Border', 'content')}</div>
            <Text as="h3" variant="headingSm">Buy now</Text>
            <TextField label="Button text" value={form.customization.content.themeBuyLabel || ''} maxLength={40} placeholder="Your theme's text" helpText="Amount tags you can use: {price} (Pack total), {was} (before discount), {saving}, {each} (per item), {quantity}, {pack} (offer name). Example: Buy now · {price}." onChange={(value) => updateCustom('content', 'themeBuyLabel', value)} autoComplete="off" />
            <div className="pz-colors">{colorField('themeBuyBg', 'Background', 'content')}{colorField('themeBuyText', 'Text', 'content')}{colorField('themeBuyBorder', 'Border', 'content')}</div>
          </FieldGroup>
        )}
        {buttonChoice === 'brix' && (
          <>
            <FieldGroup title="Add to Cart">
          {form.customization.content.showAddToCart !== false && (
            <>
              {contentField('cta', 'Button label', 40, 'Tags: {price}, {was}, {saving}, {each}, {quantity}, {pack}.')}
              <div className="pz-colors">{colorField('button', 'Background')}{colorField('buttonText', 'Text')}{colorField('addBorder', 'Border', 'buttons')}</div>
            </>
          )}
        </FieldGroup>
            <FieldGroup title="Buy Now">
          {form.customization.content.showBuyNow !== false && (
            <>
              {contentField('buyNow', 'Button label', 40, 'Tags: {price}, {was}, {saving}, {each}, {quantity}, {pack}.')}
              <div className="pz-colors">{colorField('buyNowBackground', 'Background', 'buttons')}{colorField('buyNowText', 'Text', 'buttons')}{colorField('buyNowBorder', 'Border', 'buttons')}</div>
              <Segmented label="Arrangement" options={[['side_by_side', 'Side by side'], ['stacked', 'Stacked']]} value={form.customization.buttons.layout} onChange={(value) => updateCustom('buttons', 'layout', value)} />
              <Segmented label="Order" options={[['add_first', 'Add to Cart first'], ['buy_first', 'Buy Now first']]} value={form.customization.buttons.order} onChange={(value) => updateCustom('buttons', 'order', value)} />
            </>
          )}
        </FieldGroup>
          </>
        )}
        {buttonChoice === 'brix' && (
          <FieldGroup title="Shape & text">
          {sizeField('buttons', 'radius', 'Corner radius')}
          {sizeField('buttons', 'borderWidth', 'Border width')}
          {sizeField('buttons', 'paddingY', 'Height (top & bottom padding)')}
          {sizeField('buttons', 'fontSize', 'Text size')}
          <Segmented label="Font weight" options={[[400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold']]} value={Number(form.customization.buttons.fontWeight)} onChange={(value) => updateCustom('buttons', 'fontWeight', value)} />
          <Toggle label="Uppercase text" checked={form.customization.buttons.uppercase} onChange={(value) => updateCustom('buttons', 'uppercase', value)} />
          {sizeField('spacing', 'buttonSpacing', 'Space above buttons')}
        </FieldGroup>
        )}
      </BlockStack>
    ),
    colors: (
      <BlockStack gap="400">
        <FieldGroup title="Widget & cards">
          <div className="pz-colors">{[['background', 'Widget background'], ['cardBackground', 'Card background'], ['selectedCard', 'Selected card'], ['border', 'Card border'], ['primary', 'Accent / selected border']].map(([key, label]) => colorField(key, label))}</div>
        </FieldGroup>
        <FieldGroup title="Text">
          <div className="pz-colors">{[['text', 'Text'], ['price', 'Price'], ['discount', 'Savings text']].map(([key, label]) => colorField(key, label))}</div>
        </FieldGroup>
        <FieldGroup title="Badge">
          <div className="pz-colors">{colorField('badge', 'Badge background')}</div>
          <Text as="p" variant="bodySm" tone="subdued">Button colors are under Buttons.</Text>
        </FieldGroup>
      </BlockStack>
    ),
    typography: (
      <BlockStack gap="400">
        <FieldGroup title="Sizes">
          {sizeField('typography', 'headingSize', 'Heading')}
          {sizeField('typography', 'packTitleSize', 'Pack title')}
          {sizeField('typography', 'priceSize', 'Price')}
          {sizeField('typography', 'descriptionSize', 'Detail text')}
        </FieldGroup>
        <FieldGroup title="Style">
          <Segmented label="Font weight" options={[[400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold']]} value={Number(form.customization.typography.fontWeight)} onChange={(value) => updateCustom('typography', 'fontWeight', value)} />
          <Segmented label="Heading alignment" options={['left', 'center', 'right'].map((value) => [value, capitalize(value)])} value={form.customization.typography.alignment} onChange={(value) => updateCustom('typography', 'alignment', value)} />
        </FieldGroup>
      </BlockStack>
    ),
    layout: (
      <BlockStack gap="400">
        <FieldGroup title="Item pickers">
          <Toggle label="Hide the variant pickers" helpText="Show only the offer cards (Single, Pack of 2, …). Every item in the Pack is the variant selected on the product page, so keep your theme's variant picker visible. On a Mix & Match pack this means every item is that same variant, since shoppers can no longer pick a different one for each item. Save the pack for the change to reach your store." checked={form.customization.content.hideVariants === true} onChange={(value) => updateCustom('content', 'hideVariants', value)} />
        </FieldGroup>
        <FieldGroup title="Border">
          {sizeField('borders', 'radius', 'Corner radius')}
          {sizeField('borders', 'width', 'Border width')}
          <Segmented label="Border style" options={['solid', 'dashed', 'dotted'].map((value) => [value, capitalize(value)])} value={form.customization.borders.style} onChange={(value) => updateCustom('borders', 'style', value)} />
          <Toggle label="Drop shadow" helpText="Adds a soft shadow under each offer card." checked={form.customization.borders.shadow} onChange={(value) => updateCustom('borders', 'shadow', value)} />
        </FieldGroup>
        <FieldGroup title="Spacing">
          {sizeField('spacing', 'cardPadding', 'Card padding')}
          {sizeField('spacing', 'cardGap', 'Gap between cards')}
          {sizeField('spacing', 'sectionSpacing', 'Space around widget')}
        </FieldGroup>
      </BlockStack>
    ),
    savings: (
      <BlockStack gap="400">
        <Toggle label="Show savings" helpText="Call out how much shoppers save on each offer." checked={form.customization.savings.visible} onChange={(value) => updateCustom('savings', 'visible', value)} />
        <FieldGroup title="Wording">
          <Segmented label="Shown as" disabled={!form.customization.savings.visible} options={[['save_amount', 'Amount'], ['save_percent', 'Percentage']]} value={form.customization.savings.mode} onChange={(value) => updateCustom('savings', 'mode', value)} />
          <TextField label="Word to use" disabled={!form.customization.savings.visible} value={form.customization.savings.label} maxLength={24} placeholder="Save" helpText={`e.g. “${form.customization.savings.label || 'Save'} ${form.customization.savings.mode === 'save_percent' ? '10%' : fmt(24)}”`} onChange={(value) => updateCustom('savings', 'label', value)} autoComplete="off" />
        </FieldGroup>
        <FieldGroup title="Look">
          <Segmented label="Shown as" disabled={!form.customization.savings.visible} options={[['text', 'Plain text'], ['chip', 'Filled chip']]} value={form.customization.savings.style} onChange={(value) => updateCustom('savings', 'style', value)} />
          {form.customization.savings.visible && form.customization.savings.style === 'chip' && (
            <div className="pz-colors">{colorField('chipBackground', 'Chip background', 'savings')}{colorField('chipText', 'Chip text', 'savings')}</div>
          )}
          {form.customization.savings.visible && form.customization.savings.style !== 'chip' && (
            <Text as="p" variant="bodySm" tone="subdued">The text color is “Savings text” under Colors.</Text>
          )}
        </FieldGroup>
      </BlockStack>
    ),
    badge: (
      <BlockStack gap="400">
        <Text as="p" variant="bodySm" tone="subdued">The text of each badge (for example “Most Popular”) is set per pack on the Configure step. Everything here is how those badges look.</Text>
        <FieldGroup title="Shape">
          <div className="pz-badge-styles" role="group" aria-label="Badge style">
            {BADGE_STYLES.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={form.customization.badge.style === id} className="pz-badge-style" onClick={() => updateCustom('badge', 'style', id)}>
                <span className="pz-badge-sample" data-badge-style={id} style={{ background: form.customization.colors.badge, color: form.customization.badge.textColor || form.customization.colors.text }}>{id === 'outline' ? <span style={{ border: '1.5px solid currentColor', borderRadius: 999, padding: '1px 8px' }}>Popular</span> : 'Popular'}</span>
                <span className="pz-badge-style-label">{label}</span>
              </button>
            ))}
          </div>
          <Segmented label="Where it sits" options={[['auto', 'Auto'], ['top_left', 'Left'], ['top_right', 'Right'], ['inline', 'Inline']]} value={form.customization.badge.position} onChange={(value) => updateCustom('badge', 'position', value)} />
        </FieldGroup>
        <FieldGroup title="Colors">
          <div className="pz-colors">{colorField('badge', 'Background')}{colorField('textColor', 'Text', 'badge')}</div>
          <Text as="p" variant="bodySm" tone="subdued">Leave the text color empty to use the widget’s text color. Outline badges draw their border in the text color.</Text>
        </FieldGroup>
        <FieldGroup title="Text">
          {sizeField('badge', 'size', 'Text size (0 = automatic)')}
          <Segmented label="Font weight" options={[[400, 'Regular'], [500, 'Medium'], [600, 'Semi'], [700, 'Bold'], [800, 'Black']]} value={Number(form.customization.badge.fontWeight)} onChange={(value) => updateCustom('badge', 'fontWeight', value)} />
          <Toggle label="Uppercase text" checked={form.customization.badge.uppercase} onChange={(value) => updateCustom('badge', 'uppercase', value)} />
        </FieldGroup>
      </BlockStack>
    ),
    band: (
      <BlockStack gap="400">
        <Toggle label="Show the offer band" helpText="A strip with moving text wrapped round a pack, to call out an offer." checked={form.customization.band.enabled} onChange={(value) => updateCustom('band', 'enabled', value)} />
        {['rail', 'ladder'].includes(form.customization.design.preset) && (
          <Banner tone="info"><p>The offer band shows on templates with pack cards or rows. Quantity Rail and Savings Ladder don’t draw it.</p></Banner>
        )}
        <FieldGroup title="Which packs">
          <Segmented label="Wrap" disabled={!form.customization.band.enabled} options={[['badge', 'Packs with a badge'], ['selected', 'The chosen pack'], ['all', 'Every pack']]} value={form.customization.band.target} onChange={(value) => updateCustom('band', 'target', value)} />
          {form.customization.band.target === 'badge' && !form.tiers.some((tier) => String(tier.badge || '').trim()) && (
            <Text as="p" variant="bodySm" tone="caution">None of your packs has a badge yet. Add one (for example “Most Popular”) on the Configure step, or pick another option.</Text>
          )}
        </FieldGroup>
        <FieldGroup title="Text">
          <TextField label="Moving text" disabled={!form.customization.band.enabled} value={form.customization.band.text} maxLength={40} placeholder="Limited time offer" onChange={(value) => updateCustom('band', 'text', value)} autoComplete="off" error={customCheck.errors.find((message) => message.startsWith('band.text '))} helpText="Shown in capitals and repeated round the pack." />
          {sizeField('band', 'textSize', 'Text size')}
        </FieldGroup>
        <FieldGroup title="Look">
          <div className="pz-colors">{colorField('background', 'Strip color', 'band')}{colorField('textColor', 'Text color', 'band')}</div>
          {sizeField('band', 'thickness', 'Strip width')}
          <RangeSlider label="Speed" min={0} max={80} step={5} value={Number(form.customization.band.speed)} onChange={(value) => updateCustom('band', 'speed', Number(value))} suffix={<span className="pz-slider-value">{Number(form.customization.band.speed) === 0 ? 'Still' : `${form.customization.band.speed}`}</span>} helpText="0 keeps the text still. Shoppers who turn off motion on their device always see it still." />
        </FieldGroup>
      </BlockStack>
    ),
    price: (
      <BlockStack gap="400">
        <FieldGroup title="Your words around the amount">
          <TextField label="Before the amount" value={form.customization.price.prefix} maxLength={12} placeholder="e.g. Rs. or From" onChange={(value) => updateCustom('price', 'prefix', value)} autoComplete="off" error={customCheck.errors.find((message) => message.startsWith('price.prefix '))} />
          <TextField label="After the amount" value={form.customization.price.suffix} maxLength={24} placeholder="e.g. / pack or only" onChange={(value) => updateCustom('price', 'suffix', value)} autoComplete="off" error={customCheck.errors.find((message) => message.startsWith('price.suffix '))} />
          <Segmented label="Currency sign" options={[['show', 'Show'], ['hide', 'Hide']]} value={form.customization.price.symbol} onChange={(value) => updateCustom('price', 'symbol', value)} />
          <Text as="p" variant="bodySm" tone="subdued">{`Preview: ${form.customization.price.prefix ? `${form.customization.price.prefix} ` : ''}${form.customization.price.symbol === 'hide' ? '1,599' : fmt(1599)}${form.customization.price.suffix ? ` ${form.customization.price.suffix}` : ''}`}</Text>
        </FieldGroup>
        <FieldGroup title="Style">
          <Segmented label="Amount weight" options={[[0, 'Auto'], [400, 'Regular'], [600, 'Semi'], [700, 'Bold'], [800, 'Black']]} value={Number(form.customization.price.weight)} onChange={(value) => updateCustom('price', 'weight', value)} />
          <Text as="p" variant="bodySm" tone="subdued">Amount color and size are under Colors and Typography.</Text>
        </FieldGroup>
        <FieldGroup title="Struck-through price">
          <Toggle label="Show the price before the discount" helpText="The crossed-out amount next to each offer’s price." checked={form.customization.price.showWas !== false} onChange={(value) => updateCustom('price', 'showWas', value)} />
          {form.customization.price.showWas !== false && (
            <>
              <div className="pz-colors">{colorField('wasColor', 'Color', 'price')}</div>
              <Text as="p" variant="bodySm" tone="subdued">Leave empty for the faded look.</Text>
            </>
          )}
        </FieldGroup>
      </BlockStack>
    ),
    image: (
      <BlockStack gap="400">
        <Toggle label="Show product photos" helpText="Horizontal Select: a small variant photo next to each item. Image Variant Select: the product photo on each pack row (each item's photo and the variant photos in its dropdowns always show). Quick Add Picker is photo-based and always shows them." checked={form.customization.images.enabled} onChange={(value) => updateCustom('images', 'enabled', value)} />
        <FieldGroup title="Placement">
          <Segmented label="Image size" options={['small', 'medium', 'large'].map((value) => [value, capitalize(value)])} value={form.customization.images.size} onChange={(value) => updateCustom('images', 'size', value)} />
        </FieldGroup>
        {!form.productImage && <Banner tone="info"><p>This product has no image yet. Pick a product with an image in step 1 to use this.</p></Banner>}
      </BlockStack>
    ),
    placement: (
      <BlockStack gap="400">
        <Segmented label="Show the Pack" options={[['below_price', 'Below the price'], ['custom', 'Custom']]} value={form.customization.placement.position} onChange={(value) => updateCustom('placement', 'position', value)} />
        {form.customization.placement.position === 'custom' ? (
          <Banner tone="info" title="Choose the spot in your theme editor">
            <p>In Online Store → Themes → Customize, open a product page, click Add block and choose “BRIX Packs position”, then drag it where you want the Pack. Until that block is added, the Pack shows below the price.</p>
          </Banner>
        ) : (
          <Text as="p" variant="bodySm" tone="subdued">The Pack appears right under the product price. While it’s shown, your theme’s Add to cart and quantity selector are hidden (and Buy it now, while the Pack’s own Buy Now is on) — the Pack has its own buttons.</Text>
        )}
      </BlockStack>
    ),
  };

  const activeTabIndex = Math.max(0, CUSTOMIZE_TABS.findIndex((tab) => tab.id === customizeTab));
  const activeTab = CUSTOMIZE_TABS[activeTabIndex];
  const prevTab = CUSTOMIZE_TABS[activeTabIndex - 1];
  const nextTab = CUSTOMIZE_TABS[activeTabIndex + 1];
  const customizationStep = (
    <Layout>
      <Layout.Section variant="oneThird">
        <div className="pb-scroll-pane">
          <BlockStack gap="300">
            {customCheck.errors.length > 0 && <Banner tone="critical" title="Some customization values are invalid"><ul>{customCheck.errors.slice(0, 5).map((message) => <li key={message}>{message}</li>)}</ul></Banner>}
            <Card>
              <BlockStack gap="400">
                <div role="tablist" aria-label="Customize section" className="pz-nav">
                  {CUSTOMIZE_TABS.map((tab) => {
                    const selected = customizeTab === tab.id;
                    return (
                      <button key={tab.id} type="button" role="tab" aria-selected={selected} className={`pz-nav-item${selected ? ' pz-nav-item--on' : ''}`} onClick={() => setCustomizeTab(tab.id)}>
                        <span className="pz-nav-icon"><Icon source={tab.icon} tone="inherit" /></span>
                        <span>{tab.label}</span>
                        {tabHasError(tab) && <span className="pz-nav-error" title="Needs attention" aria-label="Needs attention" />}
                      </button>
                    );
                  })}
                </div>
                <div className="pz-panel-head">
                  <Text as="h3" variant="headingMd">{activeTab.label}</Text>
                  <Text as="p" variant="bodySm" tone="subdued">{activeTab.description}</Text>
                </div>
                {customizeTabPanels[activeTab.id]}
                <Divider />
                <InlineStack align="space-between" blockAlign="center">
                  {prevTab ? <Button variant="tertiary" onClick={() => setCustomizeTab(prevTab.id)}>{`← ${prevTab.label}`}</Button> : <span />}
                  <Text as="span" variant="bodySm" tone="subdued">{activeTabIndex + 1} / {CUSTOMIZE_TABS.length}</Text>
                  {nextTab ? <Button variant="tertiary" onClick={() => setCustomizeTab(nextTab.id)}>{`${nextTab.label} →`}</Button> : <span />}
                </InlineStack>
              </BlockStack>
            </Card>
          </BlockStack>
        </div>
      </Layout.Section>
      <Layout.Section>
        <div className="pb-scroll-pane">
          {storefrontPreviewCard(previewTiers)}
        </div>
      </Layout.Section>
    </Layout>
  );

  const canPublish = planState === 'enabled';
  const wasActive = isEdit && pack?.status === 'active';
  const reviewData = review.data;
  const reviewStep = (
    <Layout>
      <Layout.Section>
        <BlockStack gap="400">
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Review</Text>
              <InlineStack gap="300" blockAlign="center" wrap={false}>
                {form.productImage && <Thumbnail source={form.productImage} alt="" size="small" />}
                <BlockStack gap="050">
                  <Text as="span" fontWeight="semibold">{form.productTitle}</Text>
                  <Text as="span" tone="subdued">{form.variantScope === 'all' ? `All variants (${variants.length})` : `${form.allowedVariantIds.length} of ${variants.length} variants`} · {currentType.name} · {PACK_DESIGNS.find((item) => item.id === form.customization.design.preset)?.name}</Text>
                </BlockStack>
              </InlineStack>
              <Divider />
              {review.status === 'loading' && <InlineStack gap="200" blockAlign="center"><Spinner size="small" /><Text as="span" tone="subdued">Calculating prices with Shopify…</Text></InlineStack>}
              {review.status === 'error' && <Banner tone="critical" title="Could not calculate prices" action={{ content: 'Retry', onAction: () => setReviewKey((key) => key + 1) }}><p>{review.error}</p></Banner>}
              {review.status === 'ready' && !reviewData.valid && <Banner tone="critical" title="Tiers need attention"><p>{reviewData.errors[0]?.message} Go back to the Tiers step to fix it.</p></Banner>}
              {review.status === 'ready' && reviewData.valid && (
                <BlockStack gap="200">
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                      <thead><tr style={{ textAlign: 'left', color: '#6d7175' }}>{(isCombo ? ['Pack', 'Contents', 'Subtotal', 'Discount', 'Pack price', 'Savings'] : ['Tier', 'Qty', 'Subtotal', 'Discount', 'Pack price', 'Savings', 'Per item']).map((heading) => <th key={heading} style={{ padding: '6px 8px', fontWeight: 500 }}>{heading}</th>)}</tr></thead>
                      <tbody>
                        {reviewData.tiers.map((tier, rowIndex) => (
                          <tr key={rowIndex} style={{ borderTop: '1px solid #e1e3e5' }}>
                            <td style={{ padding: '8px' }}>{tier.name || `Buy ${tier.quantity}`}{tier.badge ? <> <Badge tone="info">{tier.badge}</Badge></> : null}</td>
                            <td style={{ padding: '8px' }}>{isCombo ? comboContents(tier) : tier.quantity}</td>
                            <td style={{ padding: '8px' }}>{tier.formatted.subtotal}</td>
                            <td style={{ padding: '8px' }}>{tier.discountType === 'none' ? '—' : tier.discountType === 'percentage' ? `${tier.discountValue}%` : tier.formatted.discountAmount}</td>
                            <td style={{ padding: '8px', fontWeight: 600 }}>{tier.formatted.price}</td>
                            <td style={{ padding: '8px' }}>{tier.savings > 0 ? tier.formatted.savings : '—'}</td>
                            {!isCombo && <td style={{ padding: '8px' }}>{tier.formatted.effectiveUnitPrice}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Text as="p" variant="bodySm" tone="subdued">{isCombo ? <>Calculated by BRIX from the live Shopify prices: {fmt(reviewData.variant.price)} for this product plus each pack&apos;s products ({currency.code}).</> : <>Calculated by BRIX from the live Shopify price of {fmt(reviewData.variant.price)} per unit ({currency.code}).</>}</Text>
                  {!reviewData.variant.availableForSale && <Banner tone="warning"><p>None of this Pack’s variants are in stock in Shopify. You can save a draft, but the Pack can’t be activated until one is available.</p></Banner>}
                  {reviewData.variant.availableForSale && soldOutCount > 0 && <Banner tone="info"><p>{soldOutCount} of {applicableVariants.length} variants are out of stock. The Pack still works: shoppers only see the in-stock variants, and the others come back automatically when they’re restocked.</p></Banner>}
                </BlockStack>
              )}
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center"><Text as="h3" variant="headingSm">Status</Text><Badge tone={wasActive ? 'success' : 'info'}>{wasActive ? 'Active' : isEdit ? (pack.status === 'inactive' ? 'Inactive' : 'Draft') : 'New (unsaved)'}</Badge></InlineStack>
              {!canPublish && <Banner tone="info" title="Publishing requires an eligible plan"><p>Your plan lets you build and preview Packs, but activating them on your storefront needs Starter or Pro. Save as a draft to keep your work.</p></Banner>}
              {canPublish && <Text as="p" tone="subdued" variant="bodySm">Activating installs the BRIX Packs checkout discount on your store so the savings apply at checkout. Shoppers only see the widget once that discount is verified active.</Text>}
              <InlineStack gap="300" wrap>
                {wasActive && canPublish ? (
                  <Button variant="primary" loading={saving === 'keep'} disabled={Boolean(saving) || review.status !== 'ready' || !reviewData?.valid} onClick={() => save('keep')}>Save changes</Button>
                ) : (
                  <>
                    <Button loading={saving === 'draft'} disabled={Boolean(saving) || !tierCheck.valid || customCheck.errors.length > 0} onClick={() => save(pack?.status === 'inactive' ? 'keep' : 'draft')}>{isEdit ? 'Save changes' : 'Save as draft'}</Button>
                    <Button variant="primary" loading={saving === 'active'} disabled={Boolean(saving) || !canPublish || review.status !== 'ready' || !reviewData?.valid || !reviewData?.variant?.availableForSale} onClick={() => save('active')}>Save &amp; activate</Button>
                  </>
                )}
              </InlineStack>
            </BlockStack>
          </Card>
        </BlockStack>
      </Layout.Section>
    </Layout>
  );

  const reviewPreviewStep = (
    <Layout>
      <Layout.Section>
        {storefrontPreviewCard(reviewData?.valid && !isCombo ? reviewData.tiers : previewTiers)}
      </Layout.Section>
    </Layout>
  );

  const stepContent = [productStep, typeStep, configureStep, designStep, customizationStep, <BlockStack key="review" gap="400">{reviewStep}{reviewPreviewStep}</BlockStack>][step];

  return (
    <Page title={isEdit ? `Edit Pack${pack?.productTitle ? ` · ${pack.productTitle}` : ''}` : 'Create Pack'} backAction={{ content: isEdit ? 'Pack details' : 'Packs', onAction: leave }} secondaryActions={draft.dirty ? [{ content: 'Discard changes', onAction: () => { if (window.confirm('Discard all unsaved changes?')) { setForm(initialForm); draft.markSaved(initialForm); setNotice(''); } } }] : []}>
      <BlockStack gap="400">
        {draft.pendingDraft && (
          <Banner tone="info" title="Unsaved draft found" action={{ content: 'Restore draft', onAction: restoreDraft }} secondaryAction={{ content: 'Discard draft', onAction: draft.discardDraft }}>
            <p>{isEdit ? 'You have unsaved changes to this Pack' : 'You started a Pack'} in this browser on {new Date(draft.pendingDraft.savedAt).toLocaleString()}. It has not been applied.</p>
          </Banner>
        )}
        {notice && <Banner tone="success" onDismiss={() => setNotice('')}><p>{notice}</p></Banner>}
        {error && (
          <Banner tone="critical" title={error.code === 'duplicate' ? 'This product variant already has a Pack' : 'Something needs your attention'} onDismiss={() => setError(null)}
            action={error.code === 'duplicate' && error.details?.existingId ? { content: 'Open existing Pack', onAction: () => navigate(`/app/packs/${error.details.existingId}/edit`) } : undefined}>
            <p>{error.message}</p>
          </Banner>
        )}
        {builderStyles}
        <div className="pb-navbar">
          <style>{`
.pb-navbar{position:sticky;top:10px;z-index:30;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 16px;background:linear-gradient(135deg,#ffffff 0%,#f7fbff 100%);backdrop-filter:blur(10px);border:1px solid #dfe3e8;border-radius:14px;box-shadow:0 10px 28px rgba(15,23,42,.08)}
.pb-navbar-right{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.pb-navbar-progress{display:flex;align-items:center;gap:6px}
.pb-navbar-dot{width:7px;height:7px;border-radius:50%;background:#d2d5d8;transition:background .15s ease,transform .15s ease}
.pb-navbar-dot--done{background:#6b6b6b}
.pb-navbar-dot--current{background:#111111;transform:scale(1.3)}
.pb-scroll-pane{position:sticky;top:76px;max-height:calc(100vh - 100px);overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:#c9cccf transparent}
.pb-scroll-pane::-webkit-scrollbar{width:8px}
.pb-scroll-pane::-webkit-scrollbar-thumb{background:#d2d5d8;border-radius:999px}
.pb-scroll-pane::-webkit-scrollbar-thumb:hover{background:#aeb2b8}
.pb-scroll-pane::-webkit-scrollbar-track{background:transparent}
@media (max-width: 900px){.pb-scroll-pane{position:static;max-height:none;overflow:visible}}
          `}</style>
          <InlineStack gap="300" blockAlign="center">
            <Button disabled={step === 0} onClick={() => goTo(step - 1)}>Back</Button>
            <span className="pb-navbar-progress" aria-hidden="true">
              {STEPS.map((label, index) => (
                <span key={label} className={`pb-navbar-dot ${index === step ? 'pb-navbar-dot--current' : index < step ? 'pb-navbar-dot--done' : ''}`} />
              ))}
            </span>
            <Text as="span" variant="bodySm" tone="subdued">{`Step ${step + 1} of ${STEPS.length} · ${STEPS[step]}`}</Text>
          </InlineStack>
          <div className="pb-navbar-right">
            {draft.lastAutosave && <Text as="span" variant="bodySm" tone="subdued">Draft autosaved locally</Text>}
            {step < STEPS.length - 1 && <Button variant="primary" onClick={() => goTo(step + 1)}>Continue</Button>}
          </div>
        </div>
        <Card padding="0"><Tabs tabs={STEPS.map((label, index) => ({ id: STEP_KEYS[index], content: `${index + 1}. ${label}`, accessibilityLabel: `Step ${index + 1}: ${label}` }))} selected={step} onSelect={goTo} fitted /></Card>
        {stepContent}
        {/* Room to scroll the last row clear of floating widgets (e.g. the
            "Help and Support" launcher) that sit over the bottom of the page. */}
        <div aria-hidden="true" style={{ height: 96 }} />
      </BlockStack>
    </Page>
  );
}
