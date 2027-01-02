import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET as getPayments,
  PATCH as patchPayments,
} from "@/app/api/restaurants/[restaurantId]/payments/route";
import { POST as connectPayments } from "@/app/api/restaurants/[restaurantId]/payments/connect/route";
import { POST as refreshPayments } from "@/app/api/restaurants/[restaurantId]/payments/refresh/route";
import { POST as checkPayments } from "@/app/api/restaurants/[restaurantId]/payments/check/route";
import { POST as disablePayments } from "@/app/api/restaurants/[restaurantId]/payments/disable/route";
import { PAYMENTS_FEATURE_DISABLED_MESSAGE } from "@/features/payments/availability";
import { addMemberForOwner, createRestaurant, getRestaurantForUser } from "@/features/tenancy/repo";
import { restaurantPaymentAccount } from "@/lib/db/schema";
import { installOpenPaymentGateEnv } from "./helpers/payments-gate";
import { seedUser, type TestDb } from "./helpers/pg-test-db";

const providerMocks = vi.hoisted(() => ({
  createCoreAccount: vi.fn(),
  createAccountLink: vi.fn(),
  retrieveAccountStatus: vi.fn(),
}));

vi.mock("@/features/payments/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/payments/provider")>();
  return {
    ...actual,
    createCoreAccount: providerMocks.createCoreAccount,
    createAccountLink: providerMocks.createAccountLink,
    retrieveAccountStatus: providerMocks.retrieveAccountStatus,
  };
});

const holder: { db: TestDb | null; userId: string | null } = { db: null, userId: null };

vi.mock("@/lib/auth/session", () => ({
  getSessionUserId: vi.fn(async () => holder.userId),
}));

vi.mock("@/lib/db", () => ({
  getDb: () => {
    if (!holder.db) throw new Error("test db not initialised");
    return holder.db;
  },
}));

const OWNER_EMAIL = "gate-owner@cafe.test";
const OTHER_OWNER_EMAIL = "gate-other-owner@cafe.test";

let db: TestDb;
let ownerId: string;
let staffId: string;
let outsiderId: string;
let otherOwnerId: string;
let restaurantId: string;
let otherRestaurantId: string;
let restorePaymentGate: (() => void) | null = null;

function params(id = restaurantId) {
  return { params: Promise.resolve({ restaurantId: id }) };
}

function postRequest(path: string, body?: unknown): Request {
  return new Request(`http://test.local/api/restaurants/${restaurantId}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function patchRequest(body: unknown): Request {
  return new Request(`http://test.local/api/restaurants/${restaurantId}/payments`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function getRequest(): Request {
  return new Request(`http://test.local/api/restaurants/${restaurantId}/payments`);
}

async function addAccount(
  id = restaurantId,
  overrides: Partial<typeof restaurantPaymentAccount.$inferInsert> = {}
) {
  await db.insert(restaurantPaymentAccount).values({
    restaurantId: id,
    provider: "stripe",
    mode: "online",
    livemode: false,
    externalAccountId: `acct_gate_${id}`,
    status: "active",
    chargesEnabled: true,
    payoutsEnabled: true,
    detailsSubmitted: true,
    defaultCurrency: "AUD",
    connectedAt: new Date(),
    ...overrides,
  });
}

async function readAccount(id = restaurantId) {
  const rows = await db
    .select()
    .from(restaurantPaymentAccount)
    .where(eq(restaurantPaymentAccount.restaurantId, id));
  return rows[0] ?? null;
}

function openGate(flagConfig?: Record<string, unknown>) {
  process.env.STRIPE_PAYMENTS_ENABLED = "true";
  if (flagConfig) process.env.FEATURE_FLAGS = JSON.stringify(flagConfig);
}

beforeEach(async () => {
  restorePaymentGate = installOpenPaymentGateEnv({ STRIPE_PAYMENTS_ENABLED: "false" });
  const { createTestDb } = await import("./helpers/pg-test-db");
  db = (await createTestDb()).db;
  holder.db = db;
  ownerId = await seedUser(db, OWNER_EMAIL, "Owner");
  staffId = await seedUser(db, "gate-staff@cafe.test", "Staff");
  outsiderId = await seedUser(db, "gate-outsider@cafe.test", "Outsider");
  otherOwnerId = await seedUser(db, OTHER_OWNER_EMAIL, "Other Owner");
  restaurantId = (await createRestaurant(db, ownerId, "Café Gate")).id;
  otherRestaurantId = (await createRestaurant(db, otherOwnerId, "Café Other")).id;
  await addMemberForOwner(db, ownerId, restaurantId, "gate-staff@cafe.test", "staff");
  providerMocks.createCoreAccount.mockReset().mockResolvedValue({
    id: "acct_route_new",
    livemode: false,
  });
  providerMocks.createAccountLink.mockReset().mockResolvedValue({
    url: "https://connect.stripe.test/onboarding",
    expiresAt: null,
  });
  providerMocks.retrieveAccountStatus.mockReset().mockResolvedValue({
    chargesEnabled: true,
    payoutsEnabled: true,
    detailsSubmitted: true,
    country: "AU",
    defaultCurrency: "AUD",
    requirementCodes: [],
  });
}, 60_000);

afterEach(() => {
  restorePaymentGate?.();
  restorePaymentGate = null;
  vi.unstubAllGlobals();
});

describe("GET /api/restaurants/[restaurantId]/payments availability", () => {
  it("hides the account and returns gate availability while closed", async () => {
    await addAccount();
    holder.userId = ownerId;

    const res = await getPayments(getRequest(), params());
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      account: null,
      availability: {
        setupOffered: false,
        cardsAvailable: false,
        publicOffered: false,
        reason: "switch_off",
      },
    });
    expect(JSON.stringify(body)).not.toContain("sk_test");
    expect(JSON.stringify(body)).not.toContain(OWNER_EMAIL);

    holder.userId = staffId;
    const staffRes = await getPayments(getRequest(), params());
    expect(staffRes.status).toBe(200);
    expect((await staffRes.json()).account).toBeNull();

    holder.userId = outsiderId;
    expect((await getPayments(getRequest(), params())).status).toBe(404);

    holder.userId = null;
    expect((await getPayments(getRequest(), params())).status).toBe(401);
  });

  it("returns the account and ready availability when the gate is open", async () => {
    await addAccount();
    openGate();
    holder.userId = ownerId;

    const res = await getPayments(getRequest(), params());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.account).toMatchObject({
      mode: "online",
      status: "active",
      chargesEnabled: true,
      defaultCurrency: "AUD",
    });
    expect(body.availability).toEqual({
      setupOffered: true,
      cardsAvailable: true,
      publicOffered: true,
      reason: "ready",
    });

    holder.userId = staffId;
    const staffRes = await getPayments(getRequest(), params());
    expect(staffRes.status).toBe(200);
    expect((await staffRes.json()).account).not.toBeNull();
  });

  it("shows availability without the account to a non-allowlisted café owner", async () => {
    await addAccount(restaurantId);
    await addAccount(otherRestaurantId);
    openGate({ payments: { emails: [OWNER_EMAIL] } });

    holder.userId = ownerId;
    const allowed = await getPayments(getRequest(), params());
    expect(allowed.status).toBe(200);
    const allowedBody = await allowed.json();
    expect(allowedBody.account).not.toBeNull();
    expect(allowedBody.availability.setupOffered).toBe(true);

    holder.userId = otherOwnerId;
    const closed = await getPayments(getRequest(), params(otherRestaurantId));
    expect(closed.status).toBe(200);
    expect(await closed.json()).toEqual({
      account: null,
      availability: {
        setupOffered: false,
        cardsAvailable: false,
        publicOffered: true,
        reason: "rollout_closed",
      },
    });
  });
});

describe("owner payment mutations", () => {
  it("PATCH refuses with feature_disabled while closed and keeps disable exempt", async () => {
    await addAccount();
    holder.userId = ownerId;

    const refused = await patchPayments(patchRequest({ mode: "at_venue" }), params());
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toEqual({
      code: "feature_disabled",
      message: PAYMENTS_FEATURE_DISABLED_MESSAGE,
    });
    expect((await readAccount())?.mode).toBe("online");

    const disabled = await disablePayments(postRequest("payments/disable"), params());
    expect(disabled.status).toBe(200);
    expect((await readAccount())?.mode).toBe("at_venue");
  });

  it("PATCH preserves anonymous 401, outsider 404, and staff 403 before the gate", async () => {
    await addAccount();

    holder.userId = null;
    expect((await patchPayments(patchRequest({ mode: "at_venue" }), params())).status).toBe(401);

    holder.userId = outsiderId;
    const outsider = await patchPayments(patchRequest({ mode: "at_venue" }), params());
    expect(outsider.status).toBe(404);

    holder.userId = staffId;
    const staff = await patchPayments(patchRequest({ mode: "at_venue" }), params());
    expect(staff.status).toBe(403);
    expect((await staff.json()).error.code).toBe("forbidden");

    expect((await readAccount())?.mode).toBe("online");
  });

  it("PATCH works for an owner when the gate is open", async () => {
    await addAccount();
    openGate();
    holder.userId = ownerId;

    const toCounter = await patchPayments(patchRequest({ mode: "at_venue" }), params());
    expect(toCounter.status).toBe(200);
    expect((await toCounter.json()).account.mode).toBe("at_venue");

    const toOnline = await patchPayments(patchRequest({ mode: "online" }), params());
    expect(toOnline.status).toBe(200);
    expect((await toOnline.json()).account.mode).toBe("online");
  });

  it("connect, refresh and check refuse owners while closed with no provider call or write", async () => {
    await addAccount();
    holder.userId = ownerId;

    for (const [name, handler] of [
      ["payments/connect", connectPayments],
      ["payments/refresh", refreshPayments],
      ["payments/check", checkPayments],
    ] as const) {
      const res = await handler(postRequest(name), params());
      expect(res.status).toBe(403);
      expect((await res.json()).error).toEqual({
        code: "feature_disabled",
        message: PAYMENTS_FEATURE_DISABLED_MESSAGE,
      });
    }
    expect(providerMocks.createCoreAccount).not.toHaveBeenCalled();
    expect(providerMocks.createAccountLink).not.toHaveBeenCalled();
    expect(providerMocks.retrieveAccountStatus).not.toHaveBeenCalled();
    expect(await readAccount()).toMatchObject({
      externalAccountId: `acct_gate_${restaurantId}`,
      status: "active",
      chargesEnabled: true,
    });
  });

  it("connect, refresh and check preserve 401, 404 and 403 before the gate", async () => {
    await addAccount();
    for (const [name, handler] of [
      ["payments/connect", connectPayments],
      ["payments/refresh", refreshPayments],
      ["payments/check", checkPayments],
    ] as const) {
      holder.userId = null;
      expect((await handler(postRequest(name), params())).status).toBe(401);

      holder.userId = outsiderId;
      expect((await handler(postRequest(name), params())).status).toBe(404);

      holder.userId = staffId;
      expect((await handler(postRequest(name), params())).status).toBe(403);
    }
    expect(providerMocks.createAccountLink).not.toHaveBeenCalled();
  });

  it("refuses a non-allowlisted owner when the deployment switch is on", async () => {
    openGate({ payments: { emails: [OTHER_OWNER_EMAIL] } });
    holder.userId = ownerId;

    const connect = await connectPayments(postRequest("payments/connect"), params());
    expect(connect.status).toBe(403);
    expect((await connect.json()).error.code).toBe("feature_disabled");

    const patch = await patchPayments(patchRequest({ mode: "online" }), params());
    expect(patch.status).toBe(403);
    expect((await patch.json()).error.code).toBe("feature_disabled");
    expect(providerMocks.createCoreAccount).not.toHaveBeenCalled();
    expect(await readAccount()).toBeNull();
  });

  it("connect, refresh and check work for an owner when the gate is open", async () => {
    openGate();
    holder.userId = ownerId;

    const connected = await connectPayments(postRequest("payments/connect"), params());
    expect(connected.status).toBe(200);
    expect(await connected.json()).toEqual({
      url: "https://connect.stripe.test/onboarding",
      expiresAt: null,
    });
    expect(providerMocks.createCoreAccount).toHaveBeenCalledTimes(1);
    expect(await readAccount()).toMatchObject({ externalAccountId: "acct_route_new" });

    const refreshed = await refreshPayments(postRequest("payments/refresh"), params());
    expect(refreshed.status).toBe(200);
    expect(providerMocks.createAccountLink).toHaveBeenCalledTimes(2);

    const checked = await checkPayments(postRequest("payments/check"), params());
    expect(checked.status).toBe(200);
    expect((await checked.json()).account).toMatchObject({
      externalAccountId: "acct_route_new",
      status: "active",
      chargesEnabled: true,
      defaultCurrency: "AUD",
    });
    expect(providerMocks.retrieveAccountStatus).toHaveBeenCalledTimes(1);
    expect(await getRestaurantForUser(db, ownerId, restaurantId)).not.toBeNull();
  });
});
