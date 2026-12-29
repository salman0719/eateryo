"use client";

/**
 * The café address input, shared by the publish form, Settings → General and
 * the Tables claim card.
 *
 * The owner types the part before the root domain (`duck-fat-bistro` in
 * `duck-fat-bistro.eateryo.com`). Text is cleaned as they type, a suggested
 * address (from the café name) is one press away, and the hint under the
 * field says whether the address is free. Availability is asked on the
 * server after a short pause in typing; the save or publish call checks
 * again, because another café can take the address in between.
 *
 * Controlled: the parent owns the value and a change handler, so the publish
 * form can make the address follow the café name until the owner edits it.
 */

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { SyncError } from "@/features/menus/sync";
import {
  cafeRootFromHost,
  checkCafeAddress,
  configuredCafeRoot,
  normalizeCafeAddressInput,
  type CafeAddressStatus,
} from "@/features/tables/cafe-address";
import { fetchCafeAddressAvailable } from "@/features/tables/client";

/** `"checking"` means the local rules passed and the server answer is pending. */
export type CafeAddressFieldStatus = CafeAddressStatus | "checking";

const subscribeNoop = () => () => {};

/**
 * The host the app is served from, null during the server render. The server
 * snapshot keeps the first paint and hydration on the configured root; after
 * that the client snapshot follows the real host.
 */
function useBrowserHostname(): string | null {
  return useSyncExternalStore(
    subscribeNoop,
    () => (typeof window === "undefined" ? null : window.location.hostname),
    () => null
  );
}

/**
 * The root shown after a café address, matching the links and QR cards:
 * `eateryo.com` in production, `preview.eateryo.com` on a preview host,
 * `localhost` on local dev, and the configured default when the host cannot
 * say (`www.` is dropped; an IP host has no subdomains).
 */
export function useCafeAddressRoot(): string {
  return cafeRootFromHost(useBrowserHostname()) ?? configuredCafeRoot();
}

const CHECK_DEBOUNCE_MS = 320;

interface ServerAnswer {
  value: string;
  /** True = free, false = taken (or refused), null = could not ask. */
  available: boolean | null;
}

const ERROR_STATUSES: ReadonlySet<CafeAddressFieldStatus> = new Set([
  "trailing_hyphen",
  "too_long",
  "format",
  "reserved",
  "taken",
]);

export interface CafeAddressFieldProps {
  value: string;
  onChange: (next: string) => void;
  /** Reports the current status whenever it changes (including "checking"). */
  onStatus?: (status: CafeAddressFieldStatus) => void;
  /** Suggested address from the café name; empty shows no suggestion. */
  suggestion?: string;
  /** Accepting the suggestion; without it the field just sets the value. */
  onUseSuggestion?: () => void;
  /** The café's own live address: offered as "Keep current", never "taken". */
  current?: string | null;
  label?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function CafeAddressField({
  value,
  onChange,
  onStatus,
  suggestion = "",
  onUseSuggestion,
  current = null,
  label = "Café address",
  disabled = false,
  autoFocus = false,
}: CafeAddressFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const [answer, setAnswer] = useState<ServerAnswer | null>(null);
  /** Always call the latest handler, so parents can pass an inline closure. */
  const notifyStatus = useRef(onStatus);

  const local = checkCafeAddress(value, { current });
  const status: CafeAddressFieldStatus =
    local.status !== "ok"
      ? local.status
      : answer?.value === value
        ? answer.available === false
          ? "taken"
          : "ok"
        : "checking";

  const message =
    local.status !== "ok"
      ? local.message
      : status === "checking"
        ? "Checking availability…"
        : answer?.available === false
          ? checkCafeAddress(value, { taken: true }).message
          : answer?.available === null
            ? "Could not check this address now — we check again when you save."
            : local.message;

  useEffect(() => {
    notifyStatus.current = onStatus;
  });

  useEffect(() => {
    notifyStatus.current?.(status);
  }, [status]);

  useEffect(() => {
    if (local.status !== "ok") return;
    const wanted = value;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchCafeAddressAvailable(wanted).then(
        (available) => {
          if (!cancelled) setAnswer({ value: wanted, available });
        },
        (error: unknown) => {
          if (cancelled) return;
          // A refused format/timeout is not proof the address is free; only
          // the save call's own answer is. "taken" for a refused format,
          // otherwise "could not ask".
          setAnswer({
            value: wanted,
            available: error instanceof SyncError && error.code === "invalid" ? false : null,
          });
        }
      );
    }, CHECK_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, local.status]);

  const root = useCafeAddressRoot();
  const error = ERROR_STATUSES.has(status);
  const showSuggestion = !disabled && suggestion !== "" && value !== suggestion;
  const showKeep = !disabled && !!current && value !== current;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-ink-600">
        {label}
      </label>
      <div
        className={
          "flex items-center rounded-lg border bg-surface-base focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-700 " +
          (error ? "border-danger-400" : "border-line-300")
        }
      >
        <input
          id={id}
          type="text"
          value={value}
          onChange={(event) => onChange(normalizeCafeAddressInput(event.target.value))}
          onBlur={() => {
            const trimmed = value.replace(/-+$/g, "");
            if (trimmed !== value) onChange(trimmed);
          }}
          placeholder="your-cafe"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={disabled}
          autoFocus={autoFocus}
          aria-describedby={hintId}
          className="min-w-0 flex-1 rounded-lg bg-transparent px-3 py-2 text-sm text-ink-900 placeholder:text-ink-500 focus:outline-none disabled:opacity-60"
        />
        <span className="shrink-0 pr-3 text-xs text-ink-500">.{root}</span>
      </div>
      <p
        id={hintId}
        role="status"
        className={
          "text-xs leading-5 " +
          (status === "ok" ? "text-success-800" : error ? "text-danger-700" : "text-ink-500")
        }
      >
        {message}
      </p>
      {(showSuggestion || showKeep) && (
        <div className="flex flex-wrap gap-2">
          {showSuggestion && (
            <button
              type="button"
              onClick={() => (onUseSuggestion ? onUseSuggestion() : onChange(suggestion))}
              className="rounded-full border border-line-300 bg-surface-base px-2.5 py-0.5 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
            >
              Use suggestion: {suggestion}
            </button>
          )}
          {showKeep && current && (
            <button
              type="button"
              onClick={() => onChange(current)}
              className="rounded-full border border-line-300 bg-surface-base px-2.5 py-0.5 text-xs font-medium text-ink-600 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
            >
              Keep current: {current}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
