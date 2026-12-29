import { NextResponse } from "next/server";

import { cafeAddressSchema } from "@/features/tables/cafe-address";
import { isCafeAddressTaken } from "@/features/tables/repo";
import { getSessionUserId } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

/**
 * GET /api/cafe-address?slug=<address> — is this café address free?
 *
 * The publish form and Settings → General ask before they let an owner save
 * or publish an address, so a taken name is a message under the field
 * instead of a failed submit. The answer is advisory: the publish and save
 * calls still check the unique index, because another café can claim the
 * same address between the check and the write.
 *
 * Signed in only (401 otherwise). A malformed or reserved address is 400
 * with the same message the field shows. Error shape is the shared
 * `{ error: { code, message } }`. Responses are never cached.
 */

function errorResponse(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function GET(request: Request) {
  let userId: string | null;
  try {
    userId = await getSessionUserId();
  } catch {
    return errorResponse(
      "server_db_unavailable",
      "Server sync is not available yet — keep working locally.",
      503
    );
  }
  if (!userId) {
    return errorResponse("unauthorized", "Sign in to continue.", 401);
  }

  const raw = new URL(request.url).searchParams.get("slug") ?? "";
  const parsed = cafeAddressSchema.safeParse(raw);
  if (!parsed.success) {
    return errorResponse(
      "invalid_body",
      parsed.error.issues[0]?.message ?? "That address is not valid.",
      400
    );
  }

  try {
    const taken = await isCafeAddressTaken(getDb(), parsed.data);
    const response = NextResponse.json({ slug: parsed.data, available: !taken });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return errorResponse("server_db_unavailable", "Could not check the address. Try again.", 503);
  }
}
