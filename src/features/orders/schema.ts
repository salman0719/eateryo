/**
 * Canonical order schema — the single source of truth for orders placed at a
 * table and for the staff board that reads them.
 *
 * Honesty rules match the menu schema: a line's price is whatever the menu
 * said, or `null` when the menu had no price. Totals are derived, never
 * stored, and become `null` as soon as any line is unpriced — a partial total
 * would be an invented number.
 *
 * Orders are snapshots: names, variant names, and prices are copied at the
 * moment of ordering, so later menu edits never rewrite history.
 */

import { z } from "zod";

import { normalizeSelections, selectionsKey } from "@/features/menu/option-groups";

export const ORDER_STATUSES = ["new", "preparing", "served", "cancelled"] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const orderStatusSchema = z.enum(ORDER_STATUSES);

/**
 * How the diner gets the food: at the table they scanned, or from the
 * counter after ordering ahead. One enum for the row, the wire, and the UI.
 */
export const ORDER_KINDS = ["dine_in", "pickup"] as const;

export type OrderKind = (typeof ORDER_KINDS)[number];

export const orderKindSchema = z.enum(ORDER_KINDS);

/**
 * The collection point a pickup order records in `table_label`. The column
 * stays not-null for table orders, so pickup rows name where the food is
 * collected instead of inventing a table number.
 */
export const PICKUP_COLLECTION_LABEL = "Pickup";

/**
 * One picked add-on, as snapshotted at order time. The names are what the
 * kitchen reads; `priceDelta` is the server-resolved extra (null when the
 * menu showed none), so history survives renames and reprices.
 */
export const orderLineOptionSchema = z.object({
  groupName: z.string().min(1),
  choiceName: z.string().min(1),
  priceDelta: z.number().nullable().default(null),
});

export const orderLineSchema = z.object({
  menuItemId: z.string().min(1),
  name: z.string().min(1),
  /** Chosen size/tier, when the item has variants. */
  variantName: z.string().min(1).nullable().default(null),
  /** Picked add-ons; empty when the dish has no groups or none were taken. */
  options: z.array(orderLineOptionSchema).default([]),
  /** Price per unit as printed, or null when the menu had none. */
  unitPrice: z.number().nullable().default(null),
  quantity: z.number().int().positive(),
  /**
   * Which menu this line was ordered from (multi-menu table orders).
   * Null on rows written before per-line provenance existed; the order
   * row's `menuTitle` is still the board's display title.
   */
  menuId: z.string().min(1).nullable().default(null),
  /** Menu title snapshot, so history reads without loading the menu. */
  menuTitle: z.string().min(1).nullable().default(null),
});

export const PAYMENT_BADGES = ["unpaid", "pending", "paid", "failed", "refunded"] as const;

export type OrderPaymentStatus = (typeof PAYMENT_BADGES)[number];

export const orderSchema = z.object({
  id: z.string().min(1),
  /**
   * The menu it was ordered from. Null for multi-menu table orders (each
   * line carries its own menu) and once a single menu is deleted.
   */
  menuId: z.string().min(1).nullable(),
  /** Menu title snapshot, so the board reads without loading the menu. */
  menuTitle: z.string().min(1),
  /** Free-form table label: "3", "Patio 2", "Bar". */
  tableLabel: z.string().min(1),
  /** Collections point. Absent payloads (older clients) read as dine-in. */
  kind: orderKindSchema.default("dine_in"),
  currency: z.string().min(1).nullable(),
  note: z.string().nullable(),
  /** The diner's name; absent on orders written before the details step. */
  dinerName: z.string().min(1).nullable().optional(),
  /** The number the café reaches a pickup diner on; null on dine-in rows. */
  pickupPhone: z.string().min(1).nullable().optional(),
  /**
   * Ready-email only; null = no email is ever sent for that order. The
   * shareable tracking read clears the address but keeps this flag, so the
   * diner progress copy can branch on it without leaking the email.
   */
  pickupEmail: z.string().min(1).nullable().optional(),
  /**
   * Whether the diner left a ready-email. Always set on fresh rows;
   * absent on payloads and rows written before it existed.
   */
  pickupEmailSet: z.boolean().optional(),
  lines: z.array(orderLineSchema).min(1),
  status: orderStatusSchema,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  /**
   * Card-payment state (Commit 3). Optional so payloads written before
   * payments existed still parse; absent reads as `unpaid`. Independent of
   * the kitchen `status` — a ticket stays workable in every payment state.
   */
  paymentStatus: z.enum(PAYMENT_BADGES).nullable().optional(),
  paymentProvider: z.string().min(1).nullable().optional(),
});

export type OrderLine = z.infer<typeof orderLineSchema>;
export type Order = z.infer<typeof orderSchema>;
export type OrderLineOption = z.infer<typeof orderLineOptionSchema>;

export type OrderLineInput = Omit<OrderLine, "quantity" | "menuId" | "menuTitle" | "options"> & {
  quantity?: number;
  menuId?: string | null;
  menuTitle?: string | null;
  options?: ReadonlyArray<{ groupName: string; choiceName: string }>;
};

/** Sum of priced lines, or null when any line has no price. */
export function orderTotal(lines: readonly OrderLine[]): number | null {
  if (lines.length === 0) return null;
  let cents = 0;
  for (const line of lines) {
    if (line.unitPrice === null) return null;
    cents += Math.round(line.unitPrice * 100) * line.quantity;
  }
  return cents / 100;
}

/**
 * Merge a new line into an existing cart: same item, variant, menu, and
 * option picks increments the quantity instead of adding a duplicate row.
 * A different add-on combination is a different line — merging it would
 * charge one price for two different dishes.
 */
export function addLine(lines: readonly OrderLine[], input: OrderLineInput): OrderLine[] {
  const quantity = input.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new Error("Quantity must be a positive whole number.");
  }
  const options = normalizeSelections(input.options ?? []);
  const key = selectionsKey(options);
  const next = lines.map((line) => ({ ...line, options: [...line.options] }));
  const match = next.find(
    (line) =>
      line.menuItemId === input.menuItemId &&
      line.variantName === (input.variantName ?? null) &&
      (line.menuId ?? null) === (input.menuId ?? null) &&
      selectionsKey(line.options) === key
  );
  if (match) {
    match.quantity += quantity;
    return next;
  }
  next.push({
    menuItemId: input.menuItemId,
    name: input.name,
    variantName: input.variantName ?? null,
    options: options.map((selection) => ({ ...selection, priceDelta: null })),
    unitPrice: input.unitPrice ?? null,
    quantity,
    menuId: input.menuId ?? null,
    menuTitle: input.menuTitle ?? null,
  });
  return next;
}

/** Change a line's quantity; quantity <= 0 removes the line. */
export function setLineQuantity(
  lines: readonly OrderLine[],
  index: number,
  quantity: number
): OrderLine[] {
  if (!Number.isInteger(quantity)) throw new Error("Quantity must be a whole number.");
  const next = lines.map((line) => ({ ...line }));
  if (index < 0 || index >= next.length) return next;
  if (quantity <= 0) {
    next.splice(index, 1);
    return next;
  }
  next[index].quantity = quantity;
  return next;
}

/**
 * What a diner counts after ordering: dishes, not cart rows. Two of the same
 * dish is one line in the cart and two items on the ticket, so the summary
 * never says "lines" at somebody holding a plate.
 */
export function orderItemCount(lines: readonly OrderLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

/** `1 item` / `3 items` — the summary's count for a diner. */
export function orderItemCountLabel(lines: readonly OrderLine[]): string {
  const count = orderItemCount(lines);
  return `${count} ${count === 1 ? "item" : "items"}`;
}

/** Short human-facing code derived from the id (e.g. "Order #4F2A9C"). */
export function orderCode(id: string): string {
  const compact = id
    .replace(/[^a-z0-9]/gi, "")
    .slice(-6)
    .toUpperCase();
  return compact || "ORDER";
}

const NEXT_STATUS: Record<OrderStatus, OrderStatus> = {
  new: "preparing",
  preparing: "served",
  served: "served",
  cancelled: "cancelled",
};

export function nextOrderStatus(status: OrderStatus): OrderStatus {
  return NEXT_STATUS[status];
}

/**
 * The documented status rule: orders move forward only —
 * new → preparing → served — with cancelling possible while the kitchen is
 * still working. A served order is final; nothing moves backwards or
 * resurrects a cancelled one.
 */
const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  new: ["preparing", "cancelled"],
  preparing: ["served", "cancelled"],
  served: [],
  cancelled: [],
};

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return from === to || ALLOWED_TRANSITIONS[from].includes(to);
}

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);
}

/**
 * The board-facing status word. A finished pickup ticket is *Ready* for
 * collection instead of *Served* — everything else reads exactly as the
 * kitchen knows it, on both flows.
 */
export function pickupStatusLabel(order: { kind?: string | null; status: OrderStatus }): string {
  if ((order.kind ?? "dine_in") === "pickup" && order.status === "served") {
    return "Ready";
  }
  return orderStatusLabel(order.status);
}

/** Statuses a staff member can move an order to, in board order. */
export function orderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case "new":
      return "New";
    case "preparing":
      return "Preparing";
    case "served":
      return "Served";
    case "cancelled":
      return "Cancelled";
  }
}
