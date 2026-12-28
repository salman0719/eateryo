"use client";

/**
 * Settings → General: the café address card.
 *
 * The address is the subdomain on the owner's table cards and share links.
 * A café without one can claim it here (first choice, no warning — nothing
 * points at it yet). A live address can be changed here, but only after a
 * confirm dialog explains that printed cards and shared links with the old
 * address stop working. Only an owner sees either action; staff read the
 * live address and the share links.
 */

import { useState } from "react";

import {
  CafeAddressField,
  cafeAddressRoot,
  type CafeAddressFieldStatus,
} from "@/components/tables/cafe-address-field";
import { ShareLinks } from "@/components/tables/share-links";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { SyncError } from "@/features/menus/sync";
import { suggestCafeAddress } from "@/features/tables/cafe-address";
import { setRestaurantLink } from "@/features/tables/client";
import { useRestaurantLink } from "@/features/tables/use-restaurant-link";
import { useWorkspace } from "@/features/tenancy/workspace-context";

const PRIMARY_BUTTON =
  "rounded-full bg-accent-700 px-4 py-1.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700";
const SECONDARY_BUTTON =
  "rounded-full border border-line-300 bg-surface-base px-4 py-1.5 text-sm font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700";

export function CafeAddressCard({
  restaurantId,
  restaurantName,
  canManage,
}: {
  restaurantId: string;
  restaurantName: string;
  /** True with `settings.manage`: the owner's claim and change controls. */
  canManage: boolean;
}) {
  const workspace = useWorkspace();
  const link = useRestaurantLink(restaurantId);
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<CafeAddressFieldStatus>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const slug = link.status === "live" ? link.slug : null;
  const root = cafeAddressRoot();
  const suggestion = suggestCafeAddress(restaurantName);

  function startEditing(currentSlug: string) {
    setValue(currentSlug);
    setStatus("same");
    setError(null);
    setNotice(null);
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setError(null);
  }

  async function save(nextSlug: string, liveSlug: string | null) {
    if (busy) return;
    if (liveSlug) {
      const ok = await confirm({
        message: `Change your café address from “${liveSlug}.${root}” to “${nextSlug}.${root}”? Printed table cards and shared links with the old address stop working.`,
        confirmLabel: "Change address",
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await setRestaurantLink(restaurantId, nextSlug);
      const live = saved.slug ?? nextSlug;
      setEditing(false);
      setNotice(
        liveSlug
          ? `Address updated. The new address is live now: ${live}.${root}. Reprint your table cards.`
          : `Address saved. Your café address is live: ${live}.${root}.`
      );
      // The link and the restaurant list both changed: refresh both so the
      // publish form and the Tables tab show the same address.
      link.refresh();
      workspace.refresh();
    } catch (cause) {
      setError(
        cause instanceof SyncError ? cause.message : "Could not save the café address. Try again."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-line-200 bg-surface-base p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-ink-900">Café address</h3>
          <p className="mt-1 text-xs leading-5 text-ink-500">
            Your diner links and table cards use this address.
          </p>
        </div>
        {slug && canManage && (
          <button
            type="button"
            onClick={() => (editing ? cancelEditing() : startEditing(slug))}
            aria-expanded={editing}
            className={SECONDARY_BUTTON}
          >
            {editing ? "Close editor" : "Change address"}
          </button>
        )}
      </div>

      {link.status === "loading" && (
        <div role="status" aria-busy="true" className="mt-3">
          <span className="sr-only">Loading the café address…</span>
          <Skeleton className="h-4 w-48" />
        </div>
      )}

      {link.status === "unavailable" && (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-warning-50 px-3 py-2 text-xs leading-5 text-warning-900"
        >
          {link.message ?? "Could not load the café address."} Table cards wait for it — try again
          when you are back online.
        </p>
      )}

      {link.status === "unclaimed" &&
        (canManage ? (
          <div className="mt-3 max-w-md">
            <p className="text-xs leading-5 text-ink-600">
              Your diner links and table cards need an address. Choose one now — you can change it
              later.
            </p>
            <div className="mt-2">
              <CafeAddressField
                value={value}
                onChange={setValue}
                onStatus={setStatus}
                suggestion={suggestion}
                disabled={busy}
              />
            </div>
            <button
              type="button"
              onClick={() => void save(value, null)}
              disabled={busy || status !== "ok"}
              className={`mt-3 ${PRIMARY_BUTTON}`}
            >
              {busy ? "Saving…" : "Use this address"}
            </button>
            <p className="mt-2 text-xs leading-5 text-ink-500">
              No warning the first time: nothing points at an address yet. The warning appears only
              when you change an address that is already live.
            </p>
            {error && (
              <p
                role="alert"
                className="mt-2 rounded-xl bg-danger-50 px-3 py-2 text-xs leading-5 text-danger-800"
              >
                {error}
              </p>
            )}
          </div>
        ) : (
          <p className="mt-2 text-xs leading-5 text-ink-600">
            No address chosen yet. Ask the owner to choose the café address from their sign-in.
            Table cards wait for it.
          </p>
        ))}

      {slug && (
        <>
          {notice && (
            <p
              role="status"
              className="mt-3 rounded-xl border border-success-200 bg-success-50 px-3 py-2 text-xs leading-5 text-success-900"
            >
              {notice}
            </p>
          )}
          <div className="mt-3 rounded-xl border border-line-200 bg-surface-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
                  Live address
                </p>
                <p className="mt-0.5 text-sm font-semibold text-ink-900">
                  {slug}.{root}
                </p>
              </div>
              <span className="rounded-full border border-success-300 bg-success-50 px-2 py-0.5 text-[11px] font-semibold text-success-800">
                Live
              </span>
            </div>
            {editing && canManage && (
              <div className="mt-3 border-t border-line-200 pt-3">
                <div className="max-w-md">
                  <CafeAddressField
                    value={value}
                    onChange={setValue}
                    onStatus={setStatus}
                    suggestion={suggestion}
                    current={slug}
                    disabled={busy}
                    autoFocus
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void save(value, slug)}
                    disabled={busy || status !== "ok"}
                    className={PRIMARY_BUTTON}
                  >
                    {busy ? "Saving…" : "Save new address"}
                  </button>
                  <button
                    type="button"
                    onClick={cancelEditing}
                    disabled={busy}
                    className={SECONDARY_BUTTON}
                  >
                    Cancel
                  </button>
                </div>
                <p className="mt-2 text-xs leading-5 text-ink-500">
                  “Save new address” stays off until the new address is free. Saving asks you to
                  confirm the change first.
                </p>
                {error && (
                  <p
                    role="alert"
                    className="mt-2 rounded-xl bg-danger-50 px-3 py-2 text-xs leading-5 text-danger-800"
                  >
                    {error}
                  </p>
                )}
              </div>
            )}
          </div>
          {!canManage && (
            <p className="mt-2 text-xs leading-5 text-ink-500">
              Only the café owner can change the address.
            </p>
          )}
          <div className="mt-4">
            <ShareLinks slug={slug} restaurantName={restaurantName} />
          </div>
        </>
      )}
      {dialog}
    </section>
  );
}
