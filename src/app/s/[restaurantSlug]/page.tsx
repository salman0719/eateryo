import { Suspense, cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { DinerEntryMenus } from "@/components/order/diner-entry-menus";
import { DinerThemeProvider } from "@/components/order/diner-theme";
import { OrderShell, DinerSplash } from "@/components/order/order-menu";
import { DinerChooser, TablePick } from "@/components/order/diner-chooser";
import { dinerPath, normalizeTableLabel } from "@/features/orders/table-links";
import { isSlug } from "@/features/publishing/slug";
import { getRestaurantBySlug } from "@/features/tables/repo";
import { getDb } from "@/lib/db";

/**
 * Subdomain diner entry (slice 5): `/s/<restaurant>` + query.
 *
 * The proxy rewrites `<slug>.eateryo.com/` here (the subdomain names the
 * café); the same path serves local dev directly. Branches mirror the
 * scope-lock URL contract: no params → chooser, `?mode=pickup` → pickup
 * details, `?mode=table` → table pick, `?mode=table&table=N` → table flow.
 * Leaf states reuse `TableLandingBody` (the `/r/` body), with the dine-in way
 * back pointed at the relative `?mode=table…` link instead of `/r/`.
 *
 * No account, no cookie: a stranger's phone sees exactly the open menus.
 * Unknown slugs 404 like the `/r/` entry.
 */

const loadIdentity = cache(async (restaurantSlug: string) => {
  if (!isSlug(restaurantSlug)) return null;
  return getRestaurantBySlug(getDb(), restaurantSlug);
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ restaurantSlug: string }>;
}): Promise<Metadata> {
  const { restaurantSlug } = await params;
  await connection();
  const identity = await loadIdentity(restaurantSlug);
  if (!identity) {
    return {
      title: "Restaurant link isn’t live · Eateryo",
      robots: { index: false, follow: false },
    };
  }
  return {
    title: `${identity.name} · Eateryo`,
    robots: { index: false, follow: false },
  };
}

export default function SubdomainDinerPage({
  params,
  searchParams,
}: {
  params: Promise<{ restaurantSlug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    <Suspense fallback={<EntryLoading />}>
      <SubdomainDinerContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function EntryLoading() {
  return (
    <OrderShell bare>
      <DinerSplash label="Loading this restaurant’s menus…" />
    </OrderShell>
  );
}

async function SubdomainDinerContent({
  params,
  searchParams,
}: {
  params: Promise<{ restaurantSlug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { restaurantSlug } = await params;
  const query = await searchParams;
  const resumeToken =
    typeof query.track === "string" && query.track.length > 0 ? query.track : null;
  const modeParam = typeof query.mode === "string" ? query.mode : null;
  // Anything outside pickup/table is the chooser — never a broken flow.
  const mode: "pickup" | "table" | null =
    modeParam === "pickup" || modeParam === "table" ? modeParam : null;
  const tableLabel = typeof query.table === "string" ? normalizeTableLabel(query.table) : null;
  const payParam = typeof query.pay === "string" ? query.pay : null;
  const returnPay: "success" | "cancelled" | null =
    payParam === "success" || payParam === "cancelled" ? payParam : null;
  await connection();
  const sessionParam = typeof query.session_id === "string" ? query.session_id.trim() : "";
  const returnSessionId =
    returnPay === "success" && sessionParam.length >= 8 && sessionParam.length <= 200
      ? sessionParam
      : null;
  const identity = await loadIdentity(restaurantSlug);
  if (!identity) notFound();

  // The dine-in way back stays inside the subdomain entry (relative links —
  // the host already names the café).
  const dineInHref = dinerPath({ mode: "table", table: tableLabel });

  if (mode === null) {
    return (
      <DinerThemeProvider theme={identity.dinerTheme} className="min-h-screen">
        <OrderShell bare>
          <DinerChooser
            restaurantName={identity.name}
            pickupEnabled={identity.pickupEnabled}
            pickupEstimate={identity.pickupEstimate}
          />
        </OrderShell>
      </DinerThemeProvider>
    );
  }

  if (mode === "table" && !tableLabel) {
    return (
      <DinerThemeProvider theme={identity.dinerTheme} className="min-h-screen">
        <OrderShell bare>
          <TablePick restaurantName={identity.name} />
        </OrderShell>
      </DinerThemeProvider>
    );
  }

  return (
    <DinerThemeProvider theme={identity.dinerTheme} className="min-h-screen">
      <OrderShell bare>
        <Suspense
          fallback={
            resumeToken ? (
              <DinerSplash label="Finding your order…" />
            ) : (
              <DinerSplash label="Loading this restaurant’s menus…" />
            )
          }
        >
          <DinerEntryMenus
            restaurantId={identity.id}
            restaurantName={identity.name}
            restaurantSlug={identity.slug}
            restaurantLogo={identity.logo}
            restaurantCover={identity.cover}
            tableLabel={tableLabel ?? ""}
            pickupEnabled={identity.pickupEnabled}
            pickupEstimate={identity.pickupEstimate}
            pickupPayment={identity.pickupPayment}
            pickupMode={mode === "pickup" ? "pickup" : null}
            dineInHref={dineInHref}
            resumeToken={resumeToken}
            returnPay={returnPay}
            returnSessionId={returnSessionId}
          />
        </Suspense>
      </OrderShell>
    </DinerThemeProvider>
  );
}
