"use client";

/**
 * Owner Share rows for the Tables tab: the three café links worth sending
 * outside a printed card — the bare chooser, the pickup door, and the
 * dine-in door (typed table pick). Links plus copy buttons only; QR art
 * already lives in the panel below.
 */

import { useEffect, useState } from "react";

import { cafeBaseUrl, dinerUrl } from "@/features/orders/table-links";
import { fetchRestaurantLink } from "@/features/tables/client";

export interface ShareRow {
  key: "home" | "pickup" | "dinein";
  title: string;
  blurb: string;
  url: string;
}

/**
 * The three shareable doors for a café base
 * (`https://<slug>.<root>` in prod, `http://<loopback>/s/<slug>` in dev).
 * Pure so the shapes are unit-testable without a browser.
 */
export function shareRows(cafeBase: string): ShareRow[] {
  const base = cafeBase.replace(/\/+$/, "");
  return [
    {
      key: "home",
      title: "Café home",
      blurb: "Both doors — diners choose dine-in or pickup.",
      url: dinerUrl(base),
    },
    {
      key: "pickup",
      title: "Pickup link",
      blurb: "Order ahead — for Instagram, your website, a window sticker.",
      url: dinerUrl(base, { mode: "pickup" }),
    },
    {
      key: "dinein",
      title: "Dine-in entry",
      blurb: "For messages — diners pick their table number.",
      url: dinerUrl(base, { mode: "table" }),
    },
  ];
}

function copyText(value: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(value).then(
      () => true,
      () => false
    );
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

export function ShareLinks({
  restaurantId,
  restaurantName,
}: {
  restaurantId: string;
  restaurantName: string;
}) {
  const [loaded, setLoaded] = useState<{ restaurantId: string; slug: string | null } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  // The QR panel below owns claiming; share rows only appear once the
  // café link is live, so there is never a dead link to copy. A stale
  // answer for a previous restaurant is ignored, not shown.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const link = await fetchRestaurantLink(restaurantId);
        if (!cancelled) setLoaded({ restaurantId, slug: link.slug });
      } catch {
        /* offline — the QR panel says so; share rows stay hidden */
        if (!cancelled) setLoaded({ restaurantId, slug: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  const slug = loaded && loaded.restaurantId === restaurantId ? loaded.slug : null;
  if (!slug) return null;
  if (typeof window === "undefined") return null;

  const rows = shareRows(
    cafeBaseUrl(
      window.location.origin,
      slug,
      process.env.NEXT_PUBLIC_EATERYO_ROOT_DOMAIN ?? "eateryo.com"
    )
  );

  async function handleCopy(row: ShareRow) {
    const ok = await copyText(row.url);
    setCopyFailed(!ok);
    if (ok) {
      setCopiedKey(row.key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === row.key ? null : current));
      }, 2000);
    }
  }

  return (
    <section aria-label={`Share links for ${restaurantName}`} data-print-hide>
      <h3 className="text-sm font-bold text-ink-900">Share links</h3>
      <p className="mt-0.5 text-xs leading-5 text-ink-500">
        For anywhere a printed card can&apos;t go — messages, socials, your website.
      </p>
      <ul className="mt-2 flex flex-col gap-2">
        {rows.map((row) => (
          <li
            key={row.key}
            className="flex items-center gap-3 rounded-2xl border border-line-200 bg-surface-base px-4 py-3"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink-900">{row.title}</p>
              <p className="truncate text-xs text-ink-500" title={row.url}>
                {row.url}
              </p>
              <p className="mt-0.5 text-xs leading-5 text-ink-600">{row.blurb}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(row)}
              className="shrink-0 rounded-full border border-line-300 px-3 py-1.5 text-xs font-semibold text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
            >
              {copiedKey === row.key ? "Copied" : "Copy"}
            </button>
          </li>
        ))}
      </ul>
      {copyFailed && (
        <p role="alert" className="mt-2 text-xs text-danger-800">
          Copy didn&apos;t work — long-press the link to copy it by hand.
        </p>
      )}
    </section>
  );
}
