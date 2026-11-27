# Phase 1 Test Report (BRIX Bundle & Packs)

Only results that were actually executed are listed. Anything not listed was **not run**.
Environment: Windows, Node 20.19.4, local XAMPP MariaDB 10.4.32 (not MySQL 8), **no Shopify connection**, no deploy.

## Executed (Cart Editor module added, 2026-11-25)

| Check | Command | Result |
|---|---|---|
| Production build | `npm run build` | exit 0; the only warnings are the existing duplicate keys in `app.bundles.customize.jsx` |
| Broken-import check | `npm run check:imports` | 520 relative imports, **0 unresolved** |
| Storefront script syntax | `node scripts/check-storefront-js.mjs` | combo-page.js, `cart_drawer_inline.js`, fbt_widget_render.js, packs_widget.js all parse |
| Unit / integration tests | `npm test` | **401 tests, 401 pass, 0 fail** (323 before; new: `tests/cart-drawer/*` 61 incl. `storefront.test.mjs` for the new routes' logic, `tests/ai-handoff/reward-*`, `upsell-ai-mode`) |
| Real-database smoke test | `node --env-file=.env --import ./tests/packs/register.mjs tests/integration/db-smoke.mjs` after `scripts/apply-schema.mjs` | **28 of 28 pass** (7 new cart drawer checks: every table, the countdown-only insert, record save / switch, Cart Editor columns, free gift tier + Home stats, upsell AI mode, storefront settings with the real plan and order-cap lookups, banner image, taps and sessions); all rows deleted afterwards |
| Storefront drawer in a browser | `node tests/cart-drawer/{drawer-ui,upsell-stock,money,customization}-browser-check.mjs` | 171/171, 49/49, 3/3, 61/61 pass (Playwright, every request mocked, drawer reading `data-api` and `/api/cart-drawer-storefront`) |
| Cart Editor in a browser | `node tests/cart-drawer/{editor-preview,section-order}-browser-check.mjs` | 66/66, 15/15 pass (the real `CartEditorPage` bundled with esbuild; saves captured, incl. the awaited `/api/cart-drawer-record`, no Shiprocket / COD) |
| Server over HTTP | built server, dummy Shopify credentials, local MariaDB | `/api/cart-drawer-storefront` 400 bad shop / 200 "no data" / 200 settings with the banner as a link and no image data; `/api/cart-banner-image` 200 `image/png` with a year-long cache, 400 / 404; `/api/cart-drawer-events` 404 for a store without the app, 400 bad body; CORS preflight (`OPTIONS`) 204 on both public routes; `/app/cartdrawer`, `/api/cart-drawer-record`, `/api/upsell` 410 without a session; `/brix_cart_ui.css` 200 |
| Reward Function compiles | built by the `shopify app dev` session that was running on this project | `extensions/brix-reward-discount/dist/function.wasm` written (not run at a checkout) |

Browser checks ran with the Chromium build already on this machine (1243; Playwright 1.65 expects 1255, not downloaded). The local MariaDB was off; it was started only for these checks and shut down afterwards.

Not run: anything inside Shopify (the embed in a theme, the Cart Editor in the admin with a real session, Shopify Admin API calls, the free gift discount at a real checkout).

## Executed (after COD / live-host removal)

| Check | Command | Result |
|---|---|---|
| Install | `npm install` | 827 packages, exit 0 |
| Production build | `react-router build` | exit 0, server + client bundles |
| Broken-import check | `npm run check:imports` | 246 relative imports, **0 unresolved** |
| Storefront script syntax | `node scripts/check-storefront-js.mjs` | combo-page.js (as served) and packs_widget.js both parse |
| Unit / integration tests | `npm test` | **230 tests, 230 pass, 0 fail** |
| Real-database smoke test | `npm run test:db` | **15 of 15 pass** on local `brix_bundle_packs`, all rows deleted afterwards |
| Server boot | built server with dummy credentials, no Shopify | `/combo-page.js` 200, `/packs.js` 200, `/api/packs-storefront` 400 for a bad shop and 404 for an unknown shop, `/app` 410 (what Shopify's auth returns without a session) |
| Session table | `prisma migrate deploy` on a new local SQLite file | applied; same columns as the existing `Session` table |

## Changes this round that these results cover
- Removed all COD, Shiprocket, box-code, AI prompt bar (BrixBar) and cart-drawer code, settings and tests. 4 box-code tests deleted with the feature; the COD assertions in `packs.shared.test.mjs` now assert COD settings do not exist.
- Removed every call to BRIX Convert / Combo Forge hosts: the builder's PHP templates/discounts fetch and `discount.php` sync, the subscription webhook's PHP sync, the preview bar's `clicks.php` redirect, the Packs block's `int.thebrix.io` endpoint, the combo embed's `cartdrawer.fly.dev` script, and the unused PHP helper modules. Storefront blocks now read this app's own address from the app metafield `brix.app_url`.
- Theme extension renamed `brix-storefront` with a new manifest (no uid yet) and two blocks: "BRIX Combo pages" and "BRIX Packs".

## Not run yet (do not treat as passing)
- Anything needing a Shopify store: install, OAuth, session persistence, Admin navigation, webhook delivery, scopes, the builder and Packs pages in the UI, product/variant pickers, storefront rendering in a theme, writing the `brix.app_url` metafield, Function build/execution, discounts in a cart, Plans/billing.
- Playwright browser checks (`tests/*/*-browser-check.mjs`, `*-admin-check.mjs`). They are inherited from BRIX, were not run, and some still describe the removed COD / Shiprocket UI, so they need updating before use.
- Mobile layout, Vitest tests for new code.

## Known issues / reviews needed
- Four tables are inferred, not copied (`shops`, `brix_packs`, `brix_packs_shop_state`, `combo_analytics`). Services `order-ingest`, `analytics-aggregator`, `billable-orders` are reimplemented from their call sites.
- Analytics page is Bundle-only (`/app/bundles/analytics`). Packs performance has no stored data source yet.
- Some comments in `billing.server.js`, `plans.js`, `plan-schema.server.js`, `webhook-queue.server.js`, `packs.server.js` and `packs_widget.js` still describe the old PHP backend. They are comments only.
- `app/config/theme-extension.js` has an empty `EXTENSION_UUID` until the CLI registers the extension; the "turn on embed" link opens the App embeds panel without pre-selecting it.
- The two Function `uid`s in `extensions/*/shopify.extension.toml` still belong to BRIX Convert's app registration.

## Confirmations
- No production deploy, no `shopify app deploy`, no `fly deploy`.
- No request was made to any BRIX Convert or Combo Forge host (checked by searching the code; the server test ran with no outbound Shopify or PHP connection).
- The original `combo-forge-io` repo and its backup (branch `backup/pre-brix-phase1`, folder `_backup_pre_brix_phase1`) are untouched.
- New data lives only in local database `brix_bundle_packs` and a new local SQLite session file; other local databases were not modified.
