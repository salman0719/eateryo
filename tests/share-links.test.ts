import { describe, expect, it } from "vitest";

import { shareRows } from "../src/components/tables/share-links";

/**
 * Owner Share rows (Tables tab): the three café doors worth sending
 * outside a printed card. Link shapes mirror the QR payloads
 * (`dinerUrl` on the café base), so cards and shares never disagree.
 */

describe("shareRows", () => {
  it("builds the home, pickup, and dine-in doors on a subdomain base", () => {
    expect(shareRows("https://sunny-side.eateryo.com")).toEqual([
      {
        key: "home",
        title: "Café home",
        blurb: expect.any(String),
        url: "https://sunny-side.eateryo.com/",
      },
      {
        key: "pickup",
        title: "Pickup link",
        blurb: expect.any(String),
        url: "https://sunny-side.eateryo.com/?mode=pickup",
      },
      {
        key: "dinein",
        title: "Dine-in entry",
        blurb: expect.any(String),
        url: "https://sunny-side.eateryo.com/?mode=table",
      },
    ]);
  });

  it("builds the same doors on a local subdomain base", () => {
    const rows = shareRows("http://sunny-side.localhost:3200/");
    expect(rows.map((row) => row.url)).toEqual([
      "http://sunny-side.localhost:3200/",
      "http://sunny-side.localhost:3200/?mode=pickup",
      "http://sunny-side.localhost:3200/?mode=table",
    ]);
  });

  it("builds the same doors on a loopback /s/<slug> base", () => {
    const rows = shareRows("http://localhost:3200/s/sunny-side/");
    expect(rows.map((row) => row.url)).toEqual([
      "http://localhost:3200/s/sunny-side/",
      "http://localhost:3200/s/sunny-side/?mode=pickup",
      "http://localhost:3200/s/sunny-side/?mode=table",
    ]);
  });

  it("never mints a /r/ address", () => {
    for (const row of shareRows("https://sunny-side.eateryo.com")) {
      expect(row.url).not.toContain("/r/");
    }
  });
});
