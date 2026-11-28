# Phase 1 Audit — Combo Forge → BRIX Bundle & Packs

Status: Milestone 1 (read-only audit). No application code has been changed. No deploy, no database access, no production calls.

Backup: git branch `backup/pre-brix-phase1` (at `6430ae7`) and a file copy at `../_backup_pre_brix_phase1` (excludes node_modules, .git, build). The working tree had uncommitted edits to `api.templates.jsx`, `app.customize.jsx`, `app.templates.jsx`; those are only in the file copy.

## 1. Current app (Combo Forge)

| Item | Finding |
|---|---|
| Framework | Remix 2.16 + Vite 6 (`@remix-run/*`), `flatRoutes()` in `app/routes.js` |
| React / Polaris | React 18 / Polaris 12; App Bridge 3 + 4 |
| Shopify package | `@shopify/shopify-app-remix` ^4.2, `unstable_newEmbeddedAuthStrategy: true`, API version Jan 2025 |
| Shopify CLI | 3.94.3 installed (5.0.2 available) |
| Session storage | `PrismaSessionStorage`, SQLite, table `Session` (`prisma/schema.prisma`, `DATABASE_URL`) |
| Other Prisma tables | `Template`, `ShopSettings`, `ProductRecommendation`, `AiUsageLog` (Combo Forge-only) |
| Business data | Remote PHP/MySQL at `https://int.thecomboforge.com`. Only client stubs are in the repo (`analytics.php`, `clicks.php`, `orders.php`, `visitors.php`); `php/templates.php` is 0 bytes. Endpoints used by the app: `templates.php`, `discount.php`, `analytics.php`, `orders.php`, `clicks.php`, `visitors.php`, `storefront-products` |
| App identity | `client_id` (live Combo Forge app; redacted here), name "The Combo Forge", `https://combo-forge.fly.dev`, embedded |
| Scopes | write/read_products, read/write_content, read/write_script_tags, write/read_discounts, read_themes, read/write_orders |
| Webhooks | compliance (`/webhooks`), `app/scopes_update`, `app/uninstalled`, `orders/create`, `app_subscriptions/update` (paths use `/`) |
| App proxy | `https://int.thecomboforge.com`, subpath `combo`, prefix `apps` |
| Billing | Shopify billing config, plan handles `basic-plan` (free/default), `build-plan` USD 9/30d, `enterprise-plan` USD 29/30d. Handles must match Partner Dashboard internal handles |
| Extensions | One theme extension `extensions/combo-templates` (uid `9be6ff79-377e-fec3-de20-e5290c5b53fd07498442`). **No Shopify Functions exist in this app.** |
| Deploy | Fly.io (`fly.toml`, `Dockerfile`); NOT touched |
| Tests | No test runner configured (no Vitest, no Playwright); only ad-hoc `test-*.js` |

Routes (admin): `app.customize`, `app.templates`, `app.discountengine`, `app.dashboard`, `app.analytics`, `app.plan`, `app.preview`, `app.additional`, `app.billing.callback`. APIs: `api.templates`, `api.discounts`, `api.suggestions`, `api.ai-recommend`, `api.analytics`, `api.products`, `api.collections`, `api.storefront-products`, `api.toggle-app`, `api.register-script*`, `api.cleanup-scripts`, `api.shophandler`, and others.

## 2. BRIX source (`BRIX-BUNDLE-PACKS/`, 206 files)

Copy-only drop. Not runnable by itself. Layout: `bundle/{frontend,backend,components,services,utilities,tests}`, `packs/{frontend,backend,services,utilities,components,assets,documentation,tests}`, `shared/{dependencies,common-components,utilities}`, `shopify-functions/extensions/{brix-combo-weight-discount,brix-packs-discount}`, `documentation/`.

| Item | BRIX source |
|---|---|
| Framework | React Router 7.12, `@shopify/shopify-app-react-router` ^1.1, Polaris ^13.9, polaris-icons ^9 |
| API version | App Oct 2025; toml 2026-04; Functions 2026-07 |
| DB access | `getDb().execute(sql, params)` → HTTPS POST of raw SQL to `${BASE_PHP_URL}/db_proxy.php` (mysql2-shaped). ~45 call sites. Sessions via separate Prisma session schema |
| Tables expected | `combo_templates`, `combo_analytics`, `brix_packs`, `brix_packs_shop_state`, `shops` (plan_key, billing interval), `store_orders`, `analytics_daily_rollup`, `order_overage_charges`, `ai_brix_overage_charges`. No schema or migrations shipped |
| Plans | 7 plans (`free`…`enterprise`), order-cap based, differ from Combo Forge's 3 handles |
| Proxy | `/apps/cart-app/*` |
| Functions | `$app:combo_weight_config`, `$app:combo_weight_vars`, `$app:packs_config`, `$app:packs_vars` metafields |

### Dependency map — Bundle
- Routes: `app.bundles` (layout), `_index`, `customize` (8,098 lines), `templates`, `analytics`, `plan`; `combo-page[.]js` (storefront script), `preview.$templateId`.
- APIs: `api.bundle-{analytics,products,templates}`, `api.combo-{ai-suggestions,box-code,loader,page-data,weight-audit}`.
- Services: `combo-{ai-suggestions,box-code,page,page-products,stock,templates,weight-shopify}.server`.
- Utilities: `combo-{align,design,filter-notes,loader,quickshop,weight}.shared`, `combo-tour`, `bundle-api-helpers`.
- Components: `components/bundles/*`, `components/customization/*` (~20 + CSS), `BundleStackMock`, `CdoPreviewBar`.
- Shared needed: `shopify.server`, `db.server` (x2), `config/plans`, `plan-permissions`, `plan-schema`, `billing`, `admin-graphql`, `swr-cache`, `theme-embed`, `shop-integrations`, `ai-llm`, `PlanContext`, `CurrencyContext`, `AppSaveBar`, `ColorField`, `PlanGate`, `TourPointer`, `internal-auth`, `currency*`, `color.shared`, `price-tags.shared`.
- Function: `brix-combo-weight-discount`.
- PHP (not present): `combo_save.php`, `combo_pages.php`, `config.php`, `db_proxy.php`.

### Dependency map — Packs
- Routes: `app.packs` (+ `_index`, `new`, `$id`, `$id._index`, `$id.edit`); storefront `packs[.]js`, `packs.storefront-frame`, `packs.storefront-preview`; APIs `api.packs`, `api.packs-storefront`.
- Services: `packs.server`, `packs-loader.server`, `packs-preview.server`, `packs-shopify.server`; shared `packs.shared`, `packs-discount.shared`.
- Components: `PackBuilder`, `PackPreview`, `usePackDraft`.
- Theme extension pieces: `blocks/Packs.liquid`, `blocks/packs_position.liquid`, `assets/packs_widget.js`, plus the combo loader part of `cart_drawer.liquid`.
- Function: `brix-packs-discount`.
- PHP (not present): `packs_storefront.php`.
- Packs does not import Bundle, and Bundle does not import Packs (per BRIX docs; to be re-verified when building).

### Missing imports (7, confirmed unresolved)
`services/cod.server`, `utils/cod.shared`, `utils/partial-cod.shared.js`, `components/ai-agent/BrixBar`, `services/analytics-aggregator.server`, `services/order-ingest.server`, `services/billable-orders.server`.

## 3. Compatibility blockers and risks

**B1. The BRIX data layer needs `db_proxy.php`, which does not exist in this repo and is not known to exist on the live server.** The existing Combo Forge backend exposes specific endpoints (`templates.php`, `discount.php`, …), not a generic raw-SQL endpoint. The BRIX tables (`combo_templates` with the BRIX columns, `brix_packs`, `brix_packs_shop_state`, `shops`, …) may not exist in the live MySQL database, and the live table definitions are not visible from this repo. Satisfying "use the existing database, no migration" for Packs and the new Bundle code would require either (a) the live server's PHP and table schemas, or (b) a new endpoint/tables on the live DB (which is a database change, ruled out in Phase 1). **Needs a decision from the owner. I have not probed the live server.**

**B2. Framework path.** Remix 2 → React Router 7 changes `@shopify/shopify-app-remix` to `@shopify/shopify-app-react-router`, Polaris 12 → 13, route conventions and `Session` adapter version (^6 → ^8). Identity-bearing parts (client_id, secret, `Session` table, scopes, redirect URLs, billing handles) are config/DB and can be preserved, but this is a migration of auth code; it must be done on a branch and tested on a dev store.

**B3. No Shopify Functions exist in the live app.** The two BRIX Functions are new extensions. A Function only runs on a store after an app version containing it is deployed. `shopify app deploy` is prohibited here, so Function execution can only be exercised via `shopify app dev` against a dev store. Note: `shopify app dev` run against the live client_id creates a dev preview and can temporarily affect the app's configuration; `automatically_update_urls_on_dev = false` is already set, which helps. Recommend using a separate dev copy of the app config (`shopify app config link` to a dev app) for testing; **this needs your decision, because it is a Shopify-identity-related choice.**

**B4. Scope and webhook gaps.** BRIX needs scopes not granted to the live install (e.g. `read_online_store_pages`/`write_online_store_pages`, orders paid/cancelled webhooks vs. current `orders/create`). Adding scopes triggers a merchant re-consent prompt for existing installs. Webhook paths differ (`webhooks.app_subscriptions_update` vs `webhooks.app_subscriptions.update`).

**B5. Billing mismatch.** Live billing = 3 handles ($0 / $9 / $29). BRIX Plans = 7 plans with order caps. Replacing them would change what active subscribers see and could break `app_subscriptions/update` handling. Plans page must keep the existing handles unless you approve otherwise.

**B6. App proxy.** Live proxy is `/apps/combo` → `int.thecomboforge.com`. BRIX storefront scripts call `/apps/cart-app/*`. Storefront code would need to be repointed to `/apps/combo/*`, and the target server must serve those endpoints (see B1). Changing the proxy subpath in the toml is a deploy-time change affecting live storefronts, so it is not done here.

**B7. Existing storefront theme extension.** `combo-templates` is live on merchants' themes. Removing it or changing its uid/handle could break merchant storefronts. It stays untouched in Phase 1 (rule 6).

**B8. Removing old modules.** `orders/create` webhook, `app/uninstalled`, billing callbacks and `app/scopes_update` handlers are shared infrastructure and stay. Discount Engine, AI popups, old dashboard, old templates UI can be removed from navigation first (reversible) and deleted later.

## 4. Open decisions needed before Milestone 2

1. B1: what is the real source of Bundle/Packs data in Phase 1 (access to the live PHP server code and MySQL schemas, or an approved compatibility approach)?
2. B3: test against the live client_id with `shopify app dev`, or link a separate development app?
3. B2: confirm the Remix→React Router 7 migration on a new branch, or keep Remix 2 and adapt BRIX imports (the cleanest alternative given blocker B2 is a branch-based migration).

---

## Addendum (new project `brix-bundle-packs`)

Findings made while building the new project:

- **Extension `uid`s.** `brix-combo-weight-discount` and `brix-packs-discount` carry `uid` values that belong to BRIX Convert's app registration. Before any deploy to the Combo Forge client_id, decide whether to keep those uids (risk: tied to another app) or let the CLI generate new ones. Not changed.
- **`extensions/cart-drawer` has no `shopify.extension.toml`.** It holds the Packs blocks, `packs_widget.js` and the combo loader. A theme-extension manifest must be created before it can be deployed. Not created yet.
- **Local database engine is MariaDB 10.4.32** (XAMPP), not MySQL 8. The schema applied cleanly (16 tables); re-verify on MySQL 8 before Phase 2.
- **Four tables are inferred, not copied:** `shops`, `brix_packs`, `brix_packs_shop_state`, `combo_analytics`. The smoke test exercises the Packs, shops and combo_analytics columns that the code writes, but the original DDL was never available, so columns the code does not exercise may be missing.
- **Reimplemented services** (originals not in the copy): `order-ingest`, `analytics-aggregator`, `billable-orders`. Contracts come from the two order webhooks. Review before relying on analytics numbers.
- **Inert shims:** `cod.server`, `cod.shared`, `partial-cod.shared`, `BrixBar`. COD UI branches remain in the builder but stay off.
- **Session handling:** `expiringOfflineAccessTokens` is deliberately off and the session model matches the existing `Session` table, so existing offline tokens keep working. The session schema is not yet verified against the live `Session` table (not accessed).
- **Scopes:** new `shopify.app.toml` requests `read_discounts, write_discounts, read_products, read_online_store_pages, write_online_store_pages, read_themes, read_orders`. Existing installs have different scopes (e.g. script tags, write_products); deploying would trigger merchant re-consent for the added ones.

---

## Addendum 2 (after COD removal and live-host removal)

- **Live dependencies found and removed.** The BRIX copy still called live BRIX Convert servers: `int.thebrix.io` (builder templates/discounts, discount sync, subscription sync, click tracking, Packs storefront data) and `cartdrawer.fly.dev` (combo-page script in the embed). All are gone. The storefront finds this app through the app metafield `brix.app_url`, which the app writes when opened (`app/services/app-url.server.js`).
- **App proxy no longer needed.** `shopify.app.toml` was replaced by `shopify.app.toml.example`; it deliberately has no client_id so nothing can be run against the live Combo Forge or BRIX Convert apps by accident. A development app must be linked with `shopify app config link`.
- **Why not the live client_id for `shopify app dev`:** `app dev` rewrites the linked app's URLs, which would redirect real merchants of that app to a dev tunnel. Decision for the owner: link a separate development app (recommended).
- **COD scope.** Removed: COD button and settings in the builder, preview bar, Quick Shop kit and combo script; Packs COD button, settings and widget logic; Shiprocket checkout and the box-code (one-time Shopify code) feature; BrixBar; cart-drawer feature flag. Kept on purpose: `.shiprocket-headless` in the widget's "not the theme's Add to cart" guard, because it protects against a third-party app's buttons, not our own feature.
- **Theme extension:** `extensions/cart-drawer` was renamed `extensions/brix-storefront`; embeds are "BRIX Combo pages" (`brix_combo.liquid`) and "BRIX Packs".

---

## Addendum 3 (FBT module added)

Source: `C:\xampp\htdocs\cartdrawerv2_ui\BRIX-FBT` (copy-only drop, same layout as the Bundle/Packs drop).

**Integrated**
- Admin: `app.fbt.jsx` (the FBT page), `api.pairing-assistant.jsx` ("describe in words" / "from past orders" rule suggestions), `PairingAssistant`, `ProductPickerBody`, `SliderField`.
- Services: `fbt-offer-shopify.server.js` (writes the `$app:fbt_offer_config` metafield and the automatic discount "BRIX Bundle Offer"), `pairing-assistant.server.js`, `ai-credits.server.js`, and `fbt-config.server.js`, which is the FBT-only slice (lines 26-87 and 716-1453) of BRIX's 1,600-line `cart-config-writes.server.js`; the cart drawer / upsell / progress-bar parts were left out.
- Storefront: `Fbt.liquid` and `FbtSection.liquid` blocks, `fbt-widget-render.liquid`, `fbt_widget_render.js`, `fbt_widget.css` in `extensions/brix-storefront`.
- Shopify Function `extensions/brix-fbt-discount` (no uid; no generated TypeScript).
- Public read-only route `api.fbt-storefront.jsx` (was `save_fbt_widget.php` served through BRIX's app proxy); its logic is in `fbt-storefront.server.js`.
- Tables (schema.sql, inferred except the add-on columns, which are copied exactly from the code's own `ensureColumns`): `fbt_widget`, `fbt_widget_settings`, `fbt_rules`.

**Removed / changed**
- **Security: `api.fbt-widget.jsx` was deleted.** It had an unauthenticated POST that overwrote the FBT record of any shop named in the request body. Nothing used it. `api.fbt-settings.jsx` (unused) and its validator were deleted too.
- The widget hard-coded `https://int.thebrix.io/save_fbt_widget.php` (a live BRIX Convert host); it now reads this app's address from `data-api`, set from the `brix.app_url` metafield.
- COD/Shiprocket button positioning, the missing `brix-i18n` snippet include, the dead `fbt_widget.js` (never loaded) and the BrixBar AI bar were removed.
- The widget now marks every cart line it adds with the hidden property `_brix_source = fbt`. Without it FBT sales cannot be told apart in orders (the FBT Function matches sets by cart contents only). The Function does not treat that property specially.
- The "legacy record" mirror into the cart drawer's table is not part of this app; the `fbt_widget` record the storefront reads is still written.

**Not verified**
- FBT table DDL does not exist in the source; the base columns are inferred from the INSERT/SELECT statements.
- The Function has not been run at a real checkout; the bundle offer only applies once the automatic discount shows `active` on the FBT page.
- "From past orders" suggestions read orders through Shopify (read_orders) plus any recorded ones; they need order access.

---

## Addendum 4 (Cart Editor module added)

Source: `../BRIX-CART-DRAWER` (copy-only drop of BRIX Convert's Cart Drawer, 172 files, same layout as the FBT drop). The drop itself was not changed.

**Integrated**
- Admin: `app.cartdrawer.jsx` (the Cart Editor, `/app/cartdrawer`, in the app navigation after FBT) with its sidebar, 13 section panels, live preview, context and default state, `cart-editor.css`, and the shared `FeatureToggle`, `ContinueShoppingFields`, `CouponStyleFields`.
- Save APIs (admin-authenticated): `api.cart-drawer-record` (new, see below), `api.cart-drawer-config`, `api.progress-bar`, `api.upsell-settings`, `api.coupon-slider-settings`, `api.countdown-timer`, `api.upsell` (product list for the pickers), `api.upsell-ai-suggestions`; the preview's stylesheet route `brix_cart_ui[.]css`.
- Services: `cart-config-writes.server.js` is the cart drawer slice (lines 1-713 and 1454-1602) of BRIX's shared file; the FBT slice was already `fbt-config.server.js`, which now exports `computeAiPairingRules` so "AI Recommendations" for upsells uses the same pairing engine as FBT. `reward-gift-shopify.server.js` (free gift config metafield `$app:reward_gift_config` + automatic discount "BRIX Free Gift").
- Storefront: the **BRIX Cart drawer** app embed (`blocks/cart_drawer.liquid`), `cart_drawer_inline.js`, `cart_drawer_inline.css`, `brix_cart_ui.css` in `extensions/brix-storefront`.
- Shopify Function `extensions/brix-reward-discount` (added to the npm workspaces; no generated TypeScript). `package-lock.json` re-synced with `npm install`: it was also missing the FBT workspace, which would have made `npm ci` fail.
- Home: a Cart drawer card (on/off, sections on, free gift milestones, Checkout / coupon taps in 30 days) and two setup steps (the app embed; the free gift discount when free gifts are set up). Plans: a `cart_drawer` feature (every plan), listed on the Plans page.
- Tables (schema.sql, inferred except the add-on columns, copied exactly from the code's own `ensureColumns`): `cart_drawer`, `cart_drawer_config`, `progress_bar_settings`, `progress_bar_tiers`, `upsell_widget_settings`, `coupon_slider_settings`, `cart_click_events` (`analytics_sessions` already existed).

**PHP replaced by this app's own routes** (the drawer called `https://int.thebrix.io/*.php` directly)
| BRIX Convert | Here |
|---|---|
| `save_cart_drawer.php` GET (public settings) | `GET /api/cart-drawer-storefront` → `cart-drawer-storefront.server.js`: same join, upsell merge, banner links and plan rules; also pauses the drawer past the plan's order cap (`isStorefrontPaused`, like combo pages and Packs) |
| `save_cart_drawer.php` POST (internal secret) + Node's `cart-drawer-record.server.js` that called it | `cart-drawer-record.server.js` reads / writes `cart_drawer` directly, with the PHP POST's normalisation and plan rules (one copy, `applyPlanGating`, shared with the GET) |
| `cart_banner_image.php` | `GET /api/cart-banner-image` |
| `click.php`, `session_ping.php` | `POST /api/cart-drawer-events?kind=click|session`: only shops with an offline session (installed), known event types, short ids |
| `save_coupon.php` GET / POST | Not carried over: nothing in this app writes its `coupons` table, and the drawer reads its coupons from `cart_drawer.coupon_data`. The POST was unauthenticated and wrote coupons for any shop named in the body. |
| `cart_drawer_config.php`, `progress_bar.php`, `upsell_settings.php`, `coupon_slider_settings.php` | Not needed (the Node save APIs above write those tables) |

The storefront script finds this app through `data-api` on `#cc-root`, printed by the embed from the `brix.app_url` metafield, and renders nothing without it.

**Removed / changed**
- COD (`brix_cod.js`, the COD button slot, COD price tags, "Space between Checkout and COD"), Shiprocket / GoKwik checkout routing (`brix_checkout.js`, Checkout Button → "Checkout opens", `api.checkout-via`, `shop-integrations`), the BrixBar AI bar and the AI agent's editor listeners, the `brix-i18n` / `brix-font` snippets and "Hide decimals" (their Account settings are not in this app), and the combo-page script the embed loaded from `cartdrawer.fly.dev`. The drawer's own code paths for COD / Shiprocket stay but are inert: they only run when `window.BrixCod` / `window.BrixCheckout` exist, which this app never loads. Checkout always goes to Shopify checkout.
- The editor's save of the drawer record (the storefront's source) was fire-and-forget, so a failed save still showed "Saved". It is now `POST /api/cart-drawer-record`, awaited with the other saves.
- The admin loaders read the progress bar with a copy that did not parse `reward_variants`; the editor then dropped saved gift variants on reload and erased them on the next save. Both now use the service's `fetchProgressBar`.
- `saveUpsellAiMode` no longer refuses to write when the drawer is off or on a gated plan: that guard existed because it read a plan-trimmed copy from the PHP GET; it now reads the exact row.
- `api.upsell` returns only the product / collection lists the pickers use; the older three-rule `upsell_rules` read / write (and the 30 KB `api.cart-settings.shared.js` of mock data) are gone.
- The progress bar save now stores the free gift discount's sync result (`progress_bar_settings.gift_discount_state / _message`, self-healing) for Home.
- Watermark badge said "Requires Starter"; Lite (paid) removes it too, so it now says "Paid plans".
- `brix-reward-discount`'s `uid`: the CLI (`shopify app dev`, running during this work) wrote `24e75190-...`, the same value as BRIX Convert's copy, so the CLI evidently derives it from the handle. Left as the CLI wrote it.

**Not verified**
- Nothing ran on a store: the embed in a theme, the Cart Editor inside Shopify admin, `api.*` with a real session, the free gift Function at a real checkout. Never claim a free reward gift is free at checkout until an order on a dev store shows it; the Home step shows the last sync state.
- Upsell and drawer sales are not attributed in Home's sales numbers: the drawer marks only free gift lines (`_brixReward`), not upsell adds.

**Found while testing (not part of this module, not changed)**
- React Router sends `OPTIONS` requests to a route's `loader`, not its `action`. The existing public routes answer the CORS preflight in the action, so their loaders answer it instead (checked over HTTP: `/api/bundle-analytics` 410, `/api/packs-storefront`, `/api/combo-page-data`, `/api/combo-ai-suggestions` 400). It matters for one request: `combo-page.js` `trackEvent` POSTs JSON cross-origin to `/api/bundle-analytics`, which needs a preflight, so the browser never sends combo views / clicks from a real storefront and Home / Analytics show 0 for them. The GET reads need no preflight. Fix: answer `OPTIONS` in that route's loader (as the new cart drawer routes do; 204 checked over HTTP).

---

## Addendum 5 (project linked to the live "The Combo Forge" app)

Owner's decision (2026-11-25): link this project to the live app "The Combo Forge" instead of only the development app.

**Done (local only, nothing changed on Shopify)**
- `shopify.app.combo-forge.toml`: the live app's configuration exactly as Shopify returned it (`shopify app config link`, run in an empty scratch folder so the project's default config and a running `shopify app dev` were not touched), plus a warning header and `[build] automatically_update_urls_on_dev = false`. `shopify app info --config combo-forge` loads it: "The Combo Forge", Update URLs: No, no dev store yet.
- `shopify.app.toml` (development app "Customprinter1") is unchanged and stays the **default** config. Commands use the live app only with `--config combo-forge`, or after `shopify app config use combo-forge`.

**What the live app is today (from that pull)**
| | Live "The Combo Forge" | This project |
|---|---|---|
| App URL | `https://combo-forge.fly.dev` (the old Remix app on Fly.io) | wherever this project is hosted / the dev tunnel |
| Webhooks | API 2025-01; `/webhooks/orders/create`, `/webhooks` (compliance), `/webhooks/app/scopes_update`, `/webhooks/app/uninstalled`, `/webhooks/app_subscriptions/update` | API 2026-07; `/webhooks/compliance`, `/webhooks/app_subscriptions_update`, `/webhooks/orders/paid` + `/cancelled` (no `orders/create` route) |
| Scopes | read/write content, discounts, orders, products, script_tags; read_themes | read/write discounts, read_products, read/write online_store_pages (write_content also covers pages), read_themes, read_orders |
| App proxy | `https://int.thecomboforge.com`, `/apps/combo` | not used |
| Extensions | `combo-templates` theme extension (on merchants' themes) | `brix-storefront` + four Functions; no `combo-templates` |

**Before anything runs against the live app (decisions still open)**
1. **`shopify app deploy --config combo-forge` = a release to every merchant.** It would ship this project's extensions and remove `combo-templates` (and with it the blocks merchants placed), switch the webhooks to the paths in the file, and the scopes. Do not run it before the cut-over plan (B2, B4, B6, B7 above) is decided.
2. **`shopify app dev --config combo-forge`**: URLs stay at `combo-forge.fly.dev` (Update URLs: No), so the admin keeps opening the old server, not this code. Turning URL updates on for an existing app may change the URL for every store (Shopify isolates it to the dev store only for apps on the new dev platform), which would send real merchants to the dev tunnel. Keep testing on the development app.
   - **Update (2026-11-27):** the owner confirmed "The Combo Forge" is managed in the Dev Dashboard, where Shopify isolates the URL change to the chosen dev store ([Test apps locally](https://shopify.dev/docs/apps/build/cli-for-apps/test-apps-locally)). `automatically_update_urls_on_dev` is now `true` in `shopify.app.combo-forge.toml`, so `shopify app dev --config combo-forge` opens this code on the dev store while merchants keep `combo-forge.fly.dev`. Webhook paths in that file still use the old server's routes (see the table above), so on the dev preview `orders/create`, compliance (`/webhooks`) and `app_subscriptions/update` hit routes this project does not have.
3. Protected customer data access (orders) has to be granted for the live app separately, in its own Dev Dashboard settings.
4. Hosting: the live URL serves the old code until this project is deployed to Fly.io (or elsewhere) and `application_url` / redirect URLs / webhooks are changed together.
