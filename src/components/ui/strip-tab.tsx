"use client";

import type { ReactNode } from "react";

/**
 * One tab in a `ScrollArrowStrip` tablist: underline + bold dark text when
 * active, so the underline is never the only signal (§7).
 *
 * Shared by the menu editor's strip (Settings & hours, Categories, …) and
 * the Settings hub's strip (General, Tables & QR, …) so the two look like
 * one app instead of two sketches.
 */
export function StripTab({
  label,
  selected,
  onSelect,
  badge,
  ariaLabel,
  id,
  controls,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  badge?: ReactNode;
  /** Spelled out when the visible label plus a bare number would mislead. */
  ariaLabel?: string;
  /** Tab id, so the panel can point back with `aria-labelledby`. */
  id?: string;
  /** The panel this tab owns. */
  controls?: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-selected={selected}
      aria-label={ariaLabel}
      aria-controls={controls}
      onClick={onSelect}
      className={`shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700 ${
        selected
          ? "border-accent-700 font-bold text-accent-800"
          : "border-transparent font-medium text-ink-500 hover:border-line-300 hover:text-ink-900"
      }`}
    >
      <span className="inline-flex items-center gap-1.5">
        {label}
        {badge}
      </span>
    </button>
  );
}
