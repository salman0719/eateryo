/**
 * The onboarding checklist: extract → review → publish → choose the café
 * address → print table cards → first order.
 *
 * Every step except printing is derived from real server state. Printing is
 * the exception — the server cannot see a printer — so that step is marked
 * `manual` and the browser remembers the tick, labelled as such. A checklist
 * that claims "done" for something we did not observe would be a lie.
 */

import type { LaunchSnapshot } from "./schema";

export const LAUNCH_STEP_IDS = [
  "extract",
  "review",
  "publish",
  "address",
  "cards",
  "order",
] as const;

export type LaunchStepId = (typeof LAUNCH_STEP_IDS)[number];

export interface LaunchStep {
  id: LaunchStepId;
  title: string;
  /** What to do, in the owner's words. */
  guidance: string;
  /** Derived from server state, or ticked by the owner when `manual`. */
  done: boolean;
  /** True when only the browser can know this happened. */
  manual: boolean;
  /** Current state, e.g. "3 items still need a price". */
  detail: string;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** The snapshot of an account we have not read — every step is still open. */
const NOTHING_YET: LaunchSnapshot = {
  menuCount: 0,
  publishedCount: 0,
  orderCount: 0,
  hasCafeAddress: false,
  unpricedItems: 0,
  reviewNotes: 0,
  unreadableMenus: 0,
};

export function launchSteps(snapshot: LaunchSnapshot): LaunchStep[] {
  const hasMenu = snapshot.menuCount > 0;
  const reviewed = hasMenu && snapshot.unpricedItems === 0 && snapshot.reviewNotes === 0;
  const published = snapshot.publishedCount > 0;
  const reviewLeft = snapshot.unpricedItems + snapshot.reviewNotes;

  return [
    {
      id: "extract",
      title: "Turn a menu photo into a draft",
      guidance: "Upload or photograph your menu — one to four pages at a time.",
      done: hasMenu,
      manual: false,
      detail: hasMenu ? `${plural(snapshot.menuCount, "menu")} in your account` : "No menus yet",
    },
    {
      id: "review",
      title: "Check names and prices",
      guidance: "Fix anything the AI was unsure about. Nothing is published from this step.",
      done: reviewed,
      manual: false,
      detail: !hasMenu
        ? "Starts after your first extraction"
        : reviewLeft === 0
          ? "Every item has a price and no open review notes"
          : `${plural(reviewLeft, "item")} still need a look`,
    },
    {
      id: "publish",
      title: "Publish the menu",
      guidance:
        "Publishing makes the menu orderable at your tables. The first publish also creates the café if you own none.",
      done: published,
      manual: false,
      detail: published ? "Offered at your table cards" : "Not published yet",
    },
    {
      id: "address",
      title: "Choose your café address",
      guidance:
        "Chosen on the publish form, beside the café name (or later in Settings → General). It goes on your table cards and share links.",
      done: snapshot.hasCafeAddress,
      manual: false,
      detail: snapshot.hasCafeAddress
        ? "Your café address is live"
        : published
          ? "No address chosen yet"
          : "Chosen with the café name on the publish form",
    },
    {
      id: "cards",
      title: "Print the table cards",
      guidance:
        "Open Settings → Tables & QR and print one card per table; each card covers every open menu.",
      done: false,
      manual: true,
      detail: !published
        ? "Publish the menu and choose the café address first"
        : !snapshot.hasCafeAddress
          ? "Needs the café address first"
          : "Tick this on the device you printed from — we can't see your printer",
    },
    {
      id: "order",
      title: "Take your first table order",
      guidance: "Scan a table card and send an order — it lands on your board in a few seconds.",
      done: snapshot.orderCount > 0,
      manual: false,
      detail:
        snapshot.orderCount > 0
          ? `${plural(snapshot.orderCount, "order")} received`
          : "No orders yet",
    },
  ];
}

/**
 * The same steps before an account is read, so the signed-out launch
 * page can show the whole process instead of only a sign-in prompt. Nothing
 * is ticked: a step is done when the server sees it, and there is no server
 * answer yet. The surfaces using this hide each step's `detail`, which would
 * otherwise describe an account that does not exist.
 */
export function previewLaunchSteps(): LaunchStep[] {
  return launchSteps(NOTHING_YET);
}

/** Steps the server can verify (the manual ones are excluded). */
export function verifiedProgress(steps: readonly LaunchStep[]): {
  done: number;
  total: number;
} {
  const verified = steps.filter((step) => !step.manual);
  return { done: verified.filter((step) => step.done).length, total: verified.length };
}
