# Tests that do not apply to this app (kept, not deleted)

| File | Why it is parked |
|---|---|
| php-storefront.test.mjs | Tests the PHP storefront endpoint (`packs_storefront.php`) through `tests/cod/php-harness.mjs`, neither of which is part of this app. |
| plan-parity.test.mjs | Checks `app/config/plans.js` against `php_backend/plan_config.php`. There is no PHP plan config here. |
| cart-drawer-banner-php.test.mjs, cart-drawer-customization-php.test.mjs | Cart drawer tests that run `save_cart_drawer.php` / `cart_banner_image.php` through the PHP harness. Those endpoints are this app's own routes now; `tests/cart-drawer/storefront.test.mjs` and the cart drawer part of `tests/integration/db-smoke.mjs` cover them. |
| cart-drawer-drawer-status.test.mjs, cart-drawer-image-banner.test.mjs, cart-drawer-progress-reward.test.mjs | Test BRIX Convert's AI agent tools (`ai-agent-tools.server.js`, BrixBar), which are not part of this app. |

Revisit if a PHP/Node storefront endpoint is added again.
