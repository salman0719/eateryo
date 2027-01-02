import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { menuDocumentSchema, type MenuDocument } from "@/features/menu/schema";
import { createMenuForUser } from "@/features/menus/repo";
import {
  OrderRepoError,
  createOrderTrackingToken,
  getOrderByTrackingToken,
  getOrderForStaff,
  placePickupOrder,
  placeTableOrder,
} from "@/features/orders/repo";
import { updatePickupPrefsForOwner } from "@/features/pickup/prefs";
import { publishMenuForUser } from "@/features/publishing/repo";
import { createRestaurant } from "@/features/tenancy/repo";
import { setMenuAvailabilityForUser, setRestaurantSlugForUser } from "@/features/tables/repo";
import { order as orderTable, publishedMenu, restaurantPaymentAccount } from "@/lib/db/schema";
import { installOpenPaymentGateEnv } from "./helpers/payments-gate";
import { createTestDb, seedUser, type TestDb } from "./helpers/pg-test-db";

/**
 * Slice 2 — pickup orders in the repository, on the real generated DDL
 * (PGlite). They pin the contract the route leans on: the café must have
 * pickup switched on, name + phone are required, every line is priced from
 * the published snapshot, and the card decision follows the owner's pickup
 * preference (online hides the ticket until paid, counter shows it at once,
 * choice follows the diner) — with the resolver's fallback when the café
 * cannot take cards.
 *
 * One database per file, one fresh café + menu per test: the schema build
 * is the expensive part, and a per-test tenant keeps the cases isolated
 * without paying for it ten times.
 */

function item(overrides: Record<string, unknown>) {
  return {
    description: null,
    currency: null,
    sortOrder: 0,
    available: true,
    dietaryLabels: [],
    variants: [],
    options: [],
    reviewNotes: [],
    ...overrides,
  };
}

function menuDoc(
  id: string,
  title: string,
  currency: string,
  items: Record<string, unknown>[]
): MenuDocument {
  return menuDocumentSchema.parse({
    schemaVersion: 1,
    id,
    title,
    currency,
    updatedAt: new Date().toISOString(),
    categories: [{ id: `${id}-cat`, name: "Main", sortOrder: 0, items }],
  });
}

async function expectRepoError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(OrderRepoError);
  expect((error as OrderRepoError).code).toBe(code);
}

describe("pickup orders", () => {
  let db: TestDb;
  let owner: string;
  let caseNumber = 0;
  /** The café + menu the current case placed its order against. */
  let restaurantId: string;
  let restaurantSlug: string;
  let menuId: string;
  let menuSlug: string;

  let restorePaymentGate: (() => void) | null = null;

  beforeAll(async () => {
    db = (await createTestDb()).db;
    owner = await seedUser(db, "pickup-orders-owner@cafe.test", "Owner");
  }, 60_000);

  beforeEach(() => {
    restorePaymentGate = installOpenPaymentGateEnv();
  });

  afterEach(() => {
    restorePaymentGate?.();
    restorePaymentGate = null;
  });

  async function setUp(
    options: {
      currency?: string;
      payment?: "online" | "counter" | "choice";
      enabled?: boolean;
      cardAccount?: boolean;
    } = {}
  ) {
    caseNumber += 1;
    restaurantId = (await createRestaurant(db, owner, `Pickup Café ${caseNumber}`)).id;
    restaurantSlug = `pickup-cafe-${caseNumber}`;
    await setRestaurantSlugForUser(db, owner, restaurantId, restaurantSlug);
    menuId = `menu-pickup-${caseNumber}`;
    await createMenuForUser(
      db,
      owner,
      restaurantId,
      menuDoc(menuId, `Pickup Menu ${caseNumber}`, options.currency ?? "USD", [
        item({ id: "item-soup", name: "Soup", price: 6 }),
      ])
    );
    await publishMenuForUser(db, owner, menuId);
    const rows = await db
      .select({ slug: publishedMenu.slug })
      .from(publishedMenu)
      .where(eq(publishedMenu.menuId, menuId));
    menuSlug = rows[0]!.slug;
    await updatePickupPrefsForOwner(db, owner, restaurantId, {
      enabled: options.enabled ?? true,
      payment: options.payment ?? "online",
      estimate: "Ready in ~20 min",
    });
    if (options.cardAccount) {
      await db.insert(restaurantPaymentAccount).values({
        restaurantId,
        mode: "online",
        status: "active",
        chargesEnabled: true,
        externalAccountId: `acct_test_pickup_${caseNumber}`,
        livemode: false,
        defaultCurrency: options.currency ?? "AUD",
      });
    }
  }

  /** A line the current case's published menu accepts. */
  function line(quantity = 1) {
    return { menuSlug, menuItemId: "item-soup", quantity };
  }

  /** Rows written for the current case's café (never another case's). */
  async function ordersForCase() {
    return db
      .select({ id: orderTable.id })
      .from(orderTable)
      .where(eq(orderTable.restaurantId, restaurantId));
  }

  it("records kind, contact and the collection point, priced server-side", async () => {
    await setUp();

    const placed = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
      lines: [line(2)],
    });

    expect(placed.kind).toBe("pickup");
    expect(placed.tableLabel).toBe("Pickup");
    expect(placed.dinerName).toBe("Pat Lee");
    expect(placed.pickupPhone).toBe("0400 111 222");
    expect(placed.pickupEmail).toBeNull();
    expect(placed.menuTitle).toBe(`Pickup Menu ${caseNumber}`);
    expect(placed.lines).toEqual([
      expect.objectContaining({ name: "Soup", unitPrice: 6, quantity: 2 }),
    ]);
    // USD is outside v1's card list, so the ticket shows at the counter.
    expect(placed.paymentProvider ?? null).toBeNull();
  });

  it("keeps the ready-email only when the diner left one", async () => {
    await setUp();

    const withEmail = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: "pat@cafe.test" },
      lines: [line()],
    });
    expect(withEmail.pickupEmail).toBe("pat@cafe.test");
    expect(withEmail.pickupEmailSet).toBe(true);

    const without = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Sam Ng", phone: "0400 333 444", email: null },
      lines: [line()],
    });
    expect(without.pickupEmail).toBeNull();
    expect(without.pickupEmailSet).toBe(false);
  });

  it("refuses an order while the owner has pickup switched off", async () => {
    await setUp({ enabled: false });

    await expectRepoError(
      placePickupOrder(db, {
        restaurantSlug,
        contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
        lines: [line()],
      }),
      "pickup_disabled"
    );
    // A refusal writes nothing: no half-order is left behind.
    expect(await ordersForCase()).toEqual([]);
  });

  it("requires a name and a phone, and refuses a malformed email", async () => {
    await setUp();

    await expectRepoError(
      placePickupOrder(db, {
        restaurantSlug,
        contact: { name: "", phone: "0400 111 222", email: null },
        lines: [line()],
      }),
      "invalid"
    );
    await expectRepoError(
      placePickupOrder(db, {
        restaurantSlug,
        contact: { name: "Pat Lee", phone: "", email: null },
        lines: [line()],
      }),
      "invalid"
    );
    await expectRepoError(
      placePickupOrder(db, {
        restaurantSlug,
        contact: { name: "Pat Lee", phone: "0400 111 222", email: "pat@" },
        lines: [line()],
      }),
      "invalid"
    );
    expect(await ordersForCase()).toEqual([]);
  });

  it("refuses an item that is not on the published menu", async () => {
    await setUp();

    await expectRepoError(
      placePickupOrder(db, {
        restaurantSlug,
        contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
        lines: [{ menuSlug, menuItemId: "nope", quantity: 1 }],
      }),
      "unknown_item"
    );
  });

  it("refuses a menu outside its hours", async () => {
    await setUp();
    // Mondays only, and the pinned clock is a Sunday noon, so the answer
    // never depends on the day this suite runs.
    await setMenuAvailabilityForUser(
      db,
      owner,
      menuId,
      [{ days: [1], start: "09:00", end: "17:00" }],
      "UTC"
    );

    await expectRepoError(
      placePickupOrder(db, {
        restaurantSlug,
        contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
        lines: [line()],
        now: new Date("2026-12-06T12:00:00Z"),
      }),
      "menu_not_live"
    );
  });

  it("hides an online pickup ticket until it is paid", async () => {
    await setUp({ currency: "AUD", cardAccount: true });

    const placed = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
      lines: [line()],
    });
    expect(placed.paymentProvider).toBe("stripe");
    expect(placed.paymentStatus).toBe("unpaid");
  });

  it("shows a counter pickup ticket right away", async () => {
    await setUp({ currency: "AUD", payment: "counter", cardAccount: true });

    const placed = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
      lines: [line()],
    });
    expect(placed.paymentProvider ?? null).toBeNull();
  });

  it("lets the diner choose per order when the owner allows a choice", async () => {
    await setUp({ currency: "AUD", payment: "choice", cardAccount: true });

    const byCard = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
      payOnline: true,
      lines: [line()],
    });
    expect(byCard.paymentProvider).toBe("stripe");

    const atCounter = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Sam Ng", phone: "0400 333 444", email: null },
      payOnline: false,
      lines: [line()],
    });
    expect(atCounter.paymentProvider ?? null).toBeNull();
  });

  it("leaves table orders dine-in with no pickup contact", async () => {
    await setUp();

    const placed = await placeTableOrder(db, {
      restaurantSlug,
      tableLabel: "3",
      lines: [line()],
    });
    expect(placed.kind).toBe("dine_in");
    expect(placed.tableLabel).toBe("3");
    expect(placed.dinerName ?? null).toBeNull();
    expect(placed.pickupPhone ?? null).toBeNull();
    expect(placed.pickupEmail ?? null).toBeNull();
  });

  it("refuses a pickup order for an unknown café", async () => {
    await setUp();

    await expectRepoError(
      placePickupOrder(db, {
        restaurantSlug: "no-such-cafe",
        contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
        lines: [line()],
      }),
      "menu_not_live"
    );
  });

  it("keeps the diner's contact off the shareable tracking read", async () => {
    await setUp();

    const placed = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: "pat@cafe.test" },
      lines: [line()],
    });
    const tracking = await createOrderTrackingToken(db, placed.id);

    const shared = await getOrderByTrackingToken(db, tracking.token);
    expect(shared).toMatchObject({
      dinerName: "Pat Lee",
      pickupPhone: null,
      pickupEmail: null,
      // The flag stays: the tracker can branch on email / no-email
      // without the address ever leaving the server.
      pickupEmailSet: true,
    });
    // The staff board keeps both — the kitchen needs them on slice 3.
    const staff = await getOrderForStaff(db, owner, placed.id);
    expect(staff).toMatchObject({
      dinerName: "Pat Lee",
      pickupPhone: "0400 111 222",
      pickupEmail: "pat@cafe.test",
      pickupEmailSet: true,
    });
  });

  it("falls back to the counter when online pickup has no card account", async () => {
    await setUp({ currency: "AUD" });

    const placed = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
      lines: [line()],
    });
    // "Online" was chosen, but the café cannot take a card: the ticket
    // must show at the counter rather than wait for a payment nobody can
    // make.
    expect(placed.paymentProvider ?? null).toBeNull();
  });

  it("writes no card intent for pickup or table orders while the gate is closed", async () => {
    await setUp({ currency: "AUD", cardAccount: true, payment: "choice" });
    process.env.STRIPE_PAYMENTS_ENABLED = "false";

    const pickup = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: null },
      payOnline: true,
      lines: [line()],
    });
    expect(pickup.paymentProvider ?? null).toBeNull();

    const table = await placeTableOrder(db, {
      restaurantSlug,
      tableLabel: "3",
      lines: [line()],
    });
    expect(table.paymentProvider ?? null).toBeNull();
  });
});
