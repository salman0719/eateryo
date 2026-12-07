/**
 * Subdomain diner entry pieces (slice 5): the chooser (no params) and the
 * table pick (`?mode=table` without a table).
 *
 * Links are relative (`?mode=…`) on purpose: the café subdomain already names
 * the restaurant, so the entry works on any café origin without knowing it.
 * Pickup copy matches the table landing's paused card ("Not taking pickup
 * orders right now"), so the two doors never disagree.
 */

const frame = "rounded-2xl border border-line-200 bg-surface-base";

export function DinerChooser({
  restaurantName,
  pickupEnabled,
  pickupEstimate,
}: {
  restaurantName: string;
  pickupEnabled: boolean;
  pickupEstimate: string;
}) {
  return (
    <>
      <div className={`${frame} p-5`}>
        <p className="text-sm font-semibold tracking-wider text-accent-700 uppercase">
          {restaurantName}
        </p>
        <h1 className="mt-1 text-2xl font-bold text-ink-900">Dine in or pick up?</h1>
        <p className="mt-1 text-sm text-ink-600">
          {pickupEnabled
            ? `Eating here or taking away — ${pickupEstimate}.`
            : "Order from your table. Pickup is paused right now."}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {pickupEnabled ? (
          <a
            href="?mode=pickup"
            className={`${frame} block p-5 transition-colors hover:border-accent-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700`}
          >
            <p className="text-base font-bold text-ink-900">Pick up</p>
            <p className="mt-1 text-sm leading-6 text-ink-600">
              {pickupEstimate} — order ahead, collect at the counter.
            </p>
          </a>
        ) : (
          <div className={`${frame} p-5 opacity-70`}>
            <p className="text-base font-bold text-ink-900">Pick up · paused</p>
            <p className="mt-1 text-sm leading-6 text-ink-600">
              Not taking pickup orders right now.
            </p>
          </div>
        )}
        <a
          href="?mode=table"
          className={`${frame} block p-5 transition-colors hover:border-accent-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700`}
        >
          <p className="text-base font-bold text-ink-900">Dine in</p>
          <p className="mt-1 text-sm leading-6 text-ink-600">
            Sitting at a table? Pick your table number next.
          </p>
        </a>
      </div>
    </>
  );
}

/**
 * Table pick for `?mode=table` with no table yet (typed address, not a QR —
 * QR entries carry `&table=N`). Eight tables, matching the Tables tab's
 * default sheet; renamed venues are on the printed cards, which link direct.
 */
export function TablePick({ restaurantName }: { restaurantName: string }) {
  const tables = Array.from({ length: 8 }, (_, index) => String(index + 1));
  return (
    <>
      <div className={`${frame} p-5`}>
        <p className="text-sm font-semibold tracking-wider text-accent-700 uppercase">
          {restaurantName} · Dine in
        </p>
        <h1 className="mt-1 text-2xl font-bold text-ink-900">Pick your table number</h1>
        <p className="mt-1 text-sm text-ink-600">
          Scanned a table card? It opens your table directly — this list is for a typed address.
        </p>
      </div>
      <div className={`${frame} p-5`}>
        <div className="grid grid-cols-4 gap-2">
          {tables.map((label) => (
            <a
              key={label}
              href={`?mode=table&table=${encodeURIComponent(label)}`}
              className="rounded-xl border border-line-300 px-3 py-3 text-center text-sm font-semibold text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-700"
            >
              Table {label}
            </a>
          ))}
        </div>
        <p className="mt-3 text-xs leading-5 text-ink-500">
          Not on the list? Ask staff for a fresh QR code from a table card.
        </p>
      </div>
    </>
  );
}
