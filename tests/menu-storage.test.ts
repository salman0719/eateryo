import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDatabase, DB_NAME } from "../src/features/menu/indexeddb";
import { createMenuDocument } from "../src/features/menu/menu-utils";
import { deleteImage, getImage, menuSummaryFromDoc, saveImage } from "../src/features/menu/storage";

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

describe("menu image storage", () => {
  it("round-trips image blobs", async () => {
    const blob = new Blob(["fake-bytes"], { type: "image/jpeg" });
    await saveImage("menu-1", blob);
    const stored = await getImage("menu-1");
    expect(stored?.mimeType).toBe("image/jpeg");
    expect(await stored?.blob.text()).toBe("fake-bytes");
  });

  it("returns null for a menu with no photo", async () => {
    expect(await getImage("nope")).toBeNull();
  });

  it("deletes photos without touching anything else", async () => {
    await saveImage("menu-1", new Blob(["img"], { type: "image/png" }));
    await saveImage("menu-2", new Blob(["img"]));
    await deleteImage("menu-1");
    expect(await getImage("menu-1")).toBeNull();
    expect(await getImage("menu-2")).not.toBeNull();
  });
});

describe("menuSummaryFromDoc", () => {
  it("summarizes a validated document for the server-driven list", () => {
    const doc = createMenuDocument({ title: "Listed" });
    expect(menuSummaryFromDoc(doc)).toMatchObject({
      id: doc.id,
      title: "Listed",
      categoryCount: 0,
      itemCount: 0,
      corrupt: false,
    });
  });
});
