# BRIX Bundle & Packs

Shopify app (React Router 7, Polaris 13, JavaScript/JSX) with four modules:

- **Build a Combo** (Bundles): combo boxes, templates, combo pages, weight/tier box pricing.
- **Packs**: quantity-tier packs on product pages.
- **FBT** (Frequently Bought Together): product recommendations on product pages, rule based or AI paired, with an optional bundle discount at checkout.
- **Cart Editor** (cart drawer): replaces the theme's cart with a drawer designed in the app, with a live preview: progress bar with free reward gifts, coupons, upsells (manual or AI paired), countdown, announcements, image banner, checkout button.

Nothing here talks to BRIX Convert or the old Combo Forge servers. Data lives in this app's own
MySQL database; Shopify sessions in a small local SQLite file.

## Navigation
Home · Build a Combo · Packs · FBT · Cart Editor · Analytics · Plans

## Layout
| Path | What |
|---|---|
| `app/routes` | Admin pages (`app.*`), storefront scripts (`combo-page[.]js`, `packs[.]js`), APIs (`api.*`), webhooks |
| `app/services` | Server logic (`db.server.js` = direct MySQL pool) |
| `extensions/brix-combo-weight-discount`, `extensions/brix-packs-discount`, `extensions/brix-fbt-discount`, `extensions/brix-reward-discount` | Shopify Functions (the last one makes the cart drawer's free reward gifts free at checkout) |
| `extensions/brix-storefront` | Theme app extension: "BRIX Combo pages" embed, "BRIX Packs" blocks, "FBT Widget" blocks, "BRIX Cart drawer" embed |
| `db/mysql/schema.sql` | MySQL schema (`npm run db:schema`) |
| `prisma/session` | Session table (SQLite) |
| `tests`, `scripts` | Tests and checks |

## Local setup
```
cp .env.example .env        # fill SHOPIFY_API_KEY / SECRET of a DEVELOPMENT app, MYSQL_* for local MySQL
npm install
npm run setup               # generates the session client and creates the session SQLite table
npm run db:schema           # creates the MySQL database and tables (CREATE ... IF NOT EXISTS only)
npm test                    # unit/integration tests (no network, no database)
npm run test:db             # real-database smoke test (local MySQL only; cleans up after itself)
npm run check:imports       # every relative import resolves
```

## Running against a dev store
1. Link a **development app** (never a live app): `shopify app config link`, using `shopify.app.toml.example` as the reference for webhooks and scopes.
2. `npm run dev`, then install on the dev store.
3. The app publishes its own address to the store (app metafield `brix.app_url`) when opened; the theme blocks read it. Turn on the **BRIX Combo pages** and **BRIX Packs** app embeds in the theme editor, and **BRIX Cart drawer** to use the Cart Editor's drawer.

## App configs
| File | App | Use |
|---|---|---|
| `shopify.app.toml` (default) | development app "Customprinter1" | `shopify app dev` for everyday testing |
| `shopify.app.combo-forge.toml` | **live** "The Combo Forge" (real merchants) | `npm run dev:combo-forge` (= `shopify app dev --config combo-forge`), or the default after `shopify app config use combo-forge` (a per-machine CLI setting, done on the owner's machine 2026-11-27). Dev only changes the dev store (Dev Dashboard app); read `docs/PHASE-1-AUDIT.md` Addendum 5 first. |

## Rules for this repo
- Never run `shopify app deploy`, `npm run deploy` or any production deploy from this project without explicit approval. With `--config combo-forge`, or on a machine where combo-forge is the CLI default, a plain `shopify app deploy` is a release to every merchant of the live app.
- Each app keeps its own session database (`prisma/session/session-<client id>.sqlite`, created by `scripts/dev.mjs`), so switching apps never reuses the other app's store login.
- No COD, Shiprocket, AI prompt bar or PHP backend. Do not add calls to any BRIX Convert / Combo Forge host. (The cart drawer was added as the Cart Editor module; its PHP endpoints were rewritten as this app's own routes.)
- Packs needs the checkout discount Function installed; combo box pricing needs its Function; the cart drawer's free reward gifts need `brix-reward-discount`. They only exist on a store after the extensions are registered with a (dev) app.
