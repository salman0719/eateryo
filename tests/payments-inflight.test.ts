import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getBoard, POST as placeOrderRoute } from "@/app/api/orders/route";
import { POST as postCheckout } from "@/app/api/orders/[orderId]/checkout/route";
import { POST as postPayment } from "@/app/api/orders/[orderId]/payment/route";
import { POST as postPaymentCheck } from "@/app/api/orders/[orderId]/payment-check/route";
import { POST as stripeWebhook } from "@/app/api/stripe/webhook/route";
import { createOrderTrackingToken } from "@/features/orders/repo";
import { fallbackCopy } from "@/features/payments/resolver";
import { signTestPayload } from "@/features/payments/verify";
import { createRestaurant } from "@/features/tenancy/repo";
import {
  order as orderTable,
  orderLine as orderLineTable,
  restaurantPaymentAccount,
} from "@/lib/db/schema";
import { createTestDb, seedUser, type TestDb } from "./helpers/pg-test-db";

/**
 * In-flight card orders must stay safe while the café gate is off: stored
 * state and paid self-heal stay live on the payment read, the awaiting strip
 * still lists pending rows, checkout refuses without cancelling, and the
 * exempt webhook, staff payment-check and disable paths keep working.
 */

const WEBHOOK_SECRET = "whsec_inflight_gate_off";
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

const ENV_KEYS = [
  "STRIPE_PAYMENTS_ENABLED",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "FEATURE_FLAGS",
  "VERCEL_ENV",
] as const;
const OLD_ENV = new Map<string, string | undefined>();

let db: TestDb;
let caseCounter = 0;
let callerCounter = 0;

async function setupCase(): Promise<{ restaurantId: string; externalAccountId: string }> {
  caseCounter += 1;
  const ownerId = await seedUser(db, `inflight-owner-${caseCounter}@cafe.test`, "Owner");
  const restaurantId = (await createRestaurant(db, ownerId, `Café Inflight ${caseCounter}`)).id;
  const externalAccountId = `acct_inflight_${caseCounter}`;
  await db.insert(restaurantPaymentAccount).values({
    restaurantId,
    provider: "stripe",
    mode: "online",
    livemode: false,
    externalAccountId,
    status: "active",
    chargesEnabled: true,
    payoutsEnabled: true,
    detailsSubmitted: true,
    defaultCurrency: "AUD",
    connectedAt: new Date(),
  });
  holder.userId = ownerId;
  return { restaurantId, externalAccountId };
}

async function insertCardOrder(
  restaurantId: string,
  options: {
    paymentStatus?: "unpaid" | "pending" | "failed" | "paid" | "refunded";
    paymentReference?: string | null;
    ageMin?: number;
  } = {}
): Promise<string> {
  const id = crypto.randomUUID();
  const at = new Date(Date.now() - (options.ageMin ?? 1) * 60_000);
  await db.insert(orderTable).values({
    id,
    restaurantId,
    menuId: null,
    menuTitle: "Dinner",
    tableLabel: "4",
    currency: "AUD",
    note: null,
    status: "new",
    totalCents: 1350,
    paymentStatus: options.paymentStatus ?? "pending",
    paymentProvider: "stripe",
    paymentReference: options.paymentReference ?? null,
    paidAt:
      options.paymentStatus === "paid" || options.paymentStatus === "refunded"
        ? new Date(at.getTime() + 60_000)
        : null,
    createdAt: at,
    updatedAt: at,
  });
  await db.insert(orderLineTable).values({
    orderId: id,
    menuItemId: "item-inflight",
    name: "Pie",
    variantName: null,
    unitPriceCents: 1350,
    quantity: 1,
  });
  return id;
}

async function trackingToken(orderId: string): Promise<string> {
  return (await createOrderTrackingToken(db, orderId)).token;
}

function orderParams(orderId: string): { params: Promise<{ orderId: string }> } {
  return { params: Promise.resolve({ orderId }) };
}

function paymentRequest(orderId: string, body: unknown): Request {
  callerCounter += 1;
  return new Request(`http://test.local/api/orders/${orderId}/payment`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `10.10.0.${callerCounter}`,
    },
    body: JSON.stringify(body),
  });
}

function checkoutRequest(orderId: string, body: unknown): Request {
  callerCounter += 1;
  return new Request(`http://test.local/api/orders/${orderId}/checkout`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `10.10.1.${callerCounter}`,
    },
    body: JSON.stringify(body),
  });
}

function stripeSession(orderId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "cs_test_inflight_session",
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    payment_intent: "pi_test_inflight_paid",
    metadata: { orderId },
    ...overrides,
  };
}

function stubStripe(json: Record<string, unknown>) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(json), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function signedWebhookRequest(rawBody: string): Request {
  return new Request("http://test.local/api/stripe/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": signTestPayload(rawBody, WEBHOOK_SECRET),
    },
    body: rawBody,
  });
}

async function readOrder(orderId: string) {
  const rows = await db.select().from(orderTable).where(eq(orderTable.id, orderId));
  return rows[0]!;
}

beforeAll(async () => {
  for (const key of ENV_KEYS) OLD_ENV.set(key, process.env[key]);
  // The gate is off for every test in this file: switch off, rollout off,
  // and a test key that would otherwise be accepted in preview.
  process.env.STRIPE_PAYMENTS_ENABLED = "false";
  process.env.STRIPE_SECRET_KEY = "sk_test_inflight_key";
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.FEATURE_FLAGS = JSON.stringify({ payments: { disabled: true } });
  delete process.env.VERCEL_ENV;
  db = (await createTestDb()).db;
  holder.db = db;
}, 60_000);

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = OLD_ENV.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("card orders while the café gate is off", () => {
  it("returns stored state and paused copy for every card state on the payment read", async () => {
    const { restaurantId } = await setupCase();
    const statuses = ["unpaid", "pending", "failed", "paid", "refunded"] as const;

    for (const paymentStatus of statuses) {
      const orderId = await insertCardOrder(restaurantId, {
        paymentStatus,
        paymentReference: paymentStatus === "unpaid" ? null : `cs_test_state_${paymentStatus}`,
      });

      const res = await postPayment(
        paymentRequest(orderId, { trackingToken: await trackingToken(orderId) }),
        orderParams(orderId)
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        paymentStatus,
        paymentProvider: "stripe",
        checkout: {
          mode: "at_venue",
          reason: "gate_closed",
          copy: fallbackCopy("gate_closed"),
        },
      });
    }
  });

  it("keeps pending orders in the awaiting strip and refuses checkout without cancelling", async () => {
    const { restaurantId } = await setupCase();
    const fresh = await insertCardOrder(restaurantId, {
      paymentStatus: "pending",
      paymentReference: "cs_test_awaiting",
      ageMin: 2,
    });
    const fetchMock = stubStripe(stripeSession(fresh));

    const board = await getBoard(
      new Request(`http://test.local/api/orders?restaurantId=${restaurantId}`)
    );
    expect(board.status).toBe(200);
    const boardBody = await board.json();
    expect(boardBody.awaiting.orders.map((order: { id: string }) => order.id)).toContain(fresh);

    // A stale sessionless ticket would normally be cancelled on checkout.
    // With the gate off, checkout must refuse first and leave it untouched.
    const stale = await insertCardOrder(restaurantId, {
      paymentStatus: "pending",
      paymentReference: null,
      ageMin: 45,
    });
    const refused = await postCheckout(
      checkoutRequest(stale, { trackingToken: await trackingToken(stale) }),
      orderParams(stale)
    );
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatchObject({
      code: "pay_unavailable",
      message: fallbackCopy("gate_closed"),
      reason: "gate_closed",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readOrder(stale)).toMatchObject({
      status: "new",
      paymentStatus: "pending",
      paymentProvider: "stripe",
    });
  });

  it("still self-heals a paid live session and ignores one for another order", async () => {
    const { restaurantId } = await setupCase();
    const orderId = await insertCardOrder(restaurantId, {
      paymentStatus: "pending",
      paymentReference: "cs_test_inflight_session",
    });
    stubStripe(stripeSession(orderId));

    const healed = await postPayment(
      paymentRequest(orderId, {
        trackingToken: await trackingToken(orderId),
        sessionId: "cs_test_inflight_session",
      }),
      orderParams(orderId)
    );
    expect(healed.status).toBe(200);
    expect(await healed.json()).toMatchObject({
      paymentStatus: "paid",
      live: { paid: true, state: "complete" },
      checkout: { mode: "at_venue", reason: "gate_closed" },
    });
    expect(await readOrder(orderId)).toMatchObject({ paymentStatus: "paid" });
    expect((await readOrder(orderId)).paidAt).not.toBeNull();

    const other = await insertCardOrder(restaurantId, {
      paymentStatus: "pending",
      paymentReference: "cs_test_inflight_session",
    });
    stubStripe(stripeSession("another-order"));
    const untouched = await postPayment(
      paymentRequest(other, {
        trackingToken: await trackingToken(other),
        sessionId: "cs_test_inflight_session",
      }),
      orderParams(other)
    );
    expect(untouched.status).toBe(200);
    expect(await untouched.json()).toMatchObject({ paymentStatus: "pending", live: null });
    expect((await readOrder(other)).paymentStatus).toBe("pending");
  });

  it("still applies paid and refunded webhooks with replay protection", async () => {
    const { restaurantId, externalAccountId } = await setupCase();
    const orderId = await insertCardOrder(restaurantId, {
      paymentStatus: "unpaid",
      paymentReference: null,
    });
    const paidBody = JSON.stringify({
      id: "evt_inflight_paid",
      object: "event",
      type: "checkout.session.completed",
      account: externalAccountId,
      data: {
        object: {
          id: "cs_test_webhook_paid",
          object: "checkout.session",
          metadata: { orderId },
          payment_intent: "pi_test_webhook_paid",
        },
      },
    });

    const paid = await stripeWebhook(signedWebhookRequest(paidBody));
    expect(paid.status).toBe(200);
    expect(await paid.json()).toMatchObject({ outcome: "applied", paymentStatus: "paid" });

    const replay = await stripeWebhook(signedWebhookRequest(paidBody));
    expect(replay.status).toBe(200);
    expect((await replay.json()).outcome).toBe("duplicate");
    expect((await readOrder(orderId)).paymentStatus).toBe("paid");

    const refundBody = JSON.stringify({
      id: "evt_inflight_refund",
      object: "event",
      type: "charge.refunded",
      account: externalAccountId,
      data: {
        object: {
          id: "ch_test_webhook_refund",
          object: "charge",
          payment_intent: "pi_test_webhook_paid",
        },
      },
    });
    const refunded = await stripeWebhook(signedWebhookRequest(refundBody));
    expect(refunded.status).toBe(200);
    expect(await refunded.json()).toMatchObject({ outcome: "applied", paymentStatus: "refunded" });
    expect((await readOrder(orderId)).paymentStatus).toBe("refunded");
  });

  it("keeps staff payment-check working with the gate off", async () => {
    const { restaurantId } = await setupCase();
    const orderId = await insertCardOrder(restaurantId, {
      paymentStatus: "pending",
      paymentReference: "cs_test_staff_check",
    });
    stubStripe(stripeSession(orderId, { id: "cs_test_staff_check" }));

    const res = await postPaymentCheck(
      new Request(`http://test.local/api/orders/${orderId}/payment-check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
      orderParams(orderId)
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ paymentStatus: "paid", reconciled: true });
    expect((await readOrder(orderId)).paymentStatus).toBe("paid");
  });

  it("still writes no card intent on a new order while the gate is off", async () => {
    // Placement itself is covered through the public route here so the
    // in-flight file also proves the gate stops new intent creation.
    const { restaurantId } = await setupCase();
    const { setRestaurantSlugForUser } = await import("@/features/tables/repo");
    const { createSampleMenuDocument } = await import("@/features/menu/sample-menu");
    const { menuDocumentSchema } = await import("@/features/menu/schema");
    const { createMenuForUser } = await import("@/features/menus/repo");
    const { publishMenuForUser } = await import("@/features/publishing/repo");
    const ownerId = holder.userId!;
    await setRestaurantSlugForUser(db, ownerId, restaurantId, "cafe-inflight");
    const doc = menuDocumentSchema.parse({
      ...createSampleMenuDocument(),
      id: "menu-inflight",
      title: "Café Inflight",
      currency: "AUD",
    });
    await createMenuForUser(db, ownerId, restaurantId, doc);
    await publishMenuForUser(db, ownerId, "menu-inflight");
    const item = doc.categories.flatMap((category) => category.items)[0]!;

    const res = await placeOrderRoute(
      new Request("http://test.local/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.10.2.1" },
        body: JSON.stringify({
          restaurantSlug: "cafe-inflight",
          tableLabel: "2",
          note: null,
          lines: [
            {
              menuItemId: item.id,
              ...(item.variants.length > 0 ? { variantName: item.variants[0].name } : {}),
              quantity: 1,
              menuSlug: "cafe-inflight",
            },
          ],
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.order.paymentProvider ?? null).toBeNull();
  });
});
