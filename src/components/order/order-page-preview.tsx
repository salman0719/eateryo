"use client";

/**
 * The diner's order page, rendered from a draft menu so an owner can try it
 * before anything is live.
 *
 * It is the real thing wherever it can be: `OrderShell` (bare, like the
 * table landing), the same `DinerCoverHeader`, the same `DinerSearchField`,
 * the same `CategoryRail` + scroll-spy, the same `OrderMenuSection` rows,
 * working size selection, and the same "Send order to the kitchen" button.
 * The differences are deliberate and preview-only: the table is the constant
 * "1" (a draft has no table yet), and the button never calls the API. There
 * is no import of the order client here, so a preview cannot place an order
 * even by accident; a diner's real order needs a published menu and a
 * scanned table card.
 *
 * The page is mobile-shaped because that is how diners use it — and it stays
 * that way at every viewport width, since the frame is a phone: one column,
 * content edge to edge, and the order in the shared `OrderSheet` that rises
 * from the bottom of the phone screen when "View order" is pressed. A real
 * diner on a wide screen gets the sticky order column instead; a preview
 * inside a 340px frame never should.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import type { BrandAssetImage } from "@/features/brand-assets/schema";
import type { MenuDocument, MenuItem } from "@/features/menu/schema";
import { searchMenu } from "@/features/menu/search";
import {
  priceWithOptions,
  selectionsKey,
  validateOptionSelections,
  withResolvedDeltas,
  type OptionSelection,
} from "@/features/menu/option-groups";
import { addLine, orderTotal, setLineQuantity, type OrderLine } from "@/features/orders/schema";
import { formatTableLabel } from "@/features/orders/table-links";

import {
  CategoryRail,
  CategorySections,
  DinerCoverHeader,
  DinerSearchField,
  OrderMenuSection,
  OrderShell,
  StickyCartBar,
  formatOrderTotal,
  scrollToCategory,
  useScrollSpyCategory,
} from "./order-menu";
import { OrderSheet } from "./order-sheet";

/** A draft has no table; the preview shows the one a real card would fill in. */
const PREVIEW_TABLE_LABEL = "1";
/** A toast that clears itself so it never becomes permanent clutter. */
const NOTICE_MS = 8000;

export function OrderPagePreview({
  doc,
  restaurantName,
  restaurantLogo = null,
  restaurantCover = null,
  draftAheadOfLive = false,
}: {
  doc: MenuDocument;
  /** The café's name when the caller knows it; nothing is invented if not. */
  restaurantName?: string | null;
  /** Brand assets when the caller knows them; the header falls back without. */
  restaurantLogo?: BrandAssetImage | null;
  restaurantCover?: BrandAssetImage | null;
  /** The draft differs from the published snapshot diners are served today. */
  draftAheadOfLive?: boolean;
}) {
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [variantChoice, setVariantChoice] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewOrderButton = useRef<HTMLButtonElement | null>(null);

  const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const total = orderTotal(lines);

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    []
  );

  const frame = "rounded-2xl border border-line-200 bg-surface-base";
  const search = searchMenu(doc, query);
  const searching = query.trim().length > 0;
  const caféName = restaurantName?.trim() || "Your café";
  const tableName = `${caféName} · ${formatTableLabel(PREVIEW_TABLE_LABEL)}`;
  const resultText = searching
    ? search.matchCount === 0
      ? `No dishes match “${query.trim()}”.`
      : `${search.matchCount} ${search.matchCount === 1 ? "dish" : "dishes"} match “${query.trim()}”.`
    : null;

  /** The sticky rail mirrors the visible sections, like the table landing. */
  const railCategories = useMemo(
    () =>
      search.categories.map((match) => ({
        id: `category-${match.category.id}`,
        label: match.category.name,
        count: match.items.length,
      })),
    [search.categories]
  );
  const activeCategory = useScrollSpyCategory(railCategories.map((entry) => entry.id));

  function chosenVariantName(item: MenuItem): string | null {
    if (item.variants.length === 0) return null;
    const chosen = variantChoice[item.id];
    if (chosen && item.variants.some((variant) => variant.name === chosen)) return chosen;
    return item.variants[0]?.name ?? null;
  }

  /** Quantity changes go through here so emptying the order closes the sheet. */
  function setQuantity(index: number, quantity: number) {
    const next = setLineQuantity(lines, index, quantity);
    setLines(next);
    if (next.length === 0) setSheetOpen(false);
  }

  function addItem(item: MenuItem, selections: OptionSelection[]) {
    const problem = validateOptionSelections(item, selections);
    if (problem) {
      setNotice(problem);
      return;
    }
    const variantName = chosenVariantName(item);
    const variant = variantName ? item.variants.find((v) => v.name === variantName) : null;
    const base = variant ? variant.price : item.price;
    const key = selectionsKey(selections);
    setLines((current) =>
      addLine(current, {
        menuItemId: item.id,
        name: item.name,
        variantName,
        options: selections,
        unitPrice: priceWithOptions(base, item, selections),
      }).map((line) =>
        line.menuItemId === item.id &&
        (line.variantName ?? null) === variantName &&
        selectionsKey(line.options) === key
          ? { ...line, options: withResolvedDeltas(item, line.options) }
          : line
      )
    );
    setNotice(null);
  }

  /** The button is real, the order is not: say so instead of pretending. */
  function sendToKitchen() {
    if (lines.length === 0) return;
    setNotice(
      "Preview only — this order was not sent to the kitchen. Publish the menu and scan a table card to place a real one."
    );
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }

  return (
    <OrderShell bare>
      <DinerCoverHeader
        restaurantName={caféName}
        tableLabel={PREVIEW_TABLE_LABEL}
        logo={restaurantLogo}
        cover={restaurantCover}
        bleed
      />

      <div className="rounded-2xl border border-warning-300 bg-warning-50 px-4 py-3">
        <p className="text-[11px] font-semibold tracking-wide text-warning-900 uppercase">
          Preview · nothing is sent
        </p>
        <p className="mt-1 text-sm leading-6 text-warning-900">
          This is the page a table card opens. Try it — nothing reaches the kitchen.
        </p>
        {draftAheadOfLive && (
          <p className="mt-1 text-xs leading-5 font-semibold text-warning-900">
            You are previewing your draft — diners still see the last published version until you
            press “Publish changes”.
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <nav aria-label="Search the menu">
          <DinerSearchField
            id="preview-dish-search"
            value={query}
            onChange={setQuery}
            resultText={resultText}
          />
        </nav>

        <CategoryRail
          categories={railCategories}
          activeId={activeCategory}
          onSelect={scrollToCategory}
        />

        {doc.categories.length === 0 ? (
          <div className={`${frame} p-8 text-center`}>
            <p className="text-lg font-semibold text-ink-900">Nothing on the menu yet</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-ink-600">
              Add a category and items in the editor and they appear here.
            </p>
          </div>
        ) : searching && search.matchCount === 0 ? (
          <div className={`${frame} p-8 text-center`}>
            <p className="text-lg font-semibold text-ink-900">No dishes match</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-ink-600">
              Nothing on this menu matches “{query.trim()}”. Try a shorter search, or clear it to
              browse the whole menu.
            </p>
          </div>
        ) : (
          <CategorySections>
            {search.categories.map((match) => (
              <div
                key={match.category.id}
                id={`category-${match.category.id}`}
                className="scroll-mt-20"
              >
                <OrderMenuSection
                  category={{ ...match.category, items: match.items }}
                  currency={doc.currency}
                  variantChoice={variantChoice}
                  onVariantChange={(itemId, name) =>
                    setVariantChoice((current) => ({ ...current, [itemId]: name }))
                  }
                  onAdd={addItem}
                />
              </div>
            ))}
          </CategorySections>
        )}
      </div>

      <p className="text-center text-xs leading-5 text-ink-500">
        A scanned table card fills in the real table number, and those diners can order. Missing
        prices show as an em dash — we never invent one.
      </p>

      <StickyCartBar
        contained
        itemCount={itemCount}
        total={total}
        currency={doc.currency}
        onViewOrder={() => setSheetOpen(true)}
        buttonRef={viewOrderButton}
      />

      {sheetOpen && lines.length > 0 && (
        <OrderSheet
          lines={lines}
          currency={doc.currency}
          subtitle={tableName}
          onQuantityChange={setQuantity}
          note={note}
          onNoteChange={setNote}
          noteId="preview-order-note"
          onClose={() => setSheetOpen(false)}
          returnFocusTo={viewOrderButton}
          footer={
            <>
              <div className="flex items-baseline justify-between">
                <p className="text-sm font-medium text-ink-600">Total</p>
                <p className="text-lg font-bold tabular-nums text-ink-900">
                  {formatOrderTotal(doc.currency, total)}
                </p>
              </div>
              {total === null && (
                <p className="mt-1 text-xs text-warning-800">
                  Some items have no price on the menu, so no total is shown. Staff confirm the
                  price.
                </p>
              )}

              {notice && (
                <div
                  role="status"
                  className="mt-3 flex items-start gap-2 rounded-xl border border-warning-300 bg-warning-50 px-3 py-2 text-xs leading-5 text-warning-900"
                >
                  <span className="min-w-0 flex-1">{notice}</span>
                  <button
                    type="button"
                    onClick={() => setNotice(null)}
                    aria-label="Dismiss preview notice"
                    className="shrink-0 font-semibold text-warning-900 hover:text-accent-800"
                  >
                    ×
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={sendToKitchen}
                className="mt-3 w-full rounded-full bg-accent-700 px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-800"
              >
                Send order to the kitchen
              </button>
            </>
          }
        />
      )}
    </OrderShell>
  );
}
