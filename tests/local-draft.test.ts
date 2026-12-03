import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { stampDraftOrigin } from "../src/features/menus/draft-origins";
import { closeDatabase, DB_NAME } from "../src/features/menu/indexeddb";
import {
  clearLocalDraft,
  getLocalDraft,
  getLocalDraftById,
  getLocalDraftImage,
  localDraftSummary,
  migrateLegacyAnonymousDraftsToSlot,
  readImageById,
  readMenuById,
  saveLocalDraft,
  saveLocalDraftImage,
} from "../src/features/menu/local-draft";
import { createMenuDocument } from "../src/features/menu/menu-utils";
import { getMenu, listMenus, saveImage, saveMenu } from "../src/features/menu/storage";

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

describe("legacy migration to the slot", () => {
  it("does nothing when there are no anonymous rows", async () => {
    expect(await migrateLegacyAnonymousDraftsToSlot()).toEqual({
      adoptedId: null,
      droppedIds: [],
    });
    expect(await getLocalDraft()).toBeNull();
  });

  it("adopts the newest anonymous draft and drops the rest, keeping stamped rows", async () => {
    const old = await saveMenu({
      ...createMenuDocument({ title: "Old" }),
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const mid = await saveMenu({
      ...createMenuDocument({ title: "Mid" }),
      updatedAt: "2026-06-01T00:00:00.000Z",
    });
    const kept = await saveMenu(createMenuDocument({ title: "Account copy" }));
    await stampDraftOrigin(kept.id, "account-1", "2026-01-01T00:00:00.000Z", "hash");
    // Saving stamps a fresh updatedAt; restore a deterministic order.
    await saveMenu({ ...(await getMenu(old.id)), updatedAt: "2026-01-01T00:00:00.000Z" });
    await saveMenu({ ...(await getMenu(mid.id)), updatedAt: "2026-06-01T00:00:00.000Z" });

    const report = await migrateLegacyAnonymousDraftsToSlot();
    expect(report.adoptedId).toBe(mid.id);
    expect(report.droppedIds.sort()).toEqual([mid.id, old.id].sort());

    const slot = await getLocalDraft();
    expect(slot?.id).toBe(mid.id);
    expect((await listMenus()).map((menu) => menu.id)).toEqual([kept.id]);
  });

  it("moves the adopted photo to the fixed image key", async () => {
    const doc = await saveMenu(createMenuDocument({ title: "With photo" }));
    await saveImage(doc.id, new Blob(["photo-bytes"], { type: "image/jpeg" }));
    const report = await migrateLegacyAnonymousDraftsToSlot();
    expect(report.adoptedId).toBe(doc.id);
    const image = await getLocalDraftImage();
    expect(await image?.blob.text()).toBe("photo-bytes");
  });
});
