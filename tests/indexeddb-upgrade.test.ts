import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  closeDatabase,
  DB_NAME,
  LOCAL_DRAFT_STORE,
  openDatabase,
} from "../src/features/menu/indexeddb";
import { getLocalDraft, getLocalDraftImage } from "../src/features/menu/local-draft";
import { createMenuDocument } from "../src/features/menu/menu-utils";
import { getImage } from "../src/features/menu/storage";

/**
 * The version-5 upgrade: pre-slot browsers fold their retired `menus` store
 * into the slot before the stores are dropped. Runs against a hand-built
 * version-4 database, then opens it through the module so the real upgrade
 * path runs.
 */

function resetDatabase(): Promise<void> {
  closeDatabase();
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

beforeEach(() => resetDatabase());
afterEach(() => closeDatabase());

/** A version-4-shaped database, as a pre-slot browser would hold it. */
function openVersion4(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 4);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("menus", { keyPath: "id" });
      db.createObjectStore("images", { keyPath: "menuId" });
      db.createObjectStore("menu_origins", { keyPath: "menuId" });
      db.createObjectStore(LOCAL_DRAFT_STORE, { keyPath: "slot" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function putAll(db: IDBDatabase, entries: Array<{ store: string; value: unknown }>): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...new Set(entries.map((entry) => entry.store))], "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    for (const entry of entries) tx.objectStore(entry.store).put(entry.value);
  });
}

describe("version-5 upgrade", () => {
  it("folds the newest legacy row into the slot and drops the retired stores", async () => {
    const old = { ...createMenuDocument({ title: "Old" }), updatedAt: "2026-01-01T00:00:00.000Z" };
    const mid = { ...createMenuDocument({ title: "Mid" }), updatedAt: "2026-06-01T00:00:00.000Z" };
    const v4 = await openVersion4();
    await putAll(v4, [
      { store: "menus", value: old },
      { store: "menus", value: mid },
      {
        store: "images",
        value: {
          menuId: mid.id,
          blob: new Blob(["photo-bytes"]),
          mimeType: "image/jpeg",
          updatedAt: "2026-06-01T00:00:00.000Z",
        },
      },
      {
        store: "images",
        value: {
          menuId: "orphan",
          blob: new Blob(["orphan-bytes"]),
          mimeType: "image/png",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      {
        store: "menu_origins",
        value: { menuId: mid.id, accountId: "user-a", lastSyncedUpdatedAt: "", lastSyncedHash: "" },
      },
    ]);
    v4.close();

    const db = await openDatabase();

    expect(db.objectStoreNames.contains("menus")).toBe(false);
    expect(db.objectStoreNames.contains("menu_origins")).toBe(false);
    expect(db.objectStoreNames.contains(LOCAL_DRAFT_STORE)).toBe(true);
    expect((await getLocalDraft())?.id).toBe(mid.id);
    expect(await (await getLocalDraftImage())?.blob.text()).toBe("photo-bytes");
    // The orphaned legacy image is swept; the adopted photo answers.
    expect(await getImage("orphan")).toBeNull();
  });

  it("drops legacy rows without touching an occupied slot", async () => {
    const mine = createMenuDocument({ title: "Mine" });
    const legacy = {
      ...createMenuDocument({ title: "Legacy" }),
      updatedAt: "2026-06-01T00:00:00.000Z",
    };
    const v4 = await openVersion4();
    await putAll(v4, [
      { store: LOCAL_DRAFT_STORE, value: { slot: "draft", doc: mine } },
      { store: "menus", value: legacy },
    ]);
    v4.close();

    await openDatabase();

    expect((await getLocalDraft())?.id).toBe(mine.id);
  });

  it("opens a fresh profile with no legacy stores and no draft", async () => {
    const db = await openDatabase();

    expect(db.objectStoreNames.contains("menus")).toBe(false);
    expect(db.objectStoreNames.contains("menu_origins")).toBe(false);
    expect(await getLocalDraft()).toBeNull();
  });
});
