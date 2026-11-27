# Phase 1 Implementation Plan

Status: DRAFT, waiting on the decisions listed in `PHASE-1-AUDIT.md` §4. Nothing below has been executed.

Hard constraints: no deploy (`npm run deploy`, `shopify app deploy`, `fly deploy`), no DB creation/migration, no change to client_id/secret, session table, Function ids or extension handles, nothing merged into live BRIX Convert or live Combo Forge. All work on a local branch (`feature/brix-phase1`, cut from `main` after the backup branch) and a dev store.

## Milestone 1 — Audit (done)
Backup branch, file copy, `PHASE-1-AUDIT.md`.

## Milestone 2 — App foundation (blocked on B1–B3)
1. Create `feature/brix-phase1`.
2. Framework migration Remix 2 → React Router 7 on this branch, keeping: `shopify.app.toml` client_id/scopes/redirects, `Session` table via `@shopify/shopify-app-session-storage-prisma`, billing config handles, `SHOPIFY_*` env names. Follow Shopify's Remix→React Router migration guide; verify with `npm run build`.
3. Keep `app/utils/api-helpers.js` PHP client and `DATABASE_URL` unchanged.
4. Verify `shopify app dev` runs against a dev store (target app per decision B3), OAuth and session persist.

## Milestone 3 — UI cleanup
1. New shell with five nav items: Home, Analytics, Build a Combo, Packs, Plans (Polaris 13, black/white theme).
2. Remove Discount Engine, AI popups, old dashboard/templates from the nav and routes after checking each is not imported by Bundle/Packs. Keep the webhooks, billing callback, health route.
3. Leave `extensions/combo-templates` untouched.

## Milestone 4 — Bundle integration
1. Copy Bundle files into `app/` at their original paths; resolve the 7 missing imports: remove COD and BrixBar; do not stub analytics services without reading `webhooks.orders.paid` first.
2. Data layer: per the B1 decision; any compatibility layer is documented and limited.
3. Port `combo-page.js` storefront route to the live proxy subpath.
4. Test CRUD, product/variant selection, pricing, templates, storefront render.

## Milestone 5 — Packs integration
Same pattern as Milestone 4 for `app.packs.*`, `api.packs*`, `packs.server`, theme block + `packs_widget.js` (added as a new extension file set, not a change to the existing uid).

## Milestone 6 — Final integration
Functions build locally (`shopify app function build` only; no deploy), run against dev store through `shopify app dev`. Verify storefront extension, webhooks (via `shopify app webhook trigger` against dev), analytics from real data only, Plans showing existing handles.

## Milestone 7 — Report
Complete `PHASE-1-TEST-REPORT.md` with executed results only.

## Testing tooling
Add Vitest (unit/integration) and Playwright (browser) as devDependencies on the feature branch; port the BRIX `tests/` after fixing their import paths.
