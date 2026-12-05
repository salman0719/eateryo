/**
 * Demo menu fixture. This is NOT AI output — it is hand-written sample data
 * for developing the editor and for demo mode when no API key is configured.
 * Identify it via `source.provider === DEMO_PROVIDER` and label it as demo
 * in the UI. Never present it as an extraction result.
 */

import type { MenuDocument } from "./schema";
import { addCategory, addItem, createMenuDocument, resolveFirstMenuTitle } from "./menu-utils";

export const DEMO_PROVIDER = "demo";

/** The café the sample photo shows — also its café-name suggestion. */
const DEMO_CAFE_NAME = "Sunny Side Café";

/**
 * Build a fresh sample document on every call (no shared mutable state).
 *
 * Shaped like a real extraction: the photo's header is the café, so
 * onboarding names the menu itself ("Main Menu", `/m/main-menu`) and keeps
 * the café name as provenance. "Preview with demo data" therefore walks the
 * same publish path a real photo does, down to the suggested café.
 */
export function createSampleMenuDocument(): MenuDocument {
  let doc = createMenuDocument({
    title: resolveFirstMenuTitle(DEMO_CAFE_NAME),
    currency: "AUD",
  });

  doc = addCategory(doc, { name: "Espresso & Coffee" });
  doc = addCategory(doc, { name: "Breakfast" });
  doc = addCategory(doc, { name: "Lunch & Sandwiches", description: "Served from 11:30." });
  doc = addCategory(doc, { name: "Salads & Bowls" });
  doc = addCategory(doc, { name: "Tea, Chocolate & More" });
  doc = addCategory(doc, { name: "Cakes & Bakes", description: "Baked in-house every morning." });
  const [coffeeId, breakfastId, lunchId, saladsId, teaId, cakesId] = doc.categories.map(
    (c) => c.id
  );

  doc = addItem(doc, coffeeId, {
    name: "Espresso",
    description: "Double shot, syrupy and bright.",
    price: 3.0,
    variants: [
      { name: "Single", price: 2.5 },
      { name: "Double", price: 3.0 },
    ],
  });
  doc = addItem(doc, coffeeId, {
    name: "Oat Milk Latte",
    description: "Espresso with steamed oat milk.",
    price: 4.5,
    // Shown with a "(ve)" symbol on the sample menu.
    dietaryLabels: ["vegan"],
    options: [
      {
        name: "Size",
        min: 0,
        max: null,
        choices: [{ name: "Regular", priceDelta: 0 }],
      },
      {
        name: "Milk",
        min: 0,
        max: 1,
        choices: [
          { name: "Whole", priceDelta: 0 },
          { name: "Skimmed", priceDelta: 0 },
          { name: "Oat", priceDelta: 0 },
          { name: "Almond", priceDelta: 0 },
        ],
      },
    ],
  });
  doc = addItem(doc, breakfastId, {
    name: "Avocado Toast",
    description: "Sourdough, smashed avocado, chilli flakes.",
    price: 8.5,
    available: false,
    reviewNotes: ["Shown with a sold-out sticker on the sample menu — verify."],
    options: [
      {
        name: "Bread",
        min: 1,
        max: 1,
        choices: [
          { name: "Sourdough", priceDelta: 0 },
          { name: "Seeded rye", priceDelta: 0 },
          { name: "Gluten-free", priceDelta: 0.5 },
        ],
      },
      {
        name: "Add on",
        min: 0,
        max: 2,
        choices: [
          { name: "Poached egg", priceDelta: 2.0 },
          { name: "Feta", priceDelta: 1.8 },
          { name: "Smoked salmon", priceDelta: 3.2 },
        ],
      },
    ],
  });
  doc = addItem(doc, breakfastId, {
    name: "Seasonal Special",
    description: null,
    // The sample menu prints this as "market price" — pinned here so the
    // demo never shows an unpriced line.
    price: 12.5,
    reviewNotes: ["Seasonal special — confirm it is still on before publishing."],
  });
  doc = addItem(doc, lunchId, {
    name: "Chicken pesto focaccia",
    description: "Grilled chicken, basil pesto, sun-dried tomatoes, rocket.",
    price: 8.9,
  });
  doc = addItem(doc, lunchId, {
    name: "Grilled halloumi & roast peppers",
    description: "Harissa yoghurt, pickled red onion, sourdough.",
    price: 8.2,
    dietaryLabels: ["V"],
  });
  doc = addItem(doc, lunchId, {
    name: "Tuna melt toastie",
    description: "Mature cheddar, spring onion, house pickles.",
    price: 7.8,
    options: [
      {
        name: "Make it yours",
        min: 0,
        max: 2,
        choices: [
          { name: "Extra cheese", priceDelta: 1.0 },
          { name: "Jalapeños", priceDelta: 0.5 },
          { name: "On sourdough", priceDelta: 0 },
        ],
      },
    ],
  });
  doc = addItem(doc, lunchId, {
    name: "Soup of the day",
    description: "Ask the counter for today's — sourdough on the side.",
    price: 5.4,
    dietaryLabels: ["V"],
  });
  doc = addItem(doc, saladsId, {
    name: "Buddha bowl",
    description: "Roast sweet potato, kale, pickles, seeds — pick a base and dressing.",
    price: 9.6,
    dietaryLabels: ["VG", "GF"],
    options: [
      {
        name: "Base",
        min: 1,
        max: 1,
        choices: [
          { name: "Quinoa", priceDelta: 0 },
          { name: "Brown rice", priceDelta: 0 },
          { name: "Leaves", priceDelta: 0 },
        ],
      },
      {
        name: "Dressing",
        min: 1,
        max: 1,
        choices: [
          { name: "Tahini", priceDelta: 0 },
          { name: "Miso", priceDelta: 0 },
          { name: "Green goddess", priceDelta: 0 },
        ],
      },
    ],
  });
  doc = addItem(doc, saladsId, {
    name: "Caesar salad",
    description: "Cos, parmesan, anchovy dressing, sourdough crumbs.",
    price: 8.9,
    variants: [
      { name: "Classic", price: 8.9 },
      { name: "With grilled chicken", price: 11.9 },
    ],
  });
  doc = addItem(doc, saladsId, {
    name: "Burrata & heritage tomatoes",
    description: "Basil oil, aged balsamic, grilled focaccia.",
    price: 10.2,
    dietaryLabels: ["V"],
  });
  doc = addItem(doc, teaId, {
    name: "Loose-leaf tea",
    description: "Breakfast, earl grey, peppermint, green or lemon & ginger.",
    price: 3.0,
    dietaryLabels: ["VG", "GF"],
  });
  doc = addItem(doc, teaId, {
    name: "Hot chocolate",
    description: "70% dark, steamed milk, toasted marshmallow.",
    price: 4.2,
    dietaryLabels: ["V", "GF"],
    options: [
      {
        name: "Toppings",
        min: 0,
        max: 2,
        choices: [
          { name: "Marshmallow", priceDelta: 0.5 },
          { name: "Cream", priceDelta: 0.5 },
          { name: "Orange zest", priceDelta: 0 },
        ],
      },
    ],
  });
  doc = addItem(doc, teaId, {
    name: "Chai latte",
    description: "Spiced black tea, honey, steamed milk.",
    price: 4.2,
    dietaryLabels: ["V", "GF"],
  });
  doc = addItem(doc, teaId, {
    name: "Fresh orange juice",
    description: "Squeezed to order, nothing added.",
    price: 3.8,
    dietaryLabels: ["VG", "GF"],
  });
  doc = addItem(doc, teaId, {
    name: "Berry smoothie",
    description: "Strawberry, banana, oat milk.",
    price: 4.6,
    dietaryLabels: ["VG"],
  });
  doc = addItem(doc, cakesId, {
    name: "Butter croissant",
    description: "Laminated over three days, baked at 7am.",
    price: 2.8,
    dietaryLabels: ["V"],
    options: [
      {
        name: "Warm it & fill it",
        min: 0,
        max: 1,
        choices: [
          { name: "Butter & jam", priceDelta: 1.0 },
          { name: "Ham & cheese", priceDelta: 2.5 },
        ],
      },
    ],
  });
  doc = addItem(doc, cakesId, {
    name: "Cardamom bun",
    description: "Swedish-style, pearl sugar.",
    price: 3.4,
    dietaryLabels: ["V"],
  });
  doc = addItem(doc, cakesId, {
    name: "Banana bread",
    description: "Toasted, salted butter.",
    price: 3.6,
    dietaryLabels: ["V"],
  });
  doc = addItem(doc, cakesId, {
    name: "Flourless chocolate cake",
    description: "70% dark, crème fraîche.",
    price: 4.8,
    dietaryLabels: ["V", "GF"],
  });
  doc = addItem(doc, cakesId, {
    name: "Carrot cake",
    description: "Cream cheese frosting, candied walnuts.",
    price: 4.5,
    available: false,
    dietaryLabels: ["V"],
  });

  // Dishes inherit the menu currency: per-dish overrides stay null so the
  // inspector shows "Same as menu" (AUD here) instead of a repeated code.
  const inherited: typeof doc = {
    ...doc,
    categories: doc.categories.map((category) => ({
      ...category,
      items: category.items.map((item) => ({ ...item, currency: null })),
    })),
  };

  return {
    ...inherited,
    source: { provider: DEMO_PROVIDER, originalTitle: DEMO_CAFE_NAME },
  };
}
