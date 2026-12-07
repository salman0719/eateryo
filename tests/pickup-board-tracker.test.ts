import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { KanbanBoard } from "../src/components/orders/kanban-board";
import { boardPickupEstimate } from "../src/features/pickup/client";
import {
  OrderTracker,
  TrackerNotifyButton,
  TrackerSharePanel,
} from "../src/components/order/order-tracker";
import { pickupStatusLabel, type Order, type OrderStatus } from "../src/features/orders/schema";
import { pickupProgressNote, pickupTrackerCopy } from "../src/features/orders/use-order-tracker";
import { pickupReceiptNote } from "../src/components/order/table-landing";

/**
 * Slice 3 — board + tracker: pickup tickets read Pickup (badge) with the
 * estimate on the staff board, served reads Ready instead of Served, and
 * the diner tracker speaks pickup (Ready step, diner name, email branches).
 */

// One order the board and the tracker can both render, slice-3 fields on.
// Stamped an hour ago: the board's default "Last 24 hours" window must
// include it no matter which day the suite runs (a fixed date rots at
// midnight instead).
function pickupOrder(overrides: Partial<Order> = {}): Order {
  const stamped = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  return {
    id: "order-pickup-board-1",
    menuId: null,
    menuTitle: "Pickup Menu",
    tableLabel: "Pickup",
    kind: "pickup",
    currency: "USD",
    note: null,
    dinerName: "Pat Lee",
    pickupPhone: "0400 111 222",
    pickupEmail: null,
    pickupEmailSet: false,
    lines: [
      {
        menuItemId: "item-soup",
        name: "Soup",
        variantName: null,
        options: [],
        unitPrice: 6,
        quantity: 2,
        menuId: "menu-pickup",
        menuTitle: "Pickup Menu",
      },
    ],
    status: "new",
    createdAt: stamped,
    updatedAt: stamped,
    paymentStatus: "unpaid",
    paymentProvider: null,
    ...overrides,
  };
}

function renderBoard(orders: Order[], pickupEstimate: string | null = "Ready in ~20 min") {
  return renderToStaticMarkup(
    createElement(KanbanBoard, {
      orders,
      busyId: null,
      pickupEstimate,
      onAdvance: () => {},
      onCancel: () => {},
    })
  );
}

function renderTracker(order: Order) {
  return renderToStaticMarkup(
    createElement(OrderTracker, {
      orderId: order.id,
      token: null,
      initialOrder: order,
      restaurantName: "Pickup Café",
    })
  );
}

describe("pickup status words", () => {
  it("reads Ready for a served pickup ticket and Served everywhere else", () => {
    const served: { kind?: string | null; status: OrderStatus } = {
      kind: "pickup",
      status: "served",
    };
    expect(pickupStatusLabel(served)).toBe("Ready");
    for (const status of ["new", "preparing", "cancelled"] as const) {
      expect(pickupStatusLabel({ kind: "pickup", status })).toBe(
        status === "new" ? "New" : status === "preparing" ? "Preparing" : "Cancelled"
      );
    }
    for (const status of ["new", "preparing", "served", "cancelled"] as const) {
      expect(pickupStatusLabel({ kind: "dine_in", status })).toBe(
        status === "new"
          ? "New"
          : status === "preparing"
            ? "Preparing"
            : status === "served"
              ? "Served"
              : "Cancelled"
      );
    }
    // Absent kind reads as the old default, never crashes.
    expect(pickupStatusLabel({ status: "served" })).toBe("Served");
    expect(pickupStatusLabel({ kind: null, status: "served" })).toBe("Served");
  });

  it("speaks pickup on the diner tracker and shares the table copy otherwise", () => {
    expect(pickupTrackerCopy("served")).toBe("Your order is ready — come and collect it.");
    expect(pickupTrackerCopy("new")).toContain("waiting for the kitchen");
    expect(pickupTrackerCopy("preparing")).toContain("preparing your order");
    expect(pickupTrackerCopy("cancelled")).toContain("cancelled");
  });

  it("branches the progress note on whether the diner left an email", () => {
    // The email branch promises the ready-email the Serve tap sends.
    expect(pickupProgressNote(true)).toMatch(/we'll also email you when it's ready/i);
    expect(pickupProgressNote(false)).toContain("No email given");
    // The no-email branch keeps the watch-the-counter expectation.
    expect(pickupProgressNote(false)).not.toMatch(/we('ll| will) email/i);
  });

  it("promises the ready-email on the receipt only when the diner left one", () => {
    expect(pickupReceiptNote(true)).toMatch(/we'll email you when it's ready/i);
    expect(pickupReceiptNote(false)).toContain("Watch the counter");
    expect(pickupReceiptNote(false)).not.toMatch(/email/i);
  });
});

describe("board estimate mapping", () => {
  const prefs = (enabled: boolean) => ({
    enabled,
    payment: "counter" as const,
    estimate: "Ready in ~20 min",
  });

  it("quotes the current estimate while pickup is on and nothing otherwise", () => {
    expect(boardPickupEstimate(prefs(true))).toBe("Ready in ~20 min");
    // Owner switched pickup off mid-shift: no stale quote on the tickets.
    expect(boardPickupEstimate(prefs(false))).toBeNull();
    // Load failure or no café yet: the badge still shows, the line hides.
    expect(boardPickupEstimate(null)).toBeNull();
  });
});

describe("staff board pickup tickets", () => {
  it("badges a pickup ticket and quotes the kitchen estimate", () => {
    const html = renderBoard([pickupOrder()]);
    expect(html).toContain("Pickup");
    expect(html).toContain("Ready in ~20 min");
    expect(html).toContain("Soup");
    expect(html).toContain("#"); // order code
  });

  it("keeps the badge when the estimate is unavailable", () => {
    const html = renderBoard([pickupOrder()], null);
    expect(html).toContain("Pickup");
    expect(html).not.toContain("Ready in ~20 min");
  });

  it("reads Ready on a served pickup ticket and Served on a table one", () => {
    const html = renderBoard([
      pickupOrder({ id: "order-p-ready", status: "served" }),
      pickupOrder({
        id: "order-t-served",
        kind: "dine_in",
        tableLabel: "3",
        dinerName: null,
        pickupPhone: null,
        status: "served",
      }),
    ]);
    expect(html).toContain("Ready");
    expect(html).toContain("Served");
  });

  it("leaves a plain table ticket alone", () => {
    const html = renderBoard([
      pickupOrder({ id: "order-plain", kind: "dine_in", tableLabel: "3" }),
    ]);
    expect(html).toContain("Table 3");
    expect(html).not.toContain("Ready in ~20 min");
  });
});

describe("diner pickup tracker", () => {
  it("shows the Ready step and the pickup progress note without an email", () => {
    const html = renderTracker(pickupOrder());
    expect(html).toContain("Ready");
    expect(html).not.toContain(">Served<");
    expect(html).toContain("Pickup for Pat Lee");
    expect(html).toContain("No email given");
  });

  it("names the email branch when the diner left one", () => {
    const html = renderTracker(pickupOrder({ pickupEmail: "pat@cafe.test", pickupEmailSet: true }));
    expect(html).toContain("email you when it");
    expect(html).not.toContain("No email given");
  });

  it("asks for the ready signal on pickup and the served one on tables", () => {
    // The parent only shows the button where Notification exists (a real
    // browser), so the suite renders the button's own branches directly.
    const pickup = renderToStaticMarkup(
      createElement(TrackerNotifyButton, { isPickup: true, onRequest: () => {} })
    );
    const table = renderToStaticMarkup(
      createElement(TrackerNotifyButton, { isPickup: false, onRequest: () => {} })
    );
    expect(pickup).toContain("Tell me when it");
    expect(pickup).toContain("ready");
    expect(pickup).not.toContain("served");
    expect(table).toContain("served");
    expect(table).not.toContain("ready");
  });

  it("points the share link at the collector on pickup, the table otherwise", () => {
    // Same story: the panel opens from a tap, so render it directly.
    const pickup = renderToStaticMarkup(
      createElement(TrackerSharePanel, {
        isPickup: true,
        copied: false,
        onCopy: () => {},
        onHide: () => {},
      })
    );
    const table = renderToStaticMarkup(
      createElement(TrackerSharePanel, {
        isPickup: false,
        copied: false,
        onCopy: () => {},
        onHide: () => {},
      })
    );
    expect(pickup).toContain("Share it only with whoever is collecting");
    expect(table).toContain("Share it with your table only");
  });

  it("keeps the table tracker word-for-word", () => {
    const html = renderTracker(
      pickupOrder({
        kind: "dine_in",
        tableLabel: "3",
        dinerName: null,
        pickupPhone: null,
        pickupEmailSet: false,
        status: "served",
      })
    );
    expect(html).toContain("Served");
    expect(html).not.toContain("Ready</span>");
  });
});
