import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as placeOrderRoute } from "@/app/api/orders/route";
import { createSampleMenuDocument } from "@/features/menu/sample-menu";
import { menuDocumentSchema, type MenuDocument } from "@/features/menu/schema";
import { createMenuForUser } from "@/features/menus/repo";
import { updatePickupPrefsForOwner } from "@/features/pickup/prefs";
import { publishMenuForUser } from "@/features/publishing/repo";
import { createRestaurant } from "@/features/tenancy/repo";
import { setRestaurantSlugForUser } from "@/features/tables/repo";
import { order as orderTable, publishedMenu } from "@/lib/db/schema";
import type { TestDb } from "./helpers/pg-test-db";

/**
 * HTTP surface of pickup orders (slice 2): the same public POST as a table
 * order, with `kind: "pickup"`. These pin what the browser is promised:
 * the ticket comes back with its collection point and the contact the diner
 * left, a café with pickup off answers 409 instead of writing, and the
 * contact rules answer 400 with the field the form must mark — without
 * writing a row or spending the caller's rate-limit budget.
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
/** The café + menu the current case posts against. */
let restaurantId: string;
let restaurantSlug: string;
let menuId: string;
let menuSlug: string;
let publishedDoc: MenuDocument;
let callerCounter = 0;

function menuDoc(id: string, title: string): MenuDocument {
  return menuDocumentSchema.parse({
    ...createSampleMenuDocument(),
    id,
    title,
    currency: "USD",
  });
}

/** The first dish in the current case's snapshot that needs no choices. */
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

function callerHeaders(ip = `10.1.0.${(callerCounter += 1)}`): Record<string, string> {
  return { "content-type": "application/json", "x-forwarded-for": ip };
}

function pickupRequest(body: unknown, ip?: string): Request {
  return new Request("http://test.local/api/orders", {
    method: "POST",
    headers: callerHeaders(ip),
    body: JSON.stringify(body),
  });
}

const baseBody = () => ({
  kind: "pickup",
  restaurantSlug,
  dinerName: "Pat Lee",
  pickupPhone: "0400 111 222",
  pickupEmail: null,
  note: null,
  lines: [{ menuSlug, menuItemId: sampleItem().id, quantity: 1 }],
});

async function ordersForCase() {
  return holder
    .db!.select({ id: orderTable.id })
    .from(orderTable)
    .where(eq(orderTable.restaurantId, restaurantId));
}

async function setUpAs(enabled = true) {
  caseNumber += 1;
  const db = holder.db!;
  const { seedUser } = await import("./helpers/pg-test-db");
  ownerId = await seedUser(db, `pickup-api-owner-${caseNumber}@cafe.test`, "Owner");
  restaurantId = (await createRestaurant(db, ownerId, `Pickup API Café ${caseNumber}`)).id;
  restaurantSlug = `cafe-pickup-api-${caseNumber}`;
  await setRestaurantSlugForUser(db, ownerId, restaurantId, restaurantSlug);
  menuId = `menu-pickup-api-${caseNumber}`;
  publishedDoc = menuDoc(menuId, `Pickup API — Menu ${caseNumber}`);
  await createMenuForUser(db, ownerId, restaurantId, publishedDoc);
  await publishMenuForUser(db, ownerId, menuId);
  const rows = await db
    .select({ slug: publishedMenu.slug })
    .from(publishedMenu)
    .where(eq(publishedMenu.menuId, menuId));
  menuSlug = rows[0]!.slug;
  await updatePickupPrefsForOwner(db, ownerId, restaurantId, {
    enabled,
    payment: "counter",
    estimate: "Ready in ~20 min",
  });
}

beforeAll(async () => {
  const { createTestDb } = await import("./helpers/pg-test-db");
  holder.db = (await createTestDb()).db;
  holder.userId = null;
}, 60_000);

describe("POST /api/orders kind=pickup", () => {
  it("places the ticket and returns the contact, the collection point and a tracking token", async () => {
    await setUpAs();

    const response = await placeOrderRoute(pickupRequest(baseBody()));
    const payload = (await response.json()) as {
      order: Record<string, unknown>;
      tracking?: { token?: string; expiresAt?: string };
    };

    expect(response.status).toBe(201);
    expect(payload.order.kind).toBe("pickup");
    expect(payload.order.tableLabel).toBe("Pickup");
    expect(payload.order.dinerName).toBe("Pat Lee");
    expect(payload.order.pickupPhone).toBe("0400 111 222");
    expect(payload.order.pickupEmail).toBeNull();
    // No email left, so the tracker shows the no-email progress branch.
    expect(payload.order.pickupEmailSet).toBe(false);
    expect(payload.order.menuTitle).toBe(`Pickup API — Menu ${caseNumber}`);
    expect(payload.tracking?.token).toEqual(expect.any(String));
    expect(payload.tracking?.expiresAt).toEqual(expect.any(String));
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 409 and writes nothing when pickup is off", async () => {
    await setUpAs(false);

    const response = await placeOrderRoute(pickupRequest(baseBody()));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: "pickup_disabled",
        message: "This café is not taking pickup orders right now.",
      },
    });
    expect(await ordersForCase()).toEqual([]);
  });

  it("marks the phone field when the phone is missing", async () => {
    await setUpAs();

    const response = await placeOrderRoute(pickupRequest({ ...baseBody(), pickupPhone: "   " }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: "invalid_body",
        message: "Add your name and phone so the order finds you — email is optional.",
        field: "phone",
      },
    });
    expect(await ordersForCase()).toEqual([]);
  });

  it("marks the email field when the email is malformed", async () => {
    await setUpAs();

    const response = await placeOrderRoute(pickupRequest({ ...baseBody(), pickupEmail: "pat@" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: "invalid_body",
        message: "That email doesn’t look right — fix it or leave it empty.",
        field: "email",
      },
    });
    expect(await ordersForCase()).toEqual([]);
  });

  it("refuses a pickup body that names a single-menu link", async () => {
    await setUpAs();

    const response = await placeOrderRoute(pickupRequest({ ...baseBody(), slug: menuSlug }));
    expect(response.status).toBe(400);
    expect((await response.json()) as { error: { message: string } }).toMatchObject({
      error: { message: "Pickup lines name their own menu." },
    });
  });

  it("refuses pickup lines that do not name a menu", async () => {
    await setUpAs();
    const body = baseBody();

    const response = await placeOrderRoute(
      pickupRequest({ ...body, lines: [{ menuItemId: sampleItem().id, quantity: 1 }] })
    );
    expect(response.status).toBe(400);
    expect((await response.json()) as { error: { message: string } }).toMatchObject({
      error: { message: "Every line needs its menu." },
    });
  });

  it("keeps the contact rules ahead of the rate limiter", async () => {
    await setUpAs();
    // Twelve is the per-minute cap; a refused typo must not spend it, so
    // the same caller can still send thirteen typo'd attempts and then a
    // real order.
    for (let attempt = 0; attempt < 13; attempt += 1) {
      const typo = await placeOrderRoute(
        pickupRequest({ ...baseBody(), pickupPhone: "" }, "10.9.9.9")
      );
      expect(typo.status).toBe(400);
    }
    const placed = await placeOrderRoute(pickupRequest(baseBody(), "10.9.9.9"));
    expect(placed.status).toBe(201);
  });

  it("answers 404 for a café slug that does not exist", async () => {
    await setUpAs();

    const response = await placeOrderRoute(
      pickupRequest({ ...baseBody(), restaurantSlug: "no-such-cafe" })
    );
    expect(response.status).toBe(404);
    expect((await response.json()) as { error: { code: string } }).toMatchObject({
      error: { code: "menu_not_live" },
    });
  });

  it("never trusts a table label or a price sent by the browser", async () => {
    await setUpAs();

    const response = await placeOrderRoute(pickupRequest({ ...baseBody(), tableLabel: "99" }));
    const payload = (await response.json()) as { order: Record<string, unknown> };
    expect(response.status).toBe(201);
    expect(payload.order.tableLabel).toBe("Pickup");
    expect(payload.order.lines).toEqual([
      expect.objectContaining({
        name: sampleItem().name,
        unitPrice: sampleItem().price,
      }),
    ]);
  });
});
