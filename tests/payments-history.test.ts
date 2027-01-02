import { beforeEach, describe, expect, it } from "vitest";

import { hasAnyPaymentHistory } from "@/features/payments/accounts";
import { createRestaurant } from "@/features/tenancy/repo";
import { order, restaurantPaymentAccount } from "@/lib/db/schema";
import { createTestDb, seedUser, type TestDb } from "./helpers/pg-test-db";

/**
 * The cheap privacy-page check: any Stripe account row or order card state
 * keeps the processor disclosure visible after the launch gate is closed.
 */
describe("hasAnyPaymentHistory", () => {
  let db: TestDb;
  let ownerId: string;
  let restaurantId: string;

  beforeEach(async () => {
    ({ db } = await createTestDb());
    ownerId = await seedUser(db, "history-owner@cafe.test", "Owner");
    restaurantId = (await createRestaurant(db, ownerId, "History Café")).id;
  }, 60_000);

  it("reports false for a café with no payment account or card order", async () => {
    await expect(hasAnyPaymentHistory(db)).resolves.toBe(false);
  });

  it("reports true when any Stripe account row exists", async () => {
    await db.insert(restaurantPaymentAccount).values({
      restaurantId,
      externalAccountId: "acct_history_1",
    });
    await expect(hasAnyPaymentHistory(db)).resolves.toBe(true);
  });

  it("reports true when any order carries a card provider or payment state", async () => {
    await db.insert(order).values({
      restaurantId,
      menuTitle: "Lunch",
      tableLabel: "3",
      paymentProvider: "stripe",
      paymentStatus: "unpaid",
    });
    await expect(hasAnyPaymentHistory(db)).resolves.toBe(true);
  });
});
