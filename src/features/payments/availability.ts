/**
 * Server-side payments launch gate.
 *
 * Every surface asks this module whether a café may see Stripe setup and
 * whether a diner may pay by card:
 *   1. Deployment switch: `STRIPE_PAYMENTS_ENABLED` (default off).
 *   2. Provider key: test keys on preview/local dev, live keys in production.
 *   3. Rollout: `FEATURE_FLAGS.payments` disabled wins; enabled opens every
 *      café; emails/userIds open only cafés with an allowlisted owner.
 *   4. Account: connected, active, charging, online and in a supported
 *      currency.
 *
 * The decision object is safe to send to a browser: it contains booleans and
 * a reason code only, never key values, allowlist entries or owner emails.
 * URL previews never open this gate.
 */

import {
  readFeatureFlagConfig,
  type FeatureFlagConfig,
  type FeatureFlagOverride,
} from "@/features/flags/config";
import {
  listOwnerIdentitiesForRestaurant,
  type RestaurantOwnerIdentity,
  type TenancyDb,
} from "@/features/tenancy/repo";

import { getPaymentAccount } from "./accounts";
import { stripeSecretFor } from "./provider";
import { isCardCurrencySupported } from "./resolver";

export const STRIPE_PAYMENTS_ENABLED_ENV = "STRIPE_PAYMENTS_ENABLED";

/** Copy for owner actions refused while the café gate is closed. */
export const PAYMENTS_FEATURE_DISABLED_MESSAGE =
  "Card payments are not available for this café right now.";

export type PaymentGateEnv = Record<string, string | undefined>;

export type PaymentKeyFailure =
  "key_missing" | "key_unrecognized" | "key_live_outside_production" | "key_test_in_production";

export type PaymentAccountFailure =
  | "account_not_connected"
  | "account_pending"
  | "account_restricted"
  | "account_unavailable"
  | "account_at_venue"
  | "account_not_chargeable"
  | "account_currency_unsupported";

export type PaymentGateReason =
  | "ready"
  | "switch_off"
  | PaymentKeyFailure
  | "rollout_disabled"
  | "rollout_closed"
  | "lookup_failed"
  | PaymentAccountFailure;

export interface PaymentGateDecision {
  /** Layers 1–3 pass for this café: Stripe setup and Stripe copy may render. */
  setupOffered: boolean;
  /** Layers 1–4 pass: a diner may pay by card right now. */
  cardsAvailable: boolean;
  /** Deployment-level view for public copy; follows layers 1–3, not one café. */
  publicOffered: boolean;
  /** First failing layer, or `ready` when cards are available. */
  reason: PaymentGateReason;
}

export interface PaymentAccountReadiness {
  mode: string | null;
  status: string | null;
  chargesEnabled: boolean;
  defaultCurrency: string | null;
}

export interface PublicPaymentGateDecision {
  publicOffered: boolean;
  reason: PaymentGateReason;
}

export interface PaymentGateOptions {
  env?: PaymentGateEnv;
  flagConfig?: FeatureFlagConfig;
}

/** Only `1`, `true` and `yes` turn the switch on (trimmed, case-insensitive). */
export function isPaymentsSwitchOn(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

function keyFailureReason(error: string | null): PaymentKeyFailure {
  switch (error) {
    case "missing":
      return "key_missing";
    case "live_key_outside_production":
      return "key_live_outside_production";
    case "test_key_in_production":
      return "key_test_in_production";
    case "unrecognized":
    default:
      return "key_unrecognized";
  }
}

function evaluateKey(env: PaymentGateEnv): PaymentKeyFailure | null {
  const result = stripeSecretFor({
    STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY,
    NODE_ENV: env.NODE_ENV,
    VERCEL_ENV: env.VERCEL_ENV,
  });
  if (result.secret) return null;
  return keyFailureReason(result.error);
}

function hasAllowlistEntries(override: FeatureFlagOverride | undefined): boolean {
  if (!override) return false;
  const emails = (override.emails ?? []).map((value) => value.trim()).filter(Boolean);
  const userIds = (override.userIds ?? []).map((value) => value.trim()).filter(Boolean);
  return emails.length > 0 || userIds.length > 0;
}

/** Enabled or a non-empty allowlist, and never the emergency stop. */
function rolloutConfigured(override: FeatureFlagOverride | undefined): boolean {
  if (!override || override.disabled) return false;
  if (override.enabled) return true;
  return hasAllowlistEntries(override);
}

function ownerInRollout(
  override: FeatureFlagOverride | undefined,
  owners: readonly RestaurantOwnerIdentity[]
): boolean {
  if (!override || override.disabled) return false;
  if (override.enabled) return true;
  const emails = new Set(
    (override.emails ?? []).map((value) => value.trim().toLowerCase()).filter(Boolean)
  );
  const userIds = new Set(
    (override.userIds ?? []).map((value) => value.trim().toLowerCase()).filter(Boolean)
  );
  return owners.some(
    (owner) =>
      emails.has(owner.email.trim().toLowerCase()) || userIds.has(owner.userId.trim().toLowerCase())
  );
}

function evaluateAccount(account: PaymentAccountReadiness | null): {
  ready: boolean;
  reason: PaymentGateReason;
} {
  if (!account) return { ready: false, reason: "account_not_connected" };
  if (account.status === "pending") return { ready: false, reason: "account_pending" };
  if (account.status === "restricted") return { ready: false, reason: "account_restricted" };
  if (account.status !== "active") return { ready: false, reason: "account_unavailable" };
  if (!account.chargesEnabled) return { ready: false, reason: "account_not_chargeable" };
  if (account.mode !== "online") return { ready: false, reason: "account_at_venue" };
  if (!isCardCurrencySupported(account.defaultCurrency)) {
    return { ready: false, reason: "account_currency_unsupported" };
  }
  return { ready: true, reason: "ready" };
}

interface DeploymentLayers {
  override: FeatureFlagOverride | undefined;
  /** Layers 1–3 open at deployment level, before checking this café's owner. */
  layersOpen: boolean;
  publicOffered: boolean;
  reason: PaymentGateReason;
}

function evaluateDeployment(
  env: PaymentGateEnv,
  override: FeatureFlagOverride | undefined
): DeploymentLayers {
  const switchOn = isPaymentsSwitchOn(env[STRIPE_PAYMENTS_ENABLED_ENV]);
  const keyFailure = evaluateKey(env);
  let reason: PaymentGateReason = "ready";
  if (!switchOn) reason = "switch_off";
  else if (keyFailure) reason = keyFailure;
  else if (override?.disabled) reason = "rollout_disabled";
  else if (!rolloutConfigured(override)) reason = "rollout_closed";
  return {
    override,
    layersOpen: reason === "ready",
    publicOffered: switchOn && !keyFailure && rolloutConfigured(override),
    reason,
  };
}

/**
 * Pure café decision. The caller supplies the owners and payment account row;
 * the gate itself never queries the database or reads a request.
 */
export function evaluateCafePaymentGate(input: {
  owners: readonly RestaurantOwnerIdentity[];
  account: PaymentAccountReadiness | null;
  env?: PaymentGateEnv;
  flagConfig?: FeatureFlagConfig;
}): PaymentGateDecision {
  const env = input.env ?? process.env;
  const config = input.flagConfig ?? readFeatureFlagConfig(env);
  const deployment = evaluateDeployment(env, config.payments);
  const inRollout = ownerInRollout(deployment.override, input.owners);
  const setupOffered = deployment.layersOpen && inRollout;
  const account = evaluateAccount(input.account);
  const cardsAvailable = setupOffered && account.ready;

  let reason = deployment.reason;
  if (reason === "ready" && !inRollout) reason = "rollout_closed";
  if (reason === "ready" && !account.ready) reason = account.reason;

  return {
    setupOffered,
    cardsAvailable,
    publicOffered: deployment.publicOffered,
    reason,
  };
}

/** Public copy follows the deployment, never one café's account or allowlist. */
export function evaluatePublicPaymentGate(
  input: PaymentGateOptions = {}
): PublicPaymentGateDecision {
  const env = input.env ?? process.env;
  const config = input.flagConfig ?? readFeatureFlagConfig(env);
  const deployment = evaluateDeployment(env, config.payments);
  return { publicOffered: deployment.publicOffered, reason: deployment.reason };
}

/**
 * Load owners and the café's payment account, then evaluate the gate. Any
 * lookup failure fails closed; callers can treat the result as counter-only.
 */
export async function getCafePaymentGate(
  db: TenancyDb,
  restaurantId: string,
  options: PaymentGateOptions = {}
): Promise<PaymentGateDecision> {
  try {
    const owners = await listOwnerIdentitiesForRestaurant(db, restaurantId);
    const account = await getPaymentAccount(db, restaurantId);
    return evaluateCafePaymentGate({
      owners,
      account,
      env: options.env,
      flagConfig: options.flagConfig,
    });
  } catch {
    return {
      setupOffered: false,
      cardsAvailable: false,
      publicOffered: false,
      reason: "lookup_failed",
    };
  }
}
