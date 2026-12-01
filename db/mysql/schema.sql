-- BRIX Bundle & Packs — MySQL 8 schema (DRAFT, NOT EXECUTED)
--
-- Derived by reading the SQL the copied BRIX modules run (BRIX-BUNDLE-PACKS/).
-- Tables marked [EXACT] are copied from CREATE TABLE statements in the source.
-- Tables marked [INFERRED] have no DDL anywhere in the source (the original
-- migrations/*.sql files were not included); columns come from the INSERT /
-- UPDATE / SELECT statements and must be reviewed before use.
--
-- Shopify sessions are NOT here: the existing Prisma `Session` table keeps
-- handling OAuth so merchant installs stay valid.
--
-- Left out on purpose: shop_integrations, order_overage_charges,
-- ai_brix_overage_charges (overage billing is not part of this app).

SET NAMES utf8mb4;

-- ---------------------------------------------------------------- shops [INFERRED]
-- Columns: plan-schema.server.js, plan-permissions, billing, webhooks.app_subscriptions_update
CREATE TABLE IF NOT EXISTS shops (
  id                        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain               VARCHAR(255) NOT NULL,
  plan_key                  VARCHAR(20)  NOT NULL DEFAULT 'free',
  pending_plan_key          VARCHAR(20)  NULL,
  is_active                 TINYINT(1)   NOT NULL DEFAULT 1,
  plan_name                 VARCHAR(100) NULL DEFAULT 'free',
  order_count               INT          NOT NULL DEFAULT 0,
  total_revenue             DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  plan_synced_at            DATETIME     NULL,
  billing_interval          VARCHAR(10)  NOT NULL DEFAULT 'monthly',
  pending_billing_interval  VARCHAR(10)  NULL,
  subscription_id           VARCHAR(255) NULL,
  subscription_status       VARCHAR(50)  NULL,
  subscription_updated_at   DATETIME     NULL,
  trial_ends_on             DATE         NULL,
  current_period_end        DATETIME     NULL,
  credit_cycle_anchor       DATETIME     NULL,
  created_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_domain (shop_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------- combo_templates [EXACT]
-- bundle/services/app/services/combo-page.server.js (ensureComboTemplatesTable)
CREATE TABLE IF NOT EXISTS combo_templates (
  id                 INT NOT NULL AUTO_INCREMENT,
  shop_domain        VARCHAR(255) NOT NULL,
  name               VARCHAR(500) NOT NULL DEFAULT '',
  slug               VARCHAR(255) DEFAULT NULL,
  template_type      VARCHAR(100) NOT NULL DEFAULT 'grid',
  status             VARCHAR(50)  NOT NULL DEFAULT 'draft',
  is_active          TINYINT      NOT NULL DEFAULT 1,
  version            INT          NOT NULL DEFAULT 1,
  description        TEXT DEFAULT NULL,
  features           TEXT DEFAULT NULL,
  customization_data LONGTEXT DEFAULT NULL,
  page_handle        VARCHAR(255) DEFAULT NULL,
  page_id            VARCHAR(255) DEFAULT NULL,
  page_url           VARCHAR(500) DEFAULT NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_shop (shop_domain),
  KEY idx_shop_handle (shop_domain, page_handle)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------- combo_analytics [INFERRED]
-- Written by webhooks.orders.paid and the storefront combo-page script;
-- read by api.bundle-analytics (view / click / order events, revenue, discount_code).
CREATE TABLE IF NOT EXISTS combo_analytics (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain   VARCHAR(255) NOT NULL,
  template_id   INT NULL,
  discount_code VARCHAR(100) NULL,
  event_type    VARCHAR(20)  NOT NULL,
  revenue       DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_shop_event_created (shop_domain, event_type, created_at),
  KEY idx_shop_template (shop_domain, template_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- brix_packs [EXACT]
-- BRIX Convert migrations: create_brix_packs.sql + alter_brix_packs_variant_scope.sql +
-- alter_brix_packs_extra_products.sql + alter_brix_packs_applies_to.sql (merged, same columns).
CREATE TABLE IF NOT EXISTS brix_packs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain VARCHAR(255) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  variant_id VARCHAR(64) NOT NULL,
  product_title VARCHAR(255) NOT NULL,
  variant_title VARCHAR(255) NOT NULL,
  product_image TEXT NULL,
  base_price DECIMAL(20,4) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'draft',
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  template VARCHAR(32) NOT NULL DEFAULT 'same_variant',
  pack_type VARCHAR(20) NOT NULL DEFAULT 'same_variant',
  variant_scope VARCHAR(20) NOT NULL DEFAULT 'selected',
  allowed_variant_ids_json LONGTEXT NULL,
  extra_products_json LONGTEXT NULL,
  show_on_json TEXT NULL,
  show_on_ids VARCHAR(2000) NULL,
  product_handle VARCHAR(255) NULL,
  version INT NOT NULL DEFAULT 1,
  tiers_json LONGTEXT NOT NULL,
  customization_json LONGTEXT NOT NULL,
  applies_json LONGTEXT NULL,
  applies_ids TEXT NULL,
  applies_collection_ids VARCHAR(2000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY brix_packs_shop_variant (shop_domain, product_id, variant_id),
  KEY brix_packs_shop_status (shop_domain, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------ brix_packs_shop_state [EXACT]
-- BRIX Convert migration create_brix_packs_shop_state.sql
CREATE TABLE IF NOT EXISTS brix_packs_shop_state (
  shop_domain VARCHAR(255) NOT NULL,
  discount_verified TINYINT(1) NOT NULL DEFAULT 0,
  discount_state VARCHAR(32) NOT NULL DEFAULT 'unknown',
  discount_message VARCHAR(255) NOT NULL DEFAULT '',
  verified_packs_json LONGTEXT NULL,
  checked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (shop_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------ order / analytics tables [EXACT]
-- shared/dependencies/app/services/analytics-schema.server.js (including its
-- later ALTERs for discount_code, is_billable, is_fbt_order, is_combo_order,
-- revenue_counted, billable_order_count, fbt_order_count, combo_order_count).
CREATE TABLE IF NOT EXISTS store_orders (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain        VARCHAR(255) NOT NULL,
  order_id           VARCHAR(64)  NOT NULL,
  order_number       VARCHAR(64)  NULL,
  financial_status   VARCHAR(32)  NOT NULL DEFAULT 'pending',
  fulfillment_status VARCHAR(32)  NULL,
  currency           VARCHAR(10)  NOT NULL DEFAULT 'USD',
  subtotal_price     DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_discounts    DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_tax          DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_price        DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  cancelled_at       DATETIME NULL,
  refunded_amount    DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  is_test            TINYINT(1) NOT NULL DEFAULT 0,
  is_billable        TINYINT(1) NOT NULL DEFAULT 0,
  is_fbt_order       TINYINT(1) NOT NULL DEFAULT 0,
  is_combo_order     TINYINT(1) NOT NULL DEFAULT 0,
  revenue_counted    TINYINT(1) NOT NULL DEFAULT 0,
  created_at_shopify DATETIME NOT NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_order (shop_domain, order_id),
  INDEX idx_shop_created (shop_domain, created_at_shopify),
  INDEX idx_shop_status (shop_domain, financial_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_order_line_items (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain        VARCHAR(255) NOT NULL,
  order_id           VARCHAR(64)  NOT NULL,
  line_item_id       VARCHAR(64)  NOT NULL,
  product_id         VARCHAR(64)  NULL,
  variant_id         VARCHAR(64)  NULL,
  product_title      VARCHAR(500) NOT NULL DEFAULT '',
  sku                VARCHAR(255) NULL,
  quantity           INT NOT NULL DEFAULT 0,
  price              DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_discount     DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  line_revenue       DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  created_at_shopify DATETIME NOT NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_line_item (shop_domain, order_id, line_item_id),
  INDEX idx_shop_product (shop_domain, product_id),
  INDEX idx_shop_created (shop_domain, created_at_shopify)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_collection_cache (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain      VARCHAR(255) NOT NULL,
  product_id       VARCHAR(64) NOT NULL,
  collection_id    VARCHAR(64) NOT NULL,
  collection_title VARCHAR(255) NOT NULL DEFAULT '',
  refreshed_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_product_collection (shop_domain, product_id, collection_id),
  INDEX idx_shop_product (shop_domain, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_order_line_item_collections (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain      VARCHAR(255) NOT NULL,
  line_item_id     VARCHAR(64) NOT NULL,
  collection_id    VARCHAR(64) NOT NULL,
  collection_title VARCHAR(255) NOT NULL DEFAULT '',
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_line_collection (shop_domain, line_item_id, collection_id),
  INDEX idx_shop_collection (shop_domain, collection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS store_order_events (
  id          INT NOT NULL AUTO_INCREMENT,
  shop_domain VARCHAR(255) NOT NULL,
  order_id    VARCHAR(64) NOT NULL,
  revenue     DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_order (shop_domain, order_id),
  INDEX idx_shop (shop_domain),
  INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cart_activity_events (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain        VARCHAR(255) NOT NULL,
  cart_token         VARCHAR(255) NOT NULL,
  event_type         ENUM('create','update') NOT NULL,
  item_count         INT NOT NULL DEFAULT 0,
  total_price        DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  currency           VARCHAR(10) NULL,
  created_at_shopify DATETIME NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_shop_token (shop_domain, cart_token),
  INDEX idx_shop_created (shop_domain, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS analytics_sessions (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain    VARCHAR(255) NOT NULL,
  session_id     VARCHAR(255) NOT NULL,
  page_type      VARCHAR(50)  NULL,
  first_seen_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  pageview_count INT NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_session (shop_domain, session_id),
  INDEX idx_shop_last_seen (shop_domain, last_seen_at),
  INDEX idx_shop_first_seen (shop_domain, first_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_usage_events (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain  VARCHAR(255) NOT NULL,
  feature      VARCHAR(100) NOT NULL,
  action       VARCHAR(100) NOT NULL,
  metadata     JSON NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_shop_feature (shop_domain, feature),
  INDEX idx_shop_created (shop_domain, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS analytics_daily_rollup (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain          VARCHAR(255) NOT NULL,
  date                 DATE NOT NULL,
  revenue              DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  order_count          INT NOT NULL DEFAULT 0,
  billable_order_count INT NOT NULL DEFAULT 0,
  fbt_order_count      INT NOT NULL DEFAULT 0,
  combo_order_count    INT NOT NULL DEFAULT 0,
  upsell_revenue       DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  coupon_applied_count INT NOT NULL DEFAULT 0,
  checkout_click_count INT NOT NULL DEFAULT 0,
  coupon_click_count   INT NOT NULL DEFAULT 0,
  upsell_click_count   INT NOT NULL DEFAULT 0,
  bundle_revenue       DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  bundle_order_count   INT NOT NULL DEFAULT 0,
  visitor_count        INT NOT NULL DEFAULT 0,
  cart_create_count    INT NOT NULL DEFAULT 0,
  cart_update_count    INT NOT NULL DEFAULT 0,
  updated_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_date (shop_domain, date),
  INDEX idx_shop_date (shop_domain, date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS analytics_insights_cache (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain   VARCHAR(255) NOT NULL,
  period_key    VARCHAR(50) NOT NULL,
  insights_json LONGTEXT NOT NULL,
  model         VARCHAR(100) NOT NULL DEFAULT '',
  generated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_period (shop_domain, period_key),
  INDEX idx_shop_generated (shop_domain, generated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------ AI credits [EXACT]
CREATE TABLE IF NOT EXISTS ai_brix_credit_usage (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain   VARCHAR(255) NOT NULL,
  period_key    VARCHAR(7) NOT NULL,
  credits_used  INT NOT NULL DEFAULT 0,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_period (shop_domain, period_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- AI prompt-based update credits (Starter: 30 per 30-day cycle). Replaces
-- ai_brix_credit_usage (kept for history). See app/services/ai-credits.server.js.
CREATE TABLE IF NOT EXISTS ai_credit_cycles (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain        VARCHAR(255) NOT NULL,
  cycle_start        DATETIME NOT NULL,
  cycle_end          DATETIME NOT NULL,
  plan_key           VARCHAR(20) NOT NULL,
  credits_allocated  INT NOT NULL DEFAULT 0,
  credits_used       INT NOT NULL DEFAULT 0,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_cycle (shop_domain, cycle_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_credit_ledger (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_domain   VARCHAR(255) NOT NULL,
  request_key   VARCHAR(80) NOT NULL,
  cycle_start   DATETIME NOT NULL,
  feature       VARCHAR(40) NOT NULL,
  credits       INT NOT NULL DEFAULT 1,
  status        VARCHAR(12) NOT NULL DEFAULT 'reserved',
  detail        VARCHAR(255) NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_shop_request (shop_domain, request_key),
  INDEX idx_shop_cycle (shop_domain, cycle_start),
  INDEX idx_shop_status (shop_domain, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ====================================================================== FBT (Frequently Bought Together)
-- No CREATE TABLE for these exists in the BRIX source. Columns come from the INSERT / UPDATE / SELECT
-- statements of the FBT code, and the add-on columns (offer_*, ai_*, source, backup_products) are copied
-- EXACTLY from its self-healing ensureColumns definitions (app/services/fbt-config.server.js).
-- interaction_type / widget_placement are VARCHAR (the code widens an old ENUM to this).

-- Legacy storefront record: what the widget reads (3 template blobs + the rules "condition").  [INFERRED]
CREATE TABLE IF NOT EXISTS fbt_widget (
  id               INT NOT NULL AUTO_INCREMENT,
  shopDomain       VARCHAR(255) NOT NULL,
  temp1            LONGTEXT NULL,
  temp2            LONGTEXT NULL,
  temp3            LONGTEXT NULL,
  selectedTemp     VARCHAR(20) NOT NULL DEFAULT 'fbt1',
  selectedMode     VARCHAR(20) NOT NULL DEFAULT 'manual',
  `condition`      LONGTEXT NULL,
  ai_enabled       TINYINT(1) NOT NULL DEFAULT 0,
  ai_product_count INT NOT NULL DEFAULT 3,
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_fbt_widget_shop (shopDomain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Normalized settings (flat design columns + the "buy all together" offer + AI instructions).  [INFERRED + EXACT add-ons]
CREATE TABLE IF NOT EXISTS fbt_widget_settings (
  id                    INT NOT NULL AUTO_INCREMENT,
  shop_domain           VARCHAR(255) NOT NULL,
  is_enabled            TINYINT(1) NOT NULL DEFAULT 1,
  selected_template     VARCHAR(10) NOT NULL DEFAULT 'fbt1',
  mode                  VARCHAR(10) NOT NULL DEFAULT 'manual',
  ai_product_count      INT NOT NULL DEFAULT 3,
  bg_color              VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  text_color            VARCHAR(20) NOT NULL DEFAULT '#111827',
  price_color           VARCHAR(20) NOT NULL DEFAULT '#059669',
  button_color          VARCHAR(20) NOT NULL DEFAULT '#111827',
  button_text_color     VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  button_text           VARCHAR(100) NOT NULL DEFAULT 'Add All to Cart',
  border_color          VARCHAR(20) NOT NULL DEFAULT '#e5e7eb',
  border_radius         INT NOT NULL DEFAULT 8,
  layout                VARCHAR(20) NOT NULL DEFAULT 'carousel',
  interaction_type      VARCHAR(20) NOT NULL DEFAULT 'classic',
  show_prices           TINYINT(1) NOT NULL DEFAULT 1,
  show_add_all_button   TINYINT(1) NOT NULL DEFAULT 1,
  widget_placement      VARCHAR(40) NULL,
  ai_instructions       TEXT NULL,
  ai_instruction_rules  MEDIUMTEXT NULL,
  offer_enabled         TINYINT(1) NOT NULL DEFAULT 0,
  offer_type            VARCHAR(16) NOT NULL DEFAULT 'percentage',
  offer_value           DECIMAL(12,2) NOT NULL DEFAULT 10.00,
  offer_text            VARCHAR(160) NULL,
  offer_state           VARCHAR(16) NULL,
  offer_message         VARCHAR(255) NULL,
  offer_create_discount TINYINT(1) NOT NULL DEFAULT 1,
  offer_min_items       TINYINT NOT NULL DEFAULT 0,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_fbt_settings_shop (shop_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per "when this is in the cart, offer these" rule (manual, or AI generated).  [INFERRED + EXACT add-ons]
-- trigger_scope is a real enum in the original database; discount_* are kept for compatibility.
CREATE TABLE IF NOT EXISTS fbt_rules (
  id                  INT NOT NULL AUTO_INCREMENT,
  shop_domain         VARCHAR(255) NOT NULL,
  name                VARCHAR(255) NOT NULL DEFAULT '',
  trigger_scope       ENUM('all','specific_products','specific_collections') NOT NULL DEFAULT 'all',
  trigger_products    LONGTEXT NULL,
  trigger_collections LONGTEXT NULL,
  fbt_products        LONGTEXT NULL,
  discount_type       VARCHAR(20) NOT NULL DEFAULT 'none',
  discount_value      DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  is_active           TINYINT(1) NOT NULL DEFAULT 1,
  sort_order          INT NOT NULL DEFAULT 0,
  source              VARCHAR(10) NOT NULL DEFAULT 'manual',
  backup_products     TEXT NULL,
  offer_mode          VARCHAR(16) NOT NULL DEFAULT 'widget',
  offer_value         DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_fbt_rules_shop (shop_domain, is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ====================================================================== Cart drawer (Cart Editor)
-- No CREATE TABLE for these exists in the BRIX source either. Base columns come from the INSERT /
-- UPDATE / SELECT statements of the cart drawer code (app/services/cart-config-writes.server.js,
-- cart-drawer-record.server.js, cart-drawer-storefront.server.js); the add-on columns are copied
-- EXACTLY from its self-healing ensureColumns definitions (announcement style / rotation, banner_*,
-- countdown_*, reward_*, upsell colours). Every column has a default: the countdown save inserts a
-- cart_drawer_config row with only its own columns.

-- The drawer record the storefront reads: on/off (cartStatus) + the per-section JSON blobs.  [INFERRED]
CREATE TABLE IF NOT EXISTS cart_drawer (
  id                    INT NOT NULL AUTO_INCREMENT,
  shop                  VARCHAR(255) NOT NULL,
  cartStatus            TINYINT(1) NOT NULL DEFAULT 0,
  progress_status       TINYINT(1) NOT NULL DEFAULT 0,
  progress_data         LONGTEXT NULL,
  coupon_status         TINYINT(1) NOT NULL DEFAULT 0,
  coupon_data           LONGTEXT NULL,
  upsell_status         TINYINT(1) NOT NULL DEFAULT 0,
  upsell_data           LONGTEXT NULL,
  countdown_status      TINYINT(1) NOT NULL DEFAULT 0,
  countdown_data        TEXT NULL,
  checkoutName          VARCHAR(255) NULL,
  checkoutFooterText    VARCHAR(500) NULL,
  customCSS             MEDIUMTEXT NULL,
  checkout_button_style MEDIUMTEXT NULL,
  watermark_enabled     TINYINT(1) NOT NULL DEFAULT 1,
  progress_updated_at   DATETIME(3) NULL,
  coupon_updated_at     DATETIME(3) NULL,
  upsell_updated_at     DATETIME(3) NULL,
  countdown_updated_at  DATETIME(3) NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_cart_drawer_shop (shop)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cart Editor columns: announcement, general, header, design, empty cart, image banner, countdown.  [INFERRED + EXACT add-ons]
CREATE TABLE IF NOT EXISTS cart_drawer_config (
  id                                 INT NOT NULL AUTO_INCREMENT,
  shop_domain                        VARCHAR(255) NOT NULL,
  is_enabled                         TINYINT(1) NOT NULL DEFAULT 1,
  checkout_button_text               VARCHAR(255) NOT NULL DEFAULT 'Checkout Now',
  checkout_footer_text               VARCHAR(500) NOT NULL DEFAULT 'Shipping and taxes calculated at checkout',
  checkout_button_bg_color           VARCHAR(20) NOT NULL DEFAULT '#111827',
  checkout_button_text_color         VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  checkout_button_border_radius      INT NOT NULL DEFAULT 4,
  custom_css                         MEDIUMTEXT NULL,
  announcement_enabled               TINYINT(1) NOT NULL DEFAULT 0,
  announcement_text                  VARCHAR(500) NULL,
  announcement_bg_color              VARCHAR(20) NOT NULL DEFAULT '#111827',
  announcement_text_color            VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  announcement_font_size             INT NOT NULL DEFAULT 13,
  announcement_bold                  TINYINT(1) NOT NULL DEFAULT 0,
  announcement_italic                TINYINT(1) NOT NULL DEFAULT 0,
  announcement_text_align            VARCHAR(10) NOT NULL DEFAULT 'center',
  announcement_messages              TEXT NULL,
  announcement_auto_rotate           TINYINT(1) NOT NULL DEFAULT 1,
  announcement_interval              TINYINT UNSIGNED NOT NULL DEFAULT 4,
  announcement_show_arrows           TINYINT(1) NOT NULL DEFAULT 1,
  open_on_add                        TINYINT(1) NOT NULL DEFAULT 1,
  open_on_icon_click                 TINYINT(1) NOT NULL DEFAULT 1,
  position                           VARCHAR(10) NOT NULL DEFAULT 'right',
  header_title                       VARCHAR(255) NOT NULL DEFAULT 'Your Cart',
  header_close_style                 VARCHAR(20) NOT NULL DEFAULT 'icon',
  header_bg_color                    VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  header_text_color                  VARCHAR(20) NOT NULL DEFAULT '#1a1a1a',
  header_border_bottom               TINYINT(1) NOT NULL DEFAULT 1,
  design_width                       VARCHAR(20) NOT NULL DEFAULT 'normal',
  design_border_radius               INT NOT NULL DEFAULT 8,
  design_shadow                      TINYINT(1) NOT NULL DEFAULT 1,
  design_animation                   VARCHAR(20) NOT NULL DEFAULT 'slide',
  empty_cart_message                 VARCHAR(500) NOT NULL DEFAULT 'Your cart is empty',
  empty_cart_show_continue_shopping  TINYINT(1) NOT NULL DEFAULT 1,
  empty_cart_show_recommendations    TINYINT(1) NOT NULL DEFAULT 1,
  banner_enabled                     TINYINT(1) NOT NULL DEFAULT 0,
  banner_desktop_image               MEDIUMTEXT NULL,
  banner_mobile_image                MEDIUMTEXT NULL,
  banner_placement                   VARCHAR(20) NOT NULL DEFAULT 'above_progress',
  banner_alt                         VARCHAR(160) NULL,
  banner_margin_top                  TINYINT UNSIGNED NOT NULL DEFAULT 12,
  banner_margin_bottom               TINYINT UNSIGNED NOT NULL DEFAULT 12,
  countdown_enabled                  TINYINT(1) NOT NULL DEFAULT 0,
  countdown_mode                     VARCHAR(10) NOT NULL DEFAULT 'session',
  countdown_hours                    INT NOT NULL DEFAULT 0,
  countdown_minutes                  INT NOT NULL DEFAULT 15,
  countdown_label                    VARCHAR(255) NOT NULL DEFAULT 'Offer expires in',
  countdown_expired_label            VARCHAR(255) NOT NULL DEFAULT 'Offer expired!',
  countdown_bg_color                 VARCHAR(20) NOT NULL DEFAULT '#fef2f2',
  countdown_text_color               VARCHAR(20) NOT NULL DEFAULT '#991b1b',
  countdown_accent_color             VARCHAR(20) NOT NULL DEFAULT '#dc2626',
  countdown_show_on_products         TINYINT(1) NOT NULL DEFAULT 1,
  countdown_show_on_coupons          TINYINT(1) NOT NULL DEFAULT 1,
  countdown_coupon_code              VARCHAR(100) NULL,
  countdown_coupon_mode              VARCHAR(10) NOT NULL DEFAULT 'manual',
  created_at                         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at                         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_cart_drawer_config_shop (shop_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Progress bar (milestones with rewards; free reward products feed the brix-reward-discount Function).  [INFERRED + EXACT add-ons]
CREATE TABLE IF NOT EXISTS progress_bar_settings (
  id                     INT NOT NULL AUTO_INCREMENT,
  shop_domain            VARCHAR(255) NOT NULL,
  is_enabled             TINYINT(1) NOT NULL DEFAULT 0,
  mode                   VARCHAR(20) NOT NULL DEFAULT 'amount',
  show_on_empty          TINYINT(1) NOT NULL DEFAULT 1,
  bar_background_color   VARCHAR(20) NOT NULL DEFAULT '#e5e7eb',
  bar_foreground_color   VARCHAR(20) NOT NULL DEFAULT '#10b981',
  icon_color             VARCHAR(20) NOT NULL DEFAULT '#2563eb',
  border_radius          INT NOT NULL DEFAULT 8,
  placement              VARCHAR(20) NOT NULL DEFAULT 'top',
  completion_text        VARCHAR(500) NULL,
  completion_text_color  VARCHAR(20) NOT NULL DEFAULT '#10b981',
  enable_confetti        TINYINT(1) NOT NULL DEFAULT 1,
  gift_discount_state    VARCHAR(16) NULL,   -- new in this app: last free gift discount sync (for Home)
  gift_discount_message  VARCHAR(255) NULL,
  created_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at             DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_progress_bar_shop (shop_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS progress_bar_tiers (
  id                  INT NOT NULL AUTO_INCREMENT,
  shop_domain         VARCHAR(255) NOT NULL,
  settings_id         INT NOT NULL,
  min_value           DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  min_quantity        INT NOT NULL DEFAULT 0,
  description         VARCHAR(255) NOT NULL DEFAULT 'Milestone',
  reward_type         VARCHAR(30) NOT NULL DEFAULT 'free_shipping',
  icon_type           VARCHAR(20) NOT NULL DEFAULT 'preset',
  icon_preset         VARCHAR(30) NOT NULL DEFAULT 'gift',
  icon_custom_svg     TEXT NULL,
  reward_products     TEXT NULL,
  reward_pricing      VARCHAR(10) NOT NULL DEFAULT 'regular',
  reward_variants     TEXT NULL,
  reward_badge_label  VARCHAR(30) NULL,
  reward_note         VARCHAR(80) NULL,
  is_active           TINYINT(1) NOT NULL DEFAULT 1,
  sort_order          INT NOT NULL DEFAULT 0,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_progress_tiers_settings (settings_id, is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Upsell products in the drawer: look + the manual / AI rules (manual_rules JSON).  [INFERRED + EXACT add-ons]
CREATE TABLE IF NOT EXISTS upsell_widget_settings (
  id                      INT NOT NULL AUTO_INCREMENT,
  shop_domain             VARCHAR(255) NOT NULL,
  is_enabled              TINYINT(1) NOT NULL DEFAULT 0,
  title                   VARCHAR(255) NOT NULL DEFAULT 'Recommended for you',
  title_color             VARCHAR(20) NOT NULL DEFAULT '#111827',
  title_font_weight       INT NOT NULL DEFAULT 700,
  show_on_empty_cart      TINYINT(1) NOT NULL DEFAULT 0,
  layout                  VARCHAR(20) NOT NULL DEFAULT 'grid',
  button_text             VARCHAR(100) NOT NULL DEFAULT 'Add to Cart',
  button_bg_color         VARCHAR(20) NOT NULL DEFAULT '#111827',
  button_text_color       VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  button_border_radius    INT NOT NULL DEFAULT 6,
  show_price              TINYINT(1) NOT NULL DEFAULT 1,
  position                VARCHAR(20) NOT NULL DEFAULT 'bottom',
  display_limit           INT NOT NULL DEFAULT 3,
  active_template         VARCHAR(20) NOT NULL DEFAULT 'grid',
  manual_rules            LONGTEXT NULL,
  button_follow_checkout  TINYINT(1) NOT NULL DEFAULT 1,
  product_title_color     VARCHAR(20) NULL,
  price_color             VARCHAR(20) NULL,
  created_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_upsell_settings_shop (shop_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Coupon section title + selected coupons. In BRIX Convert this row is shared with the Coupon
-- Banner (not part of this app), whose columns (is_enabled, selected_template, position, layout)
-- the Cart Editor never writes.  [INFERRED]
CREATE TABLE IF NOT EXISTS coupon_slider_settings (
  id                  INT NOT NULL AUTO_INCREMENT,
  shop_domain         VARCHAR(255) NOT NULL,
  is_enabled          TINYINT(1) NOT NULL DEFAULT 0,
  selected_template   VARCHAR(20) NOT NULL DEFAULT 'template1',
  title_text          VARCHAR(255) NOT NULL DEFAULT 'Apply Coupon',
  title_color         VARCHAR(20) NOT NULL DEFAULT '#1e293b',
  title_font_size     INT NOT NULL DEFAULT 14,
  title_font_weight   INT NOT NULL DEFAULT 700,
  title_alignment     VARCHAR(10) NOT NULL DEFAULT 'left',
  section_bg_color    VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  card_bg_color       VARCHAR(20) NOT NULL DEFAULT '#ffffff',
  card_border_color   VARCHAR(20) NOT NULL DEFAULT '#e5e7eb',
  card_border_width   INT NOT NULL DEFAULT 1,
  card_border_radius  INT NOT NULL DEFAULT 8,
  card_shadow         TINYINT(1) NOT NULL DEFAULT 0,
  auto_slide          TINYINT(1) NOT NULL DEFAULT 0,
  slide_interval      INT NOT NULL DEFAULT 5,
  position            VARCHAR(20) NOT NULL DEFAULT 'above_cart',
  layout              VARCHAR(20) NOT NULL DEFAULT 'grid',
  selected_coupons    LONGTEXT NULL,
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uniq_coupon_slider_shop (shop_domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Taps in the storefront drawer (Checkout, coupon copy), from /api/cart-drawer-events.  [INFERRED]
-- `revenue` is kept from BRIX Convert's table (its analytics rollup summed it).
CREATE TABLE IF NOT EXISTS cart_click_events (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  shop_id     INT NULL,
  domain      VARCHAR(255) NOT NULL,
  event_type  VARCHAR(50) NOT NULL,
  session_id  VARCHAR(64) NULL,
  revenue     DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_click_domain_created (domain, created_at),
  INDEX idx_click_domain_type (domain, event_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
