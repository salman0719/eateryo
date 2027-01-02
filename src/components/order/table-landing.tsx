"use client";

/**
 * The table landing screen: the café entry (`/` on the subdomain,
 * `/s/<slug>` on loopback dev) + `?mode=`/`?table=`.
 *
 * It owns the one piece of state that moves the page on — the order just sent
 * — because the confirmation is a different screen, not a section of the
 * ordering page. Before the order, the heading describes what is being served
 * and the tabs do the ordering; after it, the heading would be a lie ("2 menus
 * are open") and the diner gets `OrderReceived` alone.
 *
 * The copy and the frame live here rather than in the route so the route can
 * stay a server component that only reads the landing.
 */

import { useEffect, useState } from "react";

import type { BrandAssetImage } from "@/features/brand-assets/schema";
import { fetchTrackedOrder, type PlacedOrder } from "@/features/orders/client";
import type { Order } from "@/features/orders/schema";
import { dinerRelativeHref } from "@/features/orders/table-links";
import type { PickupContact } from "@/features/pickup/details";

import { DinerCoverHeader, DinerSplash } from "./order-menu";
import { PickupDetails } from "./pickup-details";
import { OrderPaySection } from "./order-pay-section";
import { OrderReceived } from "./order-received";
import { OrderTracker } from "./order-tracker";
import { TableOrderTabs, type ClosedTableOrderMenu, type TableOrderMenu } from "./table-order-tabs";

export interface TableLandingProps {
  restaurantName: string;
  restaurantSlug: string;
  /** Brand assets; the header falls back to gradient + initial without. */
  restaurantLogo?: BrandAssetImage | null;
  restaurantCover?: BrandAssetImage | null;
  tableLabel: string;
  menus: TableOrderMenu[];
  closedMenus: ClosedTableOrderMenu[];
  /**
   * `?mode=pickup` opens the pickup flow: details, then the same menu and
   * cart the table flow uses, posted as a pickup ticket (slice 2). When
   * null (or any other value) the page is the existing table flow. A café
   * with pickup switched off shows the paused card instead of the details
   * step; both keep the way back to the table they scanned from.
   */
  pickupEnabled: boolean;
  pickupEstimate: string;
  /** The owner's payment preference; `choice` asks the diner at details. */
  pickupPayment: "online" | "counter" | "choice";
  /** False when the café cannot take a card, so the copy never promises one. */
  pickupCardReady: boolean;
  /**
   * False when the café is outside the launch gate: pickup shows one counter
   * sentence with no online choice or Stripe wording.
   */
  pickupSetupOffered: boolean;
  /** Server gate: whether a card can be paid right now; paused receipt copy uses it. */
  cardsAvailable: boolean;
  pickupMode: "pickup" | null;
  /**
   * The reloadable order token from `?track=`, read server-side so the
   * first paint already knows a resume is coming. While it resolves the
   * page shows a neutral loading state — never the ordering UI, which
   * would flash and vanish once the confirmation arrives.
   */
  resumeToken: string | null;
  /** Stripe return state (`?pay=success&session_id=…`), also server-read. */
  returnPay: "success" | "cancelled" | null;
  returnSessionId: string | null;
  /**
   * Way back to dine-in: a relative `?mode=table…` link on the café entry.
   * Defaults to the table leaf for the current table.
   */
  dineInHref?: string | null;
}

/**
 * The ordering flow inside the table landing: the resolving/placed/error
 * states and the cover + menu tabs. The route renders this under one
 * `DinerThemeProvider` — the identity row arrives before the menus stream
 * in — so the theme is a property of the visit, not of one section, and
 * the first paint is already themed. Portalled sheets re-apply the same
 * vars from context (see `diner-theme.tsx`).
 */
export function TableLandingBody({
  restaurantName,
  restaurantSlug,
  restaurantLogo = null,
  restaurantCover = null,
  tableLabel,
  menus,
  closedMenus,
  pickupEnabled,
  pickupEstimate,
  pickupPayment,
  pickupCardReady,
  pickupSetupOffered,
  cardsAvailable,
  pickupMode,
  resumeToken,
  returnPay,
  returnSessionId,
  dineInHref: dineInHrefOverride = null,
}: TableLandingProps) {
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [resolving, setResolving] = useState(resumeToken !== null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  /** Pickup details step: null until the diner continues with name + phone. */
  const [pickupContact, setPickupContact] = useState<{
    contact: PickupContact;
    payOnline: boolean;
  } | null>(null);
  /**
   * Reopening the details form from the review state. The menu stays
   * mounted (just hidden) so "Change" never throws away a cart the diner
   * already built.
   */
  const [editingPickupDetails, setEditingPickupDetails] = useState(false);

  // Reopening the details form swaps a long menu for a short form; without
  // this the first field would sit off-screen at the menu's old offset.
  useEffect(() => {
    if (editingPickupDetails) window.scrollTo({ top: 0, behavior: "smooth" });
  }, [editingPickupDetails]);
  const frame = "rounded-2xl border border-line-200 bg-surface-base";

  /**
   * A sent order moves the screen to its receipt and keeps the order's
   * reloadable token in the address (the mode stays, so a reload lands on
   * the same flow). Shared by the table and pickup sends.
   */
  function handlePlaced(next: PlacedOrder) {
    setPlaced(next);
    if (next.tracking) {
      const url = new URL(window.location.href);
      url.searchParams.set("track", next.tracking.token);
      window.history.replaceState(null, "", url.toString());
    }
  }

  /**
   * "Order something else" returns to the menu, not the receipt: the
   * tracking and payment-return params leave the address (the mode and
   * table stay, so the diner is still in their flow), so a reload shows
   * the menu instead of reopening the same tracker.
   */
  function handleOrderAgain() {
    setPlaced(null);
    setResumeError(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("track");
    url.searchParams.delete("pay");
    url.searchParams.delete("session_id");
    window.history.replaceState(null, "", url.toString());
  }

  // A shared table link (`?track=`) resumes the tracker after a reload.
  // The token arrives as a prop (read server-side), so the first paint is
  // already the loading state — the ordering UI never flashes underneath.
  useEffect(() => {
    if (!resumeToken) return;
    let cancelled = false;
    const token = resumeToken;
    void (async () => {
      try {
        const result = await fetchTrackedOrder(token);
        if (cancelled) return;
        setPlaced({ order: result.order, tracking: { token, expiresAt: result.serverTime } });
      } catch {
        if (cancelled) return;
        setResumeError("That order link is no longer valid. Ask staff to check your order.");
      } finally {
        if (!cancelled) setResolving(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [resumeToken]);

  if (resolving) {
    return <DinerSplash label="Finding your order…" />;
  }

  if (placed) {
    // Option A (hide-until-paid): a card ticket stays off the kitchen board
    // until payment completes, so the footnote must not promise the kitchen
    // already has it. Counter tickets keep the old promise.
    const needsCard =
      placed.order.paymentProvider === "stripe" &&
      placed.order.paymentStatus !== "paid" &&
      placed.order.paymentStatus !== "refunded";
    const isPickup = placed.order.kind === "pickup";
    return (
      <OrderReceived
        order={placed.order}
        restaurantName={restaurantName}
        footnote={orderReceiptFootnote({
          needsCard,
          isPickup,
          hasEmail: placed.order.pickupEmailSet ?? false,
          cardsAvailable,
        })}
        onOrderAgain={handleOrderAgain}
      >
        {shouldRenderPaymentBox(placed.order) && (
          <OrderPaySection
            orderId={placed.order.id}
            trackingToken={placed.tracking?.token ?? null}
            returnPay={returnPay}
            sessionId={returnSessionId}
          />
        )}
        <OrderTracker
          orderId={placed.order.id}
          token={placed.tracking?.token ?? null}
          initialOrder={placed.order}
          restaurantName={restaurantName}
        />
      </OrderReceived>
    );
  }

  if (resumeError) {
    return (
      <div className={`${frame} p-8 text-center`}>
        <p className="text-lg font-semibold text-ink-900">This order link is no longer valid</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-ink-600">{resumeError}</p>
      </div>
    );
  }

  // `?mode=pickup`: the details step, then the same menu and cart the
  // table flow uses, sent as a pickup ticket. A paused café keeps the
  // paused card, and both keep the way back to the scanned table.
  if (pickupMode === "pickup") {
    const dineInHref =
      dineInHrefOverride ?? dinerRelativeHref({ mode: "table", table: tableLabel });
    if (!pickupEnabled) {
      return (
        <div className={`${frame} p-8 text-center`}>
          <p className="text-xs font-semibold tracking-wider text-accent-700 uppercase">
            Pickup · paused
          </p>
          <p className="mt-1 text-lg font-semibold text-ink-900">
            Not taking pickup orders right now
          </p>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-ink-600">
            {restaurantName} has pickup switched off. Dine-in still works.
          </p>
          <a
            href={dineInHref}
            className="mt-4 inline-block rounded-full bg-accent-700 px-4 py-1.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
          >
            Dine in instead
          </a>
        </div>
      );
    }
    if (pickupContact === null) {
      return (
        <PickupDetails
          restaurantName={restaurantName}
          estimate={pickupEstimate}
          payment={pickupPayment}
          setupOffered={pickupSetupOffered}
          cardReady={pickupCardReady}
          onContinue={(contact, payOnline) => setPickupContact({ contact, payOnline })}
        />
      );
    }
    return (
      <>
        {/* Hidden, never unmounted, while the details form is reopened. */}
        <div className={editingPickupDetails ? "hidden" : "contents"}>
          <DinerCoverHeader
            restaurantName={restaurantName}
            subline={`Pickup · ${pickupEstimate}`}
            logo={restaurantLogo}
            cover={restaurantCover}
            bleed
            eagerMedia
          />

          {/*
           * The review state: what the order will be under, the email rule
           * (no email → no ready-email), and one way back to the details.
           */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-line-200 bg-surface-base px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm text-ink-700">
                <span className="font-semibold text-ink-900">Pickup</span> for{" "}
                {pickupContact.contact.name} · {pickupContact.contact.phone}
              </p>
              <p className="mt-0.5 text-xs leading-5 text-ink-500">
                {pickupContact.contact.email
                  ? `Email: ${pickupContact.contact.email}`
                  : "No email — no ready-email; watch the counter."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditingPickupDetails(true)}
              className="shrink-0 rounded-full border border-line-300 px-3 py-1 text-xs font-semibold text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900"
            >
              Change
            </button>
          </div>

          <TableOrderTabs
            restaurantName={restaurantName}
            restaurantSlug={restaurantSlug}
            tableLabel={tableLabel}
            menus={menus}
            closedMenus={closedMenus}
            pickup={pickupContact}
            onPlaced={handlePlaced}
          />

          <p className="text-center">
            <a
              href={dineInHref}
              className="text-xs font-semibold text-accent-700 underline-offset-2 hover:underline"
            >
              Dine in at your table instead
            </a>
          </p>
        </div>

        {editingPickupDetails && (
          <PickupDetails
            restaurantName={restaurantName}
            estimate={pickupEstimate}
            payment={pickupPayment}
            setupOffered={pickupSetupOffered}
            cardReady={pickupCardReady}
            initialContact={pickupContact.contact}
            initialPayOnline={pickupContact.payOnline}
            onContinue={(contact, payOnline) => {
              setPickupContact({ contact, payOnline });
              setEditingPickupDetails(false);
            }}
          />
        )}
      </>
    );
  }

  // The cover names the restaurant and the table only — no helper copy.
  // When nothing is served, the empty-state card below the tabs says so
  // where the opening hours already live, not in the header.
  return (
    <>
      <DinerCoverHeader
        restaurantName={restaurantName}
        tableLabel={tableLabel}
        logo={restaurantLogo}
        cover={restaurantCover}
        bleed
        eagerMedia
      />

      <TableOrderTabs
        restaurantName={restaurantName}
        restaurantSlug={restaurantSlug}
        tableLabel={tableLabel}
        menus={menus}
        closedMenus={closedMenus}
        onPlaced={handlePlaced}
      />
    </>
  );
}

/**
 * What the pickup receipt says after sending. It names the collection point
 * and branches on the ready-email: the Serve tap emails diners who left an
 * address (slice 4), while no-email diners watch the counter. It never
 * repeats the phone or email back onto a shareable screen.
 */
export function pickupReceiptNote(hasEmail: boolean): string {
  return hasEmail
    ? "Collect at the counter. We'll email you when it's ready — keep this ticket open too."
    : "Collect at the counter. Watch the counter and staff will hand it over.";
}

/**
 * Plain counter tickets have no payment box. A card ticket — or any stored
 * card state — keeps it so paid, refunded and paused states stay visible.
 */
export function shouldRenderPaymentBox(
  order: Pick<Order, "paymentProvider" | "paymentStatus">
): boolean {
  if (order.paymentProvider === "stripe") return true;
  return (
    order.paymentStatus !== null &&
    order.paymentStatus !== undefined &&
    order.paymentStatus !== "unpaid"
  );
}

/** Receipt footnote; a paused card order never promises payment below. */
export function orderReceiptFootnote(input: {
  needsCard: boolean;
  isPickup: boolean;
  hasEmail: boolean;
  cardsAvailable: boolean;
}): string {
  if (input.isPickup) return pickupReceiptNote(input.hasEmail);
  if (input.needsCard) {
    return input.cardsAvailable
      ? "Complete payment below — the kitchen starts your order once payment goes through."
      : "Card payment for this order is paused — ask staff to check it before paying again.";
  }
  return "The kitchen sees this on their board right away. The total is confirmed when your order is prepared.";
}
