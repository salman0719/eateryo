import { eq } from "drizzle-orm";
import { z } from "zod";

import {
  DEFAULT_PICKUP_ESTIMATE,
  restaurant as restaurantTable,
  type PickupPayment,
} from "@/lib/db/schema";
import type { TenancyDb } from "@/features/tenancy/repo";
import { can, getMembershipAccess } from "@/features/tenancy/policy";

/**
 * Pickup ordering preference (slice 1): owner switch + payment till + rough
 * ready estimate. Reads are member-scoped (any role); writes are
 * owner-only, mirroring the alert prefs in `src/features/orders/alerts.ts`.
 * A foreign id reads as null, never as forbidden.
 *
 * The estimate is free text shown verbatim (no clock, no slots). A blank
 * write coerces to the default; anything over the cap is refused at the API
 * boundary with 400. Slice 1 adds no diner contact or ordering — only these
 * three fields.
 */

export const PICKUP_PAYMENTS = ["online", "counter", "choice"] as const;

export const MAX_PICKUP_ESTIMATE_LENGTH = 120;

export const pickupPaymentSchema = z.enum(PICKUP_PAYMENTS);

export interface PickupPrefs {
  enabled: boolean;
  payment: PickupPayment;
  estimate: string;
}

/** Blank (or whitespace-only) coerces to the default estimate. */
export function normalizePickupEstimate(value: string): string {
  const trimmed = value.trim();
  return trimmed === "" ? DEFAULT_PICKUP_ESTIMATE : trimmed;
}

const prefsColumns = {
  enabled: restaurantTable.pickupEnabled,
  payment: restaurantTable.pickupPayment,
  estimate: restaurantTable.pickupEstimate,
} as const;

/** Pickup prefs for a restaurant the caller belongs to, or null across tenants. */
export async function getPickupPrefs(
  db: TenancyDb,
  userId: string,
  restaurantId: string
): Promise<(PickupPrefs & { role: "owner" | "staff" }) | null> {
  const access = await getMembershipAccess(db, userId, restaurantId);
  if (!access) return null;
  const rows = await db
    .select(prefsColumns)
    .from(restaurantTable)
    .where(eq(restaurantTable.id, restaurantId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    enabled: row.enabled,
    payment: row.payment as PickupPayment,
    estimate: row.estimate,
    role: access.role,
  };
}

/**
 * Owner-only pickup preference write. Returns null when the caller may not
 * write (non-member or staff). The estimate is normalized here — blank
 * clears back to the default — so the invariant lives in one place and the
 * API coercion is idempotent. Length is capped at the API boundary (400).
 */
export async function updatePickupPrefsForOwner(
  db: TenancyDb,
  userId: string,
  restaurantId: string,
  prefs: { enabled: boolean; payment: PickupPayment; estimate: string }
): Promise<PickupPrefs | null> {
  const access = await getMembershipAccess(db, userId, restaurantId);
  if (!can(access, "settings.manage")) return null;
  const updated = await db
    .update(restaurantTable)
    .set({
      pickupEnabled: prefs.enabled,
      pickupPayment: prefs.payment,
      pickupEstimate: normalizePickupEstimate(prefs.estimate),
    })
    .where(eq(restaurantTable.id, restaurantId))
    .returning(prefsColumns);
  const row = updated[0];
  if (!row) return null;
  return {
    enabled: row.enabled,
    payment: row.payment as PickupPayment,
    estimate: row.estimate,
  };
}
