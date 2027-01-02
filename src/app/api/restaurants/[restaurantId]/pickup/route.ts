import { NextResponse } from "next/server";
import { z } from "zod";

import {
  getCafePaymentGate,
  PAYMENTS_FEATURE_DISABLED_MESSAGE,
} from "@/features/payments/availability";
import {
  MAX_PICKUP_ESTIMATE_LENGTH,
  getPickupPrefs,
  normalizePickupEstimate,
  pickupPaymentSchema,
  updatePickupPrefsForOwner,
} from "@/features/pickup/prefs";
import { can } from "@/features/tenancy/policy";
import { getRestaurantForUser } from "@/features/tenancy/repo";
import { AccountStateError, assertAccountActive } from "@/lib/auth/account-state";
import { getSessionUserId } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { rejectCrossOrigin } from "@/lib/http/origin";
import { logEvent, requestIdFrom } from "@/lib/observability/log";

/**
 * GET|PATCH /api/restaurants/[restaurantId]/pickup — pickup ordering
 * preference (slice 1). Any member may read; only an owner may write.
 * Anonymous visitors get 401, staff writers get 403, and outsiders get
 * 404 so ids cannot be probed across tenants. A blank estimate coerces
 * to the default; an overlong one gets 400. Error shape:
 * { error: { code, message } }.
 */

const pickupBody = z.object({
  enabled: z.boolean(),
  payment: pickupPaymentSchema,
  estimate: z
    .string()
    .max(
      MAX_PICKUP_ESTIMATE_LENGTH,
      `Keep the estimate to ${MAX_PICKUP_ESTIMATE_LENGTH} characters or fewer.`
    ),
});

function errorResponse(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

/** Session guard shared by both handlers. */
async function requireUser(): Promise<string | NextResponse> {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return errorResponse("unauthorized", "Sign in to continue.", 401);
    }
    return userId;
  } catch {
    return errorResponse(
      "server_db_unavailable",
      "Server sync is not available yet — keep working locally.",
      503
    );
  }
}

async function refusalResponse(
  userId: string,
  restaurantId: string,
  memberMessage: string
): Promise<NextResponse> {
  const member = await getRestaurantForUser(getDb(), userId, restaurantId);
  return member
    ? errorResponse("forbidden", memberMessage, 403)
    : errorResponse("not_found", "That restaurant does not exist.", 404);
}

function noStore<T extends NextResponse>(response: T): T {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

type RouteParams = { params: Promise<{ restaurantId: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const userId = await requireUser();
  if (userId instanceof NextResponse) return userId;
  const { restaurantId } = await params;

  try {
    const prefs = await getPickupPrefs(getDb(), userId, restaurantId);
    if (!prefs) {
      return refusalResponse(userId, restaurantId, "Only members can see these settings.");
    }
    return noStore(NextResponse.json({ pickup: prefs }));
  } catch {
    return errorResponse("server_db_unavailable", "Could not load the pickup settings.", 503);
  }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const requestId = requestIdFrom(request);
  const userId = await requireUser();
  if (userId instanceof NextResponse) return userId;
  const { restaurantId } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("invalid_body", "Expected a JSON body.", 400);
  }
  const parsed = pickupBody.safeParse(body);
  if (!parsed.success) {
    return errorResponse("invalid_body", parsed.error.issues[0]?.message ?? "Invalid body.", 400);
  }

  try {
    const db = getDb();
    await assertAccountActive(db, userId);
    const member = await getRestaurantForUser(db, userId, restaurantId);
    if (!member) return errorResponse("not_found", "That restaurant does not exist.", 404);
    if (!can(member.access, "settings.manage")) {
      return refusalResponse(userId, restaurantId, "Only an owner can change these settings.");
    }
    const gate = await getCafePaymentGate(db, restaurantId);
    if (!gate.setupOffered && parsed.data.payment !== "counter") {
      logEvent("info", "payments.gate_refused", {
        requestId,
        restaurantId,
        route: "owner.pickup",
        reason: gate.reason,
      });
      return errorResponse("feature_disabled", PAYMENTS_FEATURE_DISABLED_MESSAGE, 403);
    }
    const prefs = await updatePickupPrefsForOwner(db, userId, restaurantId, {
      enabled: parsed.data.enabled,
      payment: parsed.data.payment,
      estimate: normalizePickupEstimate(parsed.data.estimate),
    });
    if (!prefs) {
      return refusalResponse(userId, restaurantId, "Only an owner can change these settings.");
    }
    return noStore(NextResponse.json({ pickup: prefs }));
  } catch (error) {
    if (error instanceof AccountStateError)
      return errorResponse("account_suspended", error.message, 403);
    return errorResponse("server_db_unavailable", "Could not save the pickup settings.", 503);
  }
}
