import { isSlug } from "@/features/publishing/slug";

import { configuredCafeRoot, isReservedCafeAddress } from "./cafe-address";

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
/**
 * Café slug for a request host on any deployment: the configured root
 * (`<slug>.<configured>`) first, then a preview-style root that sits under it
 * with a reserved label (`<slug>.preview.<configured>`, `staging`, `dev`, …).
 * That lets a preview deployment served on `preview.eateryo.com` route
 * `<slug>.preview.eateryo.com` without its own env value. Anything else stays
 * null, so an apex or an unrelated host never becomes a café.
 */
export function restaurantSlugFromHostWithRoots(
  host: string | null | undefined,
  configuredRoot: string
): string | null {
  const direct = restaurantSlugFromHost(host, configuredRoot);
  if (direct) return direct;
  const first = host?.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!first || first.startsWith("[")) return null;
  const bare = first.split(":")[0] ?? "";
  const root = configuredRoot.trim().toLowerCase().replace(/^\.+/, "").replace(/\/+$/, "");
  if (!bare || !root || !bare.endsWith(`.${root}`)) return null;
  const head = bare.slice(0, -(root.length + 1));
  const dot = head.lastIndexOf(".");
  if (dot <= 0) return null;
  const label = head.slice(dot + 1);
  if (!isReservedCafeAddress(label)) return null;
  return restaurantSlugFromHost(bare, `${label}.${root}`);
}

/**
 * The café root to build links under for a page served from `origin`: the
 * host's part after the café's own `<slug>.` when present
 * (`sunny.preview.eateryo.com` → `preview.eateryo.com`), else the configured
 * root. `cafeBaseUrl` still handles localhost and IP origins itself.
 */
export function cafeRootFromOrigin(origin: string, slug: string): string {
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    const prefix = `${slug.toLowerCase()}.`;
    if (hostname.startsWith(prefix)) {
      const root = hostname.slice(prefix.length);
      if (root) return root;
    }
  } catch {
    // Not a URL: fall back to the configured root.
  }
  return configuredCafeRoot();
}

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
  if (!sub || sub.includes(".") || isReservedCafeAddress(sub)) return null;
  return isSlug(sub) ? sub : null;
}
