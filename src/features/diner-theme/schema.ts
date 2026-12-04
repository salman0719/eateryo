import { z } from "zod";

/**
 * Diner page look (theme V1 extended): a preset id plus category
 * navigation and dish layout, stored on the restaurant, or null for the
 * shipped look (Eucalyptus + underline tabs + photo grid). Presets and enum
 * ids only — no free colour strings, so a saved value can never inject
 * arbitrary CSS. Older rows holding just `{ preset }` still parse: the
 * new keys are optional and default at read time.
 */
export const DINER_THEME_PRESETS = [
  "eucalyptus",
  "tinted",
  "terracotta",
  "ink",
  "harbour",
  "lilac",
  "notturno",
  "abyss",
  "grape",
] as const;

export type DinerThemePreset = (typeof DINER_THEME_PRESETS)[number];

/**
 * Category navigation options diners can be given. The lab's carousel
 * cards are deliberately omitted: they cost ~100px of sticky chrome for
 * what the pill rail already does.
 */
export const DINER_CATEGORY_NAVS = ["pills", "underline", "sheet"] as const;

export type DinerCategoryNav = (typeof DINER_CATEGORY_NAVS)[number];

/**
 * Dish appearance options. The lab's feature + list and printed list are
 * deliberately omitted: the first is order-driven rather than
 * importance-driven, the second drops photos entirely.
 */
export const DINER_DISH_LAYOUTS = ["carousel", "rows", "grid"] as const;

export type DinerDishLayout = (typeof DINER_DISH_LAYOUTS)[number];

export const dinerThemeSchema = z
  .object({
    preset: z.enum(DINER_THEME_PRESETS),
    categoryNav: z.enum(DINER_CATEGORY_NAVS).optional(),
    dishLayout: z.enum(DINER_DISH_LAYOUTS).optional(),
  })
  .nullable();

export type DinerTheme = z.infer<typeof dinerThemeSchema>;

export function normalizeDinerTheme(value: unknown): DinerTheme {
  const parsed = dinerThemeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Null (today's look) renders as Eucalyptus everywhere. */
export function dinerThemePresetOf(theme: DinerTheme): DinerThemePreset {
  return theme?.preset ?? "eucalyptus";
}

/** Null or a pre-extension row renders as the shipped underline tabs. */
export function dinerCategoryNavOf(theme: DinerTheme): DinerCategoryNav {
  return theme?.categoryNav ?? "underline";
}

/** Null or a pre-extension row renders as the shipped photo grid. */
export function dinerDishLayoutOf(theme: DinerTheme): DinerDishLayout {
  return theme?.dishLayout ?? "grid";
}
