import type { FeatureFlagConfig } from "@/features/flags/config";
import type { PaymentGateEnv } from "@/features/payments/availability";

/** Shared fixtures for tests that need an open payments gate. */
export const OPEN_PAYMENT_GATE_CONFIG = {
  payments: { enabled: true },
} satisfies FeatureFlagConfig;

export const PILOT_OWNER = {
  userId: "pilot-owner-1",
  email: "pilot@cafe.test",
};

export const READY_PAYMENT_ACCOUNT = {
  mode: "online",
  status: "active",
  chargesEnabled: true,
  defaultCurrency: "AUD",
};

/**
 * Environment for an open preview/local gate: switch on, a usable test key
 * and an enabled payments rollout block.
 */
export function openPaymentGateEnv(overrides: PaymentGateEnv = {}): PaymentGateEnv {
  return {
    STRIPE_PAYMENTS_ENABLED: "true",
    STRIPE_SECRET_KEY: "sk_test_gate_key",
    NODE_ENV: "test",
    VERCEL_ENV: "preview",
    FEATURE_FLAGS: JSON.stringify(OPEN_PAYMENT_GATE_CONFIG),
    ...overrides,
  };
}
