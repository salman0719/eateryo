import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_PICKUP_ESTIMATE } from "@/lib/db/schema";
import {
  MAX_PICKUP_ESTIMATE_LENGTH,
  getPickupPrefs,
  normalizePickupEstimate,
  updatePickupPrefsForOwner,
} from "@/features/pickup/prefs";
import { getRestaurantBySlug } from "@/features/tables/repo";
import { addMemberForOwner, createRestaurant } from "@/features/tenancy/repo";
import { createTestDb, seedUser, type TestDb } from "./helpers/pg-test-db";

/**
 * Slice 1 — pickup preference: owner switch (OFF default), payment till
 * (`online` default, `counter` or `choice`), and the rough ready estimate.
 * Reads are member-scoped, writes owner-only; a foreign id reads as null.
 * Slice 1 adds no order columns and no ordering — only these three fields.
 */
describe("pickup prefs", () => {
  let db: TestDb;
  let owner: string;
  let staff: string;
  let outsider: string;
  let restaurantId: string;

  beforeEach(async () => {
    ({ db } = await createTestDb());
    owner = await seedUser(db, "pickup-owner@cafe.test", "Owner");
    staff = await seedUser(db, "pickup-staff@cafe.test", "Staff");
    outsider = await seedUser(db, "pickup-out@cafe.test", "Outsider");
    restaurantId = (await createRestaurant(db, owner, "Café Pickup")).id;
    await addMemberForOwner(db, owner, restaurantId, "pickup-staff@cafe.test", "staff");
  }, 60_000);

  it("defaults to off, pay online, and the default estimate", async () => {
    const prefs = await getPickupPrefs(db, owner, restaurantId);
    expect(prefs).toMatchObject({
      enabled: false,
      payment: "online",
      estimate: DEFAULT_PICKUP_ESTIMATE,
      role: "owner",
    });
  });

  it("is invisible across tenants and writable only by owners", async () => {
    expect(await getPickupPrefs(db, outsider, restaurantId)).toBeNull();
    expect(
      await updatePickupPrefsForOwner(db, staff, restaurantId, {
        enabled: true,
        payment: "counter",
        estimate: "Ready in about 10 min",
      })
    ).toBeNull();
    expect(
      await updatePickupPrefsForOwner(db, outsider, restaurantId, {
        enabled: true,
        payment: "counter",
        estimate: "Ready in about 10 min",
      })
    ).toBeNull();
  });

  it("round-trips the owner switch, every till, and the estimate", async () => {
    for (const payment of ["online", "counter", "choice"] as const) {
      const updated = await updatePickupPrefsForOwner(db, owner, restaurantId, {
        enabled: true,
        payment,
        estimate: "Ready in about 10 min",
      });
      expect(updated).toMatchObject({ enabled: true, payment, estimate: "Ready in about 10 min" });
    }
    const off = await updatePickupPrefsForOwner(db, owner, restaurantId, {
      enabled: false,
      payment: "online",
      estimate: DEFAULT_PICKUP_ESTIMATE,
    });
    expect(off).toMatchObject({ enabled: false });
  });

  it("coerces a blank estimate to the default and trims the rest", async () => {
    expect(normalizePickupEstimate("")).toBe(DEFAULT_PICKUP_ESTIMATE);
    expect(normalizePickupEstimate("   ")).toBe(DEFAULT_PICKUP_ESTIMATE);
    expect(normalizePickupEstimate("  Ready in about 10 min  ")).toBe("Ready in about 10 min");
    const updated = await updatePickupPrefsForOwner(db, owner, restaurantId, {
      enabled: true,
      payment: "online",
      estimate: "",
    });
    expect(updated?.estimate).toBe(DEFAULT_PICKUP_ESTIMATE);
  });

  it("reaches the diner read path with the owner state", async () => {
    const { setRestaurantSlugForUser } = await import("@/features/tables/repo");
    await setRestaurantSlugForUser(db, owner, restaurantId, "cafe-pickup");
    // Defaults ride the public identity row before the owner changes anything.
    expect(await getRestaurantBySlug(db, "cafe-pickup")).toMatchObject({
      id: restaurantId,
      pickupEnabled: false,
      pickupPayment: "online",
      pickupEstimate: DEFAULT_PICKUP_ESTIMATE,
    });
    await updatePickupPrefsForOwner(db, owner, restaurantId, {
      enabled: true,
      payment: "choice",
      estimate: "Ready in about 10 min",
    });
    expect(await getRestaurantBySlug(db, "cafe-pickup")).toMatchObject({
      id: restaurantId,
      pickupEnabled: true,
      pickupPayment: "choice",
      pickupEstimate: "Ready in about 10 min",
    });
    expect(MAX_PICKUP_ESTIMATE_LENGTH).toBe(120);
  });
});
