// FBT (Frequently Bought Together) storage and AI rule helpers.
// Extracted from BRIX Convert's cart-config-writes.server.js, which is shared with the cart drawer.
// Only the FBT parts live here; the cart drawer / upsell / progress bar parts are not part of this app.
import { getDb } from './db.server';
import { canPublishFeature } from '../config/plans';
import { buildAiFbtRules } from '../utils/fbt-ai.shared';
import { mergeInstructionRules } from '../utils/pairing.shared';
import { withTimeout } from '../utils/with-timeout';

// Ceiling for a single Shopify Admin API call made from a save path.
const SHOPIFY_CALL_TIMEOUT_MS = 20_000;

function flag(v, d = 1) {
  if (v == null) return d;
  return (v === true || v === 1 || v === '1') ? 1 : 0;
}

// v: incoming value (may be undefined/null meaning "not supplied").
// exVal: value already in the DB row (may itself be null/undefined for a
// brand-new shop with no row yet, in which case def is used).
function pick(v, exVal, def) {
  if (v !== undefined && v !== null) return v;
  if (exVal !== undefined && exVal !== null) return exVal;
  return def;
}

function pickFlag(v, exVal, def) {
  if (v !== undefined && v !== null) return flag(v, def);
  if (exVal !== undefined && exVal !== null) return flag(exVal, def);
  return def;
}

// Adds only the columns that are genuinely missing, and issues no
// ALTER TABLE at all when they're all already there.
//
// This matters much more than it looks. `ALTER TABLE ... ADD COLUMN IF NOT
// EXISTS` still has to take an exclusive METADATA LOCK on the table even
// when it changes nothing — and MySQL's lock_wait_timeout defaults to
// 31536000 seconds (a year), so if any other connection is holding even a
// shared lock on that table (an in-flight query, an open transaction), the
// ALTER waits essentially forever. Worse, once an ALTER is queued waiting
// for that lock, every later query on the same table queues behind it, so
// one stuck ALTER freezes the table for every request.
//
// That was the cause of the FBT admin page hanging on Save "loading
// forever": its loader calls ensureFbtRulesSourceColumn on every load,
// including the revalidation React Router fires after each save, and the
// per-process `ensured` flag resets on every deploy — so the first save
// after a restart re-ran the ALTER. Right after an AI Coverage Run (a
// DELETE plus up to 300 sequential INSERTs against fbt_rules) there is
// almost always a concurrent connection holding a lock on that exact
// table, which is why it hung specifically then.
//
// Reading information_schema instead takes no lock on the table itself, so
// the normal path is now one cheap SELECT and zero ALTERs, forever.
const ensuredColumnGroups = new Set();
export async function ensureColumns(db, cacheKey, table, defs) {
  if (ensuredColumnGroups.has(cacheKey)) return;
  const [rows] = await db.execute(
    'SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table]
  );
  const existing = new Set(
    (rows || []).map((r) => String(r.COLUMN_NAME ?? r.column_name ?? '').toLowerCase())
  );
  const missing = defs.filter((d) => !existing.has(d.name.toLowerCase()));
  if (missing.length) {
    await db.execute(
      `ALTER TABLE \`${table}\` ${missing.map((d) => `ADD COLUMN ${d.ddl}`).join(', ')}`
    );
  }
  ensuredColumnGroups.add(cacheKey);
}


function parseFbtRule(r) {
  return {
    ...r,
    trigger_products: parseJsonSafe(r.trigger_products, []),
    trigger_collections: parseJsonSafe(r.trigger_collections, []),
    fbt_products: parseJsonSafe(r.fbt_products, []),
  };
}
function parseJsonSafe(v, fb) {
  if (!v) return fb;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return fb; }
}

// Read-only FBT lookup for the AI agent's get_current_config tool — mirrors
// app.fbt.jsx's own loader branching exactly (normalized fbt_widget_settings
// row present -> read rules from fbt_rules; no row yet -> fall back to the
// legacy fbt_widget.condition blob) so a shop that only ever used the old
// path is never falsely reported as having no FBT rules. discount_type/
// discount_value are intentionally omitted from each rule: they're stored on
// fbt_rules but nothing downstream (the storefront renderer or the admin UI)
// actually reads or applies them yet, so surfacing them would imply a
// working discount feature that doesn't exist.
export async function fetchFbtConfig(db, shop) {
  const [settingsRows] = await db.execute('SELECT * FROM fbt_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]);
  const settings = settingsRows[0] || null;

  if (settings) {
    const [ruleRows] = await db.execute(
      'SELECT * FROM fbt_rules WHERE shop_domain = ? ORDER BY sort_order ASC', [shop]
    );
    return {
      source: 'normalized',
      widget: {
        enabled: !!settings.is_enabled,
        selectedTemplate: settings.selected_template,
        mode: settings.mode,
        layout: settings.layout,
        interactionType: settings.interaction_type,
        showPrices: !!settings.show_prices,
        showAddAllButton: !!settings.show_add_all_button,
        bgColor: settings.bg_color,
        textColor: settings.text_color,
        priceColor: settings.price_color,
        buttonColor: settings.button_color,
        buttonTextColor: settings.button_text_color,
        buttonText: settings.button_text,
        borderColor: settings.border_color,
        borderRadius: settings.border_radius,
      },
      rules: ruleRows.map((r) => ({
        id: r.id,
        name: r.name || null,
        triggerScope: r.trigger_scope || 'all',
        triggerProducts: parseJsonSafe(r.trigger_products, []),
        triggerCollections: parseJsonSafe(r.trigger_collections, []),
        fbtProducts: parseJsonSafe(r.fbt_products, []),
        active: !!r.is_active,
      })),
    };
  }

  const [legacyRows] = await db.execute('SELECT * FROM fbt_widget WHERE shopDomain = ? LIMIT 1', [shop]);
  const legacy = legacyRows[0] || null;
  if (!legacy) return { source: 'none', widget: null, rules: [] };

  const activeTemplateKey = ['fbt1', 'fbt2', 'fbt3'].includes(legacy.selectedTemp) ? legacy.selectedTemp : 'fbt1';
  const slotKey = { fbt1: 'temp1', fbt2: 'temp2', fbt3: 'temp3' }[activeTemplateKey];
  const tpl = parseJsonSafe(legacy[slotKey], {});
  const legacyRules = parseJsonSafe(legacy.condition, []);

  return {
    source: 'legacy',
    widget: {
      // No is_enabled column on the legacy table — app.fbt.jsx's own loader
      // treats the mere existence of this row as "enabled", so this mirrors
      // that same established convention rather than inventing a new one.
      enabled: true,
      selectedTemplate: activeTemplateKey,
      mode: legacy.selectedMode || 'manual',
      layout: tpl.layout ?? null,
      interactionType: tpl.interactionType ?? null,
      showPrices: tpl.showPrices !== false,
      showAddAllButton: tpl.showAddAllButton !== false,
      bgColor: tpl.bgColor ?? null,
      textColor: tpl.textColor ?? null,
      priceColor: tpl.priceColor ?? null,
      buttonColor: tpl.buttonColor ?? null,
      buttonTextColor: tpl.buttonTextColor ?? null,
      borderColor: tpl.borderColor ?? null,
      borderRadius: tpl.borderRadius ?? null,
    },
    rules: legacyRules.map((r, i) => ({
      id: r.id ?? `legacy-${i}`,
      name: r.name || null,
      triggerScope: r.displayScope || 'all',
      triggerProducts: Array.isArray(r.triggerProducts) ? r.triggerProducts : [],
      triggerCollections: Array.isArray(r.triggerCollections) ? r.triggerCollections : [],
      fbtProducts: Array.isArray(r.fbtProducts) ? r.fbtProducts : [],
      active: true,
    })),
  };
}

// The storefront reads FBT config exclusively from the legacy fbt_widget
// table's temp1/temp2/temp3 blobs (via save_fbt_widget.php's GET) — never
// from fbt_widget_settings, which is this function's only write target.
// Without this sync, any FBT change made through the AI agent (this function
// is its sole write path) is saved but never reaches the storefront — the
// same bug class already fixed for checkout button/drawer status/progress
// bar (see ai-agent-tools.server.js's other sync* helpers). Only the temp
// slot matching the currently selected template is touched; the other two
// are passed through untouched so an AI edit to one template can't clobber
// another template's saved design.
const FBT_TEMPLATE_NAMES = { fbt1: 'Classic Grid', fbt2: 'Modern Cards', fbt3: 'Vertical List' };
function passthroughFbtJson(v) {
  if (v == null) return null;
  return typeof v === 'string' ? v : JSON.stringify(v);
}
async function syncFbtWidgetToLegacyRecord(shop, settings) {
  const db = getDb();
  const [rows] = await db.execute('SELECT * FROM fbt_widget WHERE shopDomain = ? LIMIT 1', [shop]);
  const existing = rows[0] || {};
  const selectedTemplate = settings.selected_template && FBT_TEMPLATE_NAMES[settings.selected_template]
    ? settings.selected_template
    : 'fbt1';
  const slotKey = { fbt1: 'temp1', fbt2: 'temp2', fbt3: 'temp3' }[selectedTemplate];

  const mergedSlot = {
    ...parseJsonSafe(existing[slotKey], {}),
    name: FBT_TEMPLATE_NAMES[selectedTemplate],
    layout: settings.layout,
    interactionType: settings.interaction_type,
    bgColor: settings.bg_color,
    textColor: settings.text_color,
    priceColor: settings.price_color,
    buttonColor: settings.button_color,
    buttonTextColor: settings.button_text_color,
    borderColor: settings.border_color,
    borderRadius: settings.border_radius,
    showPrices: !!settings.show_prices,
    showAddAllButton: !!settings.show_add_all_button,
  };

  await db.execute(`
    INSERT INTO fbt_widget (shopDomain, temp1, temp2, temp3, selectedTemp, selectedMode, \`condition\`, ai_enabled, ai_product_count, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP(3))
    ON DUPLICATE KEY UPDATE
      temp1=VALUES(temp1),temp2=VALUES(temp2),temp3=VALUES(temp3),
      selectedTemp=VALUES(selectedTemp),selectedMode=VALUES(selectedMode),
      \`condition\`=VALUES(\`condition\`),ai_enabled=VALUES(ai_enabled),
      ai_product_count=VALUES(ai_product_count),updated_at=CURRENT_TIMESTAMP(3)
  `, [
    shop,
    slotKey === 'temp1' ? JSON.stringify(mergedSlot) : passthroughFbtJson(existing.temp1),
    slotKey === 'temp2' ? JSON.stringify(mergedSlot) : passthroughFbtJson(existing.temp2),
    slotKey === 'temp3' ? JSON.stringify(mergedSlot) : passthroughFbtJson(existing.temp3),
    selectedTemplate,
    existing.selectedMode ?? settings.mode ?? 'manual',
    passthroughFbtJson(existing.condition),
    settings.mode === 'ai' ? 1 : (existing.ai_enabled ?? 0),
    settings.ai_product_count ?? existing.ai_product_count ?? 3,
  ]);
}

// `patch.rules` must be OMITTED (not an empty array) to preserve existing
// rules — already the case in the original route (guarded by
// Array.isArray(body.rules)), kept as-is here.
export async function saveFbtWidgetSettings(shop, planKey, patch) {
  const db = getDb();
  await ensureFbtInteractionColumn(db);
  const [exRows] = await db.execute(
    'SELECT * FROM fbt_widget_settings WHERE shop_domain = ? LIMIT 1', [shop]
  );
  const ex = exRows[0] || {};

  const fbtAllowed = canPublishFeature(planKey, 'fbt');
  const isEnabled = fbtAllowed
    ? pickFlag(patch.is_enabled ?? patch.enabled, ex.is_enabled, 0)
    : 0;

  await db.execute(`
    INSERT INTO fbt_widget_settings
      (shop_domain, is_enabled, selected_template, mode, ai_product_count,
       bg_color, text_color, price_color, button_color, button_text_color, button_text,
       border_color, border_radius, layout, interaction_type, show_prices, show_add_all_button)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE
      is_enabled           = VALUES(is_enabled),
      selected_template    = VALUES(selected_template),
      mode                 = VALUES(mode),
      ai_product_count     = VALUES(ai_product_count),
      bg_color             = VALUES(bg_color),
      text_color           = VALUES(text_color),
      price_color          = VALUES(price_color),
      button_color         = VALUES(button_color),
      button_text_color    = VALUES(button_text_color),
      button_text          = VALUES(button_text),
      border_color         = VALUES(border_color),
      border_radius        = VALUES(border_radius),
      layout               = VALUES(layout),
      interaction_type     = VALUES(interaction_type),
      show_prices          = VALUES(show_prices),
      show_add_all_button  = VALUES(show_add_all_button),
      updated_at           = CURRENT_TIMESTAMP(3)
  `, [
    shop,
    isEnabled,
    pick(patch.selected_template ?? patch.selectedTemplate ?? patch.activeTemplate, ex.selected_template, 'fbt1'),
    pick(patch.mode, ex.mode, 'manual'),
    pick(patch.ai_product_count ?? patch.aiProductCount, ex.ai_product_count, 3),
    pick(patch.bg_color ?? patch.bgColor, ex.bg_color, '#ffffff'),
    pick(patch.text_color ?? patch.textColor, ex.text_color, '#111827'),
    pick(patch.price_color ?? patch.priceColor, ex.price_color, '#059669'),
    pick(patch.button_color ?? patch.buttonColor, ex.button_color, '#111827'),
    pick(patch.button_text_color ?? patch.buttonTextColor, ex.button_text_color, '#ffffff'),
    pick(patch.button_text ?? patch.buttonText, ex.button_text, 'Add All to Cart'),
    pick(patch.border_color ?? patch.borderColor, ex.border_color, '#e5e7eb'),
    pick(patch.border_radius ?? patch.borderRadius, ex.border_radius, 8),
    pick(patch.layout, ex.layout, 'carousel'),
    cleanFbtInteraction(patch.interaction_type ?? patch.interactionType) || cleanFbtInteraction(ex.interaction_type) || 'classic',
    pickFlag(patch.show_prices, ex.show_prices, 1),
    pickFlag(patch.show_add_all_button, ex.show_add_all_button, 1),
  ]);

  if (Array.isArray(patch.rules)) {
    await db.execute('DELETE FROM fbt_rules WHERE shop_domain = ?', [shop]);
    for (let i = 0; i < patch.rules.length; i++) {
      const r = patch.rules[i];
      await db.execute(`
        INSERT INTO fbt_rules (shop_domain, name, trigger_scope, trigger_products, trigger_collections, fbt_products, discount_type, discount_value, is_active, sort_order)
        VALUES (?,?,?,?,?,?,?,?,1,?)
      `, [
        shop, r.name || `Rule ${i + 1}`, r.trigger_scope || r.displayScope || 'all',
        r.trigger_products?.length ? JSON.stringify(r.trigger_products) : null,
        r.trigger_collections?.length ? JSON.stringify(r.trigger_collections) : null,
        r.fbt_products?.length ? JSON.stringify(r.fbt_products) : (r.fbtProducts?.length ? JSON.stringify(r.fbtProducts) : null),
        r.discount_type || 'none', r.discount_value ?? 0, i,
      ]);
    }
  }

  const [settings] = await db.execute('SELECT * FROM fbt_widget_settings WHERE shop_domain = ?', [shop]);
  if (settings[0]) await syncFbtWidgetToLegacyRecord(shop, settings[0]);
  const [rules] = await db.execute('SELECT * FROM fbt_rules WHERE shop_domain = ? AND is_active = 1 ORDER BY sort_order ASC', [shop]);
  return { ...settings[0], rules: rules.map(parseFbtRule) };
}

// `fbt_widget.condition` is the ONLY thing the storefront widget
// (extensions/cart-drawer/snippets/fbt-widget-render.liquid) reads for rules
// — it never queries fbt_rules. fbt_rules is the normalized source of truth;
// condition is a generated cache of it. appendFbtRule/removeFbtRule below
// keep the two in sync for the specific rule they touch, WITHOUT rebuilding
// condition from the shop's full fbt_rules set — a full rebuild would also
// resurrect any pre-existing fbt_rules row that was never synced to
// condition before this fix shipped (a historical-backfill side effect that
// must not happen just because a merchant's next AI action runs this code).
// Each entry is keyed by the fbt_rules primary key (as a string) so a later
// removal can find and drop exactly the entry this same code created,
// without touching entries the manual editor's own save wrote (those use
// client-generated `rule-<timestamp>` ids, never a bare fbt_rules row id).
function buildFbtConditionEntry(ruleId, { name, triggerProducts, fbtProducts }) {
  return {
    id: String(ruleId),
    name,
    displayScope: triggerProducts.length ? 'per_product' : 'all',
    triggerProducts,
    triggerCollections: [],
    fbtProducts,
    aiGenerated: true,
  };
}
async function readFbtLegacyCondition(db, shop) {
  const [rows] = await db.execute('SELECT `condition` FROM fbt_widget WHERE shopDomain = ? LIMIT 1', [shop]);
  return parseJsonSafe(rows[0]?.condition, []);
}
async function writeFbtLegacyCondition(db, shop, conditionArray) {
  await db.execute(`
    INSERT INTO fbt_widget (shopDomain, \`condition\`, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP(3))
    ON DUPLICATE KEY UPDATE \`condition\` = VALUES(\`condition\`), updated_at = CURRENT_TIMESTAMP(3)
  `, [shop, JSON.stringify(conditionArray)]);
}

// Scoped single-rule read for the update_fbt_rule AI tool's RULE_NOT_FOUND
// check — filters by shop_domain so a ruleId can never be resolved against
// another shop's row.
export async function fetchFbtRuleById(shop, ruleId) {
  const db = getDb();
  const [rows] = await db.execute('SELECT * FROM fbt_rules WHERE id = ? AND shop_domain = ? LIMIT 1', [ruleId, shop]);
  return rows[0] ? parseFbtRule(rows[0]) : null;
}

// All of a shop's active rules, parsed — used by create_fbt_rule's
// server-side duplicate check to compare a new rule's normalized product ID
// sets against every rule that already exists before inserting it.
export async function listActiveFbtRules(shop) {
  const db = getDb();
  const [rows] = await db.execute('SELECT * FROM fbt_rules WHERE shop_domain = ? AND is_active = 1 ORDER BY sort_order ASC', [shop]);
  return rows.map(parseFbtRule);
}

// Appends a single FBT rule (used by the create_fbt_rule AI tool — mirrors
// upsell-rules.server.js's appendUpsellRule, but FBT rules live in their own
// table with multi-product trigger/offer + optional discount, not a JSON
// column on the widget-settings row). triggerProducts/offerProducts are full
// {id,title,handle,image,price} objects (not bare ids) — fbt_rules' real rows
// already store full objects (this is what the manual editor writes too, and
// what the storefront renderer needs to show a title/image/price), so the AI
// path now matches that shape instead of storing ids the renderer can't use.
export async function appendFbtRule(shop, { name, triggerProducts = [], triggerCollectionIds = [], offerProducts = [], discountType = 'none', discountValue = 0 }) {
  const db = getDb();

  const [existing] = await db.execute('SELECT is_enabled FROM fbt_widget_settings WHERE shop_domain = ?', [shop]);
  if (!existing.length) {
    await db.execute(`
      INSERT INTO fbt_widget_settings (shop_domain, is_enabled) VALUES (?, 1)
    `, [shop]);
  } else if (!existing[0].is_enabled) {
    await db.execute(`UPDATE fbt_widget_settings SET is_enabled = 1, updated_at = CURRENT_TIMESTAMP(3) WHERE shop_domain = ?`, [shop]);
  }

  const [countRows] = await db.execute('SELECT COUNT(*) AS c FROM fbt_rules WHERE shop_domain = ? AND is_active = 1', [shop]);
  const sortOrder = countRows[0]?.c ?? 0;
  const ruleName = name || 'Rule';

  // fbt_rules.trigger_scope is a real enforced MySQL enum
  // ('all'|'specific_products'|'specific_collections') — the previous
  // hardcoded 'specific' isn't a member, so MySQL was silently coercing it
  // to ''. A rule with named trigger products is 'specific_products'; one
  // with none (applies to every product, per the tool schema's own
  // description) is 'all'.
  const [ins] = await db.execute(`
    INSERT INTO fbt_rules (shop_domain, name, trigger_scope, trigger_products, trigger_collections, fbt_products, discount_type, discount_value, is_active, sort_order)
    VALUES (?,?,?,?,?,?,?,?,1,?)
  `, [
    shop, ruleName, triggerProducts.length ? 'specific_products' : 'all',
    triggerProducts.length ? JSON.stringify(triggerProducts) : null,
    triggerCollectionIds.length ? JSON.stringify(triggerCollectionIds) : null,
    offerProducts.length ? JSON.stringify(offerProducts) : null,
    discountType, discountValue, sortOrder,
  ]);

  const condition = await readFbtLegacyCondition(db, shop);
  condition.push(buildFbtConditionEntry(ins.insertId, { name: ruleName, triggerProducts, fbtProducts: offerProducts }));
  await writeFbtLegacyCondition(db, shop, condition);

  return { id: ins.insertId };
}

// Modifies an EXISTING rule's trigger/offer products in place (used by the
// update_fbt_rule AI tool) — the UPDATE only ever SETs trigger_scope/
// trigger_products/fbt_products/updated_at, so id/name/discount_type/
// discount_value/is_active/sort_order/trigger_collections are never touched,
// and the row is never deleted+reinserted (its id survives the edit). The
// caller (ai-agent-tools.server.js) has already fetched the existing row,
// resolved every supplied product name to exactly one real Shopify product,
// and confirmed the resulting offer list is non-empty — this function only
// ever receives an already-validated final state, so the write itself can
// never apply partially.
export async function updateFbtRuleRecord(shop, ruleId, { name, triggerProducts, offerProducts }) {
  const db = getDb();
  await db.execute(`
    UPDATE fbt_rules SET
      trigger_scope = ?,
      trigger_products = ?,
      fbt_products = ?,
      updated_at = CURRENT_TIMESTAMP(3)
    WHERE id = ? AND shop_domain = ?
  `, [
    triggerProducts.length ? 'specific_products' : 'all',
    triggerProducts.length ? JSON.stringify(triggerProducts) : null,
    JSON.stringify(offerProducts),
    ruleId, shop,
  ]);

  // Same condition-cache convention as appendFbtRule/removeFbtRule below:
  // only the target rule's entry is touched, keyed by the fbt_rules id.
  const condition = await readFbtLegacyCondition(db, shop);
  const idx = condition.findIndex((entry) => String(entry.id) === String(ruleId));
  const entry = buildFbtConditionEntry(ruleId, { name, triggerProducts, fbtProducts: offerProducts });
  if (idx >= 0) condition[idx] = entry; else condition.push(entry);
  await writeFbtLegacyCondition(db, shop, condition);
}

// Returns { removed: false } (never throws) when ruleId doesn't belong to
// this shop, so the caller can honestly report failure instead of assuming
// success — mirrors remove_upsell_rule's existing not-found handling.
export async function removeFbtRule(shop, ruleId) {
  const db = getDb();
  const [result] = await db.execute('DELETE FROM fbt_rules WHERE id = ? AND shop_domain = ?', [ruleId, shop]);
  if (!result.affectedRows) return { removed: false };

  const condition = await readFbtLegacyCondition(db, shop);
  const filtered = condition.filter((entry) => String(entry.id) !== String(ruleId));
  if (filtered.length !== condition.length) {
    await writeFbtLegacyCondition(db, shop, filtered);
  }
  return { removed: true };
}

// Tags every fbt_rules row with which mode created it — 'manual' (the admin
// page's own rule builder) or 'ai' (generateAiFbtRules below). Without this,
// switching the FBT admin page's mode selector between Manual and AI does
// nothing real: both modes wrote into the exact same fbt_rules/condition
// rows, so whichever set was saved last kept showing on the storefront no
// matter which mode was selected afterward — reported as "FBT still shows
// the old rule even after switching to AI". Self-heals like the other
// ADD COLUMN helpers above; existing rows default to 'manual' since every
// row created before this was written by the admin page's manual rule
// builder (appendFbtRule's chat-created rows are a separate, unaffected
// concern — they stay visible in both modes' fbt_rules reads today, but
// they aren't what this bug was about).
// FBT AI-Powered mode's instructions box: the merchant's text, and what it
// last resolved to ({ hash, rules, warnings } JSON) so a Regenerate with
// unchanged text doesn't ask the model (or use a credit) again.
export async function ensureFbtAiInstructionColumns(db) {
  await ensureColumns(db, 'fbt_widget_settings.ai_instructions', 'fbt_widget_settings', [
    { name: 'ai_instructions', ddl: '`ai_instructions` TEXT NULL' },
    { name: 'ai_instruction_rules', ddl: '`ai_instruction_rules` MEDIUMTEXT NULL' },
  ]);
}

// FBT "buy all together" offer (app/utils/fbt-offer.shared.js): the widget's
// offer on fbt_widget_settings, each rule's own choice on fbt_rules (own
// columns, not the old discount_type/discount_value, whose column types
// aren't known on every database). offer_state / offer_message = the last
// sync with Shopify (fbt-offer-shopify.server.js).
export async function ensureFbtOfferColumns(db) {
  await ensureColumns(db, 'fbt_widget_settings.offer', 'fbt_widget_settings', [
    { name: 'offer_enabled', ddl: '`offer_enabled` TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'offer_type', ddl: "`offer_type` VARCHAR(16) NOT NULL DEFAULT 'percentage'" },
    { name: 'offer_value', ddl: '`offer_value` DECIMAL(12,2) NOT NULL DEFAULT 10.00' },
    { name: 'offer_text', ddl: '`offer_text` VARCHAR(160) NULL' },
    { name: 'offer_state', ddl: '`offer_state` VARCHAR(16) NULL' },
    { name: 'offer_message', ddl: '`offer_message` VARCHAR(255) NULL' },
    // 1 = BRIX creates the "BRIX Bundle Offer" discount; 0 = show the offer only.
    { name: 'offer_create_discount', ddl: '`offer_create_discount` TINYINT(1) NOT NULL DEFAULT 1' },
    // Show only: offer from this many items (0 = the whole set).
    { name: 'offer_min_items', ddl: '`offer_min_items` TINYINT NOT NULL DEFAULT 0' },
  ]);
  await ensureColumns(db, 'fbt_rules.offer', 'fbt_rules', [
    { name: 'offer_mode', ddl: "`offer_mode` VARCHAR(16) NOT NULL DEFAULT 'widget'" },
    { name: 'offer_value', ddl: '`offer_value` DECIMAL(12,2) NOT NULL DEFAULT 0.00' },
  ]);
}

// AI rules' spare picks (FBT size matching → Replace). Self-healing column.
const FBT_SPARE_PICKS = 6;
export async function ensureFbtBackupColumn(db) {
  await ensureColumns(db, 'fbt_rules.backup_products', 'fbt_rules', [
    { name: 'backup_products', ddl: '`backup_products` TEXT NULL' },
  ]);
}

// The FBT add style. The column was created as ENUM('classic','quick-add',
// 'bundle') while the app saves 'quickAdd' / 'checkboxQty': MariaDB stored ''
// for those, the FBT page read it back as Classic, and the next Save wrote
// Classic over the template the storefront reads. Widened once to text.
export const FBT_INTERACTION_TYPES = ['classic', 'bundle', 'quickAdd', 'checkboxQty'];
let fbtInteractionWidened = false;
export async function ensureFbtInteractionColumn(db) {
  if (fbtInteractionWidened) return;
  const [rows] = await db.execute(
    'SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    ['fbt_widget_settings', 'interaction_type']
  );
  if (rows?.[0] && /^enum/i.test(String(rows[0].COLUMN_TYPE ?? rows[0].column_type ?? ''))) {
    await db.execute("ALTER TABLE `fbt_widget_settings` MODIFY `interaction_type` VARCHAR(20) NOT NULL DEFAULT 'classic'");
  }
  // Same for widget_placement: an old ENUM would refuse 'selector' (FBT →
  // Widget Placement → Custom selector). Never let this block a save.
  try {
    const [pRows] = await db.execute(
      'SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      ['fbt_widget_settings', 'widget_placement']
    );
    if (pRows?.[0] && /^enum/i.test(String(pRows[0].COLUMN_TYPE ?? pRows[0].column_type ?? ''))) {
      await db.execute('ALTER TABLE `fbt_widget_settings` MODIFY `widget_placement` VARCHAR(40) NULL');
    }
  } catch (e) {
    console.error('[FBT] widget_placement column check:', e.message);
  }
  fbtInteractionWidened = true;
}

/** A saved add style, else '' (old 'quick-add' = quickAdd). */
export function cleanFbtInteraction(value) {
  const v = String(value ?? '').trim();
  if (v === 'quick-add') return 'quickAdd';
  return FBT_INTERACTION_TYPES.includes(v) ? v : '';
}

export async function ensureFbtRulesSourceColumn(db) {
  await ensureColumns(db, 'fbt_rules.source', 'fbt_rules', [
    { name: 'source', ddl: "`source` VARCHAR(10) NOT NULL DEFAULT 'manual'" },
  ]);
}

// Rebuilds the storefront-facing fbt_widget.condition blob from exactly the
// fbt_rules rows tagged with the given mode — the one and only place that
// blob gets written now, so it can never end up holding a stale mix of the
// other mode's rules. Also flips fbt_widget.selectedMode to match, since the
// widget script itself doesn't branch on mode but this keeps the stored
// record honest about which set is live.
export async function rebuildFbtLegacyConditionForMode(shop, mode) {
  const db = getDb();
  await ensureFbtRulesSourceColumn(db);
  const [rows] = await db.execute(
    'SELECT * FROM fbt_rules WHERE shop_domain = ? AND source = ? AND is_active = 1 ORDER BY sort_order ASC',
    [shop, mode]
  );
  const condition = rows.map((r) => ({
    id: String(r.id),
    name: r.name,
    displayScope: r.trigger_scope === 'all' ? 'all' : 'per_product',
    triggerProducts: parseJsonSafe(r.trigger_products, []),
    triggerCollections: parseJsonSafe(r.trigger_collections, []),
    fbtProducts: parseJsonSafe(r.fbt_products, []),
    aiGenerated: mode === 'ai',
    // Spare picks for size matching (AI rules only; absent elsewhere).
    ...(r.backup_products ? { backupProducts: parseJsonSafe(r.backup_products, []) } : {}),
  }));
  await writeFbtLegacyCondition(db, shop, condition);
  await db.execute('UPDATE fbt_widget SET selectedMode = ? WHERE shopDomain = ?', [mode, shop]);
}

// Bounded so one "Configure AI" / "Regenerate Suggestions" click stays
// inside a single request — a shop with a bigger catalog gets its first
// AI_COVERAGE_PRODUCT_CAP active products covered per run (reported honestly
// via the returned productsSkipped/truncated, never silently).
const AI_COVERAGE_PRODUCT_CAP = 300;

function extractNumericGid(gid) {
  const m = String(gid || '').match(/(\d+)$/);
  return m ? m[1] : null;
}

async function fetchCatalogForAiFbt(admin) {
  const products = [];
  let cursor = null;
  for (let page = 0; page < 3 && products.length < AI_COVERAGE_PRODUCT_CAP; page++) {
    const res = await withTimeout(admin.graphql(
      `query CatalogPage($cursor: String) {
        products(first: 100, after: $cursor, query: "status:active") {
          pageInfo { hasNextPage endCursor }
          edges {
            node {
              id
              title
              handle
              productType
              featuredImage { url }
              priceRangeV2 { minVariantPrice { amount } }
              collections(first: 3) { edges { node { id } } }
            }
          }
        }
      }`,
      { variables: { cursor } }
    ), SHOPIFY_CALL_TIMEOUT_MS, null);
    // Bounded per page: admin.graphql takes no AbortSignal, and this runs
    // inside the FBT save action — a stalled page here would hold the whole
    // request open, leaving the admin's Save button a permanently disabled
    // spinner. Stopping early just means covering fewer products this run,
    // which the returned productsSkipped/truncated counts already report.
    if (!res) break;
    const data = await res.json();
    const conn = data.data?.products;
    if (!conn) break;
    for (const edge of conn.edges) {
      const n = edge.node;
      const numericId = extractNumericGid(n.id);
      if (!numericId) continue;
      products.push({
        gid: n.id,
        numericId,
        title: n.title,
        handle: n.handle,
        productType: n.productType || '',
        // Many merchants never fill in Product Type at all (it's an easy
        // field to skip) but do organize their catalog into Collections —
        // this store's own catalog is a real example: every product has an
        // empty productType, but real, purposeful collections exist. Without
        // this, the productType fallback below has nothing to group by and
        // every product gets skipped, so AI Coverage Run silently covers 0
        // products and the storefront widget goes completely blank.
        collectionIds: (n.collections?.edges || []).map((e) => e.node.id),
        image: n.featuredImage?.url || '',
        price: n.priceRangeV2?.minVariantPrice?.amount || '0',
      });
    }
    if (!conn.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  return products.slice(0, AI_COVERAGE_PRODUCT_CAP);
}

// Real co-purchase counts from actual order history (store_order_line_items,
// populated by every orders webhook via order-ingest.server.js) — the
// genuine "frequently bought together" signal, and the reason this needs no
// LLM call at all. Grouped/ranked in JS rather than a SQL window function so
// this doesn't depend on a specific MySQL version being available in
// production.
async function fetchCoPurchaseMap(db, shop, countPerProduct) {
  const [rows] = await db.execute(
    `SELECT a.product_id AS trigger_id, b.product_id AS offer_id, COUNT(DISTINCT a.order_id) AS cnt
     FROM store_order_line_items a
     JOIN store_order_line_items b
       ON a.shop_domain = b.shop_domain AND a.order_id = b.order_id AND a.product_id <> b.product_id
     WHERE a.shop_domain = ? AND a.product_id IS NOT NULL AND b.product_id IS NOT NULL
     GROUP BY a.product_id, b.product_id`,
    [shop]
  );
  const byTrigger = new Map();
  for (const r of rows) {
    const list = byTrigger.get(r.trigger_id) || [];
    list.push({ id: r.offer_id, cnt: r.cnt });
    byTrigger.set(r.trigger_id, list);
  }
  for (const [key, list] of byTrigger) {
    list.sort((a, b) => b.cnt - a.cnt);
    byTrigger.set(key, list.slice(0, countPerProduct));
  }
  return byTrigger;
}

// The real "who genuinely pairs with what" engine — shared by FBT's AI
// Coverage Run and the Cart Editor upsell's AI Recommendations (see
// generateAiUpsellRules in cart-config-writes.server.js), since the ranking logic (real co-purchase
// history first, same-product-type/collection fallback, skip rather than
// invent a pairing) is identical between the two; only what each feature
// does with the resulting rules differs. Kept here, not in either feature's
// own function, so neither one can drift from the other. Ranking/fallback
// decision logic itself lives in the pure, unit-tested
// app/utils/fbt-ai.shared.js so it can be tested without a live DB pool or
// Admin GraphQL client.
// spares: extra picks per product past the n shown, ranked the same way, kept
// as backup_products (FBT size matching swaps them in for a suggestion that
// doesn't come in the shopper's size).
export async function computeAiPairingRules(admin, shop, countPerProduct, { spares = 0 } = {}) {
  const db = getDb();
  const n = Math.max(1, Math.min(10, Number(countPerProduct) || 3));
  const total = n + Math.max(0, Math.min(10, spares));

  const [catalog, coPurchaseMap] = await Promise.all([
    fetchCatalogForAiFbt(admin),
    fetchCoPurchaseMap(db, shop, total),
  ]);

  const built = buildAiFbtRules(catalog, coPurchaseMap, total, { maxCount: 20 });
  const { covered } = built;
  const rules = built.rules.map((r) => (total > n
    ? { ...r, fbt_products: r.fbt_products.slice(0, n), backup_products: r.fbt_products.slice(n) }
    : r));

  return {
    rules,
    covered,
    n,
    catalog,
    totalProducts: catalog.length,
    productsSkipped: catalog.length - covered,
    truncated: catalog.length >= AI_COVERAGE_PRODUCT_CAP,
  };
}

// The "AI Coverage Run" behind the FBT admin page's Configure AI/Regenerate
// Suggestions buttons. Generates one rule per catalog product (see
// computeAiPairingRules above for the ranking). Every row this writes is
// tagged source='ai' and only source='ai' rows are ever touched here, so a
// merchant's own manual rules are never affected by running or re-running
// this.
// pinned: rules from the merchant's own instructions (AI-Powered mode's
// instructions box, see resolveFbtInstructions) — applied first for the
// products they name, the automatic picks fill the rest.
export async function generateAiFbtRules(admin, shop, countPerProduct, { pinned = [] } = {}) {
  const db = getDb();
  await ensureFbtRulesSourceColumn(db);

  await ensureFbtBackupColumn(db);

  const auto = await computeAiPairingRules(admin, shop, countPerProduct, { spares: FBT_SPARE_PICKS });
  const { n, totalProducts, truncated } = auto;
  let { rules, covered, productsSkipped } = auto;
  let pinnedProducts = 0;
  if (pinned.length) {
    ({ rules, pinnedProducts } = mergeInstructionRules(rules, pinned, n, auto.catalog));
    covered = rules.length;
    productsSkipped = Math.max(0, totalProducts - covered);
  }
  // Spares per product: the automatic picks not already shown (after the
  // merchant's instructions took their places).
  const picksByTrigger = new Map(auto.rules.map((r) => [String(r.trigger_products[0]?.id), [...r.fbt_products, ...(r.backup_products || [])]]));
  rules = rules.map((r) => {
    const shown = new Set([String(r.trigger_products[0]?.id), ...r.fbt_products.map((p) => String(p.id))]);
    const backups = (picksByTrigger.get(String(r.trigger_products[0]?.id)) || []).filter((p) => !shown.has(String(p.id))).slice(0, FBT_SPARE_PICKS);
    return { ...r, backup_products: backups };
  });

  await db.execute('DELETE FROM fbt_rules WHERE shop_domain = ? AND source = ?', [shop, 'ai']);

  // One multi-row INSERT per chunk, not one statement per rule. getDb() is
  // not a local MySQL pool — it's an HTTPS proxy to php_backend/db_proxy.php
  // (see db.server.js), so every execute() is a full network round trip to
  // another host. At up to AI_COVERAGE_PRODUCT_CAP generated rules this loop
  // was issuing ~300 sequential round trips, which is tens of seconds of the
  // admin sitting on "Saving…" — the "save just loads and loads" report.
  // Chunked rather than one giant statement so a single query stays well
  // clear of max_allowed_packet (each row carries two JSON product blobs).
  const RULE_INSERT_CHUNK = 50;
  for (let start = 0; start < rules.length; start += RULE_INSERT_CHUNK) {
    const chunk = rules.slice(start, start + RULE_INSERT_CHUNK);
    const params = [];
    chunk.forEach((r, idx) => {
      params.push(
        shop, r.name, 'specific_products',
        JSON.stringify(r.trigger_products), null, JSON.stringify(r.fbt_products),
        start + idx, 'ai', r.backup_products?.length ? JSON.stringify(r.backup_products) : null
      );
    });
    await db.execute(
      `INSERT INTO fbt_rules (shop_domain, name, trigger_scope, trigger_products, trigger_collections, fbt_products, is_active, sort_order, source, backup_products)
       VALUES ${chunk.map(() => '(?,?,?,?,?,?,1,?,?,?)').join(',')}`,
      params
    );
  }

  await db.execute(`
    INSERT INTO fbt_widget_settings (shop_domain, is_enabled, mode, ai_product_count)
    VALUES (?, 1, 'ai', ?)
    ON DUPLICATE KEY UPDATE mode = 'ai', ai_product_count = VALUES(ai_product_count), updated_at = CURRENT_TIMESTAMP(3)
  `, [shop, n]);
  await rebuildFbtLegacyConditionForMode(shop, 'ai');

  return { totalProducts, productsCovered: covered, productsSkipped, truncated, pinnedProducts };
}

