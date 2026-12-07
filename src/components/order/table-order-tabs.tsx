"use client";

/**
 * Multi-menu table ordering (Step 3c): the café entry `?mode=table&table=<label>`.
 *
 * The diner sees one tab per open menu plus an "All" tab showing everything
 * at once, a search box filtering dish names and descriptions, and a single
 * shared cart. One "Send order" posts a combined ticket — each line remembers
 * its menu, and the server re-prices every line from the right snapshot.
 *
 * Menu presentation reuses the shared diner pieces (`DinerCoverHeader` lives
 * on the landing, `DinerSearchField`, `CategoryRail` + scroll-spy and
 * `OrderMenuSection` here), and search reuses the editor's `searchMenu`
 * matching so filtering behaves identically to the owner preview.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { MenuAvailability } from "@/features/availability/schema";
import { formatAvailability } from "@/features/availability/format";
import type { MenuDocument, MenuItem } from "@/features/menu/schema";
import { searchMenu, type SearchMatch } from "@/features/menu/search";
import { placeOrderWithTracking, type PlacedOrder } from "@/features/orders/client";
import type { PickupContact } from "@/features/pickup/details";
import { saveTracker } from "@/features/orders/use-order-tracker";
import {
  priceWithOptions,
  selectionsKey,
  validateOptionSelections,
  withResolvedDeltas,
  type OptionSelection,
} from "@/features/menu/option-groups";
import { addLine, orderTotal, setLineQuantity, type OrderLine } from "@/features/orders/schema";
import { SyncError } from "@/features/menus/sync";
import { formatTableLabel } from "@/features/orders/table-links";

import { ScrollArrowStrip } from "@/components/ui/scroll-arrow-strip";
import { OrderCartPanel, useWideLayout } from "./order-cart";
import { useDinerThemeVars } from "./diner-theme";
import {
  CategoryRail,
  DinerSearchField,
  CategorySections,
  OrderMenuSection,
  StickyCartBar,
  formatOrderTotal,
  scrollToCategory,
  useScrollSpyCategory,
} from "./order-menu";
import { OrderSheet } from "./order-sheet";

/** One open menu on the table landing (serializable for the client). */
export interface TableOrderMenu {
  menuId: string;
  menuSlug: string;
  title: string;
  doc: MenuDocument;
}

/**
 * A live menu that is published but not being served at the diner's visit:
 * shown in the tab row as a disabled entry so they know it exists, and
 * kept out of the tab scope, the search and the cart.
 */
export interface ClosedTableOrderMenu {
  menuId: string;
  title: string;
  availability: MenuAvailability;
}

/** Where a closed menu's tooltip sits: viewport coords measured on reveal. */
interface ClosedInfo {
  menuId: string;
  x: number;
  y: number;
  above: boolean;
}

const ALL_TAB = "all";

interface TableOrderTabsProps {
  restaurantName: string;
  restaurantSlug: string;
  tableLabel: string;
  menus: TableOrderMenu[];
  closedMenus: ClosedTableOrderMenu[];
  /**
   * Pickup ordering (slice 2): when set, sending posts a pickup ticket with
   * this contact and the diner's per-order payment pick instead of a table
   * order. The caller owns the details step that fills it, and the menu, cart
   * and search below are the same ones a table uses.
   */
  pickup?: { contact: PickupContact; payOnline: boolean } | null;
  /**
   * The order was accepted. The caller owns the confirmation screen — this
   * component only orders, so the receipt stays one file (`order-received.tsx`)
   * instead of a section of every flow.
   */
  onPlaced: (placed: PlacedOrder) => void;
}

function menuLabel(menu: { title: string }): string {
  return menu.title.trim() || "Untitled menu";
}

export function TableOrderTabs({
  restaurantName,
  restaurantSlug,
  tableLabel,
  menus,
  closedMenus,
  pickup = null,
  onPlaced,
}: TableOrderTabsProps) {
  const [activeTab, setActiveTab] = useState<string>(ALL_TAB);
  const [query, setQuery] = useState("");
  const [closedInfo, setClosedInfo] = useState<ClosedInfo | null>(null);
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [note, setNote] = useState("");
  const [variantChoice, setVariantChoice] = useState<Record<string, string>>({});
  const [honeypot, setHoneypot] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const viewOrderButton = useRef<HTMLButtonElement | null>(null);
  /** Wide screens keep the order in its own column; phones raise the sheet. */
  const wide = useWideLayout();
  // The tooltip portals to `document.body` — outside the theme div — so it
  // re-applies the same vars. No-op inside a themed `PhoneFrame`.
  const themeVars = useDinerThemeVars();

  const searching = query.trim().length > 0;

  /** The closed menu whose opening times are currently revealed, if any. */
  const infoMenu =
    closedInfo === null
      ? null
      : (closedMenus.find((menu) => menu.menuId === closedInfo.menuId) ?? null);

  /**
   * Reveal a closed menu's opening times as a fixed-position tooltip: it
   * floats over the page, so revealing never shifts the layout, and it
   * cannot be clipped by the horizontally scrolling tab row. Anchored to
   * the tab, flipped above when there is no room below, and clamped to the
   * viewport edges.
   */
  function showClosedInfo(menu: ClosedTableOrderMenu, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    // Half of the 16rem tooltip plus breathing room, used to clamp x.
    const half = 136;
    const x = Math.min(
      Math.max(rect.left + rect.width / 2, half),
      Math.max(window.innerWidth - half, half)
    );
    const belowY = rect.bottom + 8;
    const roomBelow = belowY + 76 <= window.innerHeight;
    setClosedInfo({
      menuId: menu.menuId,
      x,
      y: roomBelow ? belowY : rect.top - 8,
      above: !roomBelow,
    });
  }

  function hideClosedInfo() {
    setClosedInfo(null);
  }

  // While the tooltip is up: dismiss on Escape, on any press outside the
  // closed tabs, and on any scroll (the anchor would move under it).
  const tooltipVisible = closedInfo !== null;
  useEffect(() => {
    if (!tooltipVisible) return;
    const hide = () => setClosedInfo(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-closed-tab]")) return;
      hide();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    const onScroll = () => hide();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [tooltipVisible]);

  /** Menus in scope for the visible list: the tab, or every menu on All. */
  const scopedMenus = useMemo(
    () => (activeTab === ALL_TAB ? menus : menus.filter((menu) => menu.menuId === activeTab)),
    [activeTab, menus]
  );

  /** Filtered categories per in-scope menu (search matches like the editor). */
  const filtered = useMemo(
    () =>
      scopedMenus.map((menu) => ({
        menu,
        result: searchMenu(menu.doc, query),
      })),
    [scopedMenus, query]
  );

  const visibleCount = filtered.reduce((sum, entry) => sum + entry.result.matchCount, 0);

  /**
   * The sticky category rail: one anchor per visible section. On the All
   * tab with several menus the pill names its menu (`Lunch · Starters`),
   * so two menus with the same category stay distinguishable; scoped to
   * one menu the pill is just the category. Search-aware, like the list.
   */
  const railCategories = useMemo(() => {
    const scoped = filtered.length > 1;
    return filtered.flatMap(({ menu, result }) =>
      result.categories.map((match) => ({
        id: `menu-${menu.menuId}-category-${match.category.id}`,
        label: scoped ? `${menuLabel(menu)} · ${match.category.name}` : match.category.name,
        count: match.items.length,
      }))
    );
  }, [filtered]);
  const activeCategory = useScrollSpyCategory(railCategories.map((entry) => entry.id));
  const searchResultText = searching
    ? visibleCount === 0
      ? `No dishes match “${query.trim()}”.`
      : `${visibleCount} ${visibleCount === 1 ? "dish" : "dishes"} match “${query.trim()}”.`
    : null;

  const total = orderTotal(lines);
  const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const showMenuBadges = menus.length > 1;
  /** One currency for the ticket when every menu agrees, else an em dash. */
  const cartCurrency = distinctCurrency(menus.map((menu) => menu.doc));

  /**
   * One menu means no navigation: the tab row (All + one identical tab)
   * collapses to just search, and a lone closed menu states its hours
   * inline instead of hiding them behind a tab. Closed menus count here —
   * a single out-of-hours menu is still "the menu" to the diner.
   */
  const singleMenu = menus.length + closedMenus.length <= 1;
  const onlyClosedMenu = singleMenu && menus.length === 0 ? (closedMenus[0] ?? null) : null;
  /**
   * One open menu and nothing else: there are no tabs to sit in a card,
   * so the search stands alone instead of inside the tab panel's frame.
   */
  const bareSearch = singleMenu && menus.length > 0;

  function choiceKey(menuId: string, itemId: string): string {
    return `${menuId}:${itemId}`;
  }

  /**
   * The variant map `OrderMenuSection` reads, scoped to one menu: choices
   * are stored under `choiceKey` (two menus can hold the same item id),
   * but the list reads plain item ids — passing the raw map left the
   * dropdown stuck on the first variant while adding still used the
   * stored (correct) one.
   */
  function scopedVariantChoice(menuId: string, items: MenuItem[]): Record<string, string> {
    const scoped: Record<string, string> = {};
    for (const item of items) {
      const chosen = variantChoice[choiceKey(menuId, item.id)];
      if (chosen !== undefined) scoped[item.id] = chosen;
    }
    return scoped;
  }

  function chosenVariantName(menu: TableOrderMenu, item: MenuItem): string | null {
    if (item.variants.length === 0) return null;
    const chosen = variantChoice[choiceKey(menu.menuId, item.id)];
    if (chosen && item.variants.some((variant) => variant.name === chosen)) return chosen;
    return item.variants[0]?.name ?? null;
  }

  function addItem(menu: TableOrderMenu, item: MenuItem, selections: OptionSelection[]) {
    const problem = validateOptionSelections(item, selections);
    if (problem) {
      setError(problem);
      return;
    }
    const variantName = chosenVariantName(menu, item);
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
        menuId: menu.menuId,
        menuTitle: menu.title,
      }).map((line) =>
        line.menuId === menu.menuId &&
        line.menuItemId === item.id &&
        (line.variantName ?? null) === variantName &&
        selectionsKey(line.options) === key
          ? { ...line, options: withResolvedDeltas(item, line.options) }
          : line
      )
    );
    setError(null);
  }

  /** Quantity changes go through here so emptying the order closes the sheet. */
  function setQuantity(index: number, quantity: number) {
    const next = setLineQuantity(lines, index, quantity);
    setLines(next);
    if (next.length === 0) setSheetOpen(false);
  }

  function menuSlugForLine(line: OrderLine): string | null {
    return menus.find((menu) => menu.menuId === line.menuId)?.menuSlug ?? null;
  }

  async function sendOrder() {
    if (lines.length === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const placed = await placeOrderWithTracking({
        restaurantSlug,
        // A pickup ticket carries the diner's contact instead of a table.
        ...(pickup
          ? {
              kind: "pickup" as const,
              dinerName: pickup.contact.name,
              pickupPhone: pickup.contact.phone,
              pickupEmail: pickup.contact.email,
              payOnline: pickup.payOnline,
            }
          : { tableLabel }),
        note: note.trim() ? note : null,
        lines: lines.map((line) => {
          const menuSlug = menuSlugForLine(line);
          if (!menuSlug) throw new Error("A line names a menu that is no longer open.");
          return {
            menuSlug,
            menuItemId: line.menuItemId,
            variantName: line.variantName,
            options: line.options.map((option) => ({
              groupName: option.groupName,
              choiceName: option.choiceName,
            })),
            quantity: line.quantity,
          };
        }),
        website: honeypot,
      });
      if (placed.tracking) {
        saveTracker({
          orderId: placed.order.id,
          token: placed.tracking.token,
          expiresAt: placed.tracking.expiresAt,
          placedAt: new Date().toISOString(),
        });
      }
      onPlaced(placed);
      setLines([]);
      setNote("");
      setSheetOpen(false);
    } catch (submitError: unknown) {
      setError(
        submitError instanceof SyncError
          ? submitError.code === "not_found" && !pickup
            ? "This table link is no longer live. Ask staff for the current QR code."
            : submitError.message
          : submitError instanceof Error && submitError.message.includes("no longer open")
            ? "One of these menus just closed. Send what is still open, or start over."
            : "The order could not be sent. Check your connection and try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const frame = "rounded-2xl border border-line-200 bg-surface-base";
  /** Who the ticket is for: the table on a table link, the diner on pickup. */
  const cartSubtitle = pickup
    ? `${restaurantName} · Pickup for ${pickup.contact.name}`
    : `${restaurantName} · ${formatTableLabel(tableLabel)}`;

  /**
   * What sits under the cart's total — one node for the phone sheet and the
   * wide-screen column, so both show the same total, warning, error and button.
   */
  const orderFooter = (
    <>
      <div className="flex items-baseline justify-between">
        <p className="text-sm font-medium text-ink-600">Total</p>
        <p className="text-lg font-bold tabular-nums text-ink-900">
          {formatOrderTotal(cartCurrency, total)}
        </p>
      </div>
      {lines.length > 0 && total === null && (
        <p className="mt-1 text-xs text-warning-800">
          Some items have no price on the menu, so no total is shown. Staff confirm the price.
        </p>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-danger-50 px-3 py-2 text-xs text-danger-800">
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={submitting || lines.length === 0}
        onClick={() => void sendOrder()}
        className="mt-3 w-full rounded-full bg-accent-700 px-4 py-2.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-800 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {submitting ? "Sending…" : pickup ? "Place pickup order" : "Send order to the kitchen"}
      </button>
    </>
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          {bareSearch ? (
            <nav aria-label="Search the menu">
              <DinerSearchField
                id="table-dish-search"
                value={query}
                onChange={setQuery}
                resultText={searchResultText}
              />
            </nav>
          ) : (
            <nav aria-label={singleMenu ? "Search the menu" : "Menus"}>
              {!singleMenu && (
                <ScrollArrowStrip label="Menus">
                  {menus.length > 0 && (
                    <TabButton
                      active={activeTab === ALL_TAB}
                      onClick={() => {
                        hideClosedInfo();
                        setActiveTab(ALL_TAB);
                      }}
                      label="All"
                    />
                  )}
                  {menus.map((menu) => (
                    <TabButton
                      key={menu.menuId}
                      active={activeTab === menu.menuId}
                      onClick={() => {
                        hideClosedInfo();
                        setActiveTab(menu.menuId);
                      }}
                      label={menuLabel(menu)}
                    />
                  ))}
                  {closedMenus.map((menu) => (
                    <ClosedTabButton
                      key={menu.menuId}
                      menu={menu}
                      show={closedInfo?.menuId === menu.menuId}
                      onShow={(anchor) => showClosedInfo(menu, anchor)}
                      onHide={hideClosedInfo}
                    />
                  ))}
                </ScrollArrowStrip>
              )}
              {onlyClosedMenu ? (
                <div>
                  <p className="text-sm font-semibold text-ink-900">
                    {menuLabel(onlyClosedMenu)} is closed right now
                  </p>
                  <p className="mt-1 text-sm leading-6 text-ink-600">
                    Open {formatAvailability(onlyClosedMenu.availability).join("; ")}.
                  </p>
                </div>
              ) : menus.length > 0 ? (
                <div className={!singleMenu ? "mt-2" : undefined}>
                  <DinerSearchField
                    id="table-dish-search-panel"
                    value={query}
                    onChange={setQuery}
                    placeholder={
                      singleMenu
                        ? "Search dishes…"
                        : `Search across ${activeTab === ALL_TAB ? "all menus" : "this menu"}…`
                    }
                    resultText={searchResultText}
                  />
                </div>
              ) : (
                <p className="mt-2 text-xs text-ink-500">
                  Nothing to order at the moment — tap a menu to see when it opens.
                </p>
              )}
            </nav>
          )}

          <CategoryRail
            categories={railCategories}
            activeId={activeCategory}
            onSelect={scrollToCategory}
          />

          {menus.length === 0 ? (
            <div className={`${frame} p-8 text-center`}>
              <p className="text-lg font-semibold text-ink-900">Nothing is open right now</p>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-ink-600">
                {singleMenu
                  ? "The kitchen is between services — opening hours are shown above."
                  : "Every menu is between services — tap one above to see when it opens."}
              </p>
            </div>
          ) : visibleCount === 0 ? (
            <div className={`${frame} p-8 text-center`}>
              <p className="text-lg font-semibold text-ink-900">No dishes match</p>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-ink-600">
                Nothing on {activeTab === ALL_TAB ? "these menus" : "this menu"} matches “
                {query.trim()}”. Try a shorter search,{" "}
                {singleMenu ? "or clear it to browse the whole menu." : "or browse the tabs above."}
              </p>
            </div>
          ) : (
            filtered.map(({ menu, result }) =>
              result.categories.length === 0 ? null : (
                <div key={menu.menuId} className="flex flex-col gap-4">
                  {activeTab === ALL_TAB && menus.length > 1 && (
                    <h2 className="px-1 text-sm font-bold tracking-wider text-ink-500 uppercase">
                      {menuLabel(menu)}
                    </h2>
                  )}
                  <CategorySections>
                    {result.categories.map((match: SearchMatch) => (
                      <div
                        key={`${menu.menuId}:${match.category.id}`}
                        id={`menu-${menu.menuId}-category-${match.category.id}`}
                        className="scroll-mt-20"
                      >
                        <OrderMenuSection
                          category={{ ...match.category, items: match.items }}
                          currency={menu.doc.currency}
                          variantChoice={scopedVariantChoice(menu.menuId, match.items)}
                          onVariantChange={(itemId, name) =>
                            setVariantChoice((current) => ({
                              ...current,
                              [choiceKey(menu.menuId, itemId)]: name,
                            }))
                          }
                          onAdd={(item, picks) => addItem(menu, item, picks)}
                        />
                      </div>
                    ))}
                  </CategorySections>
                </div>
              )
            )
          )}
        </div>

        {wide && (
          <OrderCartPanel
            lines={lines}
            currency={cartCurrency}
            subtitle={cartSubtitle}
            showMenuBadges={showMenuBadges}
            onQuantityChange={setQuantity}
            note={note}
            onNoteChange={setNote}
            noteId="order-note"
            footer={orderFooter}
          />
        )}
      </div>

      <label aria-hidden="true" className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
        Website
        <input
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(event) => setHoneypot(event.target.value)}
        />
      </label>

      {!wide && (
        <StickyCartBar
          itemCount={itemCount}
          total={total}
          currency={cartCurrency}
          onViewOrder={() => setSheetOpen(true)}
          buttonRef={viewOrderButton}
        />
      )}

      {!wide && sheetOpen && lines.length > 0 && (
        <OrderSheet
          lines={lines}
          currency={cartCurrency}
          subtitle={cartSubtitle}
          showMenuBadges={showMenuBadges}
          onQuantityChange={setQuantity}
          note={note}
          onNoteChange={setNote}
          noteId="order-note"
          onClose={() => setSheetOpen(false)}
          returnFocusTo={viewOrderButton}
          footer={orderFooter}
        />
      )}

      {closedInfo &&
        infoMenu &&
        createPortal(
          <div
            role="status"
            className="pointer-events-none fixed z-50"
            style={{
              ...themeVars,
              left: closedInfo.x,
              top: closedInfo.y,
              transform: closedInfo.above ? "translate(-50%, -100%)" : "translateX(-50%)",
            }}
          >
            <div
              role="tooltip"
              className="w-max max-w-[16rem] rounded-xl bg-surface-900 px-3 py-2 text-left text-xs leading-5 text-on-accent shadow-lg"
            >
              <span className="font-semibold">{menuLabel(infoMenu)}</span> is closed right now. Open{" "}
              {formatAvailability(infoMenu.availability).join("; ")}.
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

/** One currency for the ticket when every menu agrees, else an em dash. */
function distinctCurrency(docs: MenuDocument[]): string | null {
  const values = new Set(docs.map((doc) => doc.currency));
  if (values.size !== 1) return null;
  return docs[0]?.currency ?? null;
}

function TabButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      onClick={onClick}
      className={`shrink-0 rounded-full border px-4 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${
        active
          ? "border-accent-700 bg-accent-700 text-on-accent shadow-sm"
          : "border-line-300 text-ink-700 hover:border-accent-700 hover:text-accent-900"
      }`}
    >
      {label}
    </button>
  );
}

/**
 * A published menu that is not being served now: listed in the tab row
 * but inert — pressing it never selects a tab, so it stays out of the
 * search scope and the cart by construction. Hovering with a mouse or
 * pressing it (touch or keyboard) reveals when it opens, as a floating
 * tooltip anchored to the tab. Pointer type decides the press behaviour:
 * a tap toggles the tooltip, while a mouse click only keeps it shown, so
 * hover-then-click never flickers it away.
 */
function ClosedTabButton({
  menu,
  show,
  onShow,
  onHide,
}: {
  menu: ClosedTableOrderMenu;
  show: boolean;
  onShow: (anchor: HTMLElement) => void;
  onHide: () => void;
}) {
  const lastPointerType = useRef<string | null>(null);
  const label = menuLabel(menu);
  return (
    <button
      type="button"
      data-closed-tab=""
      aria-disabled="true"
      aria-label={`${label}, closed right now`}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onShow(event.currentTarget);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") onHide();
      }}
      onPointerDown={(event) => {
        lastPointerType.current = event.pointerType;
      }}
      onClick={(event) => {
        if (lastPointerType.current === "mouse" || !show) onShow(event.currentTarget);
        else onHide();
      }}
      className={`shrink-0 cursor-not-allowed rounded-full border border-dashed px-4 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${
        show
          ? "border-line-400 bg-surface-base text-ink-600"
          : "border-line-300 bg-surface-50 text-ink-400"
      }`}
    >
      {label}
    </button>
  );
}
