# Free-launch runbook

The launch is advertised as **free while it lasts**: Eateryo charges cafés
nothing — no checkout for Eateryo, no payment link, no plan, nothing to cancel.
Café card payments are separate: diners can pay a café by card only when the
café's Stripe account is ready and the server payments gate is open, and the
money goes to the café's own Stripe account (Eateryo never holds it). When the
gate is closed, no online card payments are offered and diners pay at the
counter. Everything below exists so that promise can be made honestly and
operated.

Done when: a real café goes image → live URL → first order using only
the packaged checklist, and a production failure reaches us without a user
report.

## 1. Configuration

Set these in Vercel → Project → Environment Variables (production, and preview
where useful). Secrets stay server-side; none of them may be `NEXT_PUBLIC_`.

| Variable                                                  | Required              | Purpose                                                                                                                                                                                                                            |
| --------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY`                                          | yes                   | Extraction via Gemini.                                                                                                                                                                                                             |
| `GROQ_API_KEY`                                            | optional              | Extraction via Groq, and failover when the primary vendor is rate-limited or down. `AI_PROVIDER` chooses the primary (default `gemini`); unset `AI_FALLBACK_PROVIDER` means the other configured vendor, `none` disables failover. |
| `DATABASE_URL`                                            | yes                   | Neon Postgres.                                                                                                                                                                                                                     |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`                   | yes                   | Magic-link sessions.                                                                                                                                                                                                               |
| `RESEND_API_KEY`, `EMAIL_FROM`                            | yes                   | Sign-in email and ops alerts.                                                                                                                                                                                                      |
| `UPLOADTHING_TOKEN`                                       | optional              | Dish photos on menu items. Without it, photo uploads answer 503 and the editor tells the owner photos are not set up; the rest of the app is unaffected.                                                                           |
| `OPS_ALERT_EMAIL`                                         | yes                   | Where failure/volume alerts land. Without it, alerts only reach the logs.                                                                                                                                                          |
| `CONTACT_EMAIL`                                           | yes                   | Shown on the privacy and terms pages.                                                                                                                                                                                              |
| `GEMINI_INPUT_USD_PER_MTOK`, `GEMINI_OUTPUT_USD_PER_MTOK` | recommended           | Enables cost for Gemini calls in the spend panel.                                                                                                                                                                                  |
| `GROQ_INPUT_USD_PER_MTOK`, `GROQ_OUTPUT_USD_PER_MTOK`     | recommended with Groq | Same for Groq. A vendor without both rates leaves its calls unpriced, so the panel reports the month's cost as unavailable rather than a partial sum.                                                                              |
| `EXTRACTION_MONTHLY_CAP`                                  | optional              | The per-account cost brake (default 150/month).                                                                                                                                                                                    |
| `ORDER_RETENTION_DAYS`                                    | optional              | Order history window (default 90).                                                                                                                                                                                                 |
| `STRIPE_PAYMENTS_ENABLED`                                 | optional (off)        | Card payments deployment switch. Only `1`, `true` or `yes` opens it; anything else keeps card payments off. Needs a redeploy to change.                                                                                            |
| `STRIPE_SECRET_KEY`                                       | optional (card on)    | Café card payments key. Preview/local accept `sk_test_…` or `rk_test_…` only; production accepts `sk_live_…` or `rk_live_…` only. Wrong environment, unknown or missing key fails closed.                                          |
| `STRIPE_WEBHOOK_SECRET`                                   | optional (card on)    | Stripe webhook signature secret; the webhook route refuses to run without it. Keep it set while the gate is off so webhooks still reconcile existing rows.                                                                         |
| `FEATURE_FLAGS`                                           | optional              | Server-side release switches for `assistant`, `assistantProposals` and `payments` (`disabled` wins, `enabled`, or `emails`/`userIds` allowlists). `?ff=payments` preview links are ignored. Use one JSON object for all flags.     |

### Card payments launch gate

Card payments stay off until three server-side layers pass —
`STRIPE_PAYMENTS_ENABLED`, a key valid for the environment, and
`FEATURE_FLAGS.payments` — and the café's own Stripe account is ready. Public
copy on `/launch`, `/terms` and `/privacy` follows the deployment gate; owner
Stripe setup and diner card payment each check the café gate too. Run the
gate-off drill and use the emergency-stop steps in
[`docs/payments-runbook.md`](payments-runbook.md) before opening it.

### PARKED: automatic order retention

Nothing purges orders on a schedule. Vercel cron needs a paid plan, so the
schedule was removed and no copy promises automatic deletion. The plumbing is
intact for the day a scheduler exists — run it by hand with
`Authorization: Bearer $CRON_SECRET`, or point a free scheduler (external
cron service, GitHub Action, uptime pinger) at
`GET /api/cron/retention` with that header. It deletes orders older than
`ORDER_RETENTION_DAYS` (90 by default) and stale rate-limit windows, and logs
`retention.purged`. Consequences of leaving it parked: the order table grows
with real usage, and a single tenant's restore/export gets larger. Revisit
before that matters.

### Dish photo storage

Replacing or removing a dish photo never deletes the file: a published
revision may still be serving it, so storage only grows. The one kind of file
that is genuinely orphaned is an upload that never made it into a saved menu
(the save failed, or the tab closed mid-edit).

`npm run photos:sweep` lists those (a dry run) and
`npm run photos:sweep -- --delete --yes` deletes the ones older than 30 days
(`--days` changes the window). It reads `DATABASE_URL` and `UPLOADTHING_TOKEN`,
refuses to run against a database with no menus at all, and leaves every file
that is not named `dish-…` alone. Nothing schedules it — run it by hand when
storage looks large, or wire it to an external scheduler once one exists.

## 2. Prove a production failure is visible

Do this once after the first deploy and after changing alerting.

1. In a **preview** deployment, set `GEMINI_API_KEY` to an obviously invalid
   value and redeploy. If `GROQ_API_KEY` is also set, run the drill twice —
   once with `AI_FALLBACK_PROVIDER=none`, once allowing failover — so you can
   confirm both "the vendor failed" and "failover rescued it" (look for the
   `ai.provider_fallback` log line) behave as expected.
2. Run an extraction from the UI.
3. Expect: the browser shows a plain error (no key, no stack), and the ops
   inbox receives `[Eateryo] Extraction needs attention: provider_auth_failed`
   within a minute. The log line has the same `x-request-id` the response
   carries.
4. Remove the bad value and redeploy.

Second drill, for unexpected exceptions: point a preview's `DATABASE_URL` at a
host that does not resolve, then open `/launch` while signed in (or place an
order). Expect a 503 with a plain message, an `ops_alert` log line, and an
email named after the failing event.

Alerts are throttled to one per event per hour per server instance, so a
repeated failure will not flood the inbox; it also will not vanish.

## 3. Onboard one café (the packaged checklist)

Target: under ten minutes from photo to first order.

1. **Sign in** with the café owner's email. The link is single-use and expires
   in five minutes.
2. **Extract**: upload up to four menu photos. Check the review count on the
   result.
3. **Review**: open every item flagged, fill in prices the AI left empty, and
   remove anything that is not on the menu.
4. **Preview and publish**: open Preview to check the diner page, then press
   Publish. There is no public menu link to share — publishing makes the menu
   orderable at the tables.
5. **Table QR**: open the Tables tab, print one card per table, and tick the
   step in `/launch`.
6. **First order**: scan a table card on a phone that has never seen the app,
   order one item, confirm it lands on the board. Run
   `docs/two-device-test.md` if this is the first café.

Then check `/launch`: four verifiable steps should read done. Check Settings →
Usage for one or two extractions against the cap.

Nothing in this flow asks the café for a card to pay Eateryo. A diner paying
the café by card is separate and appears only when the payments gate and the
café's Stripe account are ready. If any screen asks the café for a card for
Eateryo, that is a bug and the launch must not be advertised until it is fixed.

## 4. First week watch list

- Settings → Usage: requests against `EXTRACTION_MONTHLY_CAP` per café.
- Orders per day per café (the Orders board is the source; the launch snapshot
  counts them too).
- 429s in the logs (`orders.rate_limited`, `extract.rate_limited`,
  `extract.cap_reached`) — each one should be explainable.
- `ops_alert` log lines: every one should have a follow-up.
- Nothing in the logs named `retention.*` — expected while retention is
  parked; if an external scheduler is added later, watch for
  `retention.purged` with a plausible count.

## 5. Known gaps at the time of writing

- **Error tracking vendor**: alert emails and structured logs are live; the
  Sentry project does not exist yet, so there is no third-party
  error dashboard. Add the DSN and SDK before scaling the promotion.
- **Sending domain**: verified — sign-in mail sends from
  `notifications@send.eateryo.com`. If sign-in mail ever fails, check that
  `EMAIL_FROM` matches the verified sender in both `.env.local` and Vercel.
- **Custom domains** are out of scope; the public menu lives on the app's
  domain.
