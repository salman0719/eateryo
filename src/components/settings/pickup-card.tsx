"use client";

/**
 * Pickup orders preference (slice 1, owner-only writes).
 *
 * Off by default: enabling unlocks the payment till and the rough ready
 * estimate. The estimate is free text shown verbatim — no clock, no slots.
 * Staff see the state; the controls are disabled, not hidden-behind-a-hint.
 */

import { useEffect, useState } from "react";

import {
  fetchPickupPrefs,
  updatePickupPrefs,
  type PickupPrefsView,
} from "@/features/pickup/client";
import { fetchPaymentsStatus } from "@/features/payments/client";
import { isOnlineCardReady } from "@/features/payments/resolver";
import { SyncError } from "@/features/menus/sync";

function describeFailure(failure: unknown): string {
  if (failure instanceof SyncError) return failure.message;
  return failure instanceof Error ? failure.message : "Something went wrong. Try again.";
}

const PAYMENT_OPTIONS = [
  {
    value: "online",
    label: "Pay online by card",
    hint: "Recommended — money goes straight to the café's Stripe account; Eateryo never holds it.",
  },
  {
    value: "counter",
    label: "Pay at pickup",
    hint: "Cash / EFTPOS on collection. The kitchen starts the order right away.",
  },
  {
    value: "choice",
    label: "Let the diner choose",
    hint: "Both options at checkout. Card when they want it, counter when they don't.",
  },
] as const;

export function PickupCard({
  restaurantId,
  restaurantName,
  canManage = true,
}: {
  restaurantId: string;
  restaurantName: string;
  /** False for a reader: the preferences show, the controls do not save. */
  canManage?: boolean;
}) {
  const [prefs, setPrefs] = useState<PickupPrefsView | null>(null);
  const [cardReady, setCardReady] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadCardReady() {
      try {
        const account = await fetchPaymentsStatus(restaurantId);
        if (!cancelled) {
          setCardReady(
            isOnlineCardReady(
              account
                ? {
                    mode: account.mode,
                    status: account.status,
                    chargesEnabled: account.chargesEnabled,
                    currency: account.defaultCurrency,
                  }
                : null
            )
          );
        }
      } catch {
        if (!cancelled) setCardReady(null);
      }
    }
    void (async () => {
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const loaded = await fetchPickupPrefs(restaurantId);
        if (!cancelled) setPrefs(loaded);
      } catch (failure) {
        if (!cancelled) setError(describeFailure(failure));
      } finally {
        if (!cancelled) setLoading(false);
      }
      await loadCardReady();
    })();
    // The Card payments card lives on the same page and can flip the global
    // switch without remounting this card, so re-read on its change event
    // and when the tab regains focus (e.g. back from Stripe).
    function handlePaymentsChanged(event: Event) {
      const detail = (event as CustomEvent<{ restaurantId?: string }>).detail;
      if (detail?.restaurantId && detail.restaurantId !== restaurantId) return;
      void loadCardReady();
    }
    function handleFocus() {
      void loadCardReady();
    }
    window.addEventListener("eateryo:payments-changed", handlePaymentsChanged);
    window.addEventListener("focus", handleFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("eateryo:payments-changed", handlePaymentsChanged);
      window.removeEventListener("focus", handleFocus);
    };
  }, [restaurantId]);

  async function handleSave() {
    if (saving || !prefs) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await updatePickupPrefs(restaurantId, {
        enabled: prefs.enabled,
        payment: prefs.payment,
        estimate: prefs.estimate,
      });
      setPrefs(saved);
      setNotice(
        saved.enabled
          ? `Pickup is on at ${restaurantName} — diners see “${saved.estimate}”.`
          : `Pickup is off — diners see dine-in only.`
      );
    } catch (failure) {
      setError(describeFailure(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-2xl border border-line-200 bg-surface-base p-5">
      <h3 className="text-sm font-bold tracking-tight text-ink-900">Pickup orders</h3>
      <p className="mt-1 text-xs leading-5 text-ink-500">
        One link for {restaurantName}: diners order ahead and collect at the counter. Old table
        links keep working — nothing here changes dine-in.
      </p>

      {loading || !prefs ? (
        <p role="status" className="mt-3 text-xs text-ink-500">
          {loading ? "Loading the pickup settings…" : null}
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm font-medium text-ink-900">
            <input
              type="checkbox"
              checked={prefs.enabled}
              onChange={(event) => setPrefs({ ...prefs, enabled: event.target.checked })}
              disabled={!canManage}
              className="h-5 w-5 shrink-0 accent-accent-700 disabled:opacity-60"
            />
            Take pickup orders
          </label>
          <fieldset disabled={!prefs.enabled || !canManage} className="flex flex-col gap-2">
            <legend className="text-xs font-medium text-ink-600">
              Payment for pickup (pay online by default)
            </legend>
            {PAYMENT_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-start gap-3 rounded-xl border border-line-200 px-3 py-2 text-sm text-ink-900"
              >
                <input
                  type="radio"
                  name={`pickup-payment-${restaurantId}`}
                  value={option.value}
                  checked={prefs.payment === option.value}
                  onChange={() =>
                    setPrefs({ ...prefs, payment: option.value as typeof prefs.payment })
                  }
                  className="mt-1 h-4 w-4 shrink-0 accent-accent-700"
                />
                <span>
                  <span className="font-medium">{option.label}</span>
                  <span className="block text-xs leading-5 text-ink-500">{option.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {prefs.payment !== "counter" && cardReady === false && (
            <p className="rounded-xl border border-warning-200 bg-warning-50 px-3 py-2 text-xs leading-5 text-warning-900">
              Card payment is not set up yet — pickup orders will show as pay at the counter.
              Connect Stripe in Card payments to take cards, or choose Pay at pickup.
            </p>
          )}
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-600">
            Rough pickup estimate
            <input
              type="text"
              value={prefs.estimate}
              onChange={(event) => setPrefs({ ...prefs, estimate: event.target.value })}
              placeholder="Ready in about 20 min"
              maxLength={120}
              disabled={!prefs.enabled || !canManage}
              className="rounded-lg border border-line-300 px-3 py-1.5 text-sm text-ink-900 placeholder:text-ink-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 disabled:bg-surface-50 disabled:text-ink-500"
            />
          </label>
          <p className="-mt-1 text-[11px] leading-4 text-ink-500">
            Shown to diners instead of time slots. Blank saves as “Ready in about 20 min”.
          </p>
          {canManage ? (
            <div>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="rounded-full bg-accent-700 px-4 py-1.5 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
              >
                {saving ? "Saving…" : "Save pickup"}
              </button>
            </div>
          ) : (
            <p className="text-xs text-ink-500">Only an owner can change pickup settings.</p>
          )}
          {notice && !error && <p className="text-xs text-success-800">{notice}</p>}
          {error && <p className="text-xs text-danger-700">{error}</p>}
        </div>
      )}
      {!loading && error && !prefs && (
        <p role="alert" className="mt-3 text-xs text-danger-700">
          {error}
        </p>
      )}
    </div>
  );
}
