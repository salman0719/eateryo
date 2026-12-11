"use client";

import { RestaurantSettings } from "@/components/settings/restaurant-settings";
import { useNavigation } from "@/features/navigation/navigation-context";
import type { SettingsTab } from "@/features/navigation/routes";

/**
 * Settings: the one page the café is managed from, with a tab strip in place
 * of the old Tables tab. The tab lives in the URL hash, so the route is the
 * only owner of it (an old `/tables` link arrives already on the QR tab) and
 * a tab click writes it back the same way.
 */
export function SettingsPage() {
  const { route, navigate } = useNavigation();
  const tab: SettingsTab = route.screen === "settings" ? (route.tab ?? "general") : "general";
  return (
    <RestaurantSettings
      tab={tab}
      onTabChange={(next) =>
        // Replace, not push: tabs are sections of one page, so Back leaves
        // Settings instead of stepping through every tab the owner opened.
        navigate({ screen: "settings", tab: next }, { replace: true })
      }
    />
  );
}
