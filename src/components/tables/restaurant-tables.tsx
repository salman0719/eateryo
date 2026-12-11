"use client";

import { ShareLinks } from "@/components/tables/share-links";
import { TableQrPanel } from "@/components/tables/table-qr-panel";
import { GuidanceCard } from "@/components/ui/guidance-card";
import { useWorkspace } from "@/features/tenancy/workspace-context";
import { useRestaurantLink } from "@/features/tables/use-restaurant-link";

/**
 * Restaurant-level table cards, shown as the Settings hub's Tables & QR tab.
 *
 * A table code encodes the café origin + `?mode=table&table=<label>`, so the
 * cards belong to the restaurant, not to whichever menu was open when they
 * were printed. Every member (owner or staff) can print, while only an owner
 * sees the claim action.
 *
 * The café is the shell's active membership — this panel keeps no list of its
 * own and offers no second picker, so it cannot disagree with the switcher.
 * The page around it (sign-in prompt, loading, non-owner notice) belongs to
 * Settings, so this renders the tab's contents only.
 */
export function TablesQrSettings() {
  const workspace = useWorkspace();
  const { signedIn, restaurants, active } = workspace;
  // One resolution for the whole tab: the share rows and the QR panel read
  // the same answer, so they can never disagree (and the API sees one GET).
  const link = useRestaurantLink(active ? active.restaurantId : null);

  if (!signedIn) return null;

  if (restaurants !== null && restaurants.length === 0) {
    return (
      <GuidanceCard
        title="No restaurant yet"
        steps={[
          "Add a menu to your account from My menus — adding it creates the restaurant.",
          "Come back here to print one card per table.",
        ]}
        action={{ href: "/menus", label: "Go to My menus" }}
      />
    );
  }

  if (!active) return null;

  return (
    <div className="flex flex-col gap-4">
      <ShareLinks
        key={`share-${active.restaurantId}`}
        slug={link.slug}
        restaurantName={link.name ?? active.name}
      />
      <TableQrPanel
        key={active.restaurantId}
        restaurantId={active.restaurantId}
        restaurantName={active.name}
        isOwner={workspace.can("tables.link")}
        link={link}
      />
    </div>
  );
}
