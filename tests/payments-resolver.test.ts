import { describe, expect, it } from "vitest";

import {
  CARD_PAYMENT_PAUSED_COPY,
  fallbackCopy,
  isCardReady,
  isOnlineCardReady,
  resolveCheckout,
} from "@/features/payments/resolver";

/**
 * Commit 2 gate table: every "why is there no pay button?" answer in one
 * pure function, so the card, the diner button and the return page cannot
 * disagree.
 */

const ACTIVE = { status: "active", chargesEnabled: true, currency: "AUD" };
const ORDER = { currency: "AUD", totalCents: 1350 };

describe("resolveCheckout", () => {
  it("forces the counter with gate_closed before any account or order check", () => {
    expect(
      resolveCheckout({ mode: "online", account: ACTIVE, order: ORDER, gateOpen: false })
    ).toEqual({ mode: "at_venue", reason: "gate_closed" });
    expect(
      resolveCheckout({
        mode: "online",
        account: null,
        order: { currency: null, totalCents: null },
        gateOpen: false,
      })
    ).toEqual({ mode: "at_venue", reason: "gate_closed" });
  });

  it("keeps the existing readiness rules with the gate explicitly open", () => {
    expect(
      resolveCheckout({ mode: "online", account: ACTIVE, order: ORDER, gateOpen: true })
    ).toEqual({ mode: "online", reason: "ready" });
    expect(
      resolveCheckout({
        mode: "online",
        account: { ...ACTIVE, status: "pending" },
        order: ORDER,
        gateOpen: true,
      })
    ).toEqual({ mode: "at_venue", reason: "provider_pending" });
    expect(
      resolveCheckout({
        mode: "online",
        account: ACTIVE,
        order: { ...ORDER, totalCents: null },
        gateOpen: true,
      })
    ).toEqual({ mode: "at_venue", reason: "unpriced_lines" });
    expect(
      resolveCheckout({
        mode: "online",
        account: ACTIVE,
        order: { ...ORDER, currency: "USD" },
        gateOpen: true,
      })
    ).toEqual({ mode: "at_venue", reason: "currency_unsupported" });
  });

  it("gives the paused receipt copy for a closed gate", () => {
    expect(fallbackCopy("gate_closed")).toBe(CARD_PAYMENT_PAUSED_COPY);
    expect(CARD_PAYMENT_PAUSED_COPY).toContain(
      "Payment pending — card payment is paused right now"
    );
    expect(CARD_PAYMENT_PAUSED_COPY).toContain("pay at the counter");
  });

  it("takes no provider as pay-at-the-counter", () => {
    expect(resolveCheckout({ mode: "at_venue", account: null, order: ORDER })).toEqual({
      mode: "at_venue",
      reason: "no_provider",
    });
  });

  it("reaches online only when active, chosen, priced, AUD and above the minimum", () => {
    expect(resolveCheckout({ mode: "online", account: ACTIVE, order: ORDER })).toEqual({
      mode: "online",
      reason: "ready",
    });
  });

  it("keeps an explicit counter choice at the counter", () => {
    expect(resolveCheckout({ mode: "at_venue", account: ACTIVE, order: ORDER })).toEqual({
      mode: "at_venue",
      reason: "not_connected",
    });
  });

  it("forces pending and restricted accounts to the counter", () => {
    expect(
      resolveCheckout({
        mode: "online",
        account: { ...ACTIVE, status: "pending" },
        order: ORDER,
      })
    ).toEqual({ mode: "at_venue", reason: "provider_pending" });
    expect(
      resolveCheckout({
        mode: "online",
        account: { ...ACTIVE, status: "restricted" },
        order: ORDER,
      })
    ).toEqual({ mode: "at_venue", reason: "provider_restricted" });
  });

  it("never guesses a currency: null or symbol-only falls back", () => {
    expect(
      resolveCheckout({ mode: "online", account: ACTIVE, order: { ...ORDER, currency: null } })
    ).toEqual({ mode: "at_venue", reason: "currency_unknown" });
    expect(
      resolveCheckout({ mode: "online", account: ACTIVE, order: { ...ORDER, currency: "USD" } })
    ).toEqual({ mode: "at_venue", reason: "currency_unsupported" });
  });

  it("reports card readiness before an order exists, for the pickup copy", () => {
    expect(isCardReady(null)).toBe(false);
    expect(isCardReady(ACTIVE)).toBe(true);
    expect(isCardReady({ ...ACTIVE, status: "pending" })).toBe(false);
    expect(isCardReady({ ...ACTIVE, chargesEnabled: false })).toBe(false);
    expect(isCardReady({ ...ACTIVE, currency: "USD" })).toBe(false);
    expect(isCardReady({ ...ACTIVE, currency: null })).toBe(false);
  });

  it("needs the global switch on: an active Stripe row with mode off is not card-ready", () => {
    expect(isOnlineCardReady(null)).toBe(false);
    expect(isOnlineCardReady({ mode: "online", ...ACTIVE })).toBe(true);
    // The reported bug: `Turn off` keeps the Stripe row active with
    // `mode: at_venue`, so readiness alone still reads as ready.
    expect(isOnlineCardReady({ mode: "at_venue", ...ACTIVE })).toBe(false);
    expect(isOnlineCardReady({ mode: null, ...ACTIVE })).toBe(false);
    expect(isOnlineCardReady({ mode: "online", ...ACTIVE, status: "pending" })).toBe(false);
  });

  it("refuses unpriced orders and amounts below the card minimum", () => {
    expect(
      resolveCheckout({ mode: "online", account: ACTIVE, order: { ...ORDER, totalCents: null } })
    ).toEqual({ mode: "at_venue", reason: "unpriced_lines" });
    expect(
      resolveCheckout({ mode: "online", account: ACTIVE, order: { ...ORDER, totalCents: 30 } })
    ).toEqual({ mode: "at_venue", reason: "amount_too_small" });
  });
});
