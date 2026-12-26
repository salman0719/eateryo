# Eateryo

Upload a photo of a menu, extract it into structured categories and items,
review and correct the draft, publish it for table ordering, and take table
orders. AI output is a draft — the app flags anything uncertain for review
and never invents missing prices, descriptions, or dietary labels.

Signed out, menus live in this browser (IndexedDB) and nothing leaves the
device except extraction. Signed in, menus sync to a Neon Postgres server
across devices.

## Stack

- Next.js (App Router) + TypeScript strict + Tailwind CSS
- Zod for AI output, stored records, and imported files
- Gemini and Groq for extraction, called only through `POST /api/extract-menu`
- Native IndexedDB for the signed-out store and signed-in offline cache
- Neon Postgres + Drizzle for the server database
- Better Auth magic-link sign-in (owners and staff) with Resend email
- Vitest for unit tests

## Local setup

Requirements: Node.js 22 (see `.nvmrc`).

```bash
npm install
cp .env.example .env.local   # then add keys
npm run dev                  # http://localhost:3200
```

Without an extraction key the app still starts: extraction reports no key is
configured and offers clearly labelled demo data instead.

### Environment variables

See `.env.example` for the full list. The main ones:

| Variable                          | Where             | Purpose                                                                                 |
| --------------------------------- | ----------------- | --------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY`                  | Server only       | Extraction via Gemini.                                                                  |
| `GROQ_API_KEY`                    | Server (optional) | Extraction via Groq, and failover.                                                      |
| `DATABASE_URL`                    | Server (optional) | Neon Postgres URL. Absent = local-only mode.                                            |
| `BETTER_AUTH_SECRET`              | Server only       | Better Auth secret.                                                                     |
| `BETTER_AUTH_URL`                 | Server            | App base URL (local `http://localhost:3200`).                                           |
| `RESEND_API_KEY`                  | Server only       | Resend key for sign-in and invitation emails.                                           |
| `EMAIL_FROM`                      | Server only       | Verified sending address for sign-in mail.                                              |
| `UPLOADTHING_TOKEN`               | Server (optional) | Dish photos. Absent = photo uploads report 503.                                         |
| `OPS_ALERT_EMAIL`                 | Server only       | Inbox for failure and volume alerts.                                                    |
| `CONTACT_EMAIL`                   | Server            | Address shown on `/privacy` and `/terms`.                                               |
| `EXTRACTION_MONTHLY_CAP`          | Server (optional) | Per-account monthly extraction cap (default 150).                                       |
| `NEXT_PUBLIC_EATERYO_ROOT_DOMAIN` | Browser + server  | Café subdomain root (default `eateryo.com`; local dev uses `.localhost` automatically). |

Rules enforced by the code:

- Secrets live only in server-side code (`.env.local` locally, Vercel project
  environment variables in deployment). Never use a `NEXT_PUBLIC_` variable
  for a secret, and never commit `.env.local`.
- Provider errors, credentials, and stack traces are never returned to the
  browser; the API responds with `{ error: { code, message } }` only.
- Uploaded menu images are processed in memory and never stored server-side.
- Personalized API responses are sent with `Cache-Control: no-store`.

### Local café links

In local dev, a signed-in restaurant's café links use the subdomain form:
`http://<slug>.localhost:3200/` (plus the `?mode=pickup` and
`?mode=table&table=N` entries). The proxy rewrites `<slug>.localhost:3200/` to
the same diner entry as `/s/<slug>`. The path entry stays as the fallback:
`http://localhost:3200/s/<slug>/` works directly, and any IP origin keeps
generating path links because an IP has no subdomains:
`http://192.168.1.107:3200/s/<slug>/`.

Caveats:

- **Safari**: Chrome, Edge and Firefox resolve `*.localhost` to this machine.
  Safari does that only on macOS 26 and later. On older Safari, use another
  browser or open the `/s/<slug>` fallback on `http://localhost:3200`.
- **Phones**: a phone resolves `*.localhost` to itself, so a QR card or link
  made with the `.localhost` address does not open on a phone. To test on a
  phone on the same network, open the app on the computer's LAN IP (for
  example `http://192.168.1.107:3200`): café links then use the path form
  `http://192.168.1.107:3200/s/<slug>/`, which the phone can open. If your
  LAN IP differs from `192.168.1.107`, add it to `allowedDevOrigins` in
  `next.config.ts` so the dev server serves its assets to the phone. Use a
  deployed (preview or production) café address for real-device testing from
  another network.

## Scripts

```bash
npm run dev          # dev server on port 3200
npm run build        # production build
npm run start        # serve the production build
npm run lint         # ESLint
npm run typecheck    # tsc --noEmit (strict)
npm run test         # Vitest unit tests (single run)
npm run format:check # Prettier check (no writes)
npm run db:generate  # generate a SQL migration from the schema (offline)
npm run db:migrate   # apply migrations to DATABASE_URL (explicit, never at request time)
npm run secrets:check  # after build: fail if a server secret reached the client bundle
```

## How it works

1. **Upload** — drag-and-drop or file picker; JPEG/PNG/WebP validated on both
   client and server.
2. **Extract** — the image is sent to `POST /api/extract-menu`, which calls
   the extraction vendor, validates the response with Zod, and returns a
   structured draft.
3. **Review** — fix names, prices, descriptions, and categories in the editor.
   Uncertain fields are flagged for review.
4. **Save** — edits autosave (signed out: IndexedDB; signed in: server).
5. **Publish and orders** — publishing makes the menu orderable at the cafe's
   tables via a table card (`?mode=table&table=<table>` on the café address); the staff board
   receives orders from every signed-in device.

`localStorage` is not used for menu data. IndexedDB data lives in this
browser on this device — clearing site data removes it, so export JSON
backups of anything important.

## Tests

`npm run test` runs the Vitest suites, including server-side suites against
an in-process Postgres (PGlite) using the real generated migrations.

```bash
npm run lint && npm run format:check && npm run typecheck && npm run test && npm run build
npm run secrets:check   # needs the build output above
```

## Docs

- [`docs/launch-runbook.md`](docs/launch-runbook.md) — configuration, the
  alert drill, onboarding one cafe, first-week watch list.
- [`docs/two-device-test.md`](docs/two-device-test.md) — the publishing and
  ordering acceptance script, on real devices and networks.
- [`docs/backup-restore.md`](docs/backup-restore.md) — what lives in Postgres,
  the restore drill, and the bad-migration runbook.
- [`docs/ai-assistant.md`](docs/ai-assistant.md) — the Workers AI assistant:
  setup, caps, feature flags, failure copy and acceptance results.

## Deployment (Vercel)

1. Import the repository in Vercel (detected as Next.js automatically).
2. Set the server variables above under Project → Settings → Environment
   Variables.
3. Deploy, then verify with a real image: upload → extract → edit → reload.
