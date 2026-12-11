# AGENTS.md — Instructions for coding agents

This file is the single source of truth for automated contributors.
Read it before making any change.

## Local, per-machine notes

If `local/MEMORY.md` exists in this checkout, read it before starting work and
follow it. It holds per-machine preferences — commit wording, tool habits,
workflow notes — and lives in the gitignored `local/` sandbox, so **its absence
is normal, not an error**. It may add personal preference on top of this file;
it never relaxes the security, scope, or tenancy rules below.

## Project

Eateryo: a photo of a menu becomes structured categories and items, the owner
reviews and corrects the draft, publishes it for table ordering, and takes
table orders from diners.

Two modes: signed out the app is local-only (IndexedDB, nothing leaves the
device except extraction); signed in menus sync to a Neon Postgres server
across devices. Publishing snapshots a menu (`menu_revision`); table ordering
reads the snapshot, never the draft. Diners are always anonymous — only owners
and staff sign in.

## Critical commit rules

- Keep commits small, focused, and easy to review.
- Do not commit secrets. Never commit `.env.local` or any real API key.

## Workflow

- Inspect the repo before overwriting working code.
- Keep one canonical menu schema (`src/features/menu/schema.ts`). Do not invent
  competing types.
- Prefer editing existing files over creating new ones.
- Match existing conventions (App Router, TypeScript strict, Tailwind).
- Do NOT add shadcn/ui (user decision). Use Tailwind + small local primitives.
- Do not add dependencies unless they materially reduce effort or improve reliability.

## Local workspace (`local/`)

`local/` is the research and experiment sandbox. `local/README.md` is the only
tracked file there; read it before starting research, a spike, a prototype, or
a one-off investigation.

- Look for an existing topic folder first and reuse the one whose purpose fits.
- Create a kebab-case folder only when none fits, and add it to the README's
  folder index in the same change.
- Keep the root of `local/` for the README and genuinely cross-topic files;
  put one-off scripts and outputs in a topic folder.
- Deliverables are HTML, not Markdown-only. Markdown is for source notes and
  folder READMEs.
- A serious finding may live there, but anything that changes a product decision
  must also be promoted into tracked repo docs. Nothing under `local/` except
  its README is committed.

## Quality gates (run before finishing)

- `npm run lint`
- `npm run format:check` (Prettier, no writes; fix with `npm run format`)
- `npm run theme:check` (cheap: fails if the generated icon or token module is
  stale; regenerate with `npm run theme:tokens` when `theme.css` changes)
- `npm run typecheck`
- `npm run test`
- `npm run build`
- `npm run secrets:check` (after the build: fails if a server secret reached
  the client bundle; prints env names, never values)

If a gate fails, fix the cause. Do not skip tests, weaken assertions, swallow
errors, or add lint/type suppressions just to make checks pass.

## Stack rules

- Next.js App Router + TypeScript strict + Tailwind CSS.
- Colour usage: components name the role tokens in `src/app/theme.css` —
  `ink`, `surface`, `line`, `accent`, `warning` (caution/draft states, never a
  primary action), `danger`, `success`, `info`, `on-accent`, `scrim`. Never add
  raw palette utilities (`text-stone-<shade>`, `bg-white`) in new or edited
  code; name a role token instead. Token values change in `theme.css` only.
- Zod for AI output, stored records, and imported files.
- Extraction vendors (Gemini, Groq) only via the server-side route
  (`src/app/api/extract-menu/route.ts`). Keys live in `GEMINI_API_KEY` /
  `GROQ_API_KEY` (server only). Never use `NEXT_PUBLIC_` for secrets, never
  ship a key in client bundles or logs.
- Native IndexedDB for menus + image blobs. localStorage only for tiny prefs.
- Vitest for unit tests.
- Server DB: Neon Postgres + Drizzle. Zod-validate every server boundary;
  never trust client-supplied totals or ownership ids. Migrations are generated
  offline (`npm run db:generate`) and applied only explicitly
  (`npm run db:migrate`) — never at request time; `drizzle/` is generated
  output, never hand-edited. Sign-in is Better Auth magic link only; server
  files never ship to client bundles.

## AI extraction honesty

- Never invent prices, descriptions, dietary labels, or ingredients. Use `null`/empty.
- Uncertainty goes in `reviewNotes`. Demo/mock data must be clearly labelled as demo.
- Server must not leak provider errors, credentials, or stack traces to the browser.

## File map

- `src/features/menu/schema.ts` — canonical Zod schema + types. `menu-utils.ts`,
  `types.ts` — IDs, ordering, edit helpers.
- `src/app/api/extract-menu/`, `src/lib/ai/` — server-only extraction route,
  provider wrapper, prompt.
- `src/components/menu-editor/`, `src/features/menu/indexeddb.ts`,
  `storage.ts`, `import-export.ts` — editor + persistence (IndexedDB) + JSON/CSV.
  `category-strip.tsx`, `dish-row.tsx`, `item-inspector.tsx`,
  `editor-selection.ts` — the Categories tab: one strip, one category on the
  canvas, selected dish in a sticky 340px inspector (one column below `lg`).
- `src/components/upload/`, layout — shell + upload.
- `src/components/layout/app-sidebar.tsx`, `sidebar-preference.ts` — the app's
  left column (signed-in only); widths are CSS-driven by `data-sidebar`. The app
  shell has no desktop header; `site-header.tsx` stays for content pages.
- `src/app/(app)/layout.tsx` — the one page shell; every route file under
  `(app)/` renders `<AppShell />` and nothing else. `src/components/layout/`
  `app-shell.tsx` (screen decision + guards), `shell-frame.tsx` (chrome only).
- `src/features/navigation/` — the one owner of which screen is showing;
  screens call `navigate(route)`. Settings tabs live in the URL hash
  (`/settings#tables-qr`). Tests: `tests/navigation-history.test.ts`.
- `src/features/session/`, `src/lib/auth/` — tri-state session read, readable
  session hint (auth-route mirror is its only writer), Better Auth magic-link
  config, `/verify` link handling, `DEV_SIGN_IN_BYPASS=1` local shortcut.
- `src/features/tenancy/` — ownership-scoped restaurant repo + API (session id
  only), first-cafe creation (`ensureFirstRestaurant`), workspace membership,
  invitations (hash-only tokens, 7-day expiry), team audit trail.
- `src/features/menus/` — library, open document (`useActiveMenu`, the only
  writer), row verbs (`useMenuLifecycle`), draft claims on sign-in,
  `membership.ts` (account / browser / unknown / unreachable).
- `src/features/publishing/` — publish/unpublish, `menu_revision` snapshots,
  live-vs-draft diff, diner read path. Invariant: table ordering renders
  `menu_revision`, never `menu.doc`. Owner preview reuses the live diner
  pieces with ordering off.
- `src/features/orders/` — order schema, server-only repo (snapshot-priced,
  server-computed totals, null when any line is unpriced), typed client,
  signed-out local queue. Diner page `src/app/s/[restaurantSlug]/` (subdomain rewrite in `src/proxy.ts`),
  shared diner pieces in `src/components/order/`, staff board with polling +
  visible reconnect state. Invariant: diners send ids/variants/quantities only.
- `src/features/item-images/` — dish photos (browser-resized, UploadThing CDN,
  plain `<img>`, never `next/image`; stored files never deleted on replace).
  Sweep: `scripts/cleanup-dish-photos.mjs` (`npm run photos:sweep`), unscheduled.
- `src/components/tables/restaurant-tables.tsx` — Settings → Tables & QR tab
  (`TablesQrSettings`): share links plus one QR per table at
  `?mode=table&table=<label>` on the café address. Old `/tables` redirects there.
- `src/lib/observability/` — structured logs (JSON lines, redacted) + operator
  alerts to `OPS_ALERT_EMAIL`.
- `src/proxy.ts` — mints/echoes `x-request-id`; not an authorization layer.
- `src/lib/http/origin.ts` — same-origin guard for every state-changing route.
- `src/features/usage/` — extraction ledger + per-account cost brake.
- `src/features/launch/`, `/launch` — onboarding checklist, account export card,
  account danger zone.
- `src/features/retention/` — order purge + account export/delete;
  `/api/cron/retention` is a secret-gated maintenance endpoint with no
  scheduler and no automatic-deletion promise.
- `src/app/privacy/`, `src/app/terms/`, `src/lib/site.ts` — legal pages, site constants.
- `src/app/theme.css`, `scripts/build-theme-tokens.mjs`,
  `src/lib/theme/tokens.ts` — role tokens; icon + email tokens are generated,
  never hand-edited.
- `src/components/ui/` — brand lockup, journey steps, icons (hand-drawn, no
  dependency), collapse/height-reveal animation.
- `tests/` — schema, utils, import-export, route, tenancy, auth, menus,
  publishing, orders, usage, launch, retention suites (PGlite for server tests).
- `scripts/check-client-secrets.mjs` — client-bundle secret scan.
- `docs/` — launch runbook, two-device test script, backup/restore drill,
  assistant operator guide.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
