import { NextResponse, type NextRequest } from "next/server";
import { configuredCafeRoot } from "@/features/tables/cafe-address";
import { restaurantSlugFromHostWithRoots } from "@/features/tables/subdomain";

import {
  FEATURE_PREVIEW_COOKIE,
  FEATURE_PREVIEW_HEADER,
  FEATURE_PREVIEW_PARAM,
  FEATURE_PREVIEW_TTL_SECONDS,
  mergeFeaturePreviewKeys,
} from "@/features/flags/registry";
import { sanitizeRequestId } from "@/lib/observability/log";

/**
 * Proxy (Next 16's renamed middleware) — one job:
 *
 * Attach a request id. Every server log line for this request carries it,
 * and it is echoed on the response, so a user can screenshot `x-request-id`
 * from the network tab and we can find the exact failure. An inbound id is
 * reused only when it looks like an id (see `sanitizeRequestId`) —
 * otherwise a hostile header could inject arbitrary text into our logs.
 *
 * Session checks stay in the routes that own them (the docs are explicit that
 * proxy is not an authorization layer).
 *
 * Feature previews are the one exception to "proxy does no product logic":
 * it translates `?ff=<flag>` into the HttpOnly preview cookie and a request
 * header, so the server-side flag evaluation on this same request already
 * sees the preview. It still only forwards known flag names; the actual
 * access check remains in the routes.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const requestId = sanitizeRequestId(request.headers.get("x-request-id")) ?? crypto.randomUUID();

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  const rawPreview = request.nextUrl.searchParams.getAll(FEATURE_PREVIEW_PARAM).join(",");
  const preview = mergeFeaturePreviewKeys(
    request.cookies.get(FEATURE_PREVIEW_COOKIE)?.value ?? null,
    rawPreview
  );

  if (rawPreview.length > 0) {
    // Empty is meaningful: it makes `?ff=off` take effect on this request.
    requestHeaders.set(FEATURE_PREVIEW_HEADER, preview.keys.join(","));
  } else {
    // Never trust a browser-supplied preview header.
    requestHeaders.delete(FEATURE_PREVIEW_HEADER);
  }

  // One URL per café (slice 5): `<slug>.eateryo.com/` in production and
  // `<slug>.localhost:<port>/` in local dev are the diner entry, so rewrite
  // them onto `/s/<slug>` with the query intact (the slug already resolved
  // from the host — no tenant probe). Every other host (apex, reserved
  // subdomains, bare loopback) keeps the owner app, and `/s/<slug>` remains
  // the fallback on those loopback hosts. The rewrite shares the response
  // path below, so `?ff=` preview cookies persist on café roots exactly like
  // everywhere else.
  let rewriteTo: URL | null = null;
  if (request.method === "GET" || request.method === "HEAD") {
    // The helper strips `x-forwarded-host` chains, ports, and case itself.
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    const slug = restaurantSlugFromHostWithRoots(host, configuredCafeRoot());
    if (slug && request.nextUrl.pathname === "/") {
      rewriteTo = request.nextUrl.clone();
      rewriteTo.pathname = `/s/${slug}`;
    }
  }

  const response = rewriteTo
    ? NextResponse.rewrite(rewriteTo, { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("x-request-id", requestId);

  if (rawPreview.length > 0 && preview.keys.length > 0) {
    response.cookies.set(FEATURE_PREVIEW_COOKIE, preview.keys.join(","), {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: FEATURE_PREVIEW_TTL_SECONDS,
    });
  } else if (rawPreview.length > 0 && preview.clear) {
    response.cookies.delete(FEATURE_PREVIEW_COOKIE);
  }

  return response;
}

export const config = {
  /**
   * Skip static assets: they need no id, and matching every file would put a
   * function invocation in front of every image.
   */
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp|ico|css|js|woff2?)$).*)",
  ],
};
