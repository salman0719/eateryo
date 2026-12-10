import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { dinerPath, normalizeTableLabel, parseTableLink } from "@/features/orders/table-links";
import { getDb } from "@/lib/db";
import { resolveOrderMenuRestaurant } from "@/features/tables/repo";

/**
 * `/order?menu=<menuId>&table=<label>` — legacy per-menu table links from
 * old printed QR cards (new cards encode the café, not the menu).
 *
 * Server-backed: a live menu resolves to its restaurant's café entry,
 * which renders the published snapshot — never this device's draft. No
 * account, no browser storage, nothing leaves the device. An unpublished
 * or unknown id lands on the missing state instead of pretending the
 * link works.
 */
export default function OrderPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  return (
    <Suspense fallback={<OrderShellPlaceholder />}>
      <OrderLink searchParams={searchParams} />
    </Suspense>
  );
}

async function OrderLink({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const link = parseTableLink(await searchParams);
  const tableLabel = link ? normalizeTableLabel(link.tableLabel) : null;
  if (!link || !tableLabel) return <MissingLink />;
  let slug: string | null = null;
  try {
    slug = (await resolveOrderMenuRestaurant(getDb(), link.menuId))?.slug ?? null;
  } catch {
    slug = null;
  }
  if (!slug) return <MissingLink />;
  redirect(`/s/${slug}${dinerPath({ mode: "table", table: tableLabel })}`);
}

function MissingLink() {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 px-4 py-6">
      <div className="rounded-2xl border border-line-200 bg-surface-base p-8">
        <p className="text-lg font-semibold text-ink-900">This table link isn&apos;t live</p>
        <p className="mt-2 text-sm leading-6 text-ink-600">
          The menu it names isn&apos;t being served right now — the card may be old, or the kitchen
          may be between services. Ask staff for a fresh QR code.
        </p>
        <div className="mt-4">
          <Link
            href="/"
            className="rounded-full border border-line-300 px-4 py-1.5 text-sm font-medium text-ink-700 transition-colors hover:border-accent-700 hover:text-accent-900"
          >
            Back to the app
          </Link>
        </div>
      </div>
    </div>
  );
}

function OrderShellPlaceholder() {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 px-4 py-6">
      <p className="text-sm text-ink-500" role="status">
        Loading the table…
      </p>
    </div>
  );
}
