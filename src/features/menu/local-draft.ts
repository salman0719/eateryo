/**
 * The single signed-out draft slot. Browser-only — never import from server code.
 *
 * Signed out this browser holds at most one draft: every extraction, file
 * import and blank overwrites the same fixed record instead of appending a
 * row. That is what finally kills the duplicate class — sign-in can only
 * ever adopt one anonymous draft, so a second machine can never mint five
 * same-second server rows from one visible menu.
 *
 * The slot keeps the draft's own UUID (routes keep working); only the
 * location is fixed. Signed-in code never reads or writes the slot.
 */

import { idbDelete, idbGet, idbPut, IMAGES_STORE, LOCAL_DRAFT_STORE, tx } from "./indexeddb";
import { menuDocumentSchema, type MenuDocument } from "./schema";
import { getImage, StorageError, type StoredImage } from "./storage";

/** The only record key in the slot store. */
export const LOCAL_DRAFT_SLOT = "draft";
/** Image key for the slot's source photo (one blob, overwritten with the doc). */
export const LOCAL_DRAFT_IMAGE_ID = "local-draft";

interface SlotRecord {
  slot: typeof LOCAL_DRAFT_SLOT;
  doc: unknown;
}

function storageError(operation: string, error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const detail = error instanceof Error ? ` ${error.message}` : "";
  return new StorageError(
    "unavailable",
    `Could not ${operation} — your changes are kept in memory for now.${detail}`
  );
}

/** The signed-out draft, or null when this browser holds none. */
export async function getLocalDraft(): Promise<MenuDocument | null> {
  try {
    const record = await tx(LOCAL_DRAFT_STORE, "readonly", ([store]) =>
      idbGet<SlotRecord>(store, LOCAL_DRAFT_SLOT)
    );
    if (!record) return null;
    const parsed = menuDocumentSchema.safeParse(record.doc);
    if (!parsed.success) {
      throw new StorageError(
        "corrupt",
        "The draft saved in this browser is damaged or from an incompatible version. Start a fresh draft to replace it."
      );
    }
    return parsed.data;
  } catch (error) {
    throw storageError("open the browser draft", error);
  }
}

/**
 * Overwrite the slot. Every signed-out save funnels through here — a new
 * extraction, import or blank replaces the draft instead of adding one.
 */
export async function saveLocalDraft(doc: MenuDocument): Promise<MenuDocument> {
  const parsed = menuDocumentSchema.safeParse(doc);
  if (!parsed.success) {
    throw new StorageError("corrupt", "Refusing to save: the menu data is invalid.");
  }
  const stamped: MenuDocument = { ...parsed.data, updatedAt: new Date().toISOString() };
  try {
    const record: SlotRecord = { slot: LOCAL_DRAFT_SLOT, doc: stamped };
    await tx(LOCAL_DRAFT_STORE, "readwrite", ([store]) => idbPut(store, record));
    return stamped;
  } catch (error) {
    throw storageError("save the browser draft", error);
  }
}

/** Empty the slot: the draft document and its source photo go together. */
export async function clearLocalDraft(): Promise<void> {
  try {
    await tx([LOCAL_DRAFT_STORE, IMAGES_STORE], "readwrite", ([drafts, images]) =>
      Promise.all([
        idbDelete(drafts, LOCAL_DRAFT_SLOT),
        idbDelete(images, LOCAL_DRAFT_IMAGE_ID),
      ]).then(() => undefined)
    );
  } catch (error) {
    throw storageError("clear the browser draft", error);
  }
}

/** The slot's source photo, or null when the draft has none. */
export async function getLocalDraftImage(): Promise<StoredImage | null> {
  try {
    const record = await tx(IMAGES_STORE, "readonly", ([store]) =>
      idbGet<{ blob: Blob; mimeType: string; updatedAt: string }>(store, LOCAL_DRAFT_IMAGE_ID)
    );
    if (!record || !(record.blob instanceof Blob)) return null;
    return { blob: record.blob, mimeType: record.mimeType, updatedAt: record.updatedAt };
  } catch (error) {
    throw storageError("read the draft photo", error);
  }
}

/** Overwrite the slot's source photo. */
export async function saveLocalDraftImage(blob: Blob): Promise<void> {
  const record = {
    menuId: LOCAL_DRAFT_IMAGE_ID,
    blob,
    mimeType: blob.type || "application/octet-stream",
    updatedAt: new Date().toISOString(),
  };
  try {
    await tx(IMAGES_STORE, "readwrite", ([store]) => idbPut(store, record));
  } catch (error) {
    throw storageError("save the draft photo", error);
  }
}

/** The slot draft, but only when its id matches — otherwise not-found. */
export async function getLocalDraftById(id: string): Promise<MenuDocument> {
  const draft = await getLocalDraft();
  if (!draft || draft.id !== id) {
    throw new StorageError("not_found", "That menu no longer exists in this browser.");
  }
  return draft;
}

/**
 * Read a source photo by menu id: an editor photo saved under its own id,
 * else the slot draft's photo when the id matches it. A missing photo is
 * null, not an error.
 */
export async function readImageById(menuId: string): Promise<StoredImage | null> {
  const direct = await getImage(menuId).catch(() => null);
  if (direct) return direct;
  const draft = await getLocalDraft().catch(() => null);
  if (!draft || draft.id !== menuId) return null;
  return getLocalDraftImage().catch(() => null);
}
