import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET as getPickup,
  PATCH as patchPickup,
} from "@/app/api/restaurants/[restaurantId]/pickup/route";
import { DEFAULT_PICKUP_ESTIMATE } from "@/lib/db/schema";
import { PAYMENTS_FEATURE_DISABLED_MESSAGE } from "@/features/payments/availability";
import { addMemberForOwner, createRestaurant } from "@/features/tenancy/repo";
import { installOpenPaymentGateEnv } from "./helpers/payments-gate";
import type { TestDb } from "./helpers/pg-test-db";

/**
 * Slice 1 — GET|PATCH /api/restaurants/[restaurantId]/pickup. Any member
 * may read; only an owner may write. Outsiders get 404 (ids stay
 * unprobeable), staff writers get 403, anonymous callers get 401. A blank
 * estimate coerces to the default, an overlong one gets 400.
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
  const { db } = await createTestDb();
  return db;
}

let ownerId: string;
let staffId: string;
let outsiderId: string;
let restaurantId: string;

function params() {
  return { params: Promise.resolve({ restaurantId }) };
}

function patchRequest(body: unknown): Request {
  return new Request(`http://test.local/api/restaurants/${restaurantId}/pickup`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

let restorePaymentGate: (() => void) | null = null;

beforeEach(async () => {
  restorePaymentGate = installOpenPaymentGateEnv();
  holder.db = await initTestDb();
  const { seedUser } = await import("./helpers/pg-test-db");
  ownerId = await seedUser(holder.db, "pickup-api-owner@cafe.test", "Owner");
  staffId = await seedUser(holder.db, "pickup-api-staff@cafe.test", "Staff");
  outsiderId = await seedUser(holder.db, "pickup-api-out@cafe.test", "Outsider");
  restaurantId = (await createRestaurant(holder.db, ownerId, "Cafe Pickup")).id;
  await addMemberForOwner(holder.db, ownerId, restaurantId, "pickup-api-staff@cafe.test", "staff");
}, 60_000);

afterEach(() => {
  restorePaymentGate?.();
  restorePaymentGate = null;
});

describe("GET /api/restaurants/[restaurantId]/pickup", () => {
  it("reads defaults for members, 404s across tenants, 401s anonymously", async () => {
    holder.userId = ownerId;
    const ownerRes = await getPickup(new Request("http://test.local/"), params());
    expect(ownerRes.status).toBe(200);
    expect((await ownerRes.json()).pickup).toMatchObject({
      enabled: false,
      payment: "online",
      estimate: DEFAULT_PICKUP_ESTIMATE,
    });

    holder.userId = staffId;
    const staffRes = await getPickup(new Request("http://test.local/"), params());
    expect(staffRes.status).toBe(200);
    expect((await staffRes.json()).pickup.role).toBe("staff");

    holder.userId = outsiderId;
    const outRes = await getPickup(new Request("http://test.local/"), params());
    expect(outRes.status).toBe(404);

    holder.userId = null;
    const anonRes = await getPickup(new Request("http://test.local/"), params());
    expect(anonRes.status).toBe(401);
  });
});

describe("PATCH /api/restaurants/[restaurantId]/pickup", () => {
  it("writes for owners, coercing a blank estimate to the default", async () => {
    holder.userId = ownerId;
    const res = await patchPickup(
      patchRequest({ enabled: true, payment: "choice", estimate: "Ready in about 10 min" }),
      params()
    );
    expect(res.status).toBe(200);
    expect((await res.json()).pickup).toEqual({
      enabled: true,
      payment: "choice",
      estimate: "Ready in about 10 min",
    });

    const blanked = await patchPickup(
      patchRequest({ enabled: true, payment: "counter", estimate: "   " }),
      params()
    );
    expect((await blanked.json()).pickup).toEqual({
      enabled: true,
      payment: "counter",
      estimate: DEFAULT_PICKUP_ESTIMATE,
    });
  });

  it("allows only counter pickup payment while the gate is closed", async () => {
    holder.userId = ownerId;
    const first = await patchPickup(
      patchRequest({ enabled: true, payment: "counter", estimate: "Ready soon" }),
      params()
    );
    expect(first.status).toBe(200);

    process.env.STRIPE_PAYMENTS_ENABLED = "false";
    for (const payment of ["online", "choice"] as const) {
      const refused = await patchPickup(
        patchRequest({ enabled: true, payment, estimate: "Ready soon" }),
        params()
      );
      expect(refused.status).toBe(403);
      expect((await refused.json()).error).toEqual({
        code: "feature_disabled",
        message: PAYMENTS_FEATURE_DISABLED_MESSAGE,
      });
    }

    const read = await getPickup(new Request("http://test.local/"), params());
    expect((await read.json()).pickup.payment).toBe("counter");

    const counter = await patchPickup(
      patchRequest({ enabled: true, payment: "counter", estimate: "Closed gate counter" }),
      params()
    );
    expect(counter.status).toBe(200);
    expect((await counter.json()).pickup).toMatchObject({
      enabled: true,
      payment: "counter",
      estimate: "Closed gate counter",
    });
  });

  it("refuses online or choice pickup payment for a non-allowlisted owner", async () => {
    process.env.FEATURE_FLAGS = JSON.stringify({
      payments: { emails: ["someone-else@cafe.test"] },
    });
    holder.userId = ownerId;

    const online = await patchPickup(
      patchRequest({ enabled: true, payment: "online", estimate: "Ready soon" }),
      params()
    );
    expect(online.status).toBe(403);
    expect((await online.json()).error.code).toBe("feature_disabled");

    const counter = await patchPickup(
      patchRequest({ enabled: true, payment: "counter", estimate: "Ready soon" }),
      params()
    );
    expect(counter.status).toBe(200);
    expect((await counter.json()).pickup.payment).toBe("counter");
  });

  it("keeps validation, staff, outsider and anonymous refusals ahead of the gate", async () => {
    process.env.STRIPE_PAYMENTS_ENABLED = "false";

    holder.userId = ownerId;
    const long = await patchPickup(
      patchRequest({ enabled: true, payment: "online", estimate: "x".repeat(121) }),
      params()
    );
    expect(long.status).toBe(400);
    expect((await long.json()).error.code).toBe("invalid_body");

    holder.userId = staffId;
    const staffRes = await patchPickup(
      patchRequest({ enabled: true, payment: "online", estimate: "Ready soon" }),
      params()
    );
    expect(staffRes.status).toBe(403);
    expect((await staffRes.json()).error.code).toBe("forbidden");

    holder.userId = outsiderId;
    expect(
      (
        await patchPickup(
          patchRequest({ enabled: true, payment: "online", estimate: "Ready soon" }),
          params()
        )
      ).status
    ).toBe(404);

    holder.userId = null;
    expect(
      (
        await patchPickup(
          patchRequest({ enabled: true, payment: "counter", estimate: "Ready soon" }),
          params()
        )
      ).status
    ).toBe(401);
  });

  it("refuses an overlong estimate, staff writers, outsiders, and strangers", async () => {
    holder.userId = ownerId;
    const long = await patchPickup(
      patchRequest({ enabled: true, payment: "online", estimate: "x".repeat(121) }),
      params()
    );
    expect(long.status).toBe(400);
    expect((await long.json()).error.code).toBe("invalid_body");

    holder.userId = staffId;
    const staffRes = await patchPickup(
      patchRequest({ enabled: true, payment: "online", estimate: "Ready soon" }),
      params()
    );
    expect(staffRes.status).toBe(403);

    holder.userId = outsiderId;
    const outRes = await patchPickup(
      patchRequest({ enabled: true, payment: "online", estimate: "Ready soon" }),
      params()
    );
    expect(outRes.status).toBe(404);

    holder.userId = null;
    const anonRes = await patchPickup(
      patchRequest({ enabled: true, payment: "online", estimate: "Ready soon" }),
      params()
    );
    expect(anonRes.status).toBe(401);
  });
});
