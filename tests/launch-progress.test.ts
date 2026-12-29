import { describe, expect, it } from "vitest";

import { launchProgress } from "@/features/launch/progress";
import type { LaunchSnapshot } from "@/features/launch/schema";

function snapshot(overrides: Partial<LaunchSnapshot> = {}): LaunchSnapshot {
  return {
    menuCount: 0,
    publishedCount: 0,
    orderCount: 0,
    hasCafeAddress: false,
    unpricedItems: 0,
    reviewNotes: 0,
    unreadableMenus: 0,
    ...overrides,
  };
}

describe("launchProgress", () => {
  it("counts the manual print step among the six", () => {
    expect(launchProgress(snapshot(), false)).toEqual({ done: 0, total: 6, complete: false });
  });

  it("leaves the checklist open when every server step is done but cards are unticked", () => {
    const progress = launchProgress(
      snapshot({ menuCount: 1, publishedCount: 1, orderCount: 1, hasCafeAddress: true }),
      false
    );
    expect(progress).toEqual({ done: 5, total: 6, complete: false });
  });

  it("completes only once the table cards are ticked too", () => {
    const progress = launchProgress(
      snapshot({ menuCount: 1, publishedCount: 1, orderCount: 1, hasCafeAddress: true }),
      true
    );
    expect(progress).toEqual({ done: 6, total: 6, complete: true });
  });

  it("keeps the café address step open until the café has an address", () => {
    const progress = launchProgress(
      snapshot({ menuCount: 1, publishedCount: 1, orderCount: 1 }),
      true
    );
    expect(progress).toEqual({ done: 5, total: 6, complete: false });
  });

  it("keeps the review step open while items are unpriced or flagged", () => {
    const progress = launchProgress(
      snapshot({
        menuCount: 1,
        publishedCount: 1,
        orderCount: 1,
        hasCafeAddress: true,
        unpricedItems: 2,
      }),
      true
    );
    expect(progress).toEqual({ done: 5, total: 6, complete: false });
  });
});
