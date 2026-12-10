"use client";

/**
 * One shared answer for "does this restaurant have its café link yet?".
 *
 * The Tables tab used to ask twice — the share rows and the QR panel each
 * fetched the same restaurant link with their own loading lifecycle. This
 * hook resolves it once; `RestaurantTables` owns it and passes the result
 * down, so the two sections can never disagree and the API sees one GET.
 */

import { useCallback, useEffect, useState } from "react";

import { SyncError } from "@/features/menus/sync";
import { fetchRestaurantLink } from "@/features/tables/client";

export type RestaurantLinkStatus = "loading" | "live" | "unclaimed" | "unavailable";

export interface RestaurantLinkState {
  status: RestaurantLinkStatus;
  /** The live café slug; null until claimed (or when unreachable). */
  slug: string | null;
  /** The server's restaurant name once an answer arrives. */
  name: string | null;
  /** Why the link is unavailable; set only for `unavailable`. */
  message: string | null;
  /** Re-resolve — used after claiming. */
  refresh: () => void;
}

interface Loaded {
  restaurantId: string;
  slug: string | null;
  name: string;
  message: string | null;
}

export function useRestaurantLink(restaurantId: string | null): RestaurantLinkState {
  const [nonce, setNonce] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    void fetchRestaurantLink(restaurantId).then(
      (link) => {
        if (!cancelled)
          setLoaded({ restaurantId, slug: link.slug, name: link.name, message: null });
      },
      (error: unknown) => {
        if (!cancelled) {
          setLoaded({
            restaurantId,
            slug: null,
            name: "",
            message: error instanceof SyncError ? error.message : "Could not reach the account.",
          });
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [restaurantId, nonce]);

  const refresh = useCallback(() => setNonce((next) => next + 1), []);

  // A stale answer for a previous restaurant reads as loading, never shown.
  const current = loaded && loaded.restaurantId === restaurantId ? loaded : null;
  if (!current) return { status: "loading", slug: null, name: null, message: null, refresh };
  if (current.message)
    return { status: "unavailable", slug: null, name: null, message: current.message, refresh };
  if (current.slug)
    return { status: "live", slug: current.slug, name: current.name, message: null, refresh };
  return { status: "unclaimed", slug: null, name: current.name, message: null, refresh };
}
