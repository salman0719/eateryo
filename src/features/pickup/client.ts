/**
 * Typed browser client for the pickup settings API. HTTP only, no Drizzle.
 * Mirrors the payments client: one envelope, `SyncError` taxonomy, no
 * secrets.
 */

import { z } from "zod";

import { SyncError } from "@/features/menus/sync";

// Kept in sync with `src/features/pickup/prefs.ts` by hand: this module is
// client-safe (HTTP only, no Drizzle), so it cannot import the server prefs.
const PICKUP_PAYMENTS = ["online", "counter", "choice"] as const;

const pickupSchema = z.object({
  enabled: z.boolean(),
  payment: z.enum(PICKUP_PAYMENTS),
  estimate: z.string(),
});

export type PickupPrefsView = z.infer<typeof pickupSchema> & {
  role?: "owner" | "staff";
};

const pickupEnvelope = z.object({
  pickup: pickupSchema.extend({ role: z.enum(["owner", "staff"]).optional() }),
});

function errorCode(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const error = (payload as { error?: { code?: unknown } }).error;
  return typeof error?.code === "string" ? error.code : null;
}

async function readEnvelope<T>(
  response: Response,
  schema: z.ZodType<T>,
  fallback: string,
  forbiddenMessage: string
): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    throw new SyncError("unavailable", fallback);
  }
  if (!response.ok) {
    const code = errorCode(payload);
    if (response.status === 401) throw new SyncError("unauthorized", "Sign in to continue.");
    if (response.status === 403) throw new SyncError("forbidden", forbiddenMessage);
    if (response.status === 404)
      throw new SyncError("not_found", "That restaurant does not exist.");
    if (response.status === 503)
      throw new SyncError("unavailable", "Settings are unavailable. Try again.");
    if (code === "invalid_body") {
      const envelope = payload as { error?: { message?: unknown } };
      const message =
        typeof envelope.error?.message === "string" ? envelope.error.message : fallback;
      throw new SyncError("invalid", message);
    }
    throw new SyncError("unavailable", fallback);
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new SyncError("unavailable", fallback);
  return parsed.data;
}

/**
 * The estimate the staff board prints on pickup tickets: the café's
 * current setting while pickup is on, nothing otherwise. A failed or
 * skipped load reads as null too — the badge still shows, the estimate
 * line is best-effort, never a ticket blocker.
 */
export function boardPickupEstimate(prefs: PickupPrefsView | null): string | null {
  return prefs && prefs.enabled ? prefs.estimate : null;
}

/** Pickup settings the Settings card renders. */
export async function fetchPickupPrefs(restaurantId: string): Promise<PickupPrefsView> {
  const response = await fetch(`/api/restaurants/${restaurantId}/pickup`, {
    credentials: "same-origin",
  });
  const data = await readEnvelope(
    response,
    pickupEnvelope,
    "Could not load the pickup settings.",
    "Only members can see these settings."
  );
  return data.pickup;
}

/** Owner-only write; blank estimates coerce to the default server-side. */
export async function updatePickupPrefs(
  restaurantId: string,
  prefs: { enabled: boolean; payment: (typeof PICKUP_PAYMENTS)[number]; estimate: string }
): Promise<PickupPrefsView> {
  const response = await fetch(`/api/restaurants/${restaurantId}/pickup`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(prefs),
    credentials: "same-origin",
  });
  const data = await readEnvelope(
    response,
    pickupEnvelope,
    "Could not save the pickup settings.",
    "Only an owner can change these settings."
  );
  return data.pickup;
}
