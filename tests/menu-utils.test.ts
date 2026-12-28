import { describe, expect, it } from "vitest";

import { menuDocumentSchema } from "../src/features/menu/schema";
import {
  acceptItemUnpriced,
  addCategory,
  addItem,
  confirmItemReviewed,
  createMenuDocument,
  deleteCategory,
  deleteItem,
  deleteItems,
  duplicateItem,
  hasAnyPrice,
  isCategoryNameTaken,
  isItemFlagged,
  moveCategory,
  moveItem,
  moveItemToCategory,
  moveItemsToCategory,
  defaultNewMenuTitle,
  isPlaceholderMenuTitle,
  renameCategory,
  resolveFirstMenuTitle,
  serviceMenuName,
  setCategoryCover,
  setCategoryDescription,
  setItemAvailability,
  setLabelMeaning,
  suggestRestaurantName,
  suggestRestaurantNameForDraft,
  suggestSecondMenuNames,
  updateItem,
} from "../src/features/menu/menu-utils";

function setupTwoCategoryMenu() {
  let doc = createMenuDocument({ title: "Test", currency: "USD" });
  doc = addCategory(doc, { name: "Drinks" });
  doc = addCategory(doc, { name: "Food" });
  const [drinksId, foodId] = doc.categories.map((c) => c.id);
  doc = addItem(doc, drinksId, { name: "Espresso", price: 3 });
  doc = addItem(doc, drinksId, { name: "Latte", price: 4 });
  doc = addItem(doc, foodId, { name: "Toast", price: 5 });
  return { doc, drinksId, foodId };
}

describe("menu-utils", () => {
  it("creates documents with unique ids and dense ordering", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const drinks = doc.categories.find((c) => c.id === drinksId)!;
    expect(doc.categories.map((c) => c.sortOrder)).toEqual([0, 1]);
    expect(drinks.items.map((i) => i.sortOrder)).toEqual([0, 1]);
    const ids = new Set([
      doc.id,
      ...doc.categories.flatMap((c) => [c.id, ...c.items.map((i) => i.id)]),
    ]);
    expect(ids.size).toBe(1 + 2 + 3);
  });

  it("renames categories and items, rejecting empty names", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const renamed = renameCategory(doc, drinksId, "Hot Drinks");
    expect(renamed.categories.find((c) => c.id === drinksId)!.name).toBe("Hot Drinks");
    expect(() => renameCategory(doc, drinksId, "   ")).toThrow();
    const itemId = doc.categories[0].items[0].id;
    expect(() => updateItem(doc, drinksId, itemId, { name: "" })).toThrow();
  });

  it("reorders categories and items within a category", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const moved = moveCategory(doc, drinksId, 1);
    expect(moved.categories[1].id).toBe(drinksId);
    expect(moved.categories.map((c) => c.sortOrder)).toEqual([0, 1]);

    const [firstId, secondId] = doc.categories[0].items.map((i) => i.id);
    const reordered = moveItem(doc, drinksId, firstId, 5);
    const ids = reordered.categories[0].items.map((i) => i.id);
    expect(ids).toEqual([secondId, firstId]);
    expect(reordered.categories[0].items.map((i) => i.sortOrder)).toEqual([0, 1]);
  });

  it("moves items across categories", () => {
    const { doc, drinksId, foodId } = setupTwoCategoryMenu();
    const itemId = doc.categories[0].items[0].id;
    const moved = moveItemToCategory(doc, drinksId, foodId, itemId, 0);
    expect(moved.categories[0].items).toHaveLength(1);
    expect(moved.categories[1].items[0].id).toBe(itemId);
    expect(moved.categories[1].items.map((i) => i.sortOrder)).toEqual([0, 1]);
  });

  it("duplicates items with a fresh id directly after the original", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const itemId = doc.categories[0].items[0].id;
    const duplicated = duplicateItem(doc, drinksId, itemId);
    const items = duplicated.categories[0].items;
    expect(items).toHaveLength(3);
    expect(items[1].name).toBe("Espresso (copy)");
    expect(items[1].id).not.toBe(itemId);
  });

  it("deletes items and categories, renumbering afterwards", () => {
    const { doc, drinksId, foodId } = setupTwoCategoryMenu();
    const itemId = doc.categories[0].items[0].id;
    const afterDelete = deleteItem(doc, drinksId, itemId);
    expect(afterDelete.categories[0].items.map((i) => i.sortOrder)).toEqual([0]);
    const afterCatDelete = deleteCategory(afterDelete, foodId);
    expect(afterCatDelete.categories).toHaveLength(1);
    expect(afterCatDelete.categories[0].sortOrder).toBe(0);
  });

  it("deletes several items across categories at once", () => {
    const { doc } = setupTwoCategoryMenu();
    const espressoId = doc.categories[0].items[0].id; // in Drinks
    const toastId = doc.categories[1].items[0].id; // in Food

    // A repeated id must not delete twice or throw.
    const after = deleteItems(doc, [espressoId, toastId, espressoId]);
    expect(after.categories[0].items.map((i) => i.name)).toEqual(["Latte"]);
    expect(after.categories[0].items.map((i) => i.sortOrder)).toEqual([0]);
    expect(after.categories[1].items).toHaveLength(0);
    // Inputs are never mutated.
    expect(doc.categories[0].items).toHaveLength(2);
    expect(doc.categories[1].items).toHaveLength(1);

    expect(deleteItems(doc, [])).toBe(doc);
    expect(() => deleteItems(doc, ["nope"])).toThrow();
  });

  it("moves multiple items across categories at once", () => {
    const { doc } = setupTwoCategoryMenu();
    const three = addCategory(doc, { name: "Sides" });
    const sidesId = three.categories[2].id;
    const espressoId = three.categories[0].items[0].id; // in Drinks
    const toastId = three.categories[1].items[0].id; // in Food

    // Ref order is scrambled on purpose: output must follow document order.
    const moved = moveItemsToCategory(three, [toastId, espressoId], sidesId);

    expect(moved.categories[0].items.map((i) => i.name)).toEqual(["Latte"]);
    expect(moved.categories[1].items).toHaveLength(0);
    expect(moved.categories[2].items.map((i) => i.id)).toEqual([espressoId, toastId]);
    expect(moved.categories[2].items.map((i) => i.sortOrder)).toEqual([0, 1]);
    expect(moved.categories.map((c) => c.sortOrder)).toEqual([0, 1, 2]);
    // Inputs are never mutated.
    expect(three.categories[0].items).toHaveLength(2);
    expect(doc.categories[0].items).toHaveLength(2);
  });

  it("deduplicates repeated ids, no-ops on an empty selection, throws on unknown ids", () => {
    const { doc, drinksId, foodId } = setupTwoCategoryMenu();
    const espressoId = doc.categories[0].items[0].id;

    const moved = moveItemsToCategory(doc, [espressoId, espressoId], foodId);
    expect(moved.categories[1].items.filter((i) => i.id === espressoId)).toHaveLength(1);
    expect(moved.categories[1].items.map((i) => i.sortOrder)).toEqual([0, 1]);

    // Moving into the item's own category appends it there (reordered, kept).
    const self = moveItemsToCategory(doc, [espressoId], drinksId);
    expect(self.categories[0].items.map((i) => i.id)).toEqual([
      doc.categories[0].items[1].id,
      espressoId,
    ]);

    expect(moveItemsToCategory(doc, [], foodId)).toBe(doc);
    expect(() => moveItemsToCategory(doc, ["nope"], foodId)).toThrow();
    expect(() => moveItemsToCategory(doc, [espressoId], "nope")).toThrow();
  });

  it("marks availability without deleting", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const itemId = doc.categories[0].items[0].id;
    expect(setItemAvailability(doc, drinksId, itemId, false).categories[0].items[0].available).toBe(
      false
    );
    expect(
      setItemAvailability(doc, drinksId, itemId, null).categories[0].items[0].available
    ).toBeNull();
  });

  it("inherits document currency for new items and never mutates inputs", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const withCurrency = addItem(doc, drinksId, { name: "Mocha", price: 4.5 });
    const mocha = withCurrency.categories[0].items[2];
    expect(mocha.currency).toBe("USD");
    // Original document untouched by any helper.
    expect(doc.categories[0].items).toHaveLength(2);
  });

  it("flags unpriced and noted items, and clears on explicit review", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const pricedId = doc.categories[0].items[0].id;
    // A clean priced item is never flagged.
    expect(isItemFlagged(doc.categories[0].items[0])).toBe(false);
    // An AI note flags even a priced item; confirming clears it.
    const noted = updateItem(doc, drinksId, pricedId, { reviewNotes: ["faint print"] });
    expect(isItemFlagged(noted.categories[0].items[0])).toBe(true);
    const confirmed = confirmItemReviewed(noted, drinksId, pricedId);
    expect(confirmed.categories[0].items[0].reviewNotes).toEqual([]);
    expect(isItemFlagged(confirmed.categories[0].items[0])).toBe(false);
    // A null price flags; confirming alone cannot clear it — only an
    // explicit accept (market price) or entering a price does.
    const unpriced = updateItem(doc, drinksId, pricedId, { price: null });
    expect(isItemFlagged(unpriced.categories[0].items[0])).toBe(true);
    const stillFlagged = confirmItemReviewed(unpriced, drinksId, pricedId);
    expect(isItemFlagged(stillFlagged.categories[0].items[0])).toBe(true);
    const accepted = acceptItemUnpriced(unpriced, drinksId, pricedId);
    expect(accepted.categories[0].items[0].price).toBeNull();
    expect(isItemFlagged(accepted.categories[0].items[0])).toBe(false);
  });

  it("treats an item priced per size as priced, not unpriced", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const itemId = doc.categories[0].items[0].id;
    // Small/Medium/Large: the root price is null by design, the variants
    // carry the prices — nothing for the owner to check.
    const sized = updateItem(doc, drinksId, itemId, {
      price: null,
      variants: [
        { name: "Small", price: 9 },
        { name: "Medium", price: 11 },
        { name: "Large", price: null },
      ],
    });
    expect(hasAnyPrice(sized.categories[0].items[0])).toBe(true);
    expect(isItemFlagged(sized.categories[0].items[0])).toBe(false);

    // Variants with no prices anywhere are still genuinely unpriced.
    const unpriced = updateItem(doc, drinksId, itemId, {
      price: null,
      variants: [{ name: "Small", price: null }],
    });
    expect(hasAnyPrice(unpriced.categories[0].items[0])).toBe(false);
    expect(isItemFlagged(unpriced.categories[0].items[0])).toBe(true);
  });

  it("throws on unknown ids", () => {
    const { doc } = setupTwoCategoryMenu();
    expect(() => renameCategory(doc, "nope", "X")).toThrow();
    expect(() => deleteCategory(doc, "nope")).toThrow();
    expect(() => addItem(doc, "nope", { name: "X" })).toThrow();
    expect(() => deleteItem(doc, doc.categories[0].id, "nope")).toThrow();
  });
});

describe("suggestRestaurantName", () => {
  it("uses the shared place name when titles split on a separator", () => {
    expect(
      suggestRestaurantName(["My Café — Lunch Menu", "My Café — Dinner Menu", "My Café · Drinks"])
    ).toBe("My Café");
  });

  it("strips a trailing menu word from single titles", () => {
    expect(suggestRestaurantName(["Sunny Side Café Menu"])).toBe("Sunny Side Café");
    expect(suggestRestaurantName(["Sunny Side Café - Menu"])).toBe("Sunny Side Café");
  });

  it("keeps the most common candidate and its first-seen casing", () => {
    expect(suggestRestaurantName(["my café — Lunch", "My Café — Dinner", "My Café · Drinks"])).toBe(
      "my café"
    );
  });

  it("invents nothing when the titles say nothing", () => {
    expect(suggestRestaurantName([])).toBeNull();
    expect(suggestRestaurantName(["", "   "])).toBeNull();
    expect(suggestRestaurantName(["Menu"])).toBeNull();
    // The onboarding default names the menu, not a place.
    expect(suggestRestaurantName(["Main Menu"])).toBeNull();
    expect(suggestRestaurantName(["Food"])).toBeNull();
  });

  it("never offers a menu service as the café's name", () => {
    // "Lunch Menu" names which menu this is; the café is still unknown, so
    // onboarding must ask rather than publish under "Lunch".
    expect(suggestRestaurantName(["Lunch Menu"])).toBeNull();
    expect(suggestRestaurantName(["Dinner", "Dinner Menu"])).toBeNull();
    expect(suggestRestaurantName(["Happy Hour"])).toBeNull();
    // A real place name that merely contains a service word is kept.
    expect(suggestRestaurantName(["Lunchbox Café"])).toBe("Lunchbox Café");
  });
});

describe("suggestRestaurantNameForDraft", () => {
  it("prefers the photo title over the normalised menu title", () => {
    expect(
      suggestRestaurantNameForDraft({
        title: "Main Menu",
        source: { originalTitle: "Boylston Street" },
      })
    ).toBe("Boylston Street");
  });

  it("falls back to the menu title when the photo title names no place", () => {
    expect(
      suggestRestaurantNameForDraft({ title: "Lunchbox Café", source: { originalTitle: "Menu" } })
    ).toBe("Lunchbox Café");
  });

  it("returns null when neither title names a place", () => {
    expect(suggestRestaurantNameForDraft({ title: "Main Menu" })).toBeNull();
    expect(
      suggestRestaurantNameForDraft({ title: "Lunch", source: { originalTitle: "Food" } })
    ).toBeNull();
  });
});

describe("menu naming (Q2)", () => {
  it("names the first menu Main Menu, then numbers honestly", () => {
    expect(defaultNewMenuTitle([])).toBe("Main Menu");
    expect(defaultNewMenuTitle(["Lunch"])).toBe("Main Menu");
    expect(defaultNewMenuTitle(["Main Menu"])).toBe("Menu 2");
    expect(defaultNewMenuTitle(["main menu", "Menu 2"])).toBe("Menu 3");
  });

  it("suggests unused service names for the second menu", () => {
    expect(suggestSecondMenuNames(["Main Menu"])).toEqual([
      "Lunch",
      "Dinner",
      "Happy Hour",
      "Drinks",
    ]);
    expect(suggestSecondMenuNames(["Main Menu", "Lunch", "Dinner"])).toEqual([
      "Happy Hour",
      "Drinks",
      "Breakfast",
      "Brunch",
    ]);
    expect(suggestSecondMenuNames(["Main Menu", "lunch"])).not.toContain("Lunch");
  });

  it("keeps a service name the photo is clear about, else Main Menu", () => {
    expect(resolveFirstMenuTitle("Lunch Menu")).toBe("Lunch");
    expect(resolveFirstMenuTitle("Sunny Side Café — Dinner")).toBe("Dinner");
    expect(resolveFirstMenuTitle("My Café · Drinks List")).toBe("Drinks");
    expect(resolveFirstMenuTitle("Happy Hour Menu")).toBe("Happy Hour");
    expect(resolveFirstMenuTitle("breakfast")).toBe("breakfast");
    // A place, a placeholder, or nothing: the first menu is the main menu.
    expect(resolveFirstMenuTitle("Pizza Tabrabane")).toBe("Main Menu");
    expect(resolveFirstMenuTitle("Sunny Side Café Menu")).toBe("Main Menu");
    expect(resolveFirstMenuTitle("Menu")).toBe("Main Menu");
    expect(resolveFirstMenuTitle("   ")).toBe("Main Menu");
    expect(resolveFirstMenuTitle(null)).toBe("Main Menu");
  });

  it("only trusts an exact service word", () => {
    expect(serviceMenuName("Dinner at Sunny's")).toBeNull();
    expect(serviceMenuName("The Lunch Room")).toBeNull();
    expect(serviceMenuName("Lunch Menu")).toBe("Lunch");
    expect(serviceMenuName("Café — Wine")).toBe("Wine");
    expect(serviceMenuName("  ")).toBeNull();
  });

  it("spots placeholder titles the photo missed", () => {
    expect(isPlaceholderMenuTitle("")).toBe(true);
    expect(isPlaceholderMenuTitle("Untitled menu")).toBe(true);
    expect(isPlaceholderMenuTitle("  MENU  ")).toBe(true);
    expect(isPlaceholderMenuTitle("Main menu")).toBe(false);
    expect(isPlaceholderMenuTitle("Lunch")).toBe(false);
  });
});

const sampleCover = {
  url: "https://cdn.example/dish-abc-display.webp",
  key: "dish-abc-display.webp",
  width: 1024,
  height: 640,
  thumb: null,
};

describe("category descriptions and covers", () => {
  it("sets a description and a cover on a category", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const described = setCategoryDescription(doc, drinksId, "Hot drinks, all day.");
    expect(described.categories.find((c) => c.id === drinksId)!.description).toBe(
      "Hot drinks, all day."
    );
    const covered = setCategoryCover(described, drinksId, sampleCover);
    expect(covered.categories.find((c) => c.id === drinksId)!.cover).toEqual(sampleCover);
    expect(() => setCategoryDescription(doc, "nope", "x")).toThrow();
    expect(() => setCategoryCover(doc, "nope", null)).toThrow();
  });

  it("carries the description and cover across a rename", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const seeded = setCategoryCover(
      setCategoryDescription(doc, drinksId, "Hot drinks, all day."),
      drinksId,
      sampleCover
    );
    const renamed = renameCategory(seeded, drinksId, "Hot Drinks");
    const category = renamed.categories.find((c) => c.id === drinksId)!;
    expect(category.name).toBe("Hot Drinks");
    expect(category.description).toBe("Hot drinks, all day.");
    expect(category.cover).toEqual(sampleCover);
  });

  it("drops them with a deleted category", () => {
    const { doc, drinksId } = setupTwoCategoryMenu();
    const seeded = setCategoryCover(
      setCategoryDescription(doc, drinksId, "Hot drinks, all day."),
      drinksId,
      sampleCover
    );
    const after = deleteCategory(seeded, drinksId);
    expect(after.categories.some((c) => c.id === drinksId)).toBe(false);
    expect(after.categories).toHaveLength(1);
  });

  it("writes, trims, and clears custom label meanings", () => {
    const { doc } = setupTwoCategoryMenu();
    const written = setLabelMeaning(doc, "  low-alcohol ", " Under 1.2% ABV. ");
    expect(written.labelMeanings).toEqual({ "low-alcohol": "Under 1.2% ABV." });
    expect(setLabelMeaning(written, "low-alcohol", "   ").labelMeanings).toEqual({});
    expect(() => setLabelMeaning(doc, "   ", "x")).toThrow();
  });

  it("carries custom label meanings through a schema round trip", () => {
    const { doc } = setupTwoCategoryMenu();
    const seeded = setLabelMeaning(doc, "low-alcohol", "Under 1.2% ABV.");
    const revived = menuDocumentSchema.parse(JSON.parse(JSON.stringify(seeded)));
    expect(revived.labelMeanings).toEqual({ "low-alcohol": "Under 1.2% ABV." });
  });

  it("guards duplicate category names except the category itself", () => {
    const { doc, drinksId, foodId } = setupTwoCategoryMenu();
    expect(isCategoryNameTaken(doc, "food", drinksId)).toBe(true);
    expect(isCategoryNameTaken(doc, "  FOOD  ", drinksId)).toBe(true);
    expect(isCategoryNameTaken(doc, "Drinks", drinksId)).toBe(false);
    expect(isCategoryNameTaken(doc, "Drinks", foodId)).toBe(true);
    expect(isCategoryNameTaken(doc, "   ", drinksId)).toBe(false);
    expect(isCategoryNameTaken(doc, "Brunch", drinksId)).toBe(false);
  });
});
