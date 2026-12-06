/**
 * Pickup contact rules (slice 2), shared by the diner's details form and the
 * order route so the browser and the server cannot disagree.
 *
 * Locked rule Q5: name + phone are required, email is optional and only
 * decides whether a ready-email may ever be sent ("No email — no ready-email").
 * No other diner data is kept: no account, no saved contact, no SMS.
 *
 * The functions are pure and client-safe — no Drizzle, no server imports —
 * so the form can gate its button with the same sentence the API would
 * answer with.
 */

/** Caps are payload guards, not café rules: long enough for a real name. */
export const MAX_DINER_NAME_LENGTH = 60;
export const MAX_PICKUP_PHONE_LENGTH = 40;
export const MAX_PICKUP_EMAIL_LENGTH = 254;

export interface PickupContact {
  name: string;
  phone: string;
  /** Already normalized: null when the diner left it empty. */
  email: string | null;
}

export interface PickupContactProblem {
  /** Which field the form should mark; the API names it in the body. */
  field: "name" | "phone" | "email";
  message: string;
}

/** Trim and collapse runs of whitespace, so "  Pat   Lee " reads as typed. */
function tidy(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function normalizeDinerName(value: string | null | undefined): string {
  return typeof value === "string" ? tidy(value) : "";
}

/**
 * Phone numbers are typed by humans, so only the shape is normalized —
 * never reformatted, stripped of `+`, or validated against one country.
 */
export function normalizePickupPhone(value: string | null | undefined): string {
  return typeof value === "string" ? tidy(value) : "";
}

/** Empty (or whitespace) → null: the diner chose no ready-email. */
export function normalizePickupEmail(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** One honest check: something@something.tld, no spaces, sane length. */
export function isPickupEmailValid(value: string): boolean {
  if (value.length > MAX_PICKUP_EMAIL_LENGTH) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/**
 * The one gate for a pickup order's contact. Returns the first problem in
 * field order (name → phone → email), or null when the order may proceed.
 * The messages are the copy the diner reads, so the form shows exactly
 * what the API would answer with.
 */
export function pickupContactProblem(contact: PickupContact): PickupContactProblem | null {
  if (contact.name === "") {
    return {
      field: "name",
      message: "Add your name and phone so the order finds you — email is optional.",
    };
  }
  if (contact.name.length > MAX_DINER_NAME_LENGTH) {
    return {
      field: "name",
      message: `Keep your name to ${MAX_DINER_NAME_LENGTH} characters or fewer.`,
    };
  }
  if (contact.phone === "") {
    return {
      field: "phone",
      message: "Add your name and phone so the order finds you — email is optional.",
    };
  }
  if (contact.phone.length > MAX_PICKUP_PHONE_LENGTH) {
    return {
      field: "phone",
      message: `Keep the phone number to ${MAX_PICKUP_PHONE_LENGTH} characters or fewer.`,
    };
  }
  if (contact.email !== null && !isPickupEmailValid(contact.email)) {
    return {
      field: "email",
      message: "That email doesn’t look right — fix it or leave it empty.",
    };
  }
  return null;
}

/**
 * Normalize a raw form/body payload into the one shape the repo stores.
 * Runs the same three steps the form does, so a retry from the browser and
 * a direct POST land on identical values.
 */
export function normalizePickupContact(input: {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}): PickupContact {
  return {
    name: normalizeDinerName(input.name),
    phone: normalizePickupPhone(input.phone),
    email: normalizePickupEmail(input.email),
  };
}
