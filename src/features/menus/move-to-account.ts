/**
 * "Move my menu to my account". Browser-only: it reads the signed-out
 * slot draft and creates a server copy through the same validated API the
 * editor uses.
 *
 * Contract:
 * - One-way: the slot is never modified in place; the server gains a copy.
 *   Callers dissolve the slot only for ids the server just accepted.
 * - Idempotent-ish: the document keeps its slot id, so re-running the
 *   move skips a menu that already exists on the server (409 menu_exists)
 *   instead of duplicating it.
 * - Honest: a damaged draft and API failures are reported, never silently
 *   dropped.
 */

import { getLocalDraft, LOCAL_DRAFT_SLOT } from "@/features/menu/local-draft";
import { idbGet, LOCAL_DRAFT_STORE, tx } from "@/features/menu/indexeddb";
import type { MenuDocument } from "@/features/menu/schema";
import { StorageError } from "@/features/menu/storage";

import { createServerMenu, SyncError, type MembershipAccess } from "./sync";

export interface MoveFailure {
  id: string;
  title: string;
  reason: string;
}

export interface MoveReport {
  /** Menu ids newly created on the server. */
  imported: string[];
  /** Menu ids that already existed on the server (safe to re-run). */
  skipped: string[];
  /** Menus that could not be moved, with a human-readable reason each. */
  failed: MoveFailure[];
  /**
   * The server's own access answer per imported menu. Adopt it — the create
   * call just proved the row lives on the account in the target café, so the
   * shell must not wait for a café-keyed read that may cover another café.
   */
  accessById: Partial<Record<string, MembershipAccess>>;
}

/** What happened to one local menu (per-row moves report it directly). */
export type MoveOutcome =
  | { status: "imported"; access: MembershipAccess }
  | { status: "skipped" }
  | { status: "failed"; reason: string };

function failureReason(error: unknown): string {
  if (error instanceof SyncError) {
    switch (error.code) {
      case "forbidden":
      case "not_found":
        return "You are not the owner of the restaurant you selected.";
      case "unauthorized":
        return "Your session expired before this menu was moved. Sign in again and re-run.";
      case "unavailable":
        return "The server was unreachable. Check your connection and try again.";
      default:
        return error.message;
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return "Unexpected error.";
}

/**
 * Copy one local document into the caller's restaurant on the server. Never
 * throws for per-menu problems (missing, damaged, or refused): the outcome
 * carries a reason the UI can show next to that row.
 */
export async function moveLocalDocToAccount(
  restaurantId: string,
  doc: MenuDocument
): Promise<MoveOutcome> {
  try {
    // The document keeps its local id; the server adopts it as the row id.
    // The create answer carries the caller's access — thread it through so
    // the row never renders as on-account with no access ("View only").
    const created = await createServerMenu(restaurantId, doc);
    return { status: "imported", access: created.access };
  } catch (error) {
    if (error instanceof SyncError && error.code === "exists") return { status: "skipped" };
    return { status: "failed", reason: failureReason(error) };
  }
}

/** Salvage the damaged slot's id for an honest failure entry. */
async function damagedSlotId(): Promise<string> {
  try {
    const record = await tx(LOCAL_DRAFT_STORE, "readonly", ([store]) =>
      idbGet<{ doc?: unknown }>(store, LOCAL_DRAFT_SLOT)
    );
    const rawId = (record?.doc as { id?: unknown } | undefined)?.id;
    if (typeof rawId === "string" && rawId) return rawId;
  } catch {
    // Fall through to the generic label.
  }
  return "browser draft";
}

/**
 * Copy the slot draft into the caller's restaurant on the server. Never
 * throws for per-menu problems (missing, damaged, or refused): the outcome
 * carries a reason the UI can show next to that row.
 */
export async function moveLocalMenuToAccount(
  restaurantId: string,
  menuId: string
): Promise<MoveOutcome> {
  try {
    // The slot is the only draft that can exist: anything else is gone.
    const slot = await getLocalDraft();
    if (!slot || slot.id !== menuId) return { status: "failed", reason: "That draft is gone." };
    return moveLocalDocToAccount(restaurantId, slot);
  } catch (error) {
    if (error instanceof SyncError && error.code === "exists") return { status: "skipped" };
    if (error instanceof StorageError && error.code === "corrupt") {
      return {
        status: "failed",
        reason: "That draft is damaged and cannot be moved. Clear it and start fresh.",
      };
    }
    return { status: "failed", reason: failureReason(error) };
  }
}

/**
 * Copy the slot draft into the caller's restaurant on the server. Pass
 * `onlyIds` to move it only when named — anything else is never swept into
 * this account. Returns whether it was imported, skipped (already there),
 * or failed.
 */
export async function moveLocalMenusToAccount(
  restaurantId: string,
  onlyIds?: readonly string[]
): Promise<MoveReport> {
  const wanted = onlyIds ? new Set(onlyIds) : null;
  const report: MoveReport = { imported: [], skipped: [], failed: [], accessById: {} };
  let slot: MenuDocument | null;
  try {
    slot = await getLocalDraft();
  } catch (error) {
    // A damaged draft is a per-menu problem, not a crash: name it so the
    // claim can say so instead of failing silently. Anything else (an
    // unreadable store) propagates to the caller's error path.
    if (!(error instanceof StorageError) || error.code !== "corrupt") throw error;
    const id = await damagedSlotId();
    report.failed.push({
      id,
      title: id,
      reason: "That draft is damaged and cannot be moved. Clear it and start fresh.",
    });
    return report;
  }
  if (!slot || (wanted && !wanted.has(slot.id))) return report;
  const outcome = await moveLocalDocToAccount(restaurantId, slot);
  if (outcome.status === "imported") {
    report.imported.push(slot.id);
    report.accessById[slot.id] = outcome.access;
  } else if (outcome.status === "skipped") {
    report.skipped.push(slot.id);
  } else {
    report.failed.push({ id: slot.id, title: slot.title, reason: outcome.reason });
  }
  return report;
}
