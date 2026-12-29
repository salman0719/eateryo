import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DinerChooser, TablePick } from "../src/components/order/diner-chooser";
import { cafeBaseUrl, cafeTableUrl, dinerPath, dinerUrl } from "../src/features/orders/table-links";
import {
  cafeRootFromOrigin,
  restaurantSlugFromHost,
  restaurantSlugFromHostWithRoots,
} from "../src/features/tables/subdomain";
import { cafeRootFromHost } from "../src/features/tables/cafe-address";

/**
 * Slice 5: the subdomain diner entry. The subdomain names the café, so table
 * links are query-only (`/?mode=table&table=N`); the chooser and table pick
 * link relatively and never mint `/r/` addresses.
 */

describe("dinerPath", () => {
  it("is the bare chooser with no query", () => {
    expect(dinerPath()).toBe("/");
    expect(dinerPath({})).toBe("/");
    expect(dinerPath({ mode: null, table: "3" })).toBe("/");
  });

  it("builds the pickup and table entries", () => {
    expect(dinerPath({ mode: "pickup" })).toBe("/?mode=pickup");
    expect(dinerPath({ mode: "table" })).toBe("/?mode=table");
    expect(dinerPath({ mode: "table", table: "3" })).toBe("/?mode=table&table=3");
  });

  it("encodes descriptive labels and drops bad ones", () => {
    expect(dinerPath({ mode: "table", table: "Patio 2" })).toBe("/?mode=table&table=Patio+2");
    expect(dinerPath({ mode: "table", table: "   " })).toBe("/?mode=table");
  });

  it("ignores a table label on the pickup path", () => {
    expect(dinerPath({ mode: "pickup", table: "3" })).toBe("/?mode=pickup");
  });
});

describe("cafeBaseUrl", () => {
  it("puts the slug on the subdomain in production", () => {
    expect(cafeBaseUrl("https://eateryo.com", "sunny-side", "eateryo.com")).toBe(
      "https://sunny-side.eateryo.com"
    );
  });

  it("puts the slug on a .localhost subdomain and keeps the port", () => {
    expect(cafeBaseUrl("http://localhost:3200", "sunny-side", "eateryo.com")).toBe(
      "http://sunny-side.localhost:3200"
    );
    expect(cafeBaseUrl("http://localhost:3200/", "sunny-side", "eateryo.com")).toBe(
      "http://sunny-side.localhost:3200"
    );
    expect(cafeBaseUrl("http://sunny-side.localhost:3200", "sunny-side", "eateryo.com")).toBe(
      "http://sunny-side.localhost:3200"
    );
    expect(cafeBaseUrl("http://other.localhost:3200", "sunny-side", "eateryo.com")).toBe(
      "http://sunny-side.localhost:3200"
    );
  });

  it("keeps the /s/<slug> path entry on IP origins, including LAN addresses", () => {
    expect(cafeBaseUrl("http://127.0.0.1:3200/", "sunny-side", "eateryo.com")).toBe(
      "http://127.0.0.1:3200/s/sunny-side"
    );
    expect(cafeBaseUrl("http://[::1]:3200", "sunny-side", "eateryo.com")).toBe(
      "http://[::1]:3200/s/sunny-side"
    );
    expect(cafeBaseUrl("http://192.168.1.107:3200", "sunny-side", "eateryo.com")).toBe(
      "http://192.168.1.107:3200/s/sunny-side"
    );
    expect(cafeBaseUrl("http://192.168.1.107:3200/", "sunny-side", "eateryo.com")).toBe(
      "http://192.168.1.107:3200/s/sunny-side"
    );
    expect(cafeBaseUrl("http://[fd00::1]:3200", "sunny-side", "eateryo.com")).toBe(
      "http://[fd00::1]:3200/s/sunny-side"
    );
  });

  it("builds table QR payloads per table", () => {
    expect(cafeTableUrl("https://eateryo.com", "sunny-side", "3", "eateryo.com")).toBe(
      "https://sunny-side.eateryo.com/?mode=table&table=3"
    );
    expect(cafeTableUrl("http://localhost:3200", "sunny-side", "Patio 2", "eateryo.com")).toBe(
      "http://sunny-side.localhost:3200/?mode=table&table=Patio+2"
    );
    expect(cafeTableUrl("http://127.0.0.1:3200", "sunny-side", "Patio 2", "eateryo.com")).toBe(
      "http://127.0.0.1:3200/s/sunny-side/?mode=table&table=Patio+2"
    );
    expect(cafeTableUrl("http://192.168.1.107:3200", "sunny-side", "Patio 2", "eateryo.com")).toBe(
      "http://192.168.1.107:3200/s/sunny-side/?mode=table&table=Patio+2"
    );
  });

  it("prefixes diner paths onto a café base without doubling slashes", () => {
    expect(dinerUrl("https://sunny-side.eateryo.com/", { mode: "pickup" })).toBe(
      "https://sunny-side.eateryo.com/?mode=pickup"
    );
  });
});

describe("restaurantSlugFromHost", () => {
  const root = "eateryo.com";

  it("resolves a café subdomain and lowercases it", () => {
    expect(restaurantSlugFromHost("sunny-side.eateryo.com", root)).toBe("sunny-side");
    expect(restaurantSlugFromHost("Sunny-Side.Eateryo.COM:443", root)).toBe("sunny-side");
  });

  it("takes the first host behind a proxy chain", () => {
    expect(restaurantSlugFromHost("sunny-side.eateryo.com, edge.example", root)).toBe("sunny-side");
  });

  it("resolves café subdomains of localhost with or without an explicit root", () => {
    expect(restaurantSlugFromHost("duck-fat-bistro.localhost:3200", root)).toBe("duck-fat-bistro");
    expect(restaurantSlugFromHost("duck-fat-bistro.localhost:3200", "localhost")).toBe(
      "duck-fat-bistro"
    );
    expect(restaurantSlugFromHost("DUCK-FAT-BISTRO.LOCALHOST:3200", root)).toBe("duck-fat-bistro");
  });

  it("rejects the apex, reserved names, and nested subdomains", () => {
    expect(restaurantSlugFromHost("eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHost("www.eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHost("api.eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHost("app.eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHost("a.b.eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHost("www.localhost", root)).toBeNull();
    expect(restaurantSlugFromHost("a.b.localhost", root)).toBeNull();
  });

  it("rejects bare loopback, unknown hosts, and non-slugs", () => {
    expect(restaurantSlugFromHost("localhost:3200", root)).toBeNull();
    expect(restaurantSlugFromHost("127.0.0.1:3200", root)).toBeNull();
    expect(restaurantSlugFromHost("evil.example", root)).toBeNull();
    expect(restaurantSlugFromHost("not a slug.eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHost(null, root)).toBeNull();
    expect(restaurantSlugFromHost("", root)).toBeNull();
  });
});

describe("dynamic café root", () => {
  it("follows the host the app is served from", () => {
    expect(cafeRootFromHost("eateryo.com")).toBe("eateryo.com");
    expect(cafeRootFromHost("www.eateryo.com")).toBe("eateryo.com");
    expect(cafeRootFromHost("preview.eateryo.com")).toBe("preview.eateryo.com");
    expect(cafeRootFromHost("localhost:3200")).toBe("localhost");
    expect(cafeRootFromHost("duck-fat.localhost:3200")).toBe("localhost");
    expect(cafeRootFromHost("127.0.0.1:3200")).toBeNull();
    expect(cafeRootFromHost("192.168.1.107:3200")).toBeNull();
    expect(cafeRootFromHost(null)).toBeNull();
  });

  it("routes a preview-style café subdomain under the configured root", () => {
    const root = "eateryo.com";
    expect(restaurantSlugFromHostWithRoots("sunny-side.eateryo.com", root)).toBe("sunny-side");
    expect(restaurantSlugFromHostWithRoots("sunny-side.preview.eateryo.com", root)).toBe(
      "sunny-side"
    );
    expect(restaurantSlugFromHostWithRoots("preview.eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHostWithRoots("sunny-side.preview.eateryo.com:443", root)).toBe(
      "sunny-side"
    );
    expect(restaurantSlugFromHostWithRoots("a.b.eateryo.com", root)).toBeNull();
    expect(restaurantSlugFromHostWithRoots("eateryo.vercel.app", root)).toBeNull();
  });

  it("reads the root from the café origin a page was served on", () => {
    expect(cafeRootFromOrigin("https://sunny-side.eateryo.com", "sunny-side")).toBe("eateryo.com");
    expect(cafeRootFromOrigin("https://sunny-side.preview.eateryo.com", "sunny-side")).toBe(
      "preview.eateryo.com"
    );
    expect(cafeRootFromOrigin("https://eateryo.com", "sunny-side")).toBe("eateryo.com");
  });
});

describe("diner chooser", () => {
  it("offers pickup and dine-in with relative links when pickup is on", () => {
    const html = renderToStaticMarkup(
      createElement(DinerChooser, {
        restaurantName: "Sunny Side Café",
        pickupEnabled: true,
        pickupEstimate: "Ready in about 20 min",
      })
    );
    expect(html).toContain("Dine in or pick up?");
    expect(html).toContain('href="?mode=pickup"');
    expect(html).toContain('href="?mode=table"');
    expect(html).toContain("Ready in about 20 min");
    expect(html).not.toContain("/r/");
  });

  it("disables pickup without linking it when pickup is off", () => {
    const html = renderToStaticMarkup(
      createElement(DinerChooser, {
        restaurantName: "Sunny Side Café",
        pickupEnabled: false,
        pickupEstimate: "Ready in about 20 min",
      })
    );
    expect(html).toContain("Pick up · paused");
    expect(html).toContain("Not taking pickup orders right now");
    expect(html).not.toContain('href="?mode=pickup"');
    expect(html).toContain('href="?mode=table"');
  });
});

describe("table pick", () => {
  it("links eight tables relatively with no /r/ addresses", () => {
    const html = renderToStaticMarkup(
      createElement(TablePick, { restaurantName: "Sunny Side Café" })
    );
    expect(html).toContain("Pick your table number");
    expect(html).toContain("?mode=table&amp;table=1");
    expect(html).toContain("?mode=table&amp;table=8");
    expect(html).not.toContain("?mode=table&amp;table=9");
    expect(html).not.toContain("/r/");
  });
});
