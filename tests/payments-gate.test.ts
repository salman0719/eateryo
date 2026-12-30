import { beforeEach, describe, expect, it } from "vitest";

import { evaluateFeatureFlags, parseFeatureFlagConfig } from "@/features/flags/config";
import {
  evaluateCafePaymentGate,
  evaluatePublicPaymentGate,
  getCafePaymentGate,
  isPaymentsSwitchOn,
  type PaymentGateDecision,
} from "@/features/payments/availability";
import {
  CARD_PAYMENT_PAUSED_COPY,
  fallbackCopy,
  resolveCheckout,
} from "@/features/payments/resolver";
import {
  addMemberForOwner,
  createRestaurant,
  listOwnerIdentitiesForRestaurant,
  updateMemberRoleForOwner,
  type TenancyDb,
} from "@/features/tenancy/repo";
import { restaurantPaymentAccount } from "@/lib/db/schema";
import { createTestDb, seedUser, type TestDb } from "./helpers/pg-test-db";
import {
  OPEN_PAYMENT_GATE_CONFIG,
  PILOT_OWNER,
  READY_PAYMENT_ACCOUNT,
  openPaymentGateEnv,
} from "./helpers/payments-gate";

function decide(
  overrides: Partial<Parameters<typeof evaluateCafePaymentGate>[0]> = {}
): PaymentGateDecision {
  return evaluateCafePaymentGate({
    env: openPaymentGateEnv(),
    owners: [PILOT_OWNER],
    account: READY_PAYMENT_ACCOUNT,
    ...overrides,
  });
}

describe("isPaymentsSwitchOn", () => {
  it.each(["1", "true", "TRUE", " True ", "yes", "YeS"])("turns on for %s", (value) => {
    expect(isPaymentsSwitchOn(value)).toBe(true);
  });

  it.each([undefined, "", "0", "false", "no", "on", "garbage"])("stays off for %s", (value) => {
    expect(isPaymentsSwitchOn(value)).toBe(false);
  });
});

describe("payments gate key readiness", () => {
  it("opens preview for standard and restricted test keys", () => {
    for (const key of ["sk_test_123", "rk_test_123"]) {
      expect(decide({ env: openPaymentGateEnv({ STRIPE_SECRET_KEY: key }) })).toEqual({
        setupOffered: true,
        cardsAvailable: true,
        publicOffered: true,
        reason: "ready",
      });
    }
  });

  it("refuses live keys on preview", () => {
    for (const key of ["sk_live_123", "rk_live_123"]) {
      expect(decide({ env: openPaymentGateEnv({ STRIPE_SECRET_KEY: key }) })).toEqual({
        setupOffered: false,
        cardsAvailable: false,
        publicOffered: false,
        reason: "key_live_outside_production",
      });
    }
  });

  it("opens production for standard and restricted live keys", () => {
    for (const key of ["sk_live_123", "rk_live_123"]) {
      const env = openPaymentGateEnv({
        STRIPE_SECRET_KEY: key,
        NODE_ENV: "production",
        VERCEL_ENV: "production",
      });
      expect(decide({ env })).toEqual({
        setupOffered: true,
        cardsAvailable: true,
        publicOffered: true,
        reason: "ready",
      });
    }
  });

  it("refuses test keys, missing keys and unknown key shapes in production", () => {
    const prod = (key: string | undefined) =>
      openPaymentGateEnv({
        STRIPE_SECRET_KEY: key,
        NODE_ENV: "production",
        VERCEL_ENV: "production",
      });
    expect(decide({ env: prod("sk_test_123") }).reason).toBe("key_test_in_production");
    expect(decide({ env: prod("rk_test_123") }).reason).toBe("key_test_in_production");
    expect(decide({ env: prod(undefined) }).reason).toBe("key_missing");
    expect(decide({ env: prod("pk_live_123") }).reason).toBe("key_unrecognized");
  });
});

describe("payments gate rollout", () => {
  it("keeps a missing or malformed payments block closed", () => {
    expect(decide({ env: openPaymentGateEnv({ FEATURE_FLAGS: undefined }) })).toEqual({
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: false,
      reason: "rollout_closed",
    });
    expect(decide({ env: openPaymentGateEnv({ FEATURE_FLAGS: "{not json" }) })).toEqual({
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: false,
      reason: "rollout_closed",
    });
  });

  it("lets disabled win over enabled and allowlists", () => {
    expect(
      decide({
        flagConfig: {
          payments: {
            enabled: true,
            disabled: true,
            emails: [PILOT_OWNER.email],
            userIds: [PILOT_OWNER.userId],
          },
        },
      })
    ).toEqual({
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: false,
      reason: "rollout_disabled",
    });
  });

  it("opens every café when enabled", () => {
    expect(
      decide({
        owners: [{ userId: "someone-else", email: "else@cafe.test" }],
        flagConfig: OPEN_PAYMENT_GATE_CONFIG,
      })
    ).toEqual({
      setupOffered: true,
      cardsAvailable: true,
      publicOffered: true,
      reason: "ready",
    });
  });

  it("matches owner emails and user IDs case-insensitively", () => {
    const emailConfig = parseFeatureFlagConfig(
      JSON.stringify({ payments: { emails: ["PILOT@CAFE.TEST"] } })
    );
    expect(
      decide({
        owners: [{ userId: "other", email: "Pilot@Cafe.Test" }],
        flagConfig: emailConfig,
      }).setupOffered
    ).toBe(true);

    const userIdConfig = parseFeatureFlagConfig(
      JSON.stringify({ payments: { userIds: ["Pilot-Owner-1"] } })
    );
    expect(
      decide({
        owners: [{ userId: "pilot-owner-1", email: "other@cafe.test" }],
        flagConfig: userIdConfig,
      }).setupOffered
    ).toBe(true);
  });

  it("keeps a café outside the allowlist closed while public copy stays offered", () => {
    const allowlist = parseFeatureFlagConfig(
      JSON.stringify({ payments: { emails: [PILOT_OWNER.email] } })
    );
    const outsider = [{ userId: "other", email: "other@cafe.test" }];
    expect(decide({ owners: outsider, flagConfig: allowlist })).toEqual({
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: true,
      reason: "rollout_closed",
    });
    expect(evaluatePublicPaymentGate({ env: openPaymentGateEnv(), flagConfig: allowlist })).toEqual(
      {
        publicOffered: true,
        reason: "ready",
      }
    );
  });

  it("does not treat preview: true as a rollout", () => {
    const previewOnly = parseFeatureFlagConfig('{"payments":{"preview":true}}');
    expect(previewOnly).toEqual({ payments: { preview: true } });
    expect(decide({ flagConfig: previewOnly })).toEqual({
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: false,
      reason: "rollout_closed",
    });
  });

  it("never lets a payments preview key open the flag or the gate", () => {
    const flags = evaluateFeatureFlags(
      { userId: PILOT_OWNER.userId, email: PILOT_OWNER.email, previewKeys: ["payments"] },
      { payments: { preview: true } }
    );
    expect(flags.payments).toBe(false);
    expect(decide({ flagConfig: { payments: { preview: true } } }).setupOffered).toBe(false);
  });
});

describe("payments gate account readiness", () => {
  it("offers setup but no cards when the café has not connected", () => {
    expect(decide({ account: null })).toEqual({
      setupOffered: true,
      cardsAvailable: false,
      publicOffered: true,
      reason: "account_not_connected",
    });
  });

  it.each([
    ["pending", "account_pending"],
    ["restricted", "account_restricted"],
    ["unavailable", "account_unavailable"],
  ] as const)("keeps setup open and cards closed for a %s account", (status, reason) => {
    expect(decide({ account: { ...READY_PAYMENT_ACCOUNT, status } })).toMatchObject({
      setupOffered: true,
      cardsAvailable: false,
      publicOffered: true,
      reason,
    });
  });

  it("closes cards when the account is active but set to the counter", () => {
    expect(decide({ account: { ...READY_PAYMENT_ACCOUNT, mode: "at_venue" } })).toMatchObject({
      setupOffered: true,
      cardsAvailable: false,
      reason: "account_at_venue",
    });
  });

  it("closes cards when charges are disabled or the currency is unsupported", () => {
    expect(decide({ account: { ...READY_PAYMENT_ACCOUNT, chargesEnabled: false } }).reason).toBe(
      "account_not_chargeable"
    );
    expect(decide({ account: { ...READY_PAYMENT_ACCOUNT, defaultCurrency: "USD" } }).reason).toBe(
      "account_currency_unsupported"
    );
    expect(decide({ account: { ...READY_PAYMENT_ACCOUNT, defaultCurrency: null } }).reason).toBe(
      "account_currency_unsupported"
    );
  });

  it("only makes cards available when all four layers pass", () => {
    expect(decide({ account: { ...READY_PAYMENT_ACCOUNT, defaultCurrency: "aud" } })).toEqual({
      setupOffered: true,
      cardsAvailable: true,
      publicOffered: true,
      reason: "ready",
    });
  });
});

describe("evaluatePublicPaymentGate", () => {
  it("is offered when switch, key and rollout are open", () => {
    expect(evaluatePublicPaymentGate({ env: openPaymentGateEnv() })).toEqual({
      publicOffered: true,
      reason: "ready",
    });
  });

  it("keeps the gate_closed checkout reason and paused copy", () => {
    expect(
      resolveCheckout({
        mode: "online",
        account: { status: "active", chargesEnabled: true, currency: "AUD" },
        order: { currency: "AUD", totalCents: 1350 },
        gateOpen: false,
      })
    ).toEqual({ mode: "at_venue", reason: "gate_closed" });
    expect(fallbackCopy("gate_closed")).toBe(CARD_PAYMENT_PAUSED_COPY);
  });

  it("fails closed for switch, key, rollout and malformed config", () => {
    expect(
      evaluatePublicPaymentGate({
        env: openPaymentGateEnv({ STRIPE_PAYMENTS_ENABLED: "false" }),
      })
    ).toEqual({ publicOffered: false, reason: "switch_off" });
    expect(
      evaluatePublicPaymentGate({
        env: openPaymentGateEnv({ STRIPE_SECRET_KEY: undefined }),
      })
    ).toEqual({ publicOffered: false, reason: "key_missing" });
    expect(
      evaluatePublicPaymentGate({
        env: openPaymentGateEnv({
          FEATURE_FLAGS: JSON.stringify({ payments: { disabled: true } }),
        }),
      })
    ).toEqual({ publicOffered: false, reason: "rollout_disabled" });
    expect(
      evaluatePublicPaymentGate({ env: openPaymentGateEnv({ FEATURE_FLAGS: undefined }) })
    ).toEqual({ publicOffered: false, reason: "rollout_closed" });
    expect(
      evaluatePublicPaymentGate({ env: openPaymentGateEnv({ FEATURE_FLAGS: "{not json" }) })
    ).toEqual({ publicOffered: false, reason: "rollout_closed" });
  });
});

describe("getCafePaymentGate", () => {
  let db: TestDb;
  let ownerId: string;
  let secondOwnerId: string;
  let staffId: string;
  let restaurantId: string;

  const ownerEmail = "pilot-owner@cafe.test";
  const secondOwnerEmail = "second-owner@cafe.test";
  const staffEmail = "pilot-staff@cafe.test";

  beforeEach(async () => {
    ({ db } = await createTestDb());
    ownerId = await seedUser(db, ownerEmail, "Pilot Owner");
    secondOwnerId = await seedUser(db, secondOwnerEmail, "Second Owner");
    staffId = await seedUser(db, staffEmail, "Pilot Staff");
    restaurantId = (await createRestaurant(db, ownerId, "Pilot Café")).id;
  }, 60_000);

  async function seedReadyAccount() {
    await db.insert(restaurantPaymentAccount).values({
      restaurantId,
      provider: "stripe",
      mode: "online",
      livemode: false,
      externalAccountId: "acct_pilot_test",
      status: "active",
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      defaultCurrency: "AUD",
    });
  }

  it("reads owners only and opens the gate for an allowlisted owner", async () => {
    await addMemberForOwner(db, ownerId, restaurantId, staffEmail, "staff");
    await addMemberForOwner(db, ownerId, restaurantId, secondOwnerEmail, "owner");
    const owners = await listOwnerIdentitiesForRestaurant(db, restaurantId);
    expect(owners.map((owner) => owner.email).sort()).toEqual(
      [ownerEmail, secondOwnerEmail].sort()
    );
    expect(owners.some((owner) => owner.userId === staffId)).toBe(false);

    const env = openPaymentGateEnv({
      FEATURE_FLAGS: JSON.stringify({ payments: { emails: ["PILOT-OWNER@CAFE.TEST"] } }),
    });
    expect(await getCafePaymentGate(db, restaurantId, { env })).toEqual({
      setupOffered: true,
      cardsAvailable: false,
      publicOffered: true,
      reason: "account_not_connected",
    });
    await seedReadyAccount();
    expect(await getCafePaymentGate(db, restaurantId, { env })).toEqual({
      setupOffered: true,
      cardsAvailable: true,
      publicOffered: true,
      reason: "ready",
    });
  });

  it("does not open the café for an allowlisted staff member", async () => {
    await addMemberForOwner(db, ownerId, restaurantId, staffEmail, "staff");
    const env = openPaymentGateEnv({
      FEATURE_FLAGS: JSON.stringify({ payments: { emails: [staffEmail] } }),
    });
    expect(await getCafePaymentGate(db, restaurantId, { env })).toMatchObject({
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: true,
      reason: "rollout_closed",
    });
  });

  it("closes the gate when the last allowlisted owner loses the owner role", async () => {
    await addMemberForOwner(db, ownerId, restaurantId, secondOwnerEmail, "owner");
    const env = openPaymentGateEnv({
      FEATURE_FLAGS: JSON.stringify({ payments: { emails: [ownerEmail] } }),
    });
    expect((await getCafePaymentGate(db, restaurantId, { env })).setupOffered).toBe(true);

    await updateMemberRoleForOwner(db, secondOwnerId, restaurantId, ownerId, "staff");
    expect(await getCafePaymentGate(db, restaurantId, { env })).toMatchObject({
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: true,
      reason: "rollout_closed",
    });
  });

  it("fails closed on a lookup failure", async () => {
    const brokenDb = {
      select() {
        throw new Error("database unavailable");
      },
    } as unknown as TenancyDb;
    expect(await getCafePaymentGate(brokenDb, restaurantId, { env: openPaymentGateEnv() })).toEqual(
      {
        setupOffered: false,
        cardsAvailable: false,
        publicOffered: false,
        reason: "lookup_failed",
      }
    );
  });
});
