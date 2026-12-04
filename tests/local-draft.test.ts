import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDatabase, DB_NAME, idbPut, MENUS_STORE, tx } from "../src/features/menu/indexeddb";
import {
  clearLocalDraft,
  getLocalDraft,
  getLocalDraftById,
  getLocalDraftImage,
  localDraftSummary,
  migrateLegacyMenuStore,
  readImageById,
  readMenuById,
  saveLocalDraft,
  saveLocalDraftImage,
} from "../src/features/menu/local-draft";
import { createMenuDocument } from "../src/features/menu/menu-utils";
import { listMenus, saveImage, saveMenu } from "../src/features/menu/storage";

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

describe("single local draft slot", () => {
  it("starts empty and round-trips a draft", async () => {
    expect(await getLocalDraft()).toBeNull();
    const saved = await saveLocalDraft(createMenuDocument({ title: "Solo" }));
    const fetched = await getLocalDraft();
    expect(fetched?.id).toBe(saved.id);
    expect(fetched?.title).toBe("Solo");
    expect(await getLocalDraftById(saved.id)).toMatchObject({ title: "Solo" });
  });

  it("overwrites instead of accumulating", async () => {
    const first = await saveLocalDraft(createMenuDocument({ title: "First" }));
    const second = await saveLocalDraft(createMenuDocument({ title: "Second" }));
    expect(second.id).not.toBe(first.id);
    const fetched = await getLocalDraft();
    expect(fetched?.id).toBe(second.id);
    expect(fetched?.title).toBe("Second");
  });

  it("clears the draft and its photo together", async () => {
    const saved = await saveLocalDraft(createMenuDocument({ title: "Gone" }));
    await saveLocalDraftImage(new Blob(["bytes"], { type: "image/png" }));
    expect(await getLocalDraftImage()).not.toBeNull();
    await clearLocalDraft();
    expect(await getLocalDraft()).toBeNull();
    expect(await getLocalDraftImage()).toBeNull();
    await expect(getLocalDraftById(saved.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("reads across both locations by id", async () => {
    const cached = await saveMenu(createMenuDocument({ title: "Cached" }));
    const slot = await saveLocalDraft(createMenuDocument({ title: "Slot" }));
    expect((await readMenuById(cached.id)).title).toBe("Cached");
    expect((await readMenuById(slot.id)).title).toBe("Slot");
    await expect(readMenuById("missing")).rejects.toMatchObject({ code: "not_found" });

    await saveImage(cached.id, new Blob(["a"], { type: "image/png" }));
    await saveLocalDraftImage(new Blob(["b"], { type: "image/png" }));
    expect((await readImageById(cached.id))?.blob.size).toBe(1);
    expect(await (await readImageById(slot.id))?.blob.text()).toBe("b");
    expect(await readImageById("missing")).toBeNull();
  });

  it("summarizes the slot draft for the library", async () => {
    const saved = await saveLocalDraft(createMenuDocument({ title: "Listed" }));
    expect(localDraftSummary(saved)).toMatchObject({
      id: saved.id,
      title: "Listed",
      corrupt: false,
    });
  });
});

describe("legacy store fold", () => {
  it("does nothing when there are no legacy rows", async () => {
    expect(await migrateLegacyMenuStore()).toEqual({
      adoptedId: null,
      droppedIds: [],
    });
    expect(await getLocalDraft()).toBeNull();
  });

  it("adopts the newest legacy row and drops the rest", async () => {
    // Plant exact revisions directly: saveMenu restamps updatedAt to now,
    // which makes newest-pick depend on millisecond timing.
    const old = { ...createMenuDocument({ title: "Old" }), updatedAt: "2026-01-01T00:00:00.000Z" };
    const mid = { ...createMenuDocument({ title: "Mid" }), updatedAt: "2026-06-01T00:00:00.000Z" };
    await tx(MENUS_STORE, "readwrite", ([store]) =>
      Promise.all([idbPut(store, old), idbPut(store, mid)])
    );

    const report = await migrateLegacyMenuStore();
    expect(report.adoptedId).toBe(mid.id);
    expect(report.droppedIds.sort()).toEqual([mid.id, old.id].sort());

    const slot = await getLocalDraft();
    expect(slot?.id).toBe(mid.id);
    expect(await listMenus()).toEqual([]);
  });

  it("drops legacy rows without touching an occupied slot", async () => {
    const slot = await saveLocalDraft(createMenuDocument({ title: "Mine" }));
    const legacy = {
      ...createMenuDocument({ title: "Legacy" }),
      updatedAt: "2026-06-01T00:00:00.000Z",
    };
    await tx(MENUS_STORE, "readwrite", ([store]) => idbPut(store, legacy));

    const report = await migrateLegacyMenuStore();
    expect(report).toEqual({ adoptedId: null, droppedIds: [legacy.id] });
    expect((await getLocalDraft())?.id).toBe(slot.id);
    expect(await listMenus()).toEqual([]);
  });

  it("moves the adopted photo to the fixed image key", async () => {
    const doc = await saveMenu(createMenuDocument({ title: "With photo" }));
    await saveImage(doc.id, new Blob(["photo-bytes"], { type: "image/jpeg" }));
    const report = await migrateLegacyMenuStore();
    expect(report.adoptedId).toBe(doc.id);
    const image = await getLocalDraftImage();
    expect(await image?.blob.text()).toBe("photo-bytes");
  });
});
