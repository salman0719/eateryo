"use client";

import { ShareLinks } from "@/components/tables/share-links";
import { TableQrPanel } from "@/components/tables/table-qr-panel";
import { useWorkspace } from "@/features/tenancy/workspace-context";
import { useRestaurantLink } from "@/features/tables/use-restaurant-link";

/**
 * Restaurant-level table cards, shown as the Settings hub's Tables & QR tab.
 *
 * A table code encodes the café origin + `?mode=table&table=<label>`, so the
 * cards belong to the restaurant, not to whichever menu was open when they
 * were printed. Members who may print (`tables.print`) or claim the link
 * (`tables.link`) see the panel; only an owner sees the claim action.
 *
 * The café is the shell's active membership — this panel keeps no list of its
 * own and offers no second picker, so it cannot disagree with the switcher.
 * The page around it (sign-in prompt, loading, no-café guidance, non-owner
 * notice) belongs to Settings, so this renders the tab's contents only.
 */
export function TablesQrSettings() {
  const workspace = useWorkspace();
  const { signedIn, active } = workspace;
  // One resolution for the whole tab: the share rows and the QR panel read
  // the same answer, so they can never disagree (and the API sees one GET).
  const link = useRestaurantLink(active ? active.restaurantId : null);
  /**
   * The cards need one of the two table grants. The old Tables tab sat behind
   * exactly this gate in the nav; with the destination gone, the tab itself
   * has to hold the line, or a custom staff grant without either capability
   * would reach cards it could never open before.
   */
  const canUseCards = workspace.can("tables.print") || workspace.can("tables.link");

  if (!signedIn || !active) return null;

  if (!canUseCards) {
    return (
      <p className="rounded-2xl border border-line-200 bg-surface-base p-5 text-xs leading-5 text-ink-500">
        An owner prints this café’s table cards. Ask them for a card, or to grant you table access.
      </p>
    );
  }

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
