import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET as checkCafeAddressRoute } from "@/app/api/cafe-address/route";
import { SLUG_MAX_LENGTH } from "@/features/publishing/schema";
import {
  cafeAddressSchema,
  checkCafeAddress,
  isReservedCafeAddress,
  normalizeCafeAddressInput,
  suggestCafeAddress,
} from "@/features/tables/cafe-address";
import {
  ensureRestaurantSlug,
  setRestaurantSlugForUser,
  TableRepoError,
} from "@/features/tables/repo";
import { createRestaurant } from "@/features/tenancy/repo";
import type { TestDb } from "./helpers/pg-test-db";

/**
 * The owner-chosen café address: the shared rules the field and the server
 * agree on, and the availability check the publish form and Settings ask.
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

describe("café address rules", () => {
  it("suggests an address from the café name", () => {
    expect(suggestCafeAddress("Duck Fat Bistro")).toBe("duck-fat-bistro");
    expect(suggestCafeAddress("  Sunny Side Café — Kitchen! ")).toBe("sunny-side-cafe-kitchen");
    expect(suggestCafeAddress("Rock & Roll  /  Grill")).toBe("rock-roll-grill");
  });

  it("suggests nothing when the name has no usable characters", () => {
    expect(suggestCafeAddress("🍜")).toBe("");
    expect(suggestCafeAddress("   ")).toBe("");
  });

  it("keeps a long suggestion within the maximum and without a trailing hyphen", () => {
    const long = suggestCafeAddress("The Very Long Name Of A Café That Keeps Going And Going");
    expect(long.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(long.endsWith("-")).toBe(false);
    expect(cafeAddressSchema.safeParse(long).success).toBe(true);
  });

  it("cleans an address while the owner types", () => {
    expect(normalizeCafeAddressInput("Duck Fat Bistro")).toBe("duck-fat-bistro");
    expect(normalizeCafeAddressInput("  Café--A  ")).toBe("cafe-a-");
    expect(normalizeCafeAddressInput("---Already--Slugged")).toBe("already-slugged");
    expect(normalizeCafeAddressInput("Duck Fat!")).toBe("duck-fat-");
  });

  it("names each problem in the hint", () => {
    expect(checkCafeAddress("")).toMatchObject({
      status: "empty",
      message: "Type an address, or use the suggestion below.",
    });
    expect(checkCafeAddress("duck-fat-")).toMatchObject({
      status: "trailing_hyphen",
      message: "End the address with a letter or number.",
    });
    expect(checkCafeAddress("Bad Slug!")).toMatchObject({ status: "format" });
    expect(checkCafeAddress("blog")).toMatchObject({
      status: "reserved",
      message: "That address is reserved. Pick another.",
    });
    expect(checkCafeAddress("duck-fat-bistro", { taken: true })).toMatchObject({
      status: "taken",
      message: "That address is already used by another café.",
    });
    expect(checkCafeAddress("duck-fat-bistro", { current: "duck-fat-bistro" })).toMatchObject({
      status: "same",
      message: "This is already your café’s address.",
    });
    expect(checkCafeAddress("duck-fat-bistro")).toMatchObject({
      status: "ok",
      message: "Available — this address is free.",
    });
  });

  it("rejects reserved and malformed addresses on the server rule", () => {
    expect(isReservedCafeAddress("www")).toBe(true);
    expect(isReservedCafeAddress("preview")).toBe(true);
    expect(isReservedCafeAddress("duck-fat")).toBe(false);
    expect(cafeAddressSchema.safeParse("duck-fat-bistro").success).toBe(true);
    expect(cafeAddressSchema.safeParse("www").success).toBe(false);
    expect(cafeAddressSchema.safeParse("Bad Slug!").success).toBe(false);
    expect(cafeAddressSchema.safeParse("a".repeat(SLUG_MAX_LENGTH + 1)).success).toBe(false);
  });
});

describe("café address storage", () => {
  let db: TestDb;
  let ownerId: string;
  let restaurantId: string;

  beforeEach(async () => {
    const { createTestDb, seedUser } = await import("./helpers/pg-test-db");
    ({ db } = await createTestDb());
    ownerId = await seedUser(db, "address-owner@cafe.test", "Owner");
    restaurantId = (await createRestaurant(db, ownerId, "Duck Fat Bistro")).id;
    holder.db = db;
    holder.userId = ownerId;
  }, 60_000);

  it("refuses a reserved address and takes a valid one", async () => {
    await expect(
      setRestaurantSlugForUser(db, ownerId, restaurantId, "admin")
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      setRestaurantSlugForUser(db, ownerId, restaurantId, "duck-fat-bistro")
    ).resolves.toMatchObject({ slug: "duck-fat-bistro" });
  });

  it("skips a reserved candidate when claiming from the café name", async () => {
    const blog = await createRestaurant(db, ownerId, "Blog");
    await expect(ensureRestaurantSlug(db, blog.id)).resolves.toMatchObject({ slug: "blog-2" });
  });

  it("answers whether an address is free", async () => {
    const request = (slug?: string) =>
      new Request(
        `http://localhost/api/cafe-address${slug === undefined ? "" : `?slug=${encodeURIComponent(slug)}`}`
      );

    await setRestaurantSlugForUser(db, ownerId, restaurantId, "duck-fat-bistro");

    const taken = await checkCafeAddressRoute(request("duck-fat-bistro"));
    expect(taken.status).toBe(200);
    expect(taken.headers.get("cache-control")).toBe("no-store");
    expect(await taken.json()).toEqual({ slug: "duck-fat-bistro", available: false });

    const free = await checkCafeAddressRoute(request("harbour-kitchen"));
    expect(free.status).toBe(200);
    expect(await free.json()).toEqual({ slug: "harbour-kitchen", available: true });

    const reserved = await checkCafeAddressRoute(request("www"));
    expect(reserved.status).toBe(400);
    expect((await reserved.json()).error).toMatchObject({
      code: "invalid_body",
      message: "That address is reserved. Pick another.",
    });

    const missing = await checkCafeAddressRoute(request());
    expect(missing.status).toBe(400);

    holder.userId = null;
    const signedOut = await checkCafeAddressRoute(request("duck-fat-bistro"));
    expect(signedOut.status).toBe(401);
    expect((await signedOut.json()).error.code).toBe("unauthorized");
  });

  it("keeps the repo error shape for a refused write", async () => {
    await expect(setRestaurantSlugForUser(db, ownerId, restaurantId, "www")).rejects.toBeInstanceOf(
      TableRepoError
    );
  });
});
