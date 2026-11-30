/**
 * Convert a validated AI extraction into a canonical `MenuDocument`.
 * Assigns fresh stable IDs and dense sort orders; preserves every honest
 * null, dietary label, and review note. Type-only import of the AI shape —
 * erased at compile time, so no server code enters client bundles.
 */

import type { ExtractedMenu } from "@/lib/ai/extraction-schema";

import { generateId, nowIso, resolveFirstMenuTitle } from "./menu-utils";
import { menuOptionSchema, SCHEMA_VERSION, type MenuDocument } from "./schema";

export interface ExtractionSource {
  provider?: string;
  model?: string;
  originalFileName?: string;
}

export function extractedMenuToDocument(
  extracted: ExtractedMenu,
  source?: ExtractionSource
): MenuDocument {
  // The photo's own title is kept as provenance: onboarding names the menu
  // ("Main Menu", or the service when the title is confident about it) and
  // the café-name suggestion needs the place the photo showed.
  const originalTitle = extracted.title?.trim() || null;
  return {
    schemaVersion: SCHEMA_VERSION,
    id: generateId(),
    // Q2: a photo that missed the name still arrives titled — the owner
    // renames inline on the result screen, never through a naming gate.
    title: resolveFirstMenuTitle(originalTitle),
    currency: extracted.currency ?? null,
    categories: extracted.categories.map((category, categoryIndex) => ({
      id: generateId(),
      name: category.name,
      sortOrder: categoryIndex,
      // Extraction names sections; descriptions and covers are owner-authored later.
      description: "",
      cover: null,
      items: category.items.map((item, itemIndex) => ({
        id: generateId(),
        name: item.name,
        description: item.description ?? null,
        price: item.price ?? null,
        currency: item.currency ?? extracted.currency ?? null,
        sortOrder: itemIndex,
        available: item.available ?? null,
        dietaryLabels: [...item.dietaryLabels],
        variants: item.variants.map((v) => ({ name: v.name, price: v.price ?? null })),
        options: item.options.map((o) =>
          menuOptionSchema.parse({
            name: o.name,
            min: o.min ?? 0,
            max: o.max ?? null,
            choices: o.choices.map((c) => ({ name: c.name, priceDelta: c.priceDelta ?? null })),
          })
        ),
        reviewNotes: [...item.reviewNotes],
        unpricedAccepted: false,
      })),
    })),
    // Extraction produces dishes, never library definitions: the owner
    // promotes a dish's group to a template from the editor.
    modifierTemplates: [],
    // Descriptions, covers, and label meanings are owner-authored later.
    labelMeanings: {},
    source: {
      ...(source?.originalFileName ? { originalFileName: source.originalFileName } : {}),
      ...(originalTitle ? { originalTitle } : {}),
      extractedAt: nowIso(),
      ...(source?.provider ? { provider: source.provider } : {}),
      ...(source?.model ? { model: source.model } : {}),
    },
    updatedAt: nowIso(),
  };
}

/**
 * Merge a later extraction — extra pages of the same menu, photographed
 * afterwards — into an existing document. The new categories are appended
 * with fresh ids and continuing sort orders; nothing already in the
 * document is touched, renamed, or reordered, so a second photo can never
 * silently rewrite the first one. Repeats across the two extractions are
 * left for the editor's duplicate review (flags only, never auto-delete).
 * Currency is adopted only when the document has none yet.
 */
export function appendExtractionToDocument(
  doc: MenuDocument,
  extracted: ExtractedMenu,
  source?: ExtractionSource
): { doc: MenuDocument; addedItems: number; addedCategories: number } {
  const fragment = extractedMenuToDocument(extracted, source);
  const base = doc.categories.length;
  const categories = fragment.categories.map((category, index) => ({
    ...category,
    sortOrder: base + index,
  }));
  return {
    doc: {
      ...doc,
      currency: doc.currency ?? fragment.currency,
      categories: [...doc.categories, ...categories],
      updatedAt: nowIso(),
    },
    addedItems: categories.reduce((sum, category) => sum + category.items.length, 0),
    addedCategories: categories.length,
  };
}
