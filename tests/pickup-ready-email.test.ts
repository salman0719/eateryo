import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PATCH as patchOrder } from "@/app/api/orders/[orderId]/route";
import { createSampleMenuDocument } from "@/features/menu/sample-menu";
import { menuDocumentSchema, type MenuDocument } from "@/features/menu/schema";
import { createMenuForUser } from "@/features/menus/repo";
import {
  buildPickupReadyEmail,
  maybeEmailPickupReady,
  wasPickupReadyEmailed,
  type PickupReadyEmail,
} from "@/features/orders/order-mailer";
import { placePickupOrder, placeTableOrder } from "@/features/orders/repo";
import { orderCode, type Order } from "@/features/orders/schema";
import { updatePickupPrefsForOwner } from "@/features/pickup/prefs";
import { publishMenuForUser } from "@/features/publishing/repo";
import { createRestaurant } from "@/features/tenancy/repo";
import { setRestaurantSlugForUser } from "@/features/tables/repo";
import { pickupReadyEmailLog, publishedMenu } from "@/lib/db/schema";
import type { TestDb } from "./helpers/pg-test-db";

/**
 * Pickup ready-email (slice 4): the Serve tap on a pickup ticket emails
 * the diner when an address is on the order, and only then. The mail is
 * idempotent (one row per order — a retried Serve never double-emails),
 * best-effort (a failed send never fails the status write), and quiet
 * otherwise (no email means no attempt, no row, no error).
 *
 * One database per file, one fresh café + menu per test.
 */

const holder: { db: TestDb | null; userId: string | null } = {
  db: null,
  userId: null,
};

vi.mock("@/lib/auth/session", () => ({
  getSessionUserId: vi.fn(async () => holder.userId),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => {
    if (!holder.db) throw new Error("test db not initialised");
    return holder.db;
  },
}));

let ownerId: string;
let caseNumber = 0;
let restaurantId: string;
let restaurantSlug: string;
let menuId: string;
let menuSlug: string;
let publishedDoc: MenuDocument;

function menuDoc(id: string, title: string): MenuDocument {
  return menuDocumentSchema.parse({
    ...createSampleMenuDocument(),
    id,
    title,
    currency: "USD",
  });
}

function sampleItem() {
  return publishedDoc.categories
    .flatMap((category) => category.items)
    .find(
      (candidate) =>
        candidate.available !== false &&
        candidate.variants.length === 0 &&
        candidate.options.length === 0
    )!;
}

async function setUp() {
  caseNumber += 1;
  const db = holder.db!;
  const { seedUser } = await import("./helpers/pg-test-db");
  ownerId = await seedUser(db, `pickup-ready-owner-${caseNumber}@cafe.test`, "Owner");
  restaurantId = (await createRestaurant(db, ownerId, `Pickup Ready Café ${caseNumber}`)).id;
  restaurantSlug = `cafe-pickup-ready-${caseNumber}`;
  await setRestaurantSlugForUser(db, ownerId, restaurantId, restaurantSlug);
  menuId = `menu-pickup-ready-${caseNumber}`;
  publishedDoc = menuDoc(menuId, `Pickup Ready — Menu ${caseNumber}`);
  await createMenuForUser(db, ownerId, restaurantId, publishedDoc);
  await publishMenuForUser(db, ownerId, menuId);
  const rows = await db
    .select({ slug: publishedMenu.slug })
    .from(publishedMenu)
    .where(eq(publishedMenu.menuId, menuId));
  menuSlug = rows[0]!.slug;
  await updatePickupPrefsForOwner(db, ownerId, restaurantId, {
    enabled: true,
    payment: "counter",
    estimate: "Ready in ~20 min",
  });
  holder.userId = ownerId;
}

function line(quantity = 1) {
  return { menuSlug, menuItemId: sampleItem().id, quantity };
}

const requestFor = (origin = "https://cafe.test/") => new Request(`${origin}api/orders/x`);

function orderParams(orderId: string): { params: Promise<{ orderId: string }> } {
  return { params: Promise.resolve({ orderId }) };
}

function patchRequest(body: unknown): Request {
  return new Request("http://test.local/api/orders/x", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function readyLogFor(orderId: string) {
  return holder
    .db!.select()
    .from(pickupReadyEmailLog)
    .where(eq(pickupReadyEmailLog.orderId, orderId));
}

beforeAll(async () => {
  const { createTestDb } = await import("./helpers/pg-test-db");
  holder.db = (await createTestDb()).db;
  holder.userId = null;
}, 60_000);

describe("buildPickupReadyEmail", () => {
  it("addresses the diner with the order code and no board link", async () => {
    await setUp();
    const order = await placePickupOrder(holder.db!, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: "pat@cafe.test" },
      lines: [line()],
    });
    const content = buildPickupReadyEmail({
      email: "pat@cafe.test",
      restaurantName: "Pickup Ready Café",
      order,
      baseUrl: "https://cafe.test/",
    });
    const code = orderCode(order.id);
    expect(content.subject).toContain("Pickup Ready Café");
    expect(content.subject).toContain("ready");
    expect(content.text).toContain(`#${code}`);
    expect(content.text).toContain("come and collect it");
    expect(content.html).toContain(`#${code}`);
    // The diner mail links nothing into the staff board.
    expect(content.text).not.toContain("/orders");
    expect(content.html).not.toContain("/orders");
  });
});

describe("maybeEmailPickupReady", () => {
  it("skips dine-in, not-ready, and no-email tickets without a row", async () => {
    await setUp();
    const db = holder.db!;
    const request = requestFor();
    const sent: PickupReadyEmail[] = [];
    const capture = async (input: PickupReadyEmail) => {
      sent.push(input);
    };

    const dineIn = await placeTableOrder(db, {
      restaurantSlug,
      tableLabel: "3",
      lines: [line()],
    });
    const servedDineIn: Order = { ...dineIn, status: "served" };
    expect(
      await maybeEmailPickupReady(db, servedDineIn, restaurantId, "Café", request, {
        sendEmail: capture,
      })
    ).toEqual({
      mailed: false,
      skipped: "not_pickup",
    });

    const preparing = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: "pat@cafe.test" },
      lines: [line()],
    });
    expect(
      await maybeEmailPickupReady(db, preparing, restaurantId, "Café", request, {
        sendEmail: capture,
      })
    ).toEqual({
      mailed: false,
      skipped: "not_ready",
    });

    const noEmail = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Sam Ng", phone: "0400 333 444", email: null },
      lines: [line()],
    });
    const noEmailServed: Order = { ...noEmail, status: "served" };
    expect(
      await maybeEmailPickupReady(db, noEmailServed, restaurantId, "Café", request, {
        sendEmail: capture,
      })
    ).toEqual({ mailed: false, skipped: "no_email" });

    expect(sent).toEqual([]);
    expect(await wasPickupReadyEmailed(db, noEmail.id)).toBe(false);
  });

  it("sends once per order and stays retryable after a failure", async () => {
    await setUp();
    const db = holder.db!;
    const request = requestFor();
    const sent: PickupReadyEmail[] = [];
    const order = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: "pat@cafe.test" },
      lines: [line()],
    });
    const served: Order = { ...order, status: "served" };

    expect(
      await maybeEmailPickupReady(db, served, restaurantId, "Café", request, {
        sendEmail: async (input) => {
          sent.push(input);
        },
      })
    ).toEqual({ mailed: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.email).toBe("pat@cafe.test");
    expect(await wasPickupReadyEmailed(db, order.id)).toBe(true);

    // A retried Serve never double-emails.
    expect(
      await maybeEmailPickupReady(db, served, restaurantId, "Café", request, {
        sendEmail: async (input) => {
          sent.push(input);
        },
      })
    ).toEqual({ mailed: false, skipped: "duplicate" });
    expect(sent).toHaveLength(1);

    // A failed send records nothing, so the next Serve can retry.
    const failing = await placePickupOrder(db, {
      restaurantSlug,
      contact: { name: "Jo Kim", phone: "0400 555 666", email: "jo@cafe.test" },
      lines: [line()],
    });
    const failingServed: Order = { ...failing, status: "served" };
    expect(
      await maybeEmailPickupReady(db, failingServed, restaurantId, "Café", request, {
        sendEmail: async () => {
          throw new Error("Resend is down");
        },
      })
    ).toEqual({ mailed: false, skipped: "failed" });
    expect(await wasPickupReadyEmailed(db, failing.id)).toBe(false);
  });
});

describe("PATCH /api/orders/[orderId] ready-email hook", () => {
  it("emails the diner when a pickup ticket is served, once", async () => {
    await setUp();
    const order = await placePickupOrder(holder.db!, {
      restaurantSlug,
      contact: { name: "Pat Lee", phone: "0400 111 222", email: "pat@cafe.test" },
      lines: [line()],
    });

    const preparing = await patchOrder(
      patchRequest({ status: "preparing" }),
      orderParams(order.id)
    );
    expect(preparing.status).toBe(200);
    // Not ready yet: no diner mail on the way through.
    expect(await readyLogFor(order.id)).toHaveLength(0);

    const served = await patchOrder(patchRequest({ status: "served" }), orderParams(order.id));
    expect(served.status).toBe(200);
    const rows = await readyLogFor(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.email).toBe("pat@cafe.test");

    // Tapping Serve again answers 200 but never re-sends.
    const repeat = await patchOrder(patchRequest({ status: "served" }), orderParams(order.id));
    expect(repeat.status).toBe(200);
    expect(await readyLogFor(order.id)).toHaveLength(1);
  });

  it("serves pickup tickets without an email and dine-in tickets silently", async () => {
    await setUp();

    const noEmail = await placePickupOrder(holder.db!, {
      restaurantSlug,
      contact: { name: "Sam Ng", phone: "0400 333 444", email: null },
      lines: [line()],
    });
    expect(
      (await patchOrder(patchRequest({ status: "preparing" }), orderParams(noEmail.id))).status
    ).toBe(200);
    expect(
      (await patchOrder(patchRequest({ status: "served" }), orderParams(noEmail.id))).status
    ).toBe(200);
    expect(await readyLogFor(noEmail.id)).toHaveLength(0);

    const dineIn = await placeTableOrder(holder.db!, {
      restaurantSlug,
      tableLabel: "3",
      lines: [line()],
    });
    expect(
      (await patchOrder(patchRequest({ status: "preparing" }), orderParams(dineIn.id))).status
    ).toBe(200);
    expect(
      (await patchOrder(patchRequest({ status: "served" }), orderParams(dineIn.id))).status
    ).toBe(200);
    expect(await readyLogFor(dineIn.id)).toHaveLength(0);
  });
});
