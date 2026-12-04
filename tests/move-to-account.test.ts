import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { moveLocalMenuToAccount, moveLocalMenusToAccount } from "@/features/menus/move-to-account";
import { createSampleMenuDocument } from "@/features/menu/sample-menu";
import type { MenuDocument } from "@/features/menu/schema";
import { closeDatabase, DB_NAME, idbPut, LOCAL_DRAFT_STORE, tx } from "@/features/menu/indexeddb";
import { getLocalDraft, saveLocalDraft } from "@/features/menu/local-draft";

/**
 * Acceptance: "Move my menu to my account" imports the slot draft intact
 * — id, variants, and review notes — through the same validated API the
 * editor uses. The server is stubbed at the fetch layer with a tiny
 * in-memory "server" that enforces import-by-id + skip-existing, exactly
 * like the real route's 409 menu_exists.
 */

interface ServerState {
  /** id → the document the "server" stored, as sent by the client. */
  menus: Map<string, unknown>;
  /** Which restaurant each request claimed (for assertions). */
  restaurants: string[];
}

function stubServer(state: ServerState, options: { offline?: boolean } = {}): void {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (options.offline) throw new TypeError("Failed to fetch");
    const url = String(input);
    const method = init?.method ?? "GET";

    // The create route names the café in the path; the body carries only the
    // document, so the "server" reads the target from the URL.
    const cafePost = method === "POST" ? /^\/api\/restaurants\/([^/]+)\/menus$/.exec(url) : null;
    if (cafePost) {
      const restaurantId = decodeURIComponent(cafePost[1] ?? "");
      const body = JSON.parse(String(init?.body)) as { doc: MenuDocument };
      state.restaurants.push(restaurantId);
      if (state.menus.has(body.doc.id)) {
        return new Response(
          JSON.stringify({ error: { code: "menu_exists", message: "Already moved." } }),
          { status: 409, headers: { "content-type": "application/json" } }
        );
      }
      state.menus.set(body.doc.id, body.doc);
      return new Response(
        JSON.stringify({
          menu: {
            id: body.doc.id,
            restaurantId,
            restaurantName: "Sunny Side Café",
            title: body.doc.title,
            currency: body.doc.currency,
            availability: [],
            access: { role: "owner", capabilities: ["menus.read", "menus.write"] },
            createdAt: body.doc.updatedAt,
            updatedAt: body.doc.updatedAt,
            categoryCount: body.doc.categories.length,
            itemCount: body.doc.categories.reduce(
              (sum: number, category: { items: unknown[] }) => sum + category.items.length,
              0
            ),
            doc: body.doc,
          },
        }),
        { status: 201, headers: { "content-type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({ error: { code: "not_found", message: "Unhandled route." } }),
      { status: 404, headers: { "content-type": "application/json" } }
    );
  });
}

function resetDatabase(): Promise<void> {
  closeDatabase();
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  await resetDatabase();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await resetDatabase();
});

describe("moveLocalMenusToAccount", () => {
  it("imports the slot draft intact: ids, variants, and review notes", async () => {
    const original = createSampleMenuDocument();
    // A document with the details that must survive the round trip: a
    // variant, an option with a price delta, dietary labels, review notes,
    // and an honest null price.
    const detailed: MenuDocument = {
      ...original,
      id: "menu-detailed",
      title: "Lunch Board",
      categories: [
        {
          id: "cat-1",
          name: "Brunch",
          sortOrder: 0,
          description: "",
          cover: null,
          items: [
            {
              id: "item-1",
              name: "Eggs Benedict",
              description: "House-made hollandaise",
              price: 12.5,
              currency: "$",
              sortOrder: 0,
              available: true,
              dietaryLabels: ["vegetarian"],
              variants: [
                { name: "With bacon", price: 14.5 },
                { name: "Smoked salmon", price: null },
              ],
              options: [
                {
                  name: "Bread",
                  min: 0,
                  max: 1,
                  choices: [
                    { name: "Sourdough", priceDelta: null },
                    { name: "Gluten-free", priceDelta: 2 },
                  ],
                },
              ],
              reviewNotes: ["Confirm salmon price with the kitchen"],
              unpricedAccepted: false,
            },
            {
              id: "item-2",
              name: "Soup of the day",
              description: null,
              price: null,
              currency: null,
              sortOrder: 1,
              available: null,
              dietaryLabels: [],
              variants: [],
              options: [],
              reviewNotes: ["Price not on the board — ask before printing"],
              unpricedAccepted: false,
            },
          ],
        },
      ],
    };
    await saveLocalDraft(detailed);

    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state);

    const report = await moveLocalMenusToAccount("r-1");

    expect(report.imported).toEqual(["menu-detailed"]);
    expect(report.skipped).toEqual([]);
    expect(report.failed).toEqual([]);
    expect(report.accessById).toEqual({
      "menu-detailed": { role: "owner", capabilities: ["menus.read", "menus.write"] },
    });

    // The stored server document is the document as-is, ids included.
    const stored = state.menus.get("menu-detailed") as MenuDocument;
    expect(stored).toMatchObject({
      id: "menu-detailed",
      title: "Lunch Board",
      categories: detailed.categories,
    });
    // Explicit fidelity checks for the acceptance criterion.
    const item = stored.categories[0].items[0];
    expect(item.variants).toEqual(detailed.categories[0].items[0].variants);
    expect(item.options).toEqual(detailed.categories[0].items[0].options);
    expect(item.reviewNotes).toEqual(["Confirm salmon price with the kitchen"]);
    expect(stored.categories[0].items[1].price).toBeNull();
    // Order is preserved exactly as stored locally.
    expect(stored.categories[0].items.map((i) => i.id)).toEqual(["item-1", "item-2"]);
    expect(state.restaurants).toEqual(["r-1"]);
  });

  it("moves nothing when the slot is empty or unnamed", async () => {
    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state);

    expect(await moveLocalMenusToAccount("r-1")).toEqual({
      imported: [],
      skipped: [],
      failed: [],
      accessById: {},
    });

    await saveLocalDraft({ ...createSampleMenuDocument(), id: "menu-slot", title: "Slot" });
    const scoped = await moveLocalMenusToAccount("r-1", ["menu-other"]);
    expect(scoped.imported).toEqual([]);
    expect([...state.menus.keys()]).toEqual([]);
    // The slot survives either way: the move is one-way.
    expect((await getLocalDraft())?.id).toBe("menu-slot");
  });

  it("is idempotent: a second run skips the draft that already exists", async () => {
    await saveLocalDraft({ ...createSampleMenuDocument(), id: "menu-once" });

    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state);

    const first = await moveLocalMenusToAccount("r-1");
    expect(first.imported).toEqual(["menu-once"]);

    const second = await moveLocalMenusToAccount("r-1");
    expect(second.imported).toEqual([]);
    expect(second.skipped).toEqual(["menu-once"]);
    expect(second.failed).toEqual([]);
    // The server still holds exactly one copy.
    expect(state.menus.size).toBe(1);
  });

  it("reports offline as unavailable instead of throwing", async () => {
    await saveLocalDraft({ ...createSampleMenuDocument(), id: "menu-offline" });
    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state, { offline: true });

    const report = await moveLocalMenusToAccount("r-1");

    expect(report.imported).toEqual([]);
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]?.id).toBe("menu-offline");
    expect(report.failed[0]?.reason).toMatch(/unreachable/i);
    // One-way: the draft survives.
    expect((await getLocalDraft())?.id).toBe("menu-offline");
  });

  it("refuses to move a damaged draft", async () => {
    // Bypass saveLocalDraft's validation to plant a damaged record, as an
    // interrupted write or an older app version could leave behind.
    await tx(LOCAL_DRAFT_STORE, "readwrite", ([store]) =>
      idbPut(store, { slot: "draft", doc: { id: "menu-damaged", title: 42 } })
    );

    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state);

    const report = await moveLocalMenusToAccount("r-1");

    expect(report.imported).toEqual([]);
    expect(report.failed.map((f) => f.id)).toEqual(["menu-damaged"]);
    expect(report.failed[0]?.reason).toMatch(/damaged/i);
  });
});

describe("moveLocalMenuToAccount", () => {
  it("copies the named slot draft", async () => {
    await saveLocalDraft({ ...createSampleMenuDocument(), id: "menu-pick-me", title: "Pick me" });

    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state);

    const outcome = await moveLocalMenuToAccount("r-1", "menu-pick-me");

    // The import carries the server's own access answer, so the shell can
    // adopt the row without waiting for a café-keyed re-read.
    expect(outcome).toEqual({
      status: "imported",
      access: { role: "owner", capabilities: ["menus.read", "menus.write"] },
    });
    expect([...state.menus.keys()]).toEqual(["menu-pick-me"]);
    expect(state.restaurants).toEqual(["r-1"]);
    // Still one-way: the draft survives.
    expect((await getLocalDraft())?.id).toBe("menu-pick-me");
  });

  it("reports a second move of the same draft as skipped", async () => {
    await saveLocalDraft({ ...createSampleMenuDocument(), id: "menu-twice" });
    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state);

    expect(await moveLocalMenuToAccount("r-1", "menu-twice")).toEqual({
      status: "imported",
      access: { role: "owner", capabilities: ["menus.read", "menus.write"] },
    });
    expect(await moveLocalMenuToAccount("r-1", "menu-twice")).toEqual({ status: "skipped" });
    expect(state.menus.size).toBe(1);
  });

  it("returns a reason instead of throwing when the draft is gone", async () => {
    const state: ServerState = { menus: new Map(), restaurants: [] };
    stubServer(state);

    const outcome = await moveLocalMenuToAccount("r-1", "menu-deleted");

    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.reason).toMatch(/gone/i);
    expect(state.menus.size).toBe(0);
  });

  it("returns the offline reason instead of throwing", async () => {
    await saveLocalDraft({ ...createSampleMenuDocument(), id: "menu-offline-one" });
    stubServer({ menus: new Map(), restaurants: [] }, { offline: true });

    const outcome = await moveLocalMenuToAccount("r-1", "menu-offline-one");

    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.reason).toMatch(/unreachable/i);
  });
});
