/**
 * Browser photo persistence over IndexedDB. Browser-only — never import from
 * server code. Menus themselves are server-only while signed in and live in
 * the single signed-out slot otherwise (`local-draft.ts`); this module keeps
 * only the image blobs neither of those owns: per-menu editor photos and
 * the slot draft's source photo.
 */

import { idbDelete, idbGet, idbPut, IMAGES_STORE, isQuotaError, tx } from "./indexeddb";
import type { MenuDocument } from "./schema";

export type StorageErrorCode = "unavailable" | "quota" | "corrupt" | "not_found";

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = "StorageError";
    this.code = code;
  }
}

export interface MenuSummary {
  id: string;
  title: string;
  currency: string | null;
  updatedAt: string;
  categoryCount: number;
  itemCount: number;
  /** True when the stored record failed validation (shown, not hidden). */
  corrupt: boolean;
}

export interface StoredImage {
  blob: Blob;
  mimeType: string;
  updatedAt: string;
}

function storageError(operation: string, error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  if (isQuotaError(error)) {
    return new StorageError(
      "quota",
      "Browser storage is full. Export important menus as JSON, then free space and try again."
    );
  }
  const detail = error instanceof Error ? ` ${error.message}` : "";
  return new StorageError(
    "unavailable",
    `Could not ${operation} — your changes are kept in memory for now.${detail}`
  );
}

/** Library summary for a validated document (server reads build the list). */
export function menuSummaryFromDoc(doc: MenuDocument): MenuSummary {
  return {
    id: doc.id,
    title: doc.title,
    currency: doc.currency,
    updatedAt: doc.updatedAt,
    categoryCount: doc.categories.length,
    itemCount: doc.categories.reduce((sum, c) => sum + c.items.length, 0),
    corrupt: false,
  };
}

export async function saveImage(menuId: string, blob: Blob): Promise<void> {
  const record = {
    menuId,
    blob,
    mimeType: blob.type || "application/octet-stream",
    updatedAt: new Date().toISOString(),
  };
  try {
    await tx(IMAGES_STORE, "readwrite", ([store]) => idbPut(store, record));
  } catch (error) {
    throw storageError("save the menu image", error);
  }
}

export async function getImage(menuId: string): Promise<StoredImage | null> {
  try {
    const record = await tx(IMAGES_STORE, "readonly", ([store]) =>
      idbGet<{ blob: Blob; mimeType: string; updatedAt: string }>(store, menuId)
    );
    if (!record || !(record.blob instanceof Blob)) return null;
    return { blob: record.blob, mimeType: record.mimeType, updatedAt: record.updatedAt };
  } catch (error) {
    throw storageError("read the menu image", error);
  }
}

export async function deleteImage(menuId: string): Promise<void> {
  try {
    await tx(IMAGES_STORE, "readwrite", ([store]) => idbDelete(store, menuId));
  } catch (error) {
    throw storageError("delete the menu image", error);
  }
}
