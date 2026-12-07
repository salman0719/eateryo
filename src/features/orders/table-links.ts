/**
 * Pure helpers for table links encoded in QR codes.
 *
 * A legacy table card encodes `{origin}/order?menu=<menuId>&table=<label>`
 * (new cards encode the restaurant instead). Nothing secret is in the link:
 * the page resolves the menu id to its restaurant server-side and sends
 * the diner to the table landing. A menu with no live snapshot resolves
 * to nothing, and the page says so instead of pretending the QR works.
 */

export const TABLE_ORDER_PATH = "/order";

/** Max label length keeps QR codes scannable and table cards readable. */
export const MAX_TABLE_LABEL_LENGTH = 24;

/** Max cards on one sheet; keeps the grid and QR payloads sane. */
export const MAX_TABLES = 40;

export interface TableLink {
  menuId: string;
  tableLabel: string;
}

export function normalizeTableLabel(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed || trimmed.length > MAX_TABLE_LABEL_LENGTH) return null;
  return trimmed;
}

/**
 * A table label as a guest should read it. Labels carry whatever the staff
 * typed ("Table 3", "3", "Patio 2"), so never paste "Table" in front of
 * one that already names the table: a bare number gets the prefix, a
 * descriptive label is shown verbatim.
 */
export function formatTableLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "Table";
  return /^\d+$/.test(trimmed) ? `Table ${trimmed}` : trimmed;
}

/** A URL as printed on a card: scheme stripped, spaces decoded for typing. */
export function displayTableUrl(url: string): string {
  return url
    .replace(/^https?:\/\//, "")
    .replace(/\+/g, " ")
    .replace(/%20/gi, " ");
}

/** Default labels for a dining room: "1".."12" or "Table 1".."Table 12". */
export function defaultTableLabels(count: number, prefix = ""): string[] {
  const safe = Number.isFinite(count) ? Math.min(Math.max(Math.trunc(count), 1), 60) : 1;
  return Array.from({ length: safe }, (_, index) =>
    prefix ? `${prefix} ${index + 1}` : String(index + 1)
  );
}

/**
 * Clean an explicitly typed list ("Patio 1", "Bar", …): trim, drop blanks
 * and overlong entries, de-duplicate while keeping order, cap length.
 */
export function sanitizeTableLabels(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const value of values) {
    const label = normalizeTableLabel(value);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    clean.push(label);
    if (clean.length >= MAX_TABLES) break;
  }
  return clean;
}

export function tableOrderPath(menuId: string, tableLabel: string): string {
  const params = new URLSearchParams({ menu: menuId, table: tableLabel });
  return `${TABLE_ORDER_PATH}?${params.toString()}`;
}

export function tableOrderUrl(origin: string, menuId: string, tableLabel: string): string {
  // Trim trailing slashes on the origin only; the path is fixed.
  const base = origin.replace(/\/+$/, "");
  return `${base}${tableOrderPath(menuId, tableLabel)}`;
}

/**
 * Multi-menu table landing: one QR per table resolves to the
 * restaurant, and the diner sees every currently-open menu there. The table
 * label is path-encoded so names like "Patio 2" survive the QR payload.
 *
 * Legacy shape (slice 5 mints no new ones): the subdomain diner entry below
 * is the canonical pattern — the subdomain carries the restaurant, so table
 * links are query-only (`/?mode=table&table=N`).
 */
export function restaurantTablePath(restaurantSlug: string, tableLabel: string): string {
  return `/r/${restaurantSlug}/t/${encodeURIComponent(tableLabel)}`;
}

/** The diner mode carried by the subdomain entry (`/`). */
export type DinerMode = "pickup" | "table";

/**
 * Canonical diner path on a café origin (slice 5): the subdomain names the
 * restaurant, so the path is always `/` and the mode travels in the query.
 * A bare `/` is the chooser; `?mode=table&table=N` is a table QR entry.
 * A table label is only kept for `mode=table` — pickup needs no table, and
 * an unparseable label falls back to the mode alone (the page then asks).
 */
export function dinerPath(query?: { mode?: DinerMode | null; table?: string | null }): string {
  const mode = query?.mode === "pickup" || query?.mode === "table" ? query.mode : null;
  const params = new URLSearchParams();
  if (mode) params.set("mode", mode);
  const table = mode === "table" ? normalizeTableLabel(query?.table ?? null) : null;
  if (table) params.set("table", table);
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

/** Absolute diner URL on a café origin (subdomain in prod, `/s/<slug>` in dev). */
export function dinerUrl(
  cafeBaseUrl: string,
  query?: { mode?: DinerMode | null; table?: string | null }
): string {
  return `${cafeBaseUrl.replace(/\/+$/, "")}${dinerPath(query)}`;
}

/**
 * The café origin a QR card encodes. In production the slug is the
 * subdomain (`https://<slug>.<root>`); on a loopback dev origin there is no
 * subdomain, so the `/s/<slug>` path entry stands in and serves the same
 * chooser/mode branches.
 */
export function cafeBaseUrl(origin: string, slug: string, rootDomain: string): string {
  const base = origin.replace(/\/+$/, "");
  try {
    const parsed = new URL(base);
    const hostname = parsed.hostname.toLowerCase();
    const loopback =
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]";
    if (loopback) return `${base}/s/${encodeURIComponent(slug)}`;
    return `${parsed.protocol}//${slug.toLowerCase()}.${rootDomain.toLowerCase().replace(/^\.+/, "")}`;
  } catch {
    return base;
  }
}

/** The table QR payload (slice 5): per-table `?mode=table&table=N` on the café origin. */
export function cafeTableUrl(
  origin: string,
  slug: string,
  tableLabel: string,
  rootDomain: string
): string {
  return dinerUrl(cafeBaseUrl(origin, slug, rootDomain), { mode: "table", table: tableLabel });
}

export function restaurantTableUrl(
  origin: string,
  restaurantSlug: string,
  tableLabel: string
): string {
  return `${origin.replace(/\/+$/, "")}${restaurantTablePath(restaurantSlug, tableLabel)}`;
}

/**
 * Server-backed table link: the published menu's own address, so a
 * QR code works on any phone instead of only the browser holding the menu.
 * The address is scoped to the café (`/r/<restaurant>/m/<menu>`), the same
 * shape the publish panel shares.
 */
export function publicTableOrderPath(
  restaurantSlug: string,
  menuSlug: string,
  tableLabel: string
): string {
  const params = new URLSearchParams({ table: tableLabel });
  return `/r/${encodeURIComponent(restaurantSlug)}/m/${encodeURIComponent(menuSlug)}/order?${params.toString()}`;
}

export function publicTableOrderUrl(
  origin: string,
  restaurantSlug: string,
  menuSlug: string,
  tableLabel: string
): string {
  return `${origin.replace(/\/+$/, "")}${publicTableOrderPath(restaurantSlug, menuSlug, tableLabel)}`;
}

/** Read `menu`/`table` from a query object or URLSearchParams. */
export function parseTableLink(
  params: URLSearchParams | Record<string, string | string[] | undefined>
): TableLink | null {
  const get = (key: string): string | null => {
    if (params instanceof URLSearchParams) return params.get(key);
    const value = params[key];
    return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
  };
  const menuId = get("menu")?.trim();
  const tableLabel = normalizeTableLabel(get("table"));
  if (!menuId || !tableLabel) return null;
  return { menuId, tableLabel };
}
