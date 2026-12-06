import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TableLandingBody } from "../src/components/order/table-landing";
import { DEFAULT_PICKUP_ESTIMATE } from "../src/lib/db/schema";

/**
 * Slice 1 — `?mode=pickup` on the table landing. No pickup ordering exists
 * yet: a paused café gets the paused card, an enabled café an honest
 * holding card, both with a way back to the table they scanned from. A
 * reloadable order (`?track=`) always wins over the mode card.
 */

function body(
  overrides: {
    pickupEnabled?: boolean;
    pickupEstimate?: string;
    pickupMode?: "pickup" | null;
    resumeToken?: string | null;
  } = {}
): string {
  return renderToStaticMarkup(
    createElement(TableLandingBody, {
      restaurantName: "Sunny Side Café",
      restaurantSlug: "sunny-side",
      restaurantLogo: null,
      restaurantCover: null,
      tableLabel: "3",
      menus: [],
      closedMenus: [],
      pickupEnabled: overrides.pickupEnabled ?? false,
      pickupEstimate: overrides.pickupEstimate ?? DEFAULT_PICKUP_ESTIMATE,
      pickupMode: overrides.pickupMode ?? null,
      resumeToken: overrides.resumeToken ?? null,
      returnPay: null,
      returnSessionId: null,
    })
  );
}

describe("table landing ?mode=pickup (slice 1)", () => {
  it("shows the paused card with a dine-in way back when pickup is off", () => {
    const html = body({ pickupMode: "pickup", pickupEnabled: false });
    expect(html).toContain("Not taking pickup orders right now");
    expect(html).toContain("Dine in instead");
    expect(html).toContain("/r/sunny-side/t/3");
    expect(html).not.toContain("takes pickup orders");
  });

  it("shows the holding card with the owner estimate when pickup is on", () => {
    const html = body({
      pickupMode: "pickup",
      pickupEnabled: true,
      pickupEstimate: "Ready in about 10 min",
    });
    expect(html).toContain("takes pickup orders");
    expect(html).toContain("Ready in about 10 min");
    expect(html).toContain("/r/sunny-side/t/3");
    expect(html).not.toContain("Not taking pickup orders right now");
  });

  it("renders the normal table flow without ?mode=pickup", () => {
    const html = body({ pickupEnabled: true });
    expect(html).not.toContain("Not taking pickup orders right now");
    expect(html).not.toContain("takes pickup orders");
  });

  it("lets a reloadable order win over the mode card", () => {
    const html = body({
      pickupMode: "pickup",
      pickupEnabled: false,
      resumeToken: "track-token",
    });
    expect(html).toContain("Finding your order");
    expect(html).not.toContain("Not taking pickup orders right now");
  });
});
