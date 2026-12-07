import { connection } from "next/server";

import type { BrandAssetImage } from "@/features/brand-assets/schema";
import type { PickupPayment } from "@/lib/db/schema";
import { getPaymentAccount } from "@/features/payments/accounts";
import { isCardReady } from "@/features/payments/resolver";
import { formatTableLabel } from "@/features/orders/table-links";
import { listLandingMenus } from "@/features/tables/repo";
import { getDb } from "@/lib/db";

import { TableLandingBody } from "./table-landing";

/**
 * Shared leaf loader for the two diner entries (slice 5): the legacy
 * `/r/<slug>/t/<table>` page and the subdomain `/s/<slug>` entry render the
 * same open/closed menus, the same card-readiness read, and the same
 * nothing-served frame. One home, so a payment or availability change lands
 * once. The entries differ only in how they resolve the table and where the
 * dine-in way back points (`dineInHref`: null keeps the `/r/` address).
 */
export async function DinerEntryMenus({
  restaurantId,
  restaurantName,
  restaurantSlug,
  restaurantLogo,
  restaurantCover,
  tableLabel,
  pickupEnabled,
  pickupEstimate,
  pickupPayment,
  pickupMode,
  dineInHref,
  resumeToken,
  returnPay,
  returnSessionId,
}: {
  restaurantId: string;
  restaurantName: string;
  restaurantSlug: string;
  restaurantLogo: BrandAssetImage | null;
  restaurantCover: BrandAssetImage | null;
  tableLabel: string;
  pickupEnabled: boolean;
  pickupEstimate: string;
  pickupPayment: PickupPayment;
  pickupMode: "pickup" | null;
  dineInHref?: string | null;
  resumeToken: string | null;
  returnPay: "success" | "cancelled" | null;
  returnSessionId: string | null;
}) {
  // Menu windows are judged at now, like the entries above.
  await connection();
  const { menus, closedMenus } = await listLandingMenus(getDb(), restaurantId, new Date());
  // Whether this café can take a card at all, so the pickup details step
  // never promises one it cannot take. Only a pickup visit needs the read;
  // the resolver still has the last word on amounts, unpriced lines and
  // currencies when the order is actually placed.
  const account =
    pickupMode === "pickup" && pickupEnabled
      ? await getPaymentAccount(getDb(), restaurantId)
      : null;
  const pickupCardReady = isCardReady(
    account
      ? {
          status: account.status,
          chargesEnabled: account.chargesEnabled,
          currency: account.defaultCurrency,
        }
      : null
  );

  const frame = "rounded-2xl border border-line-200 bg-surface-base";

  if (menus.length === 0 && closedMenus.length === 0) {
    return (
      <>
        <div className={`${frame} p-5`}>
          <p className="text-sm font-semibold tracking-wider text-accent-700 uppercase">
            {restaurantName} · {pickupMode === "pickup" ? "Pickup" : formatTableLabel(tableLabel)}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-ink-900">
            {pickupMode === "pickup" ? `Pickup from ${restaurantName}` : "Order from your table"}
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            {pickupMode === "pickup"
              ? "There is nothing to order for pickup right now — ask staff what’s being served."
              : "Ask staff what’s being served right now."}
          </p>
        </div>
        <div className={`${frame} p-8 text-center`}>
          <p className="text-lg font-semibold text-ink-900">Nothing being served right now</p>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-ink-600">
            {restaurantName} has no menu open at the moment — the kitchen may be between services.
            Ask staff what’s on, or try again a little later.
          </p>
        </div>
      </>
    );
  }

  return (
    <TableLandingBody
      restaurantName={restaurantName}
      restaurantSlug={restaurantSlug}
      restaurantLogo={restaurantLogo}
      restaurantCover={restaurantCover}
      tableLabel={tableLabel}
      menus={menus.map((menu) => ({
        menuId: menu.menuId,
        menuSlug: menu.menuSlug,
        title: menu.title,
        doc: menu.doc,
      }))}
      closedMenus={closedMenus}
      pickupEnabled={pickupEnabled}
      pickupEstimate={pickupEstimate}
      pickupPayment={pickupPayment}
      pickupCardReady={pickupCardReady}
      pickupMode={pickupMode}
      dineInHref={dineInHref ?? null}
      resumeToken={resumeToken}
      returnPay={returnPay}
      returnSessionId={returnSessionId}
    />
  );
}
