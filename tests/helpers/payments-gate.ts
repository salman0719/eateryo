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

const INSTALLED_ENV_KEYS = [
  "STRIPE_PAYMENTS_ENABLED",
  "STRIPE_SECRET_KEY",
  "VERCEL_ENV",
  "FEATURE_FLAGS",
] as const;

/**
 * Put an open gate into process.env for route tests; returns a restore
 * function for afterEach.
 */
export function installOpenPaymentGateEnv(overrides: PaymentGateEnv = {}): () => void {
  const env = openPaymentGateEnv(overrides);
  const previous = new Map<string, string | undefined>();
  for (const key of INSTALLED_ENV_KEYS) {
    previous.set(key, process.env[key]);
    const value = env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const key of INSTALLED_ENV_KEYS) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}
