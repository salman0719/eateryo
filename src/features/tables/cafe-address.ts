import { z } from "zod";

import { MENU_SLUG_PATTERN, SLUG_MAX_LENGTH } from "@/features/publishing/schema";

/**
 * The owner-chosen café address rules, shared by the browser and the server.
 *
 * A café address is the subdomain in `<address>.<root>`. It follows the same
 * shape as a menu slug (lowercase ASCII, single hyphens, at most
 * `SLUG_MAX_LENGTH` characters), plus one extra rule: names that belong to a
 * product surface (`www`, `app`, `api`, `admin`, …) can never be a café.
 *
 * The browser uses `suggestCafeAddress`, `normalizeCafeAddressInput` and
 * `checkCafeAddress` to fill the address from the café name and show a hint;
 * the server re-checks everything with `cafeAddressSchema`, so a client can
 * never claim a reserved or malformed address.
 */

/** Characters that NFKD leaves behind as combining marks. */
const COMBINING_MARKS = /\p{Diacritic}/gu;

/** Subdomains that are product surfaces, never a café. */
export const RESERVED_CAFE_ADDRESSES: ReadonlySet<string> = new Set([
  "www",
  "app",
  "api",
  "admin",
  "static",
  "assets",
  "mail",
  "blog",
  "help",
  "status",
  "dev",
  "staging",
  "preview",
]);

export function isReservedCafeAddress(value: string): boolean {
  return RESERVED_CAFE_ADDRESSES.has(value.trim().toLowerCase());
}

/** Server-side rule for a café address (format, length, reserved names). */
export const cafeAddressSchema = z
  .string()
  .trim()
  .min(1, "Type an address, or use the suggestion below.")
  .max(SLUG_MAX_LENGTH, `Keep the address to ${SLUG_MAX_LENGTH} characters or fewer.`)
  .regex(MENU_SLUG_PATTERN, "Use lowercase letters, numbers, and single hyphens.")
  .refine((value) => !isReservedCafeAddress(value), "That address is reserved. Pick another.");

/**
 * The address suggested from a café name: "Duck Fat Bistro" becomes
 * "duck-fat-bistro". Unlike a menu slug there is no "menu" fallback — a name
 * with no usable characters suggests nothing, so the owner types an address.
 */
export function suggestCafeAddress(name: string): string {
  const normalized = name
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized.slice(0, SLUG_MAX_LENGTH).replace(/-+$/g, "");
}

/**
 * Clean an address while the owner types: lowercase, gaps become single
 * hyphens, no leading or doubled hyphens, cut at the maximum length. A
 * trailing hyphen is kept so the hint can ask for a letter or number.
 */
export function normalizeCafeAddressInput(value: string): string {
  return value
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, SLUG_MAX_LENGTH);
}

export type CafeAddressStatus =
  "ok" | "empty" | "trailing_hyphen" | "too_long" | "format" | "reserved" | "taken" | "same";

export interface CafeAddressCheck {
  status: CafeAddressStatus;
  /** One short line the field shows under the input. */
  message: string;
}

/**
 * Check one café address. `taken` is the server's answer about other cafés;
 * `current` is the café's own live address, which is never "taken".
 */
export function checkCafeAddress(
  value: string,
  options: { current?: string | null; taken?: boolean } = {}
): CafeAddressCheck {
  const address = value.trim();
  if (!address) {
    return { status: "empty", message: "Type an address, or use the suggestion below." };
  }
  if (address.endsWith("-")) {
    return { status: "trailing_hyphen", message: "End the address with a letter or number." };
  }
  if (address.length > SLUG_MAX_LENGTH) {
    return {
      status: "too_long",
      message: `Keep the address to ${SLUG_MAX_LENGTH} characters or fewer.`,
    };
  }
  if (!MENU_SLUG_PATTERN.test(address)) {
    return { status: "format", message: "Use lowercase letters, numbers, and single hyphens." };
  }
  if (isReservedCafeAddress(address)) {
    return { status: "reserved", message: "That address is reserved. Pick another." };
  }
  if (options.taken) {
    return { status: "taken", message: "That address is already used by another café." };
  }
  if (options.current && address === options.current) {
    return { status: "same", message: "This is already your café’s address." };
  }
  return { status: "ok", message: "Available — this address is free." };
}
