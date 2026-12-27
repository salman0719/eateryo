import { isSlug } from "@/features/publishing/slug";

/**
 * Subdomain → restaurant resolution (slice 5).
 *
 * One URL per café: `<restaurant>.<root>` carries the identity, and the path
 * stays `/` with `?mode=`/`?table=` branches. Local dev uses `localhost` as
 * the root too (`<restaurant>.localhost:<port>`), so the proxy can rewrite a
 * subdomain `/` visit onto the `/s/<slug>` diner entry. Anything that is not
 * a café subdomain (apex, reserved names, unknown hosts, bare loopback hosts)
 * resolves to null and keeps the owner app; the `/s/<slug>` path remains the
 * fallback on those loopback hosts.
 */

/** Local dev root: browsers map `*.localhost` to the dev machine. */
const LOCAL_ROOT_DOMAIN = "localhost";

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
 * café subdomain. Deployed hosts use `rootDomain`; `<slug>.localhost`
 * resolves in local dev with no root setting, while bare loopback hosts
 * (`localhost`, `127.0.0.1`, `::1`) are not café subdomains and keep the
 * `/s/<slug>` path fallback. Strips ports and `x-forwarded-host` chains,
 * lowercases, and only accepts canonical slugs — an unknown or reserved name
 * is null, so the diner entry 404s instead of guessing a café (no tenant
 * probe).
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
  let cafeRoot: string | null = null;
  if (root && bare.endsWith(`.${root}`)) cafeRoot = root;
  else if (bare.endsWith(`.${LOCAL_ROOT_DOMAIN}`)) cafeRoot = LOCAL_ROOT_DOMAIN;
  if (!cafeRoot) return null;
  const sub = bare.slice(0, -(cafeRoot.length + 1));
  if (!sub || sub.includes(".") || RESERVED_SUBDOMAINS.has(sub)) return null;
  return isSlug(sub) ? sub : null;
}
