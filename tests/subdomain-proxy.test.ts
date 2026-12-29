import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { FEATURE_PREVIEW_COOKIE } from "@/features/flags/registry";
import { proxy } from "../src/proxy";

/**
 * Slice 5 proxy: a café subdomain root (`<slug>.eateryo.com/` in production,
 * `<slug>.localhost:<port>/` in local dev) rewrites onto the diner entry
 * (`/s/<slug>`) with the query intact. Everything else — apex, reserved
 * names, bare loopback, deeper paths — passes through to the owner app.
 * The `?ff=` preview cookie persists on rewritten roots too.
 */

function subdomainRequest(path: string, host: string): NextRequest {
  return new NextRequest(`https://${host}${path}`, { headers: { host } });
}

function localRequest(path: string, host: string): NextRequest {
  return new NextRequest(`http://${host}${path}`, { headers: { host } });
}

describe("proxy subdomain diner rewrite", () => {
  it("rewrites a café subdomain root onto /s/<slug> with the query intact", async () => {
    const response = await proxy(
      subdomainRequest("/?mode=table&table=3", "sunny-side.eateryo.com")
    );
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "https://sunny-side.eateryo.com/s/sunny-side?mode=table&table=3"
    );
  });

  it("rewrites a preview café subdomain root onto /s/<slug>", async () => {
    const response = await proxy(
      subdomainRequest("/?mode=table&table=3", "sunny-side.preview.eateryo.com")
    );
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "https://sunny-side.preview.eateryo.com/s/sunny-side?mode=table&table=3"
    );
  });

  it("leaves a preview apex and other nested hosts alone", async () => {
    for (const host of ["preview.eateryo.com", "a.b.eateryo.com", "eateryo.vercel.app"]) {
      const response = await proxy(subdomainRequest("/", host));
      expect(response.headers.get("x-middleware-rewrite"), host).toBeNull();
    }
  });

  it("rewrites a local café subdomain root onto /s/<slug> with port and query intact", async () => {
    const response = await proxy(
      localRequest("/?mode=table&table=3", "duck-fat-bistro.localhost:3200")
    );
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "http://duck-fat-bistro.localhost:3200/s/duck-fat-bistro?mode=table&table=3"
    );
  });

  it("leaves the apex, reserved names, and deeper paths alone", async () => {
    for (const [path, host] of [
      ["/", "eateryo.com"],
      ["/", "www.eateryo.com"],
      ["/", "api.eateryo.com"],
      ["/menus", "sunny-side.eateryo.com"],
      ["/api/orders", "sunny-side.eateryo.com"],
      ["/", "localhost:3200"],
      ["/", "127.0.0.1:3200"],
      ["/", "192.168.1.107:3200"],
    ] as const) {
      const response = await proxy(subdomainRequest(path, host));
      expect(response.headers.get("x-middleware-rewrite"), `${host}${path}`).toBeNull();
    }
  });

  it("keeps the /s/<slug> path fallback serving directly on local and LAN hosts", async () => {
    for (const [path, host] of [
      ["/s/duck-fat-bistro", "localhost:3200"],
      ["/s/duck-fat-bistro?mode=pickup", "127.0.0.1:3200"],
      ["/s/duck-fat-bistro", "duck-fat-bistro.localhost:3200"],
      ["/s/duck-fat-bistro?mode=table&table=3", "192.168.1.107:3200"],
    ] as const) {
      const response = await proxy(localRequest(path, host));
      expect(response.headers.get("x-middleware-rewrite"), `${host}${path}`).toBeNull();
    }
  });

  it("still sets the preview cookie when a rewrite fires", async () => {
    const response = await proxy(subdomainRequest("/?ff=assistant", "sunny-side.eateryo.com"));
    expect(response.headers.get("x-middleware-rewrite")).toContain("/s/sunny-side");
    expect(response.cookies.get(FEATURE_PREVIEW_COOKIE)?.value).toBe("assistant");
  });

  it("echoes the request id on a rewritten response", async () => {
    const response = await proxy(subdomainRequest("/", "sunny-side.eateryo.com"));
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{8,}/i);
  });
});
