import { describe, expect, it } from "vitest";

import {
  orderReceiptFootnote,
  pickupReceiptNote,
  shouldRenderPaymentBox,
} from "../src/components/order/table-landing";
import { CARD_PAYMENT_PAUSED_COPY, fallbackCopy } from "@/features/payments/resolver";

describe("receipt payment box visibility", () => {
  it("removes the box from plain counter tickets", () => {
    expect(shouldRenderPaymentBox({ paymentProvider: null, paymentStatus: "unpaid" })).toBe(false);
    expect(shouldRenderPaymentBox({ paymentProvider: null, paymentStatus: null })).toBe(false);
    expect(shouldRenderPaymentBox({ paymentProvider: null, paymentStatus: undefined })).toBe(false);
  });

  it("keeps the box for card and stored payment states", () => {
    expect(shouldRenderPaymentBox({ paymentProvider: "stripe", paymentStatus: "unpaid" })).toBe(
      true
    );
    expect(shouldRenderPaymentBox({ paymentProvider: "stripe", paymentStatus: "pending" })).toBe(
      true
    );
    expect(shouldRenderPaymentBox({ paymentProvider: null, paymentStatus: "paid" })).toBe(true);
    expect(shouldRenderPaymentBox({ paymentProvider: null, paymentStatus: "refunded" })).toBe(true);
  });
});

describe("receipt footnote while payment is paused", () => {
  const base = { needsCard: true, isPickup: false, hasEmail: false };

  it("promises payment below only when cards are available", () => {
    expect(orderReceiptFootnote({ ...base, cardsAvailable: true })).toBe(
      "Complete payment below — the kitchen starts your order once payment goes through."
    );
  });

  it("never says complete payment below when the gate is closed", () => {
    const note = orderReceiptFootnote({ ...base, cardsAvailable: false });
    expect(note).toBe(
      "Card payment for this order is paused — ask staff to check it before paying again."
    );
    expect(note).not.toContain("Complete payment below");
  });

  it("keeps the plain table and pickup footnotes unchanged", () => {
    expect(orderReceiptFootnote({ ...base, needsCard: false, cardsAvailable: false })).toBe(
      "The kitchen sees this on their board right away. The total is confirmed when your order is prepared."
    );
    expect(
      orderReceiptFootnote({ ...base, isPickup: true, hasEmail: true, cardsAvailable: false })
    ).toBe(pickupReceiptNote(true));
  });

  it("matches the paused copy the payment read returns", () => {
    expect(fallbackCopy("gate_closed")).toBe(CARD_PAYMENT_PAUSED_COPY);
  });
});
