// Idempotent DDL for the pricing-plan/feature-gating system. Mirrors the
// `ensureAnalyticsTables` convention (app/services/analytics-schema.server.js)
// rather than adding Prisma models.
let ensured = false;

export async function ensurePlanTables(db) {
  if (ensured) return;

  // shops.plan_key / pending_plan_key — add if missing (shops table is
  // created elsewhere, see php_backend/create_shops_table.php).
  const [cols] = await db.execute('SHOW COLUMNS FROM shops');
  const existing = cols.map((c) => c.Field);
  const alterations = [];
  if (!existing.includes('plan_key')) {
    alterations.push("ADD COLUMN `plan_key` VARCHAR(20) NOT NULL DEFAULT 'free'");
  }
  if (!existing.includes('pending_plan_key')) {
    alterations.push('ADD COLUMN `pending_plan_key` VARCHAR(20) NULL DEFAULT NULL');
  }
  // Marks when a shop's plan_key was last checked directly against
  // Shopify's Billing API (see reconcilePlanFromShopify in
  // plan-permissions.server.js) — distinct from subscription_updated_at,
  // which the webhook writes. Lets a one-time live reconciliation for
  // shops that predate plan_key tracking run exactly once instead of on
  // every request for shops that turn out to be genuinely free.
  if (!existing.includes('plan_synced_at')) {
    alterations.push('ADD COLUMN `plan_synced_at` DATETIME NULL DEFAULT NULL');
  }
  // Monthly or yearly billing of the shop's plan (see BILLING_INTERVALS in
  // app/config/plans.js); pending_ = what the merchant picked, confirmed by
  // the app_subscriptions/update webhook like pending_plan_key.
  if (!existing.includes('billing_interval')) {
    alterations.push("ADD COLUMN `billing_interval` VARCHAR(10) NOT NULL DEFAULT 'monthly'");
  }
  if (!existing.includes('pending_billing_interval')) {
    alterations.push('ADD COLUMN `pending_billing_interval` VARCHAR(10) NULL DEFAULT NULL');
  }
  // The verified Shopify subscription behind plan_key (written only from
  // Shopify's own subscription state, see plan-permissions.server.js). Older
  // shops tables (created by BRIX Convert's PHP) may not have them yet.
  if (!existing.includes('subscription_id')) {
    alterations.push('ADD COLUMN `subscription_id` VARCHAR(255) NULL DEFAULT NULL');
  }
  if (!existing.includes('subscription_status')) {
    alterations.push('ADD COLUMN `subscription_status` VARCHAR(50) NULL DEFAULT NULL');
  }
  if (!existing.includes('subscription_updated_at')) {
    alterations.push('ADD COLUMN `subscription_updated_at` DATETIME NULL DEFAULT NULL');
  }
  if (!existing.includes('trial_ends_on')) {
    alterations.push('ADD COLUMN `trial_ends_on` DATE NULL DEFAULT NULL');
  }
  // Renewal date of the current billing period (AppSubscription.currentPeriodEnd).
  if (!existing.includes('current_period_end')) {
    alterations.push('ADD COLUMN `current_period_end` DATETIME NULL DEFAULT NULL');
  }
  // Start of the shop's AI credit cycles (30 days each): the subscription's
  // start, reset when a new subscription becomes active.
  if (!existing.includes('credit_cycle_anchor')) {
    alterations.push('ADD COLUMN `credit_cycle_anchor` DATETIME NULL DEFAULT NULL');
  }
  if (alterations.length > 0) {
    await db.execute(`ALTER TABLE shops ${alterations.join(', ')}`);
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS order_overage_charges (
      id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      shop_domain              VARCHAR(255) NOT NULL,
      date                     DATE NOT NULL,
      plan_key                 VARCHAR(20) NOT NULL,
      order_count              INT NOT NULL DEFAULT 0,
      order_cap                INT NULL,
      overage_orders           INT NOT NULL DEFAULT 0,
      overage_rate             DECIMAL(6,4) NOT NULL DEFAULT 0.0000,
      charge_amount            DECIMAL(10,2) NOT NULL DEFAULT 0.00,
      status                   VARCHAR(20) NOT NULL DEFAULT 'pending',
      shopify_usage_record_id  VARCHAR(255) NULL,
      error_message            VARCHAR(500) NULL,
      created_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_shop_date (shop_domain, date),
      INDEX idx_shop (shop_domain)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_brix_credit_usage (
      id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      shop_domain   VARCHAR(255) NOT NULL,
      period_key    VARCHAR(7) NOT NULL,
      credits_used  INT NOT NULL DEFAULT 0,
      updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_shop_period (shop_domain, period_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // AI prompt-based update credits: one row per shop per 30-day cycle, holding
  // the plan's allocation and what was used. credits_used only ever moves by a
  // conditional UPDATE (credits_used < credits_allocated), so it can never pass
  // the allocation or go below zero.
  await db.execute(`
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
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Every AI credit use: reserved before the AI call, committed when the
  // update succeeded, released (given back) when it failed. request_key is the
  // caller's idempotency key, so a retried request never costs a second credit.
  await db.execute(`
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
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS ai_brix_overage_charges (
      id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      shop_domain              VARCHAR(255) NOT NULL,
      period_key               VARCHAR(7) NOT NULL,
      credit_number            INT NOT NULL,
      plan_key                 VARCHAR(20) NOT NULL,
      overage_rate             DECIMAL(6,4) NOT NULL,
      charge_amount            DECIMAL(10,2) NOT NULL,
      status                   VARCHAR(20) NOT NULL DEFAULT 'pending',
      shopify_usage_record_id  VARCHAR(255) NULL,
      error_message            VARCHAR(500) NULL,
      created_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at               DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_shop_period_credit (shop_domain, period_key, credit_number),
      INDEX idx_shop (shop_domain)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  ensured = true;
}
