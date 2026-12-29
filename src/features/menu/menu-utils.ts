/**
 * Pure edit helpers for {@link MenuDocument}. Every function returns a new
 * document (inputs are never mutated), renumbers `sortOrder` densely from 0
 * in array order, and refreshes `updatedAt`.
 *
 * Array order is authoritative: helpers move elements, then renumber.
 * Unknown category/item IDs throw — callers should only pass IDs taken
 * from the current document.
 */

import {
  menuOptionSchema,
  SCHEMA_VERSION,
  type MenuCategory,
  type MenuDocument,
  type MenuItem,
  type MenuItemImage,
} from "./schema";
import type { ItemPatch, NewCategoryInput, NewItemInput } from "./types";
import { AUD_ONLY } from "./currencies";
import { cleanDietaryLabel } from "./dietary-labels";

export function generateId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  // Non-secure fallback (non-browser / older runtimes). Uniqueness within a
  // document is what matters; collisions are practically impossible here.
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/** Renumber categories/items 0..n in array order and stamp `updatedAt`. */
function finalize(doc: MenuDocument): MenuDocument {
  doc.categories.forEach((category, categoryIndex) => {
    category.sortOrder = categoryIndex;
    category.items.forEach((item, itemIndex) => {
      item.sortOrder = itemIndex;
    });
  });
  doc.updatedAt = nowIso();
  return doc;
}

function requireNonEmpty(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${field} must not be empty.`);
  return trimmed;
}

function findCategory(doc: MenuDocument, categoryId: string): MenuCategory {
  const category = doc.categories.find((c) => c.id === categoryId);
  if (!category) throw new Error(`Unknown category id: ${categoryId}`);
  return category;
}

function findItem(category: MenuCategory, itemId: string): MenuItem {
  const item = category.items.find((i) => i.id === itemId);
  if (!item) throw new Error(`Unknown item id: ${itemId} in category ${category.id}`);
  return item;
}

/** Clamp to a valid splice-insert position (upper bound inclusive: `length` appends). */
function clampInsertIndex(index: number, length: number): number {
  return Math.min(Math.max(Math.trunc(index), 0), length);
}

/** Create an empty menu document (AUD while the single-currency flag is on). */
export function createMenuDocument(input?: {
  title?: string;
  currency?: string | null;
}): MenuDocument {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: generateId(),
    title: input?.title?.trim() ? input.title.trim() : "Untitled menu",
    currency: input?.currency ?? (AUD_ONLY ? "AUD" : null),
    categories: [],
    modifierTemplates: [],
    labelMeanings: {},
    updatedAt: nowIso(),
  };
}

function buildItem(
  input: NewItemInput,
  sortOrder: number,
  fallbackCurrency: string | null
): MenuItem {
  return {
    id: generateId(),
    name: requireNonEmpty(input.name, "Item name"),
    description: input.description ?? null,
    price: input.price ?? null,
    currency: input.currency ?? fallbackCurrency,
    sortOrder,
    available: input.available ?? null,
    dietaryLabels: input.dietaryLabels ? [...input.dietaryLabels] : [],
    variants: input.variants ? clone(input.variants) : [],
    // Old or partial option shapes (extraction, samples, older docs passing
    // through an edit) gain the contract defaults here, so every item in a
    // document carries the full group rules.
    options: input.options ? input.options.map((option) => menuOptionSchema.parse(option)) : [],
    reviewNotes: input.reviewNotes ? [...input.reviewNotes] : [],
    unpricedAccepted: input.unpricedAccepted ?? false,
  };
}

/** True when the item carries at least one honest price: its own, or one of
 * its size/tier variants. An item priced per size has a null root `price` by
 * design (see the extraction prompt), so the variants are its prices — that
 * is pricing, not a missing price. */
export function hasAnyPrice(item: Pick<MenuItem, "price" | "variants">): boolean {
  if (item.price !== null) return true;
  return item.variants.some((variant) => variant.price !== null);
}

/** An exception, not everything: unpriced (unless explicitly accepted) or
 * carrying an extraction note. Single canonical definition — the result
 * list, editor rows, badges, and launch derivation must all agree. */
export function isItemFlagged(
  item: Pick<MenuItem, "price" | "variants" | "reviewNotes" | "unpricedAccepted">
): boolean {
  if (item.reviewNotes.length > 0) return true;
  if (!hasAnyPrice(item) && !item.unpricedAccepted) return true;
  return false;
}

/** Owner reviewed the AI notes and the data is right — drop the notes.
 * Never invents a price; a null price stays flagged unless accepted. */
export function confirmItemReviewed(
  doc: MenuDocument,
  categoryId: string,
  itemId: string
): MenuDocument {
  return updateItem(doc, categoryId, itemId, { reviewNotes: [] });
}

/** Owner confirms this item is intentionally unpriced (e.g. market price).
 * Clears the notes and stops the null price from flagging. Prices stay
 * null — totals stay honestly null downstream. */
export function acceptItemUnpriced(
  doc: MenuDocument,
  categoryId: string,
  itemId: string
): MenuDocument {
  return updateItem(doc, categoryId, itemId, { reviewNotes: [], unpricedAccepted: true });
}

// --- Categories -----------------------------------------------------------

export function addCategory(doc: MenuDocument, input: NewCategoryInput): MenuDocument {
  const next = clone(doc);
  next.categories.push({
    id: generateId(),
    name: requireNonEmpty(input.name, "Category name"),
    sortOrder: next.categories.length,
    description: input.description ?? "",
    cover: input.cover ?? null,
    items: [],
  });
  return finalize(next);
}

export function renameCategory(doc: MenuDocument, categoryId: string, name: string): MenuDocument {
  const next = clone(doc);
  findCategory(next, categoryId).name = requireNonEmpty(name, "Category name");
  return finalize(next);
}

/**
 * Whether another category already uses this name (case-insensitive,
 * whitespace-insensitive). The header's name input uses it as its
 * duplicate guard; the category itself is always excepted.
 */
export function isCategoryNameTaken(
  doc: Pick<MenuDocument, "categories">,
  name: string,
  exceptCategoryId?: string
): boolean {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return false;
  return doc.categories.some(
    (category) => category.id !== exceptCategoryId && category.name.trim().toLowerCase() === wanted
  );
}

/**
 * Replace a category's description. Descriptions ride the category id, so a
 * rename migrates them automatically and a delete drops them with it.
 */
export function setCategoryDescription(
  doc: MenuDocument,
  categoryId: string,
  description: string
): MenuDocument {
  const next = clone(doc);
  findCategory(next, categoryId).description = description;
  return finalize(next);
}

/**
 * Attach, replace, or (null) remove a category's cover photo. Removal clears
 * the reference only — the stored file is kept on purpose, exactly like
 * dish photos, because a published revision may still be serving it.
 */
export function setCategoryCover(
  doc: MenuDocument,
  categoryId: string,
  cover: MenuCategory["cover"]
): MenuDocument {
  const next = clone(doc);
  findCategory(next, categoryId).cover = cover;
  return finalize(next);
}

/**
 * Write (or, with a blank meaning, clear) a custom label meaning on the
 * menu. Built-in codes never need this — they resolve from the dictionary —
 * but the picker stores custom codes here so tooltips survive reloads.
 */
export function setLabelMeaning(doc: MenuDocument, code: string, meaning: string): MenuDocument {
  const label = cleanDietaryLabel(code);
  if (!label) throw new Error("Label code must not be empty.");
  const next = clone(doc);
  const meanings = { ...next.labelMeanings };
  const cleaned = cleanDietaryLabel(meaning);
  if (!cleaned) delete meanings[label];
  else meanings[label] = cleaned;
  next.labelMeanings = meanings;
  return finalize(next);
}

/** Delete a category and all its items. Callers must confirm with the user first. */
export function deleteCategory(doc: MenuDocument, categoryId: string): MenuDocument {
  const next = clone(doc);
  const index = next.categories.findIndex((c) => c.id === categoryId);
  if (index === -1) throw new Error(`Unknown category id: ${categoryId}`);
  next.categories.splice(index, 1);
  return finalize(next);
}

export function moveCategory(doc: MenuDocument, categoryId: string, toIndex: number): MenuDocument {
  const next = clone(doc);
  const fromIndex = next.categories.findIndex((c) => c.id === categoryId);
  if (fromIndex === -1) throw new Error(`Unknown category id: ${categoryId}`);
  const [category] = next.categories.splice(fromIndex, 1);
  next.categories.splice(clampInsertIndex(toIndex, next.categories.length), 0, category);
  return finalize(next);
}

// --- Items ----------------------------------------------------------------

export function addItem(doc: MenuDocument, categoryId: string, input: NewItemInput): MenuDocument {
  const next = clone(doc);
  const category = findCategory(next, categoryId);
  category.items.push(buildItem(input, category.items.length, next.currency));
  return finalize(next);
}

export function updateItem(
  doc: MenuDocument,
  categoryId: string,
  itemId: string,
  patch: ItemPatch
): MenuDocument {
  const next = clone(doc);
  const item = findItem(findCategory(next, categoryId), itemId);
  // `id` and `sortOrder` are immutable by type; strip defensively at runtime
  // in case a caller bypasses the types (e.g. with parsed JSON).
  const rest: Record<string, unknown> = { ...patch };
  delete rest.id;
  delete rest.sortOrder;
  if (rest.name !== undefined) rest.name = requireNonEmpty(String(rest.name), "Item name");
  Object.assign(item, clone(rest));
  return finalize(next);
}

/** Duplicate an item directly after the original with a fresh id. */
export function duplicateItem(doc: MenuDocument, categoryId: string, itemId: string): MenuDocument {
  const next = clone(doc);
  const category = findCategory(next, categoryId);
  const index = category.items.findIndex((i) => i.id === itemId);
  if (index === -1) throw new Error(`Unknown item id: ${itemId} in category ${categoryId}`);
  const copy: MenuItem = { ...clone(category.items[index]), id: generateId() };
  copy.name = `${category.items[index].name} (copy)`;
  category.items.splice(index + 1, 0, copy);
  return finalize(next);
}

/** Delete an item. Callers must confirm with the user where appropriate. */
export function deleteItem(doc: MenuDocument, categoryId: string, itemId: string): MenuDocument {
  const next = clone(doc);
  const category = findCategory(next, categoryId);
  const index = category.items.findIndex((i) => i.id === itemId);
  if (index === -1) throw new Error(`Unknown item id: ${itemId} in category ${categoryId}`);
  category.items.splice(index, 1);
  return finalize(next);
}

/**
 * Delete several items at once (bulk delete).
 *
 * `itemIds` are item ids (unique within a document); repeated ids are
 * ignored, unknown ids throw, and an empty selection returns the document
 * unchanged. Callers confirm with the user first.
 */
export function deleteItems(doc: MenuDocument, itemIds: ReadonlyArray<string>): MenuDocument {
  if (itemIds.length === 0) return doc;
  const next = clone(doc);
  const wanted = new Set(itemIds);
  const found = new Set<string>();
  for (const category of next.categories) {
    const staying: MenuItem[] = [];
    for (const item of category.items) {
      if (wanted.has(item.id)) found.add(item.id);
      else staying.push(item);
    }
    category.items = staying;
  }
  for (const id of wanted) {
    if (!found.has(id)) throw new Error(`Unknown item id: ${id}`);
  }
  return finalize(next);
}

/** Reorder an item within its category. */
export function moveItem(
  doc: MenuDocument,
  categoryId: string,
  itemId: string,
  toIndex: number
): MenuDocument {
  const next = clone(doc);
  const category = findCategory(next, categoryId);
  const fromIndex = category.items.findIndex((i) => i.id === itemId);
  if (fromIndex === -1) throw new Error(`Unknown item id: ${itemId} in category ${categoryId}`);
  const [item] = category.items.splice(fromIndex, 1);
  category.items.splice(clampInsertIndex(toIndex, category.items.length), 0, item);
  return finalize(next);
}

/**
 * Move an item to another category (appended at `toIndex`, default end).
 */
export function moveItemToCategory(
  doc: MenuDocument,
  fromCategoryId: string,
  toCategoryId: string,
  itemId: string,
  toIndex?: number
): MenuDocument {
  const next = clone(doc);
  const from = findCategory(next, fromCategoryId);
  const to = findCategory(next, toCategoryId);
  const index = from.items.findIndex((i) => i.id === itemId);
  if (index === -1) throw new Error(`Unknown item id: ${itemId} in category ${fromCategoryId}`);
  const [item] = from.items.splice(index, 1);
  to.items.splice(
    toIndex === undefined ? to.items.length : clampInsertIndex(toIndex, to.items.length),
    0,
    item
  );
  return finalize(next);
}

/**
 * Move several items to another category at once (bulk reassignment).
 *
 * `itemIds` are item ids (unique within a document); repeated ids are
 * ignored. Moved items keep their document order and land at the end of the
 * target category. Unknown item or category ids throw; an empty selection
 * returns the document unchanged.
 */
export function moveItemsToCategory(
  doc: MenuDocument,
  itemIds: ReadonlyArray<string>,
  toCategoryId: string
): MenuDocument {
  if (itemIds.length === 0) return doc;
  const next = clone(doc);
  const target = findCategory(next, toCategoryId);
  const wanted = new Set(itemIds);

  const collected: MenuItem[] = [];
  for (const category of next.categories) {
    const staying: MenuItem[] = [];
    for (const item of category.items) {
      if (wanted.has(item.id)) collected.push(item);
      else staying.push(item);
    }
    category.items = staying;
  }

  const found = new Set(collected.map((item) => item.id));
  for (const id of wanted) {
    if (!found.has(id)) throw new Error(`Unknown item id: ${id}`);
  }

  target.items.push(...collected);
  return finalize(next);
}

/**
 * Attach, replace, or (with `null`) remove an item's photo. Removing drops the
 * reference only — the stored file is kept, because a published revision may
 * still be serving it to diners (see `menuItemImageSchema`).
 */
export function setItemImage(
  doc: MenuDocument,
  categoryId: string,
  itemId: string,
  image: MenuItemImage | null
): MenuDocument {
  const next = clone(doc);
  const item = findItem(findCategory(next, categoryId), itemId);
  if (image) item.image = clone(image);
  else delete item.image;
  return finalize(next);
}

/** Mark an item available/unavailable (null = unknown) without deleting it. */
export function setItemAvailability(
  doc: MenuDocument,
  categoryId: string,
  itemId: string,
  available: boolean | null
): MenuDocument {
  return updateItem(doc, categoryId, itemId, { available });
}

/** Where a menu title usually splits into "place — which menu". */
const TITLE_SEPARATORS = [" — ", " – ", " · ", " | ", " - ", ":"];

/**
 * Suggest a restaurant name from local menu titles for the first-run
 * "Name your restaurant" field. Each title contributes the part before a
 * separator ("—", "–", "·", "|", spaced "-", ":"), minus a trailing "menu"
 * word; the most common leftover wins, keeping its first-seen casing.
 * Suggestion only — the field stays editable, and nothing is invented when
 * the titles say nothing (returns null).
 */
export function suggestRestaurantName(titles: string[]): string | null {
  const seen = new Map<string, { count: number; display: string }>();
  for (const title of titles) {
    const candidate = restaurantNameCandidate(title);
    if (!candidate) continue;
    const key = candidate.toLowerCase();
    const entry = seen.get(key);
    if (entry) entry.count += 1;
    else seen.set(key, { count: 1, display: candidate });
  }
  let best: { count: number; display: string } | null = null;
  for (const entry of seen.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  if (!best) return null;
  // The create API caps names at 120 characters.
  return best.display.slice(0, 120).trim() || null;
}

/**
 * Suggest a café name from a draft: the title the photo carried wins over the
 * normalised menu title ("Main Menu"), which is only the fallback. Returns
 * null when neither names a place.
 */
export function suggestRestaurantNameForDraft(
  doc: Pick<MenuDocument, "title" | "source">
): string | null {
  const photoTitle = doc.source?.originalTitle?.trim();
  if (photoTitle) {
    const fromPhoto = suggestRestaurantName([photoTitle]);
    if (fromPhoto) return fromPhoto;
  }
  return suggestRestaurantName([doc.title]);
}

/** Leftovers that name a role, not a place: never suggest these as a café. */
const GENERIC_NAME_WORDS = new Set(["main", "the", "our", "this", "food", "drinks"]);

/**
 * Names that say *which* menu this is (a meal or a service), not which place
 * it belongs to. Exact, case-insensitive matches only: guessing that
 * "Lunchbox Café" is a service would be worse than asking.
 */
const SERVICE_MENU_NAMES = new Set([
  "breakfast",
  "brunch",
  "lunch",
  "dinner",
  "supper",
  "drink",
  "drinks",
  "beverage",
  "beverages",
  "cocktail",
  "cocktails",
  "wine",
  "wines",
  "beer",
  "beers",
  "dessert",
  "desserts",
  "sweet",
  "sweets",
  "starter",
  "starters",
  "appetizer",
  "appetizers",
  "entree",
  "entrees",
  "main",
  "mains",
  "side",
  "sides",
  "kid",
  "kids",
  "special",
  "specials",
  "happy hour",
  "coffee",
  "tea",
  "takeaway",
  "takeout",
  "delivery",
  "all day",
]);

/** The trailing "place — service" part of a title (the whole title with none). */
function titleTail(title: string): string {
  const parts = title.split(/\s*[—–·|:]\s*|\s+-\s+/);
  return (parts[parts.length - 1] ?? title).trim();
}

/**
 * The meal/service a menu title names ("Lunch Menu" → "Lunch",
 * "My Café — Dinner" → "Dinner"), or null when the title does not clearly
 * say — a café name, a placeholder, or nothing at all.
 */
export function serviceMenuName(title: string | null | undefined): string | null {
  const raw = title?.trim();
  if (!raw) return null;
  const tail = titleTail(raw)
    .replace(/(\s+|^)(menus?|card|list|sheet)$/i, "")
    .trim();
  if (!tail) return null;
  return SERVICE_MENU_NAMES.has(tail.toLowerCase()) ? tail : null;
}

/** The restaurant-name part of one title, or null when it has none. */
function restaurantNameCandidate(title: string): string | null {
  let candidate = title.trim();
  if (!candidate) return null;
  for (const separator of TITLE_SEPARATORS) {
    const index = candidate.indexOf(separator);
    if (index >= 0) {
      candidate = candidate.slice(0, index);
      break;
    }
  }
  candidate = candidate.replace(/(\s+|^)menu$/i, "").trim();
  if (!candidate)
    candidate = title
      .trim()
      .replace(/(\s+|^)menu$/i, "")
      .trim();
  if (GENERIC_NAME_WORDS.has(candidate.toLowerCase())) return null;
  // "Lunch Menu" names a menu, not a place: never offer it as a café name.
  // Checked after the split, so "My Café — Lunch" still yields "My Café".
  if (serviceMenuName(candidate)) return null;
  return candidate || null;
}

/** First menu name: the main menu is never a choice. Its slug follows
 * from the title (`main-menu`), and a restaurant with only this menu
 * serves it at its own café address. The owner can still
 * rename it in the editor. */
export const DEFAULT_FIRST_MENU_TITLE = "Main Menu";

/** Service-name chips offered when a second menu is created. */
export const SECOND_MENU_SUGGESTIONS = [
  "Lunch",
  "Dinner",
  "Happy Hour",
  "Drinks",
  "Breakfast",
  "Brunch",
] as const;

/** Titles the product treats as "the photo missed it" placeholders. */
export function isPlaceholderMenuTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase();
  return (
    normalized === "" ||
    normalized === "untitled" ||
    normalized === "untitled menu" ||
    normalized === "menu"
  );
}

/**
 * The title a first menu is saved with, so onboarding never asks for one: a
 * title that clearly names a service ("Lunch Menu", "Café — Dinner") keeps
 * that name — and its address follows (`/m/lunch`) — while a café name, a
 * placeholder, or nothing at all becomes the main menu (`/m/main-menu`).
 * The owner can rename it later; nothing here is invented.
 */
export function resolveFirstMenuTitle(title: string | null | undefined): string {
  return serviceMenuName(title) ?? DEFAULT_FIRST_MENU_TITLE;
}

/**
 * Default title for a blank new menu: "Main Menu" while it is free, then
 * "Menu 2", "Menu 3", … — honest numbering, never an invented service.
 * Comparison is case-insensitive over trimmed titles.
 */
export function defaultNewMenuTitle(existingTitles: string[]): string {
  const used = new Set(existingTitles.map((title) => title.trim().toLowerCase()));
  if (!used.has(DEFAULT_FIRST_MENU_TITLE.toLowerCase())) return DEFAULT_FIRST_MENU_TITLE;
  let n = 2;
  while (used.has(`menu ${n}`)) n += 1;
  return `Menu ${n}`;
}

/**
 * Second-menu contextual ask: service names not already in use, capped at
 * four. Pure so tests pin the filtering; the UI adds the why.
 */
export function suggestSecondMenuNames(existingTitles: string[], limit = 4): string[] {
  const used = new Set(existingTitles.map((title) => title.trim().toLowerCase()));
  return SECOND_MENU_SUGGESTIONS.filter((name) => !used.has(name.toLowerCase())).slice(0, limit);
}
