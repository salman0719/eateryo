"use client";

import { useMemo } from "react";

import { useConfirm } from "@/components/ui/confirm-dialog";
import { StatusChip } from "@/components/ui/status-chip";
import { useCafeAddressRoot } from "@/components/tables/cafe-address-field";

import { Skeleton } from "@/components/ui/skeleton";
import { suggestCafeAddress } from "@/features/tables/cafe-address";
import type { MenuDocument } from "@/features/menu/schema";
import {
  MENU_CHANGE_LABEL,
  MENU_CHANGE_ORDER,
  summarizeMenuChanges,
  type MenuChangeKind,
  type MenuChangeSummary,
} from "@/features/publishing/changes";
import type { PublicationStatus } from "@/features/publishing/schema";

/**
 * The publish surface.
 *
 * Publishing means one thing: this menu becomes orderable at the café's
 * tables. There is no menu page to open, link, or share, so the panel shows
 * no URL, no QR code and no view count — a table card is the only way in.
 *
 * It never overstates the state of things — "Ordering open" only when table
 * ordering actually offers the menu, an explicit warning when draft edits are
 * not in the live snapshot yet, and a plain "Not published" when the row is
 * reserved but nothing is served. Publishing needs an account, so signed-out
 * owners get an explanation and a sign-in link instead of a dead button.
 */

export interface PublishingControls {
  /** Null = never published; `loaded` distinguishes that from "still loading". */
  status: PublicationStatus | null;
  loaded: boolean;
  busy: boolean;
  error: string | null;
  /** Whether this menu exists in the signed-in account (required to publish). */
  /**
   * Whether this menu exists in the signed-in account (required to publish).
   * Null while the account's menu list has not answered: the panel then says
   * it is checking rather than offering to create a café the account may
   * already have (003).
   */
  inAccount: boolean | null;
  /**
   * True when the account's menu read failed, so `inAccount: null` means
   * "couldn't check" rather than "still checking". The café-creating setup
   * flow stays off in that state — it would mint tenancy on a guess (007).
   */
  accountCheckFailed?: boolean;
  /** Re-runs the account read; the panel returns to its placeholders. */
  onRetryAccountCheck?: () => void;
  /**
   * The snapshot diners see right now, read only when the draft is ahead of
   * it. Null until read — `liveDocState` says whether that is still pending,
   * impossible, or failed.
   */
  liveDoc: MenuDocument | null;
  liveDocState: "idle" | "loading" | "ready" | "error";
  /**
   * The café's live address slug, or null when it has none yet. Publishing a
   * menu without one assigns a free address from the café name, so the panel
   * shows the result here instead of leaving it unseen.
   */
  cafeSlug?: string | null;
  /** Opens Settings → General, where the café address can be changed. */
  onOpenSettings?: () => void;
  onPublish: () => void;
  onUnpublish: () => void;
}

interface PublishPanelProps {
  signedIn: boolean;
  controls: PublishingControls;
  /** The draft being edited, diffed against the live snapshot. */
  draftDoc: MenuDocument;
  /** Opens the R1 publish wizard for a menu that is not in the account yet. */
  onStartWizard?: () => void;
  /** The café's name, used to show the address suggestion before the first publish. */
  restaurantName?: string | null;
}

/**
 * A change line's counts. Kinds whose label is a noun take a singular when
 * the count is one — "1 option", not "1 options"; the adjective kinds
 * ("2 repriced") read as the fragment they always have.
 */
const CHANGE_NOUNS: Partial<Record<MenuChangeKind, [string, string]>> = {
  photo: ["photo", "photos"],
  labels: ["label", "labels"],
  options: ["option", "options"],
  category: ["section", "sections"],
  title: ["title", "titles"],
  currency: ["currency", "currencies"],
  description: ["description", "descriptions"],
  availability: ["status", "statuses"],
};

function formatChangeCount(count: number, kind: MenuChangeKind): string {
  const nouns = CHANGE_NOUNS[kind];
  if (nouns) return `${count} ${count === 1 ? nouns[0] : nouns[1]}`;
  return `${count} ${MENU_CHANGE_LABEL[kind]}`;
}

/** Draft edits exist that diners do not see yet. */
function needsPublishOf(status: PublicationStatus | null): boolean {
  return status?.isLive === true && status.hasUnpublishedChanges;
}

/** What the one button on this surface does, in the owner's words. */
function publishLabelOf(status: PublicationStatus | null): string {
  if (!status?.isLive) return "Publish for ordering";
  return needsPublishOf(status) ? "Publish changes" : "Republish";
}

function StatusPill({ status }: { status: PublicationStatus | null }) {
  if (!status) {
    return <StatusChip>Not published</StatusChip>;
  }
  if (!status.isLive) {
    return <StatusChip tone="warning">Ordering paused</StatusChip>;
  }
  return <StatusChip tone="success">Ordering open</StatusChip>;
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * What publishing changes would alter, compared with what diners see now.
 *
 * A counts line plus an expandable list, not a second menu: the owner's
 * question is "what am I about to push?", and two phone-sized menus side by
 * side are unreadable. When the comparison cannot be made, say so quietly —
 * the amber warning above still tells the truth either way.
 */
function ChangeList({
  summary,
  state,
}: {
  summary: MenuChangeSummary | null;
  state: PublishingControls["liveDocState"];
}) {
  // A skeleton is for a comparison that has never arrived. Re-reading the live
  // snapshot for the same menu (entering the preview refreshes it) keeps the
  // last answer on screen: swapping a rendered "1 repriced" for placeholders
  // and back reads as if the answer had been withdrawn.
  if (state === "loading" && !summary) {
    return (
      <div role="status" aria-busy="true" className="mt-2 flex flex-col gap-2">
        <span className="sr-only">Comparing your draft with what diners see…</span>
        <Skeleton className="h-3 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    );
  }

  if (state === "error") {
    return (
      <p className="mt-2 text-xs leading-5 text-ink-600">
        Could not compare this with what diners see right now. The warning above still applies.
      </p>
    );
  }

  if (!summary) return null;

  if (summary.rows.length === 0) {
    // Only what the comparison can prove: it covers names, prices, photos,
    // availability, descriptions, labels and ordering — not every stored
    // detail. Claiming diners "see nothing different" would be a guess.
    return (
      <p className="mt-2 text-xs leading-5 text-ink-600">
        Nothing diners would notice changed since the last publish — the save only touched details
        this summary does not compare, like review notes or import metadata.
      </p>
    );
  }

  const counts = MENU_CHANGE_ORDER.filter((kind) => summary.counts[kind] > 0).map((kind) =>
    formatChangeCount(summary.counts[kind], kind)
  );

  return (
    <div className="mt-2">
      <p className="text-xs font-semibold text-ink-700">
        Since you last published: {counts.join(" · ")}
      </p>
      <details className="group mt-1">
        <summary className="cursor-pointer text-xs font-medium text-accent-800 underline hover:text-accent-900">
          {/* The label names the next move, not the current state: shut it
              offers the list, open it offers the way back. Both are in the
              DOM and the <details> element's own state picks one, so the
              summary stays a real disclosure with nothing to keep in sync. */}
          <span className="group-open:hidden">Show details</span>
          <span className="hidden group-open:inline">Hide details</span>
        </summary>
        <ul className="mt-2 max-h-56 divide-y divide-line-100 overflow-y-auto rounded-xl border border-line-200">
          {summary.rows.map((row, index) => (
            <li
              key={`${row.kind}:${row.name}:${index}`}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-1.5 text-xs"
            >
              <span className="min-w-0 font-medium text-ink-900">{row.name}</span>
              <span className="text-right text-ink-500">
                {row.detail
                  ? `${MENU_CHANGE_LABEL[row.kind]} · ${row.detail}`
                  : MENU_CHANGE_LABEL[row.kind]}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function PublishPanel({
  signedIn,
  controls,
  draftDoc,
  onStartWizard,
  restaurantName = null,
}: PublishPanelProps) {
  const { confirm, dialog } = useConfirm();
  const {
    status,
    loaded,
    busy,
    error,
    inAccount,
    accountCheckFailed = false,
    onRetryAccountCheck,
    liveDoc,
    liveDocState,
    cafeSlug = null,
    onOpenSettings,
    onPublish,
    onUnpublish,
  } = controls;
  const addressRoot = useCafeAddressRoot();
  const addressSuggestion = restaurantName ? suggestCafeAddress(restaurantName) : "";
  /**
   * A café with no address yet must confirm one before its first publish,
   * the same way the publish form does — never a silent derived address.
   * Without a wizard to open, the server keeps its derive-from-name rule.
   */
  const needsAddressStep = loaded && !cafeSlug && status?.isLive !== true && Boolean(onStartWizard);
  const needsPublish = needsPublishOf(status);
  const summary = useMemo(
    () => (liveDoc ? summarizeMenuChanges(liveDoc, draftDoc) : null),
    [liveDoc, draftDoc]
  );
  const publishLabel = publishLabelOf(status);

  if (!signedIn) {
    return (
      <div className="rounded-2xl border border-line-200 bg-surface-base p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink-900">Table ordering</h3>
          <StatusPill status={null} />
        </div>
        <p className="mt-2 text-xs leading-5 text-ink-600">
          Publishing puts this menu on your tables: diners scan a table card, pick items, and the
          order lands on your board. Sign in inside the flow and your draft stays in this browser.
        </p>
        {onStartWizard ? (
          <button
            type="button"
            onClick={onStartWizard}
            className="mt-3 rounded-full bg-accent-700 px-4 py-1.5 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
          >
            Set up table ordering
          </button>
        ) : (
          <a
            href="/sign-in"
            className="mt-3 inline-block text-xs font-medium text-accent-800 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
          >
            Sign in to publish (free while the promotion lasts)
          </a>
        )}
      </div>
    );
  }

  if (inAccount === null && accountCheckFailed) {
    return (
      <div className="rounded-2xl border border-line-200 bg-surface-base p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink-900">Table ordering</h3>
          <StatusChip>Not checked</StatusChip>
        </div>
        <p className="mt-2 text-xs leading-5 text-ink-600">
          We couldn&apos;t check your account just now, so we can&apos;t tell whether this menu is
          already there. Nothing here changed — try again in a moment.
        </p>
        {onRetryAccountCheck && (
          <button
            type="button"
            onClick={onRetryAccountCheck}
            className="mt-3 rounded-full border border-line-300 px-4 py-1.5 text-xs font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  if (inAccount === null) {
    return (
      <div className="rounded-2xl border border-line-200 bg-surface-base p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink-900">Table ordering</h3>
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <div role="status" aria-busy="true" className="mt-3 flex flex-col gap-2">
          <span className="sr-only">
            Checking whether this menu is on your account. Publishing opens here once that answers.
          </span>
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      </div>
    );
  }

  if (!inAccount) {
    return (
      <div className="rounded-2xl border border-line-200 bg-surface-base p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink-900">Table ordering</h3>
          <StatusPill status={status} />
        </div>
        <p className="mt-2 text-xs leading-5 text-ink-600">
          This menu is still only in this browser. One step adds it to your account and makes it
          orderable at your tables — we create your café if you don&apos;t have one yet.
        </p>
        {onStartWizard && (
          <button
            type="button"
            onClick={onStartWizard}
            className="mt-3 rounded-full bg-accent-700 px-4 py-1.5 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
          >
            Set up table ordering
          </button>
        )}
        {error && (
          <p
            role="alert"
            className="mt-2 rounded-xl bg-danger-50 px-3 py-2 text-xs text-danger-800"
          >
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line-200 bg-surface-base p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-ink-900">Table ordering</h3>
        <StatusPill status={status} />
      </div>

      {!loaded && (
        <div role="status" aria-busy="true" className="mt-2 flex flex-col gap-2">
          <span className="sr-only">Checking whether this menu is being served…</span>
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      )}

      {/* A read that failed is not "never published": the error below is the
          only claim this panel may make until the status actually answers. */}
      {loaded && !status && !error && (
        <p className="mt-2 text-xs leading-5 text-ink-600">
          This menu has never been published. Publishing makes it orderable at your tables — print a
          table card from Settings → Tables & QR and diners can order from it.
        </p>
      )}

      {status && (
        <div className="mt-2 flex flex-col gap-2">
          {!status.isLive && (
            <p className="text-xs leading-5 text-ink-600">
              This menu is not being served right now, so table cards skip it. Publishing again puts
              it back on your tables.
            </p>
          )}

          {status.isLive && status.publishedAt && (
            <p className="text-xs text-ink-500">Published {formatDate(status.publishedAt)}</p>
          )}

          {needsPublish && (
            <>
              <p
                role="status"
                className="rounded-xl border border-info-200 bg-info-50 px-3 py-2 text-xs leading-5 text-info-900"
              >
                Draft changes are not on your tables yet — diners still see the last published
                version until you press “Publish changes”.
              </p>
              <ChangeList summary={summary} state={liveDocState} />
            </>
          )}
        </div>
      )}

      {loaded && cafeSlug && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-200 bg-surface-50 px-3 py-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
              Café address
            </p>
            <p className="mt-0.5 text-xs font-semibold break-all text-ink-900">
              {cafeSlug}.{addressRoot}
            </p>
          </div>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 rounded-full border border-line-300 bg-surface-base px-2.5 py-1 text-xs font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
            >
              Change in Settings
            </button>
          )}
        </div>
      )}

      {loaded && !cafeSlug && (needsAddressStep || addressSuggestion) && (
        <p className="mt-2 text-xs leading-5 text-ink-600">
          {needsAddressStep ? (
            <>
              Publishing asks you to confirm your café address first — it goes on your table cards
              and share links.
              {addressSuggestion ? (
                <>
                  {" "}
                  We suggest{" "}
                  <span className="font-medium text-ink-800">
                    {addressSuggestion}.{addressRoot}
                  </span>
                  , and you can edit it.
                </>
              ) : null}
            </>
          ) : (
            <>
              Your café address is picked from the café name when you publish, like{" "}
              <span className="font-medium text-ink-800">
                {addressSuggestion}.{addressRoot}
              </span>
              . You can change it in Settings later.
            </>
          )}
        </p>
      )}

      {/*
        One row, one edge each: the primary action on the right, the
        reversible Unpublish opposite it. Stacked, they cost a phone a whole
        row above the page it came to look at.

        Neither button shrinks or wraps: at 320px the pair is ~190px inside a
        288px card, so `shrink-0` and `whitespace-nowrap` keep two buttons on
        one line instead of one button squeezed into two words per line.
      */}
      {loaded && (
        <div className="mt-3 flex items-center justify-between gap-2">
          {status?.isLive && (
            <button
              type="button"
              onClick={async () => {
                const ok = await confirm({
                  message:
                    "Unpublish this menu? Table cards stop offering it, though the menu and its address stay reserved.",
                  confirmLabel: "Unpublish",
                  destructive: false,
                });
                if (ok) onUnpublish();
              }}
              disabled={busy}
              className="shrink-0 rounded-full border border-line-300 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-ink-600 transition-colors hover:border-danger-300 hover:text-danger-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 sm:px-3"
            >
              {busy ? "Working…" : "Unpublish"}
            </button>
          )}
          <button
            type="button"
            onClick={() => (needsAddressStep && onStartWizard ? onStartWizard() : onPublish())}
            disabled={busy}
            className="ml-auto shrink-0 rounded-full bg-accent-700 px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-on-accent transition-colors hover:bg-accent-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 sm:px-3"
          >
            {busy ? "Publishing…" : publishLabel}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 rounded-xl bg-danger-50 px-3 py-2 text-xs text-danger-800">
          {error}
        </p>
      )}
      {dialog}
    </div>
  );
}
