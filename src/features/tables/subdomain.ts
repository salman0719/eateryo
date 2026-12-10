import { isSlug } from "@/features/publishing/slug";

/**
 * Subdomain → restaurant resolution (slice 5).
 *
 * One URL per café: `<restaurant>.eateryo.com` carries the identity, and the
 * path stays `/` with `?mode=`/`?table=` branches. The proxy uses this to
 * rewrite a subdomain `/` visit onto the `/s/<slug>` diner entry; anything
 * that is not a café subdomain (apex, reserved names, unknown hosts,
 * loopback dev) resolves to null and keeps the owner app.
 */

/** Subdomains that are product surfaces, never a café. */
const RESERVED_SUBDOMAINS = new Set([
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

/**
 * The restaurant slug for a request host, or null when the host is not a
 * café subdomain. Strips ports and `x-forwarded-host` chains, lowercases,
 * and only accepts canonical slugs — an unknown or reserved name is null, so
 * the diner entry 404s instead of guessing a café (no tenant probe).
 */
export function restaurantSlugFromHost(
  host: string | null | undefined,
  rootDomain: string
): string | null {
  if (!host) return null;
  const first = host.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!first || first.startsWith("[")) return null;
  const bare = first.split(":")[0] ?? "";
  if (!bare) return null;
  if (bare === "localhost" || bare === "127.0.0.1" || bare === "::1") return null;
  const root = rootDomain.trim().toLowerCase().replace(/^\.+/, "").replace(/\/+$/, "");
  if (!root || bare === root) return null;
  if (!bare.endsWith(`.${root}`)) return null;
  const sub = bare.slice(0, -(root.length + 1));
  if (!sub || sub.includes(".") || RESERVED_SUBDOMAINS.has(sub)) return null;
  return isSlug(sub) ? sub : null;
}
