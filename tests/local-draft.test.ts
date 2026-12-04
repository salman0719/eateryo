import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDatabase, DB_NAME } from "../src/features/menu/indexeddb";
import {
  clearLocalDraft,
  getLocalDraft,
  getLocalDraftById,
  getLocalDraftImage,
  readImageById,
  saveLocalDraft,
  saveLocalDraftImage,
} from "../src/features/menu/local-draft";
import { createMenuDocument } from "../src/features/menu/menu-utils";
import { deleteImage, menuSummaryFromDoc, saveImage } from "../src/features/menu/storage";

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

  it("reads the slot draft and its photo by id", async () => {
    const slot = await saveLocalDraft(createMenuDocument({ title: "Slot" }));
    expect((await getLocalDraftById(slot.id)).title).toBe("Slot");
    await expect(getLocalDraftById("missing")).rejects.toMatchObject({ code: "not_found" });

    await saveImage(slot.id, new Blob(["a"], { type: "image/png" }));
    await saveLocalDraftImage(new Blob(["b"], { type: "image/png" }));
    expect((await readImageById(slot.id))?.blob.size).toBe(1);
    // Without a direct photo the slot draft's own photo answers.
    await deleteImage(slot.id);
    expect(await (await readImageById(slot.id))?.blob.text()).toBe("b");
    expect(await readImageById("missing")).toBeNull();
  });

  it("summarizes the slot draft for the library", async () => {
    const saved = await saveLocalDraft(createMenuDocument({ title: "Listed" }));
    expect(menuSummaryFromDoc(saved)).toMatchObject({
      id: saved.id,
      title: "Listed",
      corrupt: false,
    });
  });
});
