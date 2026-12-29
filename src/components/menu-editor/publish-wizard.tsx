"use client";

import { useEffect, useMemo, useState } from "react";

import { MagicLinkForm } from "@/components/auth/magic-link-form";
import { DinerThemeProvider } from "@/components/order/diner-theme";
import { OrderPagePreview } from "@/components/order/order-page-preview";
import {
  CafeAddressField,
  useCafeAddressRoot,
  type CafeAddressFieldStatus,
} from "@/components/tables/cafe-address-field";
import { ShareLinks } from "@/components/tables/share-links";
import { JourneySteps } from "@/components/ui/journey-steps";
import { Skeleton } from "@/components/ui/skeleton";
import { PhoneFrame } from "@/components/ui/phone-frame";
import type { MenuDocument } from "@/features/menu/schema";
import { SyncError } from "@/features/menus/sync";
import { PUBLISH_STEP_INDEX } from "@/features/onboarding/journey";
import { fetchPublication } from "@/features/publishing/client";
import type { PublicationStatus } from "@/features/publishing/schema";
import { publishMenuWithSetup } from "@/features/publishing/setup-client";
import type { PublishSetupResult } from "@/features/publishing/setup-schema";
import {
  clearWizardLinkSent,
  clearWizardState,
  defaultWizardState,
  forgetPublishJourney,
  hasPublishJourney,
  loadWizardLinkSent,
  loadWizardState,
  publishWizardPath,
  resolveWizardRestaurant,
  saveWizardLinkSent,
  saveWizardState,
  wizardCafeAddress,
  type PublishWizardState,
} from "@/features/publishing/wizard-state";
import { suggestCafeAddress } from "@/features/tables/cafe-address";
import { useRestaurantLink } from "@/features/tables/use-restaurant-link";
import { renameRestaurant, type RestaurantOption } from "@/features/tenancy/client";

import { AvailabilityPanel } from "./availability-panel";

function errorCopy(error: unknown): string {
  if (error instanceof SyncError) {
    switch (error.code) {
      case "unauthorized":
        return "Your sign-in expired. Sign in again — your draft is still in this browser.";
      case "forbidden":
        return "Only the owner of this restaurant can publish its menus.";
      case "not_found":
        return "This menu is no longer in your account. Reopen it from My menus and try again.";
      case "invalid":
        return error.message;
      case "slug_taken":
        // The server names what is taken: the café address or the menu link.
        return error.message || "That address is already used. Try another.";
      default:
        return "Could not reach the server. Your draft is safe in this browser — try again.";
    }
  }
  return "Something went wrong. Your draft is safe in this browser.";
}

function WizardSkeleton() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">Preparing your tables…</span>
      <Skeleton className="h-8 w-64" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-2xl border border-line-200 bg-surface-base p-5">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-3 h-9 w-full" />
          <Skeleton className="mt-2 h-9 w-full" />
          <Skeleton className="mt-4 h-10 w-40 rounded-full" />
        </div>
        <Skeleton className="h-[420px] rounded-[2.4rem]" />
      </div>
    </div>
  );
}

/**
 * The publish form's actions: the primary submit plus an optional quiet exit.
 * Split out so the matrix — skip shown only when offered — is pinned without
 * mounting the wizard's reads.
 */
export function PublishActions({
  busy,
  canSubmit,
  onPublish,
  onSkip,
}: {
  busy: boolean;
  canSubmit: boolean;
  onPublish: () => void;
  /** When offered the form also lets a signed-in owner walk away unpublished. */
  onSkip?: () => void;
}) {
  return (
    <div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <button
          type="button"
          onClick={onPublish}
          disabled={!canSubmit}
          className="w-full rounded-full bg-accent-700 px-6 py-3 text-base font-semibold text-on-accent transition-colors hover:bg-accent-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 sm:w-auto"
        >
          {busy ? "Publishing…" : "Publish my menu"}
        </button>
        {onSkip && (
          <button
            type="button"
            onClick={onSkip}
            disabled={busy}
            className="w-full rounded-full border border-line-300 bg-surface-base px-6 py-3 text-base font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 sm:w-auto"
          >
            Skip for now
          </button>
        )}
      </div>
      <p className="mt-2 text-xs text-ink-500">
        Free while the promotion lasts. The draft is saved before anything is sent.
        {onSkip ? " Skipping keeps the draft — publish it later from the editor." : null}
      </p>
    </div>
  );
}

interface PublishWizardProps {
  doc: MenuDocument;
  signedIn: boolean;
  sessionPending: boolean;
  /** The signed-in account's id; null while signed out. */
  accountKey: string | null;
  /** Restaurants the caller owns; staff-only restaurants never appear here. */
  ownedRestaurants: RestaurantOption[];
  /** True until the owned-restaurant lookup settles. */
  restaurantsLoading: boolean;
  /** The shell updates its account/menu state from this result. */
  onPublished: (result: PublishSetupResult) => void;
  /** The café was renamed on this form; the shell files the new name. */
  onRestaurantRenamed: (restaurant: RestaurantOption) => void;
  onBack: () => void;
  onOpenTables: () => void;
  /** Opens Settings → General, where a live café address can be changed. */
  onOpenSettings?: () => void;
  onOpenEditor: () => void;
  /**
   * Signed-in escape hatch: the draft is already saved, so the owner may
   * walk away and publish later. Absent where no onwards screen exists.
   */
  onSkip?: () => void;
  /** False inside capture, where the rail above is already the journey. */
  showJourney?: boolean;
  /** Where back goes depends on the host screen, so it is named there. */
  backLabel?: string;
}

/**
 * The publish stop — the third and last step of onboarding, and the R1 publish
 * wizard.
 *
 * Capture mounts it as the stop after review, under the same rail, so pressing
 * Publish finishes the journey on the screen it was walked on. Its own URL
 * (`/menus/:id/publish`) still renders it, because that is where the magic
 * link returns a signed-out owner; there it carries its own tracker, while in
 * capture the rail already does (`showJourney`). A menu opened straight from
 * My menus has no journey marker, so it gets a plain heading instead of a
 * tracker it did not just walk.
 *
 * The draft is already saved in IndexedDB, so signing in is a gate inside this
 * stop, not a way out of it: the emailed link returns to this exact URL and
 * the short form is restored from localStorage. One submit then creates the
 * restaurant only when the owner has none, attaches the menu and publishes
 * the snapshot.
 *
 * The success screen sells the right payoff: the menu is orderable at the
 * tables, reached through printed table cards. There is no menu page and no
 * link, so none is offered.
 */
export function PublishWizard({
  doc,
  signedIn,
  sessionPending,
  accountKey,
  ownedRestaurants,
  restaurantsLoading,
  onPublished,
  onRestaurantRenamed,
  onBack,
  onOpenTables,
  onOpenSettings,
  onOpenEditor,
  onSkip,
  showJourney = true,
  backLabel = "← Back to editing",
}: PublishWizardProps) {
  const addressRoot = useCafeAddressRoot();
  const fallback = useMemo(() => defaultWizardState(doc), [doc]);
  const [form, setForm] = useState<PublishWizardState>(() => loadWizardState(doc.id, fallback));
  /** Opened from the review screen, so the three-stop journey continues here. */
  const [continuesJourney] = useState(() => hasPublishJourney(doc.id));
  // A link requested earlier restores its panel after reloads and returns.
  const initialLinkSent = useMemo(() => loadWizardLinkSent(doc.id), [doc.id]);
  const publicationKey = `${accountKey ?? "anonymous"}:${doc.id}`;
  /** Which account+menu the publication state belongs to. */
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [published, setPublished] = useState<PublicationStatus | null>(null);
  const [submitResult, setSubmitResult] = useState<PublishSetupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHours, setShowHours] = useState(false);
  /** The café name is confirmed by default; "Change" reveals the field. */
  const [nameEditing, setNameEditing] = useState(false);
  /** An owner of one café can rename it here; Settings holds the same control. */
  const [renameEditing, setRenameEditing] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  useEffect(() => {
    saveWizardState(doc.id, form);
  }, [doc.id, form]);

  // A signed-in owner has no pending link: forget the stored request so a
  // later sign-out never resurrects a dead "check your email" panel.
  // Storage only, no state — nothing here can loop or flash.
  useEffect(() => {
    if (signedIn) clearWizardLinkSent(doc.id);
  }, [signedIn, doc.id]);

  // A reload after publishing (or opening a menu that is already live) must
  // show the success screen rather than a fresh publish form. `checkedFor`
  // tracks the answer per account+menu, so a stale success never renders
  // while another account's publication is still being read.
  useEffect(() => {
    if (!signedIn || !accountKey) return;
    let cancelled = false;
    void fetchPublication(doc.id)
      .then((status) => {
        if (cancelled) return;
        setPublished(status?.isLive ? status : null);
        setCheckedFor(publicationKey);
      })
      .catch(() => {
        // A 404 is normal for a browser-only draft; the form still works.
        if (!cancelled) {
          setPublished(null);
          setCheckedFor(publicationKey);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accountKey, doc.id, publicationKey, signedIn]);

  const choice = resolveWizardRestaurant(form, ownedRestaurants);
  /** A café we can name confidently: the field stays hidden until asked. */
  const confirmedName = choice.kind === "create" ? choice.name : "";
  const nameFieldVisible = nameEditing || confirmedName === "";
  const chosenRestaurant =
    choice.kind === "existing"
      ? (ownedRestaurants.find((restaurant) => restaurant.id === choice.id) ?? null)
      : null;
  /** The single café this account owns, when there is exactly one. */
  const onlyOwned = ownedRestaurants.length === 1 ? (ownedRestaurants[0] ?? null) : null;
  /**
   * Read the chosen café's address live as well as from the account list: a
   * just-claimed address may not have reached the list yet, and showing the
   * form again would suggest the café's own address as taken.
   */
  const chosenLink = useRestaurantLink(choice.kind === "existing" ? choice.id : null);
  /** The live address of the café being published under; null when it has none. */
  const liveAddress =
    chosenLink.status === "live"
      ? chosenLink.slug
      : chosenLink.status === "unclaimed"
        ? null
        : (chosenRestaurant?.slug ?? null);
  /** A new café or one without an address picks one on this form. */
  const needsAddress =
    choice.kind === "create" || (choice.kind === "existing" && liveAddress === null);
  const addressName = choice.kind === "create" || choice.kind === "existing" ? choice.name : "";
  const addressSuggestion = suggestCafeAddress(addressName);
  const addressValue = needsAddress
    ? wizardCafeAddress({
        restaurantName: addressName,
        restaurantSlug: form.restaurantSlug,
        addressEdited: form.addressEdited,
      })
    : "";
  /** The last reported field status, keyed by the value it belongs to. */
  const [addressCheck, setAddressCheck] = useState<{
    value: string;
    status: CafeAddressFieldStatus;
  }>({ value: "", status: "checking" });
  const addressReady =
    !needsAddress || (addressCheck.value === addressValue && addressCheck.status === "ok");
  const checking = signedIn && checkedFor !== publicationKey;
  const canSubmit =
    signedIn &&
    !sessionPending &&
    !restaurantsLoading &&
    !checking &&
    !busy &&
    (choice.kind === "existing" || choice.kind === "create") &&
    addressReady;

  function update(patch: Partial<PublishWizardState>) {
    setForm((current) => ({ ...current, ...patch }));
    setError(null);
  }

  function startRename(name: string) {
    setRenameValue(name);
    setRenameError(null);
    setRenameEditing(true);
  }

  async function handleRenameCafe() {
    if (!onlyOwned || renameBusy) return;
    const next = renameValue.trim();
    if (!next) return;
    if (next === onlyOwned.name) {
      setRenameEditing(false);
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      const updated = await renameRestaurant(onlyOwned.id, next);
      onRestaurantRenamed(updated);
      setRenameEditing(false);
    } catch {
      setRenameError("Could not rename the café. Try again.");
    } finally {
      setRenameBusy(false);
    }
  }

  async function handlePublish() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const result = await publishMenuWithSetup(doc.id, {
        doc,
        ...(choice.kind === "existing"
          ? { restaurantId: choice.id }
          : choice.kind === "create"
            ? { restaurantName: choice.name }
            : {}),
        ...(needsAddress && addressValue ? { restaurantSlug: addressValue } : {}),
      });
      setPublished(result.publication);
      setSubmitResult(result);
      clearWizardState(doc.id);
      forgetPublishJourney(doc.id);
      onPublished(result);
    } catch (publishError) {
      setError(errorCopy(publishError));
    } finally {
      setBusy(false);
    }
  }

  if (sessionPending || (signedIn && checking)) return <WizardSkeleton />;

  if (signedIn && published?.isLive) {
    const restaurantName =
      submitResult?.restaurant.name ??
      ownedRestaurants.find((restaurant) => restaurant.id === published.restaurantId)?.name ??
      null;
    const successBrand =
      ownedRestaurants.find((restaurant) => restaurant.id === published.restaurantId) ?? null;
    /** The café address that is live now (chosen on the form or already set). */
    const liveSlug = submitResult?.restaurant.slug ?? successBrand?.slug ?? null;

    return (
      <div className="flex w-full flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold tracking-wide text-warning-800 uppercase">
              {submitResult?.created.menu ? "First menu published" : "Published for ordering"}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
              Your menu is live for your tables
            </h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-600">
              {submitResult?.created.restaurant
                ? `We created “${submitResult.restaurant.name}” for you — rename it in Settings whenever you like. `
                : ""}
              Diners scan a table card and order from this menu; orders land on your board. Your
              café address is where those cards and your share links point.
            </p>
          </div>
          {/* After a capture publish the review is gone (the shell clears the
              capture on success), so a "Back to review" button would land on
              the empty capture start. The success already offers Keep editing
              and Tables; only editing-host back targets survive here. */}
          {backLabel !== "← Back to review" && (
            <button
              type="button"
              onClick={onBack}
              className="rounded-full border border-line-300 px-3 py-1.5 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
            >
              {backLabel}
            </button>
          )}
        </div>

        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line-200 bg-surface-base p-5">
            {liveSlug && (
              <div className="rounded-xl border border-line-200 bg-surface-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
                      Your café address
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-ink-900">
                      {liveSlug}.{addressRoot}
                    </p>
                  </div>
                  <span className="rounded-full border border-success-300 bg-success-50 px-2 py-0.5 text-[11px] font-semibold text-success-800">
                    Live
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-ink-600">
                  This is the address on your table cards and share links.
                </p>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="mt-2 rounded-full border border-line-300 bg-surface-base px-3 py-1 text-xs font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                  >
                    Change address in Settings
                  </button>
                )}
              </div>
            )}

            {liveSlug && restaurantName && (
              <ShareLinks slug={liveSlug} restaurantName={restaurantName} />
            )}

            <div className="rounded-xl border border-line-200 bg-surface-50 p-4">
              <h2 className="text-sm font-semibold text-ink-900">Next: print a table card</h2>
              <p className="mt-1 text-xs leading-5 text-ink-600">
                One QR per table — each card orders for its table across every open menu. They print
                from Settings → Tables &amp; QR.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onOpenTables}
                  className="rounded-full bg-accent-700 px-4 py-1.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                >
                  Add tables &amp; print QR codes
                </button>
                <button
                  type="button"
                  onClick={() => setShowHours((value) => !value)}
                  aria-expanded={showHours}
                  className="rounded-full border border-line-300 bg-surface-base px-4 py-1.5 text-sm font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                >
                  {showHours ? "Hide opening hours" : "Set your opening hours"}
                </button>
                <button
                  type="button"
                  onClick={onOpenEditor}
                  className="rounded-full border border-line-300 bg-surface-base px-4 py-1.5 text-sm font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                >
                  Keep editing
                </button>
              </div>
              {showHours && (
                <div className="mt-3">
                  <AvailabilityPanel menuId={doc.id} syncMode="account" />
                </div>
              )}
            </div>

            <p className="text-xs leading-5 text-ink-500">
              Edits made in the editor stay off your tables until you press “Publish changes” —
              diners always see the last published version.
            </p>
          </section>

          <aside className="flex flex-col gap-2">
            <PhoneFrame label="Diner page at a table">
              <DinerThemeProvider theme={successBrand?.dinerTheme ?? null}>
                <OrderPagePreview
                  doc={doc}
                  restaurantName={restaurantName}
                  restaurantLogo={successBrand?.logo ?? null}
                  restaurantCover={successBrand?.cover ?? null}
                />
              </DinerThemeProvider>
            </PhoneFrame>
            <p className="text-center text-xs text-ink-500">
              Ordering is off in this preview; a real table card turns it on.
            </p>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-wide text-warning-800 uppercase">
            {signedIn ? "Publish your menu" : "Final step"}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
            {signedIn ? "One short form, then you can take orders" : "Sign in to publish your menu"}
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-600">
            {signedIn
              ? "We will create your café only if you don’t have one yet, attach this draft, and make it orderable at your tables. Nothing else is required."
              : "Publishing needs an account — it’s the only thing we ask for. Your draft is saved in this browser, so it will be waiting when you come back; the emailed link returns you to this same screen."}
          </p>
        </div>
        {/* Signing in is the last step of onboarding: there is no editor
            behind it to go back to signed out, so no way back is offered. */}
        {signedIn && (
          <button
            type="button"
            onClick={onBack}
            className="rounded-full border border-line-300 px-3 py-1.5 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
          >
            {backLabel}
          </button>
        )}
      </div>

      {showJourney && continuesJourney && <JourneySteps current={PUBLISH_STEP_INDEX} />}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="flex flex-col gap-4 rounded-2xl border border-line-200 bg-surface-base p-5">
          {!signedIn ? (
            <>
              <div className="rounded-xl border border-warning-200 bg-warning-50 p-3 text-xs leading-5 text-warning-900">
                The draft stays exactly as you left it. Use the same browser you uploaded from when
                you open the emailed link.
              </div>
              <MagicLinkForm
                callbackURL={publishWizardPath(doc.id)}
                initialSent={initialLinkSent}
                onSent={(sent) => saveWizardLinkSent(doc.id, sent)}
                onSentCleared={() => clearWizardLinkSent(doc.id)}
              />
              <p className="text-xs leading-5 text-ink-500">
                No password, no card — signing in is just how the menu becomes yours.
              </p>
            </>
          ) : (
            <>
              <div>
                <p className="text-sm font-semibold text-ink-900">Your café</p>
                {restaurantsLoading ? (
                  <div role="status" aria-busy="true" className="mt-2">
                    <span className="sr-only">Loading your restaurants…</span>
                    <Skeleton className="h-9 w-full" />
                  </div>
                ) : ownedRestaurants.length === 0 ? (
                  nameFieldVisible ? (
                    <label className="mt-2 flex flex-col gap-1 text-xs font-medium text-ink-600">
                      Name your restaurant
                      <input
                        type="text"
                        value={form.restaurantName}
                        onChange={(event) => update({ restaurantName: event.target.value })}
                        placeholder="e.g. Sunny Side Café"
                        className="rounded-lg border border-line-300 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                      />
                      <span className="text-xs font-normal text-ink-500">
                        You can rename it later in Settings.
                      </span>
                    </label>
                  ) : (
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-50 px-3 py-2">
                      <p className="text-sm text-ink-800">
                        Publishing under <span className="font-medium">{confirmedName}</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setNameEditing(true)}
                        className="rounded-full border border-line-300 bg-surface-base px-2.5 py-0.5 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                      >
                        Change
                      </button>
                    </div>
                  )
                ) : onlyOwned ? (
                  renameEditing ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void handleRenameCafe();
                      }}
                      className="mt-2 flex flex-col gap-1"
                    >
                      <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
                        Café name
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(event) => {
                            setRenameValue(event.target.value);
                            setRenameError(null);
                          }}
                          placeholder="e.g. Sunny Side Café"
                          autoFocus
                          className="rounded-lg border border-line-300 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                        />
                      </label>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={renameBusy || renameValue.trim() === ""}
                          className="rounded-full bg-accent-700 px-3 py-1 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                        >
                          {renameBusy ? "Saving…" : "Save name"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenameEditing(false);
                            setRenameError(null);
                          }}
                          disabled={renameBusy}
                          className="rounded-full border border-line-300 bg-surface-base px-3 py-1 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                        >
                          Cancel
                        </button>
                      </div>
                      {renameError && (
                        <p role="alert" className="text-xs text-danger-700">
                          {renameError}
                        </p>
                      )}
                    </form>
                  ) : (
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-50 px-3 py-2">
                      <p className="text-sm text-ink-800">
                        Publishing under <span className="font-medium">{onlyOwned.name}</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => startRename(onlyOwned.name)}
                        className="rounded-full border border-line-300 bg-surface-base px-2.5 py-0.5 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                      >
                        Change
                      </button>
                    </div>
                  )
                ) : (
                  <label className="mt-2 flex flex-col gap-1 text-xs font-medium text-ink-600">
                    Publishing under
                    <select
                      value={form.restaurantId}
                      onChange={(event) => update({ restaurantId: event.target.value })}
                      className="rounded-lg border border-line-300 bg-surface-base px-3 py-2 text-sm text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                    >
                      <option value="" disabled>
                        Choose a restaurant…
                      </option>
                      {ownedRestaurants.map((restaurant) => (
                        <option key={restaurant.id} value={restaurant.id}>
                          {restaurant.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {choice.kind === "existing" && liveAddress && (
                <div className="max-w-md rounded-xl border border-line-200 bg-surface-50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
                        Café address
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-ink-900">
                        {liveAddress}.{addressRoot}
                      </p>
                    </div>
                    <span className="rounded-full border border-success-300 bg-success-50 px-2 py-0.5 text-[11px] font-semibold text-success-800">
                      Live
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-ink-600">
                    This café already has its address. It goes on its table cards and share links.
                    To change it, open{" "}
                    {onOpenSettings ? (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="font-semibold text-accent-800 underline underline-offset-2 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
                      >
                        Settings → General
                      </button>
                    ) : (
                      "Settings → General"
                    )}
                    .
                  </p>
                </div>
              )}

              {needsAddress && (
                <div className="max-w-md">
                  {choice.kind === "existing" && (
                    <p className="mb-2 text-xs leading-5 text-ink-600">
                      This café has no address yet. Choose one now — it goes on your table cards and
                      share links.
                    </p>
                  )}
                  <CafeAddressField
                    value={addressValue}
                    onChange={(next) => update({ restaurantSlug: next, addressEdited: true })}
                    onUseSuggestion={() =>
                      update({ restaurantSlug: addressSuggestion, addressEdited: false })
                    }
                    onStatus={(status) => setAddressCheck({ value: addressValue, status })}
                    suggestion={addressSuggestion}
                  />
                  <p className="mt-1 text-xs leading-5 text-ink-500">
                    The café address fills in from the café name. Edit it if you like: “Duck Fat
                    Bistro” becomes{" "}
                    <span className="font-medium">duck-fat-bistro.{addressRoot}</span>. Publish
                    stays off until the address is free.
                  </p>
                </div>
              )}

              {choice.kind === "choose" && (
                <p className="rounded-xl bg-warning-50 px-3 py-2 text-xs leading-5 text-warning-900">
                  Choose which café this menu belongs to above.
                </p>
              )}
              {choice.kind === "missing" && (
                <p className="rounded-xl bg-warning-50 px-3 py-2 text-xs leading-5 text-warning-900">
                  Give your café a name above so we can create it.
                </p>
              )}

              {error && (
                <p
                  role="alert"
                  className="rounded-xl bg-danger-50 px-3 py-2 text-xs leading-5 text-danger-800"
                >
                  {error}
                </p>
              )}

              <PublishActions
                busy={busy}
                canSubmit={canSubmit}
                onPublish={() => void handlePublish()}
                onSkip={onSkip}
              />
            </>
          )}
        </section>

        <aside className="flex flex-col gap-2">
          <PhoneFrame label="What a table card opens">
            <DinerThemeProvider
              theme={
                choice.kind === "existing"
                  ? (ownedRestaurants.find((restaurant) => restaurant.id === choice.id)
                      ?.dinerTheme ?? null)
                  : null
              }
            >
              <OrderPagePreview
                doc={doc}
                restaurantName={
                  choice.kind === "existing" || choice.kind === "create" ? choice.name : null
                }
                restaurantLogo={
                  choice.kind === "existing"
                    ? (ownedRestaurants.find((restaurant) => restaurant.id === choice.id)?.logo ??
                      null)
                    : null
                }
                restaurantCover={
                  choice.kind === "existing"
                    ? (ownedRestaurants.find((restaurant) => restaurant.id === choice.id)?.cover ??
                      null)
                    : null
                }
              />
            </DinerThemeProvider>
          </PhoneFrame>
          <p className="text-center text-xs text-ink-500">
            Ordering is off in this preview; a real table card turns it on.
          </p>
        </aside>
      </div>
    </div>
  );
}
