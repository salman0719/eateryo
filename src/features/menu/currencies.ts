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
