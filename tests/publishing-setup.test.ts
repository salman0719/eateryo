import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST as publishSetup } from "@/app/api/menus/[menuId]/publish-setup/route";
import { createSampleMenuDocument } from "@/features/menu/sample-menu";
import { menuDocumentSchema, type MenuDocument } from "@/features/menu/schema";
import { createMenuForUser, getMenuForUser, listMenusForUser } from "@/features/menus/repo";
import { getPublishedMenuByPath, publishMenuForUser } from "@/features/publishing/repo";
import { setRestaurantSlugForUser } from "@/features/tables/repo";
import { createRestaurant, listRestaurantsForUser } from "@/features/tenancy/repo";
import { restaurantMembership } from "@/lib/db/schema";
import type { TestDb } from "./helpers/pg-test-db";

/**
 * R1 publish setup: one submit from a browser-only draft to a menu that
 * table ordering offers.
 *
 * These tests use the real PGlite schema and the real route handler, with
 * only the session lookup and the DB singleton stubbed. They pin the two
 * things that matter for the onboarding promise: the restaurant is created
 * exactly once (and only when the owner has none), and retrying a partial
 * attempt is safe.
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

async function initTestDb(): Promise<TestDb> {
  const { createTestDb } = await import("./helpers/pg-test-db");
  return (await createTestDb()).db;
}

const OWNER_EMAIL = "setup-owner@cafe.test";
const MENU_ID = "setup-menu-1";

function sampleDoc(title: string, id = MENU_ID): MenuDocument {
  return menuDocumentSchema.parse({
    ...createSampleMenuDocument(),
    id,
    title,
  });
}

function jsonRequest(body: unknown, origin = "http://test.local"): Request {
  return new Request("http://test.local/api/menus/menu-1/publish-setup", {
    method: "POST",
    headers: { "content-type": "application/json", host: "test.local", origin },
    body: JSON.stringify(body),
  });
}

function menuParams(menuId = MENU_ID): { params: Promise<{ menuId: string }> } {
  return { params: Promise.resolve({ menuId }) };
}

let ownerId: string;

beforeEach(async () => {
  holder.db = await initTestDb();
  const { seedUser } = await import("./helpers/pg-test-db");
  ownerId = await seedUser(holder.db, OWNER_EMAIL, "Owner");
  holder.userId = ownerId;
}, 60_000);

describe("POST /api/menus/[menuId]/publish-setup", () => {
  it("creates the restaurant, attaches the draft and publishes it", async () => {
    const doc = sampleDoc("Sunny Side Café — Lunch");
    const res = await publishSetup(
      jsonRequest({
        doc,
        restaurantName: "Sunny Side Café",
      }),
      menuParams()
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.created).toEqual({ restaurant: true, menu: true });
    expect(body.restaurant.name).toBe("Sunny Side Café");
    expect(body.restaurant.slug).toBe("sunny-side-cafe");
    expect(body.publication).toMatchObject({ menuId: MENU_ID, isLive: true });

    expect(await listRestaurantsForUser(holder.db!, ownerId)).toHaveLength(1);
    expect(await listMenusForUser(holder.db!, ownerId)).toHaveLength(1);
    // The snapshot is addressed by the café and the derived menu slug.
    const live = await getPublishedMenuByPath(
      holder.db!,
      "sunny-side-cafe",
      "sunny-side-cafe-lunch"
    );
    expect(live?.doc.id).toBe(MENU_ID);
    expect(live?.doc.title).toBe("Sunny Side Café — Lunch");
  });

  it("uses the owner's existing restaurant instead of adding another", async () => {
    const existing = await createRestaurant(holder.db!, ownerId, "Existing Café");
    const res = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Lunch"),
        // The wizard prefills a name; with one owned restaurant the id is
        // what counts and no second café is created.
        restaurantName: "A Different Name",
      }),
      menuParams()
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.created).toEqual({ restaurant: false, menu: true });
    expect(body.restaurant).toEqual({
      id: existing.id,
      name: "Existing Café",
      slug: "existing-cafe",
    });
    expect(await listRestaurantsForUser(holder.db!, ownerId)).toHaveLength(1);
  });

  it("publishes the account revision without overwriting it from the local copy", async () => {
    const restaurantId = (await createRestaurant(holder.db!, ownerId, "Account Café")).id;
    await createMenuForUser(holder.db!, ownerId, restaurantId, sampleDoc("Account version"));

    const res = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Stale local version"),
        restaurantId,
      }),
      menuParams()
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.created).toEqual({ restaurant: false, menu: false });
    const live = await getPublishedMenuByPath(holder.db!, "account-cafe", "account-version");
    expect(live?.doc.title).toBe("Account version");
    expect((await getMenuForUser(holder.db!, ownerId, MENU_ID)).doc.title).toBe("Account version");
  });

  it("finishes a partial attempt on retry without duplicating anything", async () => {
    const body = {
      doc: sampleDoc("Retry Lunch"),
      restaurantName: "Retry Café",
    };

    const first = await publishSetup(jsonRequest(body), menuParams());
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.created).toEqual({ restaurant: true, menu: true });

    const second = await publishSetup(jsonRequest(body), menuParams());
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.created).toEqual({ restaurant: false, menu: false });
    expect(secondBody.publication.menuId).toBe(firstBody.publication.menuId);
    expect(secondBody.publication.isLive).toBe(true);

    expect(await listRestaurantsForUser(holder.db!, ownerId)).toHaveLength(1);
    expect(await listMenusForUser(holder.db!, ownerId)).toHaveLength(1);
  });

  it("asks for a restaurant name when the owner has none", async () => {
    const res = await publishSetup(jsonRequest({ doc: sampleDoc("Nameless") }), menuParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_body");
    expect(await listRestaurantsForUser(holder.db!, ownerId)).toHaveLength(0);
    expect(await listMenusForUser(holder.db!, ownerId)).toHaveLength(0);
  });

  it("asks which restaurant to use when the owner has several", async () => {
    const first = await createRestaurant(holder.db!, ownerId, "One Café");
    await createRestaurant(holder.db!, ownerId, "Two Café");

    const undecided = await publishSetup(jsonRequest({ doc: sampleDoc("Lunch") }), menuParams());
    expect(undecided.status).toBe(400);
    expect(await listMenusForUser(holder.db!, ownerId)).toHaveLength(0);

    const chosen = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Lunch"),
        restaurantId: first.id,
      }),
      menuParams()
    );
    expect(chosen.status).toBe(200);
    expect((await chosen.json()).restaurant.id).toBe(first.id);
  });

  it("refuses a draft whose id does not match the route", async () => {
    const res = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Wrong id", "another-menu"),
        restaurantName: "Café",
      }),
      menuParams()
    );

    expect(res.status).toBe(400);
    expect(await listRestaurantsForUser(holder.db!, ownerId)).toHaveLength(0);
  });

  it("refuses staff and other tenants, and writes nothing", async () => {
    const restaurantId = (await createRestaurant(holder.db!, ownerId, "Owner Café")).id;
    await createMenuForUser(holder.db!, ownerId, restaurantId, sampleDoc("Owned menu"));

    const { seedUser } = await import("./helpers/pg-test-db");
    const staffId = await seedUser(holder.db!, "setup-staff@cafe.test", "Staff");
    await holder.db!.insert(restaurantMembership).values({
      restaurantId,
      userId: staffId,
      role: "staff",
    });
    holder.userId = staffId;

    const staffRes = await publishSetup(
      jsonRequest({ doc: sampleDoc("Staff copy") }),
      menuParams()
    );
    expect(staffRes.status).toBe(403);

    const outsiderId = await seedUser(holder.db!, "setup-outsider@cafe.test", "Outsider");
    await createRestaurant(holder.db!, outsiderId, "Other Café");
    holder.userId = outsiderId;
    const outsiderRes = await publishSetup(
      jsonRequest({ doc: sampleDoc("Outsider copy") }),
      menuParams()
    );
    expect(outsiderRes.status).toBe(404);
    expect((await getMenuForUser(holder.db!, ownerId, MENU_ID)).doc.title).toBe("Owned menu");
  });

  it("keeps the draft after an explicit link is taken, and a retry publishes", async () => {
    const restaurantId = (await createRestaurant(holder.db!, ownerId, "Link Café")).id;
    await createMenuForUser(holder.db!, ownerId, restaurantId, sampleDoc("First", "first-menu"));
    await publishMenuForUser(holder.db!, ownerId, "first-menu", {
      slug: "lunch",
    });

    const taken = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Second"),
        restaurantId,
        slug: "lunch",
      }),
      menuParams()
    );
    expect(taken.status).toBe(409);
    expect((await taken.json()).error.code).toBe("slug_taken");
    // The account copy exists, so nothing the owner typed was lost.
    expect(await listMenusForUser(holder.db!, ownerId)).toHaveLength(2);

    const retry = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Second"),
        restaurantId,
      }),
      menuParams()
    );
    expect(retry.status).toBe(200);
    expect((await retry.json()).publication.isLive).toBe(true);
  });

  it("publishes a new café at the address the owner chose", async () => {
    const doc = sampleDoc("All Day Menu");
    const res = await publishSetup(
      jsonRequest({
        doc,
        restaurantName: "Duck Fat Bistro",
        restaurantSlug: "duck-fat-kitchen",
      }),
      menuParams()
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.restaurant).toMatchObject({
      name: "Duck Fat Bistro",
      slug: "duck-fat-kitchen",
    });
    const live = await getPublishedMenuByPath(holder.db!, "duck-fat-kitchen", "all-day-menu");
    expect(live?.doc.id).toBe(MENU_ID);
  });

  it("gives an existing café with no address the address chosen at publish", async () => {
    const existing = await createRestaurant(holder.db!, ownerId, "Harbour Kitchen");
    const res = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Lunch"),
        restaurantId: existing.id,
        restaurantSlug: "harbour-kitchen",
      }),
      menuParams()
    );

    expect(res.status).toBe(200);
    expect((await res.json()).restaurant.slug).toBe("harbour-kitchen");
    const [row] = await listRestaurantsForUser(holder.db!, ownerId);
    expect(row?.slug).toBe("harbour-kitchen");
  });

  it("refuses to change a café's live address at publish", async () => {
    const existing = await createRestaurant(holder.db!, ownerId, "Duck Fat Bistro");
    await setRestaurantSlugForUser(holder.db!, ownerId, existing.id, "duck-fat-bistro");

    const res = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Lunch"),
        restaurantId: existing.id,
        restaurantSlug: "duck-fat-kitchen",
      }),
      menuParams()
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_body");
    const [row] = await listRestaurantsForUser(holder.db!, ownerId);
    expect(row?.slug).toBe("duck-fat-bistro");
    expect(await listMenusForUser(holder.db!, ownerId)).toHaveLength(0);
  });

  it("leaves a taken café address unpublished and finishes on a free one", async () => {
    const { seedUser } = await import("./helpers/pg-test-db");
    const otherId = await seedUser(holder.db!, "setup-other@cafe.test", "Other");
    const other = await createRestaurant(holder.db!, otherId, "Other Café");
    await setRestaurantSlugForUser(holder.db!, otherId, other.id, "duck-fat-kitchen");

    const taken = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Lunch"),
        restaurantName: "Duck Fat Bistro",
        restaurantSlug: "duck-fat-kitchen",
      }),
      menuParams()
    );
    expect(taken.status).toBe(409);
    expect((await taken.json()).error.code).toBe("slug_taken");
    expect(await listMenusForUser(holder.db!, ownerId)).toHaveLength(0);

    const retry = await publishSetup(
      jsonRequest({
        doc: sampleDoc("Lunch"),
        restaurantName: "Duck Fat Bistro",
        restaurantSlug: "duck-fat-2",
      }),
      menuParams()
    );
    expect(retry.status).toBe(200);
    const body = await retry.json();
    expect(body.created).toEqual({ restaurant: false, menu: true });
    expect(body.restaurant).toMatchObject({ name: "Duck Fat Bistro", slug: "duck-fat-2" });
  });

  it("refuses a reserved café address", async () => {
    const res = await publishSetup(
      jsonRequest({ doc: sampleDoc("Lunch"), restaurantName: "Blog", restaurantSlug: "www" }),
      menuParams()
    );

    expect(res.status).toBe(400);
    expect(await listRestaurantsForUser(holder.db!, ownerId)).toHaveLength(0);
  });

  it("requires a session and refuses another site", async () => {
    holder.userId = null;
    const signedOut = await publishSetup(
      jsonRequest({ doc: sampleDoc("No session"), restaurantName: "Café" }),
      menuParams()
    );
    expect(signedOut.status).toBe(401);

    holder.userId = ownerId;
    const crossOrigin = await publishSetup(
      jsonRequest({ doc: sampleDoc("Cross origin"), restaurantName: "Café" }, "http://evil.test"),
      menuParams()
    );
    expect(crossOrigin.status).toBe(403);
    expect(await listRestaurantsForUser(holder.db!, ownerId)).toHaveLength(0);
  });
});
