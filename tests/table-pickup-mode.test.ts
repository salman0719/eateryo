import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TableLandingBody } from "../src/components/order/table-landing";
import { DEFAULT_PICKUP_ESTIMATE } from "../src/lib/db/schema";

/**
 * `?mode=pickup` on the table landing. Slice 1 rendered an honest
 * paused/holding pair; slice 2 replaced the holding card with the details
 * step, so an enabled café now asks for name + phone (email optional) and
 * shows the payment preference the owner chose. A reloadable order
 * (`?track=`) always wins over both.
 */

function body(
  overrides: {
    pickupEnabled?: boolean;
    pickupEstimate?: string;
    pickupPayment?: "online" | "counter" | "choice";
    pickupCardReady?: boolean;
    pickupSetupOffered?: boolean;
    cardsAvailable?: boolean;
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
      pickupPayment: overrides.pickupPayment ?? "online",
      pickupCardReady: overrides.pickupCardReady ?? true,
      pickupSetupOffered: overrides.pickupSetupOffered ?? true,
      cardsAvailable: overrides.cardsAvailable ?? true,
      pickupMode: overrides.pickupMode ?? null,
      resumeToken: overrides.resumeToken ?? null,
      returnPay: null,
      returnSessionId: null,
    })
  );
}

describe("table landing ?mode=pickup", () => {
  it("shows the paused card with a dine-in way back when pickup is off", () => {
    const html = body({ pickupMode: "pickup", pickupEnabled: false });
    expect(html).toContain("Not taking pickup orders right now");
    expect(html).toContain("Dine in instead");
    expect(html).toContain("?mode=table&amp;table=3");
    expect(html).not.toContain("/r/");
    expect(html).not.toContain("Your details");
  });

  it("asks for name and phone (email optional) with the owner estimate", () => {
    const html = body({
      pickupMode: "pickup",
      pickupEnabled: true,
      pickupEstimate: "Ready in about 10 min",
    });
    expect(html).toContain("Pickup from Sunny Side Café");
    expect(html).toContain("Ready in about 10 min");
    expect(html).toContain("Add your name and phone so the order finds you — email is optional.");
    expect(html).toContain("email is optional");
    expect(html).toContain("See the menu");
    expect(html).not.toContain("Not taking pickup orders right now");
  });

  it("states online payment without asking the diner to choose, naming the counter fallback", () => {
    const html = body({ pickupMode: "pickup", pickupEnabled: true, pickupPayment: "online" });
    expect(html).toContain("Pay online");
    expect(html).toContain(
      "If this order can’t be paid online, the café will take it at the counter."
    );
    expect(html).not.toContain("How would you like to pay?");
  });

  it("states pay-at-pickup when the owner chose the counter", () => {
    const html = body({ pickupMode: "pickup", pickupEnabled: true, pickupPayment: "counter" });
    expect(html).toContain("Pay at pickup");
    expect(html).not.toContain("How would you like to pay?");
  });

  it("does not promise card payment the café cannot take", () => {
    const html = body({
      pickupMode: "pickup",
      pickupEnabled: true,
      pickupPayment: "online",
      pickupCardReady: false,
    });
    expect(html).toContain("online card payment isn’t set up yet");
    expect(html).not.toContain("the café takes card when you place the order");
  });

  it("disables the card choice when the café cannot take one", () => {
    const html = body({
      pickupMode: "pickup",
      pickupEnabled: true,
      pickupPayment: "choice",
      pickupCardReady: false,
    });
    expect(html).toContain("Online card payment isn’t set up yet");
    expect(html).toMatch(/<input[^>]*type="radio"[^>]*disabled/);
  });

  it("asks the diner how to pay only when the owner lets them choose", () => {
    const html = body({ pickupMode: "pickup", pickupEnabled: true, pickupPayment: "choice" });
    expect(html).toContain("How would you like to pay?");
    expect(html).toContain("Pay online now");
    expect(html).toContain("Pay at pickup");
  });

  it("hides online choices and card wording while the launch gate is closed", () => {
    const choice = body({
      pickupMode: "pickup",
      pickupEnabled: true,
      pickupPayment: "choice",
      pickupCardReady: false,
      pickupSetupOffered: false,
    });
    expect(choice).toContain("Pay at pickup — cash or card at the counter.");
    expect(choice).not.toContain("How would you like to pay?");
    expect(choice).not.toContain("Pay online");
    expect(choice).not.toContain("not set up yet");
    expect(choice).not.toContain("Stripe");
    expect(choice).not.toMatch(/type="radio"/);

    const online = body({
      pickupMode: "pickup",
      pickupEnabled: true,
      pickupPayment: "online",
      pickupCardReady: false,
      pickupSetupOffered: false,
    });
    expect(online).toContain("Pay at pickup — cash or card at the counter.");
    expect(online).not.toContain("Pay online");
    expect(online).not.toContain("not set up yet");
    expect(online).not.toContain("Stripe");
  });

  it("renders the normal table flow without ?mode=pickup", () => {
    const html = body({ pickupEnabled: true });
    expect(html).not.toContain("Not taking pickup orders right now");
    expect(html).not.toContain("Pickup from Sunny Side Café");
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
