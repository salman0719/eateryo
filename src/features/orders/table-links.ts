/**
 * Pure helpers for table links encoded in QR codes.
 *
 * A legacy table card encodes `{origin}/order?menu=<menuId>&table=<label>`
 * (new cards encode the restaurant instead). Nothing secret is in the link:
 * the page resolves the menu id to its restaurant server-side and sends
 * the diner to the table landing. A menu with no live snapshot resolves
 * to nothing, and the page says so instead of pretending the QR works.
 */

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

/**
 * Multi-menu table landing: one QR per table resolves to the café, and the
 * diner sees every currently-open menu there. The subdomain carries the
 * restaurant, so table links are query-only (`/?mode=table&table=N`).
 */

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

/**
 * Relative diner href for links rendered inside the café entry: the same
 * query as `dinerPath` without the leading slash, so the link stays inside
 * the entry on both hosts. An absolute `dinerPath` would escape the
 * loopback `/s/<slug>` entry back to the site root.
 */
export function dinerRelativeHref(query?: {
  mode?: DinerMode | null;
  table?: string | null;
}): string {
  const path = dinerPath(query);
  return path.startsWith("/") ? path.slice(1) || "./" : path;
}

/** Absolute diner URL on a café origin (subdomain in prod, `/s/<slug>` in dev). */
export function dinerUrl(
  cafeBaseUrl: string,
  query?: { mode?: DinerMode | null; table?: string | null }
): string {
  return `${cafeBaseUrl.replace(/\/+$/, "")}${dinerPath(query)}`;
}

/** True when a URL hostname is an IP literal (IPv4 dotted quad or IPv6 in brackets). */
function isIpHostname(hostname: string): boolean {
  if (hostname.startsWith("[") && hostname.endsWith("]")) return true;
  const parts = hostname.split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/**
 * The café origin a QR card encodes. On a `localhost` host the slug is a
 * `.localhost` subdomain too (`http://<slug>.localhost:<port>`), keeping the
 * port so local dev matches production's shape. Any IP host (loopback or LAN,
 * e.g. `127.0.0.1`, `::1`, `192.168.1.107`) has no subdomains, so the
 * `/s/<slug>` path entry stands in there — and keeps phone testing on a LAN
 * address working. Deployed hosts use the configured root domain
 * (`https://<slug>.<root>`).
 */
export function cafeBaseUrl(origin: string, slug: string, rootDomain: string): string {
  const base = origin.replace(/\/+$/, "");
  try {
    const parsed = new URL(base);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "localhost" || hostname.endsWith(".localhost")) {
      const port = parsed.port ? `:${parsed.port}` : "";
      return `${parsed.protocol}//${slug.toLowerCase()}.localhost${port}`;
    }
    if (isIpHostname(hostname)) return `${base}/s/${encodeURIComponent(slug)}`;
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
