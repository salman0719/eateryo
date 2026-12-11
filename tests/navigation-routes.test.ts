import { describe, expect, it } from "vitest";

import {
  appRouteHref,
  menuIdFromPathname,
  parseAppRoute,
  sectionForScreen,
  signOutLandingRoute,
  unresolvableMenuMessage,
} from "../src/features/navigation/routes";

describe("application routes", () => {
  it("defaults the root and unknown paths to capture", () => {
    expect(parseAppRoute("https://eateryo.example/")).toEqual({ screen: "capture" });
    expect(parseAppRoute("https://eateryo.example/unknown")).toEqual({ screen: "capture" });
  });

  it("parses top-level screen paths", () => {
    expect(parseAppRoute("/menus")).toEqual({ screen: "library" });
    expect(parseAppRoute("/orders")).toEqual({ screen: "orders" });
    expect(parseAppRoute("/settings")).toEqual({ screen: "settings" });
    expect(parseAppRoute("/")).toEqual({ screen: "capture" });
  });

  it("lands an old /tables link on the Settings QR tab", () => {
    expect(parseAppRoute("/tables")).toEqual({ screen: "settings", tab: "tables-qr" });
  });

  it("reads the Settings tab from the hash, defaulting to General", () => {
    expect(parseAppRoute("/settings#tables-qr")).toEqual({ screen: "settings", tab: "tables-qr" });
    expect(parseAppRoute("/settings#account")).toEqual({ screen: "settings", tab: "account" });
    expect(parseAppRoute("/settings#nope")).toEqual({ screen: "settings", tab: "general" });
  });

  it("requires an id for a menu editor deep link", () => {
    expect(parseAppRoute("/menus/")).toEqual({ screen: "library" });
    expect(parseAppRoute("/menus/menu-1")).toEqual({
      screen: "editor",
      menuId: "menu-1",
      mode: "edit",
    });
    expect(parseAppRoute("/menus/menu-1/items/item-7")).toEqual({
      screen: "item",
      menuId: "menu-1",
      itemId: "item-7",
    });
  });

  it("gives each editor mode its own deep link", () => {
    expect(parseAppRoute("/menus/menu-1/reorder")).toEqual({
      screen: "editor",
      menuId: "menu-1",
      mode: "reorder",
    });
    // The in-editor Table QR mode is gone: menu pages never print cards.
    // A stale /qr link lands on the library, never a blank screen.
    expect(parseAppRoute("/menus/menu-1/qr")).toEqual({ screen: "library" });
    expect(parseAppRoute("/menus/menu-1/preview")).toEqual({
      screen: "editor",
      menuId: "menu-1",
      mode: "preview",
    });
    expect(parseAppRoute("/menus/menu-1/publish")).toEqual({
      screen: "editor",
      menuId: "menu-1",
      mode: "publish",
    });
    // Unknown editor sub-paths fall back to the library, never a blank screen.
    expect(parseAppRoute("/menus/menu-1/nope")).toEqual({ screen: "library" });
  });

  it("rejects malformed menu path encoding", () => {
    expect(menuIdFromPathname("/menus/%E0%A4%A")).toBeNull();
    expect(parseAppRoute("/menus/%E0%A4%A")).toEqual({ screen: "library" });
  });

  it("explains a dead publish link as a wrong-browser miss, not a deletion", () => {
    const message = unresolvableMenuMessage({ screen: "editor", menuId: "m-1", mode: "publish" });
    expect(message).toContain("without your draft");
    expect(message).toContain("original browser");
    expect(unresolvableMenuMessage({ screen: "editor", menuId: "m-1", mode: "edit" })).toContain(
      "deleted or moved"
    );
    expect(unresolvableMenuMessage({ screen: "library" })).toContain("deleted or moved");
  });

  it("lands on Capture only when a live session actually ends", () => {
    expect(signOutLandingRoute({ wasSignedIn: false, signedIn: false })).toBeNull();
    expect(signOutLandingRoute({ wasSignedIn: true, signedIn: true })).toBeNull();
    expect(signOutLandingRoute({ wasSignedIn: true, signedIn: false })).toEqual({
      screen: "capture",
    });
  });

  it("keeps an open menu under My menus in the sidebar", () => {
    expect(sectionForScreen("capture")).toBe("capture");
    expect(sectionForScreen("editor")).toBe("library");
    expect(sectionForScreen("item")).toBe("library");
    expect(sectionForScreen("settings")).toBe("settings");
  });

  it("round-trips every supported route and URL-encodes menu ids", () => {
    const routes = [
      { screen: "capture" },
      { screen: "library" },
      { screen: "orders" },
      { screen: "settings" },
      { screen: "settings", tab: "tables-qr" } as const,
      { screen: "editor", menuId: "menu id/&1", mode: "edit" },
      { screen: "editor", menuId: "menu id/&1", mode: "reorder" },
      { screen: "editor", menuId: "menu id/&1", mode: "preview" },
      { screen: "editor", menuId: "menu id/&1", mode: "publish" },
      { screen: "item", menuId: "menu id/&1", itemId: "item /&2" },
    ] as const;
    for (const route of routes) {
      expect(parseAppRoute(appRouteHref(route))).toEqual(route);
    }
  });
});
