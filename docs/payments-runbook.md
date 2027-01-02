# Café card payments — operator runbook

Direct charges on the café's own Stripe account (`Stripe-Account: acct_…`,
0% fee). Eateryo never holds funds, so every money question is answered on
the **connected account**, never the platform. Sandbox first: nothing below
touches a live key until the preview matrix is green.

## Launch gate and rollout

Card payments sit behind three server-side layers
(`src/features/payments/availability.ts`). All three must pass, and the café's
own Stripe account must also be ready (connected, active, charges enabled,
online mode, supported currency), before a diner can pay by card.

1. **Deployment switch** — `STRIPE_PAYMENTS_ENABLED`. Only `1`, `true` or
   `yes` (trimmed, case-insensitive) opens it. Unset or anything else means
   off. Changing it needs a redeploy.
2. **Provider key** — `STRIPE_SECRET_KEY`. Preview/local deployments accept
   only `sk_test_…` or `rk_test_…`; production accepts only `sk_live_…` or
   `rk_live_…`. A missing, unrecognised or wrong-environment key fails closed
   (`key_missing`, `key_unrecognized`, `key_live_outside_production`,
   `key_test_in_production`). Never put a live key in preview/local.
3. **Rollout** — `FEATURE_FLAGS.payments` in server env. One JSON value:
   - `{"payments":{"disabled":true}}` — emergency stop; wins over every other
     field and blocks every café.
   - `{"payments":{"enabled":true}}` — every café whose Stripe account is
     ready.
   - `{"payments":{"emails":["owner@cafe.test"]}}` or
     `{"payments":{"userIds":["<better-auth-user-id>"]}}` — only cafés with
     an allowlisted owner. Combine `emails` and `userIds` as needed.
   - `{"payments":{}}` or key missing — no café; public copy stays closed.

`?ff=payments` URL previews are ignored: the payments gate is never opened
from a URL, only from these server values. Every owner and diner surface asks
the same gate: `setupOffered` controls owner Stripe setup, `cardsAvailable`
controls diner card payment, and `publicOffered` drives the copy on `/launch`,
`/terms` and `/privacy`. `GET /api/restaurants/<id>/payments` returns the safe
boolean decision for Settings; a failed read fails closed.

## Gate-off drill

Run this on a preview deployment before a production rollout, and again after
any change to the gate:

1. Deploy with `STRIPE_PAYMENTS_ENABLED` off (or remove the allowed owner /
   set `{"payments":{"disabled":true}}`).
2. Owner Settings → Ordering: no Card payments setup card renders; setup,
   check, refresh and disable writes refuse with 403 `feature_disabled`.
3. Pickup: the diner sees only `Pay at pickup — cash or card at the counter.`
   with no online card choice or Stripe wording. A saved online preference
   falls back to counter without an error.
4. Place a counter table order and a counter pickup order: receipts have no
   payment box. A previously saved awaiting card order stays in the awaiting
   pill with paused copy, and its receipt has no Pay button. Staff "Check
   payment" still settles it, and webhooks still mark it paid.
5. Public pages: `/launch` and `/terms` say diners pay at the counter and no
   online card payments are offered in this environment. `/privacy` hides the
   Stripe sections only when no Stripe account or card order history exists.
6. Assistant: the account context says `card payments: off` and it refuses to
   change payment settings.
7. Clear any `?ff=payments` attempt: the gate stays closed.
8. Restore the switch, key and rollout and redeploy; Settings shows setup
   again and existing account rows are reused without re-onboarding.

## Emergency stop and rollback

- **Deployment-wide stop:** set `FEATURE_FLAGS` with
  `{"payments":{"disabled":true}}` (keep any other flags in the same JSON
  object) and redeploy, or set `STRIPE_PAYMENTS_ENABLED=false`. `disabled`
  wins over `enabled` and allowlists. The change takes effect on the new
  deployment only, so redeploy; it is not instant on the running build.
- **One café:** remove its owner email/user id from
  `FEATURE_FLAGS.payments`, have the owner turn cards off in Settings →
  Ordering → Card payments, or restrict the connected account in Stripe (see
  the next section).
- **Do not roll back by deleting data.** Stopping the gate deletes no rows,
  cancels no awaiting orders, makes no refunds and does not disconnect Stripe.
  Keep `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` configured while the
  gate is off: webhooks, staff Check payment and refunds must keep reconciling
  existing orders. Never remove `restaurant_payment_account`, order payment
  references or `stripe_event` rows; audit and reconciliation depend on them.
- Re-enable by restoring the switch, key and rollout and redeploying.

## Read a stuck payment

1. Read the order row: `status`, `payment_status`, `payment_provider`,
   `payment_reference` (the `cs_…`), `total_cents`, `updated_at`.
   - `new` + `unpaid`/`pending`/`failed` + `payment_provider = 'stripe'`:
     the ticket is hidden from the kitchen board (Option A) and sits in the
     awaiting-payment pill.
   - `cancelled` + `unpaid`: the pay link died — the board poll swept a
     sessionless ticket past 30 minutes, `checkout.session.expired` fired
     for a ticket that named a session, or staff Cleared it. The row is
     the audit copy — nothing is deleted.
   - The board sweep is DB-only and never touches Stripe: it cancels only
     stale tickets that never minted a session (nothing could have been
     paid). A ticket naming a session is never cancelled by the poll — a
     missed webhook or an outage must not kill a possibly-paid order.
     Paid-then-missed is reconciled by `payment-check` (staff pill or the
     board's once-per-snapshot auto-check).
2. Look the session up on the **café's account**, not the platform:
   retrieve `cs_…` with the `Stripe-Account: acct_…` header and check
   `metadata.orderId` matches the order id. A session without our order id
   is not ours.
3. "Check payment" on the pill re-reads Stripe directly and covers the
   missed-webhook case (listener was down). If the session is paid and the
   row is not, take the id from step 2 and watch the next webhook delivery;
   if the row paid meanwhile, the replay guard (`stripe_event`) makes the
   duplicate a no-op.
4. Transport failures surface as 503 with `reportError` events
   (`payments.session_reuse_failed`, `payments.checkout_create_failed`,
   `payments.checkout_failed`) carrying the `requestId` — the diner is told
   to pay at the counter, and nothing is double-charged: one open session is
   reused per order.

## Replay a webhook

- The handler verifies the raw body HMAC, pairs `event.account` with the
  order's restaurant (a foreign account is 200-ignored and logged, never
  applied), and records `stripe_event` so a duplicate delivery changes
  nothing twice.
- `stripe trigger` is transport only: it carries no useful
  `event.account`, so it cannot prove the tenancy pairing. Replay a real
  captured body with a valid signature instead (Stripe CLI `events resend`
  replays the platform copy of a real event).
- After a replay, the order must show exactly one paid transition and one
  kitchen ticket.

## Rotate the webhook secret

- Local: restart `stripe listen --forward-connect-to
http://localhost:3100/api/stripe/webhook …`; each restart mints a new
  `whsec_…`. Copy it into the worktree `.env.local` as
  `STRIPE_WEBHOOK_SECRET` and restart the dev server. A stale secret answers
  400 with a redacted log line.
- A 401 `api_key_expired` from `stripe listen` is the CLI login/device key,
  not the app key: `stripe logout`, `stripe login`, fresh `wh_…`/`whsec_…`.

## Restrict an account in an emergency

For an app-level stop that hides all payment surfaces, use the emergency stop
above. To pause or restrict one café's connected account in the Stripe
dashboard:
The resolver fail-closes: every pay button hides, diners get pay-at-counter
copy, and paid history still reads paid. The board keeps working — a payment
problem never blocks the kitchen. Un-restrict and press "Check again" to
bring cards back.

## Refunds

Refunds happen in the café's Stripe dashboard, by the café, on the day if
possible (the live pilot refunds the test payment the same day). The board
follows `charge.refunded` onto the chip. There is no in-app refund in v1 —
tell the diner the café issues it from Stripe.

## What to tell a diner

- Declined: the order stays open — retry the card or pay at the counter.
- Challenge cancelled: the order stays unpaid — retry from the receipt.
- Link expired (30 minutes, or cleared by staff): place a new order or pay
  at the counter. The receipt explains this with no pay button.
- Too many tries: "wait a minute and try again" (12 attempts per
  minute per connection, `Retry-After: 60`).
- Never promise "instant" or "no fees": the money goes to the café's Stripe
  account; Eateryo never holds it.

## Testing the sweep without waiting

`EATERYO_AWAITING_TTL_MS=120000` (and
`EATERYO_AWAITING_CLEAR_AFTER_MS=30000` for the staff Clear) in the worktree
`.env.local`, then restart the dev server. Dev/test only — production
ignores both variables, so a stray value can never kill live tickets early.
