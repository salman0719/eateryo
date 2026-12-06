import { describe, expect, it } from "vitest";

import {
  MAX_DINER_NAME_LENGTH,
  MAX_PICKUP_PHONE_LENGTH,
  isPickupEmailValid,
  normalizeDinerName,
  normalizePickupContact,
  normalizePickupEmail,
  normalizePickupPhone,
  pickupContactProblem,
} from "@/features/pickup/details";

/**
 * The pickup contact rules (Q5): name + phone required, email optional and
 * only deciding whether a ready-email may ever be sent. These are the pure
 * rules the details form and the order route both read, so the copy is the
 * same in both places.
 */

describe("pickup contact normalization", () => {
  it("trims and collapses whitespace in the name and phone", () => {
    expect(normalizeDinerName("  Pat   Lee ")).toBe("Pat Lee");
    expect(normalizePickupPhone(" +61   400 123 456 ")).toBe("+61 400 123 456");
  });

  it("treats a blank or missing field as empty", () => {
    expect(normalizeDinerName(undefined)).toBe("");
    expect(normalizeDinerName("   ")).toBe("");
    expect(normalizePickupPhone(null)).toBe("");
  });

  it("turns a blank email into null and keeps a real one as typed", () => {
    expect(normalizePickupEmail("")).toBeNull();
    expect(normalizePickupEmail("   ")).toBeNull();
    expect(normalizePickupEmail(undefined)).toBeNull();
    expect(normalizePickupEmail("  Pat.Lee@Example.com ")).toBe("Pat.Lee@Example.com");
  });

  it("normalizes every field in one call", () => {
    expect(
      normalizePickupContact({ name: " Pat  Lee ", phone: " 0400 111 222 ", email: " " })
    ).toEqual({ name: "Pat Lee", phone: "0400 111 222", email: null });
  });
});

describe("pickup email shape", () => {
  it("accepts an address with one @ and a dotted domain", () => {
    expect(isPickupEmailValid("pat@cafe.test")).toBe(true);
    expect(isPickupEmailValid("pat.lee+pickup@mail.example.com")).toBe(true);
  });

  it("refuses a malformed address instead of guessing", () => {
    expect(isPickupEmailValid("pat")).toBe(false);
    expect(isPickupEmailValid("pat@cafe")).toBe(false);
    expect(isPickupEmailValid("@cafe.test")).toBe(false);
    expect(isPickupEmailValid("pat lee@cafe.test")).toBe(false);
  });
});

describe("pickup contact gate", () => {
  it("requires a name first, with the one sentence the form shows", () => {
    expect(pickupContactProblem({ name: "", phone: "0400 111 222", email: null })).toEqual({
      field: "name",
      message: "Add your name and phone so the order finds you — email is optional.",
    });
  });

  it("requires a phone once the name is there", () => {
    expect(pickupContactProblem({ name: "Pat Lee", phone: "", email: null })).toEqual({
      field: "phone",
      message: "Add your name and phone so the order finds you — email is optional.",
    });
  });

  it("sends a malformed email back to the email field", () => {
    expect(pickupContactProblem({ name: "Pat Lee", phone: "0400 111 222", email: "pat@" })).toEqual(
      {
        field: "email",
        message: "That email doesn’t look right — fix it or leave it empty.",
      }
    );
  });

  it("caps the name and phone instead of storing a payload", () => {
    expect(
      pickupContactProblem({
        name: "a".repeat(MAX_DINER_NAME_LENGTH + 1),
        phone: "0400",
        email: null,
      })
    ).toEqual({
      field: "name",
      message: `Keep your name to ${MAX_DINER_NAME_LENGTH} characters or fewer.`,
    });
    expect(
      pickupContactProblem({
        name: "Pat",
        phone: "0".repeat(MAX_PICKUP_PHONE_LENGTH + 1),
        email: null,
      })
    ).toEqual({
      field: "phone",
      message: `Keep the phone number to ${MAX_PICKUP_PHONE_LENGTH} characters or fewer.`,
    });
  });

  it("lets an order with name + phone and no email through", () => {
    expect(
      pickupContactProblem({ name: "Pat Lee", phone: "0400 111 222", email: null })
    ).toBeNull();
  });
});
