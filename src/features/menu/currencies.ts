/**
 * The ten most-used currencies offered in the menu editor, so owners pick
 * from a short list instead of typing a free-form code or symbol.
 *
 * Values stay ISO codes, matching what the schema already stores for most
 * menus ("USD", "€" predates this and keeps rendering as-is).
 */
export interface PopularCurrency {
  code: string;
  label: string;
}

/** Single-currency mode: only the Australian dollar is offered, so the
 * currency selects render disabled on AUD and prices print "$" (no one
 * needs disambiguating when there is exactly one currency). Flip to false
 * to re-open the full top-10 list with per-code symbols ("A$"). */
export const AUD_ONLY = true;

/** Display symbol per ISO code. Codes without a common symbol (CHF) map
 * to themselves; anything unlisted (legacy symbols like "$" or "€")
 * passes through unchanged, so prices print an icon when there is one. */
export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "\u20AC",
  GBP: "\u00A3",
  JPY: "\u00A5",
  CAD: "CA$",
  AUD: "A$",
  CNY: "CN\u00A5",
  INR: "\u20B9",
  MXN: "MX$",
};

/** Icon for a stored currency code ("AUD" -> "$" while AUD_ONLY, else
 * "A$"); null/"" stays "". */
export function displayCurrency(code: string | null): string {
  if (!code) return "";
  if (AUD_ONLY && code.toUpperCase() === "AUD") return "$";
  return CURRENCY_SYMBOLS[code.toUpperCase()] ?? code;
}

export const POPULAR_CURRENCIES: readonly PopularCurrency[] = [
  { code: "USD", label: "USD — US Dollar ($)" },
  { code: "EUR", label: "EUR — Euro (€)" },
  { code: "GBP", label: "GBP — British Pound (£)" },
  { code: "JPY", label: "JPY — Japanese Yen (¥)" },
  { code: "CAD", label: "CAD — Canadian Dollar (CA$)" },
  { code: "AUD", label: "AUD — Australian Dollar (A$)" },
  { code: "CHF", label: "CHF — Swiss Franc" },
  { code: "CNY", label: "CNY — Chinese Yuan (CN¥)" },
  { code: "INR", label: "INR — Indian Rupee (₹)" },
  { code: "MXN", label: "MXN — Mexican Peso (MX$)" },
];
