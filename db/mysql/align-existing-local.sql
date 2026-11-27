-- One-off, non-destructive: brings a local database created from the first (inferred) schema in line
-- with the exact BRIX definitions. Safe to run more than once. No data is deleted.
ALTER TABLE brix_packs
  MODIFY product_title VARCHAR(255) NOT NULL,
  MODIFY variant_title VARCHAR(255) NOT NULL,
  MODIFY product_image TEXT NULL,
  MODIFY base_price DECIMAL(20,4) NOT NULL DEFAULT 0,
  MODIFY status VARCHAR(32) NOT NULL DEFAULT 'draft',
  MODIFY template VARCHAR(32) NOT NULL DEFAULT 'same_variant',
  MODIFY allowed_variant_ids_json LONGTEXT NULL,
  MODIFY show_on_json TEXT NULL,
  MODIFY show_on_ids VARCHAR(2000) NULL,
  MODIFY tiers_json LONGTEXT NOT NULL,
  MODIFY customization_json LONGTEXT NOT NULL;
ALTER TABLE brix_packs_shop_state MODIFY verified_packs_json LONGTEXT NULL;
