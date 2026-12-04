/**
 * Native IndexedDB access for image blobs and the signed-out draft.
 * Browser-only — never import from server code (there is no `indexedDB`
 * in Node/edge runtimes).
 *
 * Database `ai-menu-digitizer`, version 5:
 * - `images` (keyPath `menuId`): `{ menuId, blob, mimeType, updatedAt }`.
 * - `orders` (keyPath `id`): validated `Order` records (table orders).
 * - `local_draft` (keyPath `slot`): the single signed-out draft. One fixed
 *   record (`slot: "draft"`) holding a validated `MenuDocument` — every
 *   signed-out extraction, import and blank overwrites it, so this browser
 *   can never hold two anonymous drafts again.
 *
 * Version 5 retires the `menus` and `menu_origins` stores: signed-in menus
 * are server-only, and the signed-out library is the slot. Upgrading folds
 * the newest legacy row into the slot (when the slot is empty) before the
 * stores are dropped, so pre-slot browsers lose nothing they could still
 * open.
 *
 * Upgrades create missing stores per version step so future versions can
 * extend the switch without breaking existing data.
 */

/**
 * Legacy database name from before the Eateryo rename. Renaming the
 * database would orphan the data already stored in users' browsers, so it
 * stays as-is; only the object stores above evolve.
 */
export const DB_NAME = "ai-menu-digitizer";
export const DB_VERSION = 5;

export const IMAGES_STORE = "images";
export const ORDERS_STORE = "orders";
export const LOCAL_DRAFT_STORE = "local_draft";

/** Retired in v5 (deleted on upgrade after the fold below). */
const MENUS_STORE = "menus";
/** The only record key in the slot store (mirrors local-draft; no import). */
const SLOT_KEY = "draft";
/** Image key for the slot's source photo (mirrors local-draft; no import). */
const SLOT_IMAGE_KEY = "local-draft";
/** Retired in v5 (deleted on upgrade). */
const ORIGINS_STORE = "menu_origins";

export class IndexedDbUnavailableError extends Error {
  constructor(message = "This browser does not support IndexedDB, or it is disabled.") {
    super(message);
    this.name = "IndexedDbUnavailableError";
  }
}

export class IndexedDbError extends Error {
  constructor(operation: string, cause?: unknown) {
    super(
      `IndexedDB ${operation} failed${cause instanceof Error ? `: ${cause.message}` : "."} Your edits are kept in memory but may be lost on refresh.`
    );
    this.name = "IndexedDbError";
    this.cause = cause;
  }
}

function factory(): IDBFactory {
  const idb = globalThis.indexedDB;
  if (!idb) throw new IndexedDbUnavailableError();
  return idb;
}

function requestToPromise<T>(request: IDBRequest<T>, operation: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new IndexedDbError(operation, request.error ?? undefined));
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = factory().open(DB_NAME, DB_VERSION);
      } catch (error) {
        dbPromise = null;
        reject(
          error instanceof IndexedDbUnavailableError ? error : new IndexedDbUnavailableError()
        );
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IMAGES_STORE)) {
          db.createObjectStore(IMAGES_STORE, { keyPath: "menuId" });
        }
        if (!db.objectStoreNames.contains(ORDERS_STORE)) {
          db.createObjectStore(ORDERS_STORE, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(LOCAL_DRAFT_STORE)) {
          db.createObjectStore(LOCAL_DRAFT_STORE, { keyPath: "slot" });
        }
        retireLegacyMenuStores(db, request.transaction);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        reject(new IndexedDbError("open", request.error ?? undefined));
      };
      request.onblocked = () => {
        dbPromise = null;
        reject(
          new IndexedDbError("open blocked — close other tabs open on this site and try again")
        );
      };
    });
  }
  return dbPromise;
}

/**
 * Version-5 retirement: fold the pre-slot `menus` store into the slot,
 * then drop it and `menu_origins`. Runs inside the upgrade transaction,
 * so every step chains off request callbacks — no awaits, or the
 * transaction auto-commits mid-fold.
 *
 * The newest readable-shaped row becomes the slot draft when the slot is
 * empty; when the slot already holds a draft the legacy rows simply go.
 * The adopted row's photo follows it to the fixed image key, and every
 * other legacy image key is swept. Anything unreadable is dropped.
 */
function retireLegacyMenuStores(db: IDBDatabase, upgradeTx: IDBTransaction | null): void {
  const dropStores = () => {
    for (const name of [MENUS_STORE, ORIGINS_STORE]) {
      try {
        if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name);
      } catch {
        // Already gone.
      }
    }
  };
  if (!upgradeTx || !db.objectStoreNames.contains(MENUS_STORE)) {
    dropStores();
    return;
  }
  let menus: IDBObjectStore;
  let images: IDBObjectStore;
  let slot: IDBObjectStore;
  try {
    menus = upgradeTx.objectStore(MENUS_STORE);
    images = upgradeTx.objectStore(IMAGES_STORE);
    slot = upgradeTx.objectStore(LOCAL_DRAFT_STORE);
  } catch {
    dropStores();
    return;
  }
  const readAll = menus.getAll();
  readAll.onerror = () => dropStores();
  readAll.onsuccess = () => {
    const rows = ((readAll.result ?? []) as unknown[]).filter(
      (row): row is { id: string; updatedAt: string } & Record<string, unknown> =>
        !!row &&
        typeof row === "object" &&
        typeof (row as { id?: unknown }).id === "string" &&
        typeof (row as { updatedAt?: unknown }).updatedAt === "string"
    );
    rows.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    const newest = rows[0];
    const readSlot = slot.get(SLOT_KEY);
    readSlot.onerror = () => dropStores();
    readSlot.onsuccess = () => {
      const keepImages = new Set<string>([SLOT_IMAGE_KEY]);
      if (readSlot.result || !newest) {
        sweepLegacyImages(images, keepImages);
        dropStores();
        return;
      }
      slot.put({ slot: SLOT_KEY, doc: newest });
      keepImages.add(newest.id);
      // The adopted photo follows the draft to the fixed image key.
      const readPhoto = images.get(newest.id);
      readPhoto.onerror = () => {
        sweepLegacyImages(images, keepImages);
        dropStores();
      };
      readPhoto.onsuccess = () => {
        const photo = readPhoto.result as { blob?: unknown } | undefined;
        if (photo && typeof photo === "object" && photo.blob instanceof Blob) {
          images.put({ ...photo, menuId: SLOT_IMAGE_KEY });
        }
        sweepLegacyImages(images, keepImages);
        dropStores();
      };
    };
  };
}

/** Delete every image key except the kept ones (cursor walk). */
function sweepLegacyImages(images: IDBObjectStore, keep: ReadonlySet<string>): void {
  try {
    const cursor = images.openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return;
      if (!keep.has(String(entry.key))) {
        try {
          entry.delete();
        } catch {
          // One stubborn key never blocks the sweep.
        }
      }
      entry.continue();
    };
    cursor.onerror = () => undefined;
  } catch {
    // Best-effort: orphaned blobs never block the upgrade.
  }
}

/** Close and forget the cached connection (used in tests). */
export function closeDatabase(): void {
  // Intentionally fire-and-forget: closing never rejects.
  void dbPromise?.then((db) => db.close()).catch(() => undefined);
  dbPromise = null;
}

/**
 * Run `run` inside a transaction over `storeNames`. Resolves after commit;
 * rejects on request, transaction, or callback errors.
 */
export async function tx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  run: (stores: IDBObjectStore[]) => Promise<T> | T
): Promise<T> {
  const db = await openDatabase();
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];
  const transaction = db.transaction(names, mode);
  const stores = names.map((name) => transaction.objectStore(name));
  const committed = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(new IndexedDbError("transaction", transaction.error ?? undefined));
    transaction.onabort = () =>
      reject(new IndexedDbError("transaction aborted", transaction.error ?? undefined));
  });
  let result: T;
  try {
    result = await run(stores);
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // Already finished; the original error below is what matters.
    }
    throw error;
  }
  await committed;
  return result;
}

export function idbGet<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return requestToPromise<T | undefined>(store.get(key), "read");
}

export function idbPut(store: IDBObjectStore, value: unknown): Promise<void> {
  return requestToPromise(store.put(value), "write").then(() => undefined);
}

export function idbDelete(store: IDBObjectStore, key: IDBValidKey): Promise<void> {
  return requestToPromise(store.delete(key), "delete").then(() => undefined);
}

export function idbGetAll<T>(store: IDBObjectStore): Promise<T[]> {
  return requestToPromise<T[]>(store.getAll(), "read");
}

export function isQuotaError(error: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "QuotaExceededError") ||
    (isRecord(error) && error.name === "QuotaExceededError")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
