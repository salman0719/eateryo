#!/usr/bin/env node
/**
 * One-off backfill: price everything in Australian dollars.
 *
 * Sets every menu draft (`menu.currency`, `menu.doc`) and every published
 * snapshot (`menu_revision.doc`) to AUD, clears per-dish currency overrides
 * to null (the "Same as menu" state), and sets every restaurant payment
 * account's `default_currency` to AUD. No conditions: all rows are updated.
 *
 * Historical orders are left alone — their currency is a snapshot of what
 * the diner was charged. Local-only browser drafts (IndexedDB) are per
 * device and cannot be reached from here; they pick up AUD the next time
 * the demo data is seeded.
 *
 * Usage (DATABASE_URL is read from .env.local via the node flag):
 *   node --env-file-if-exists=.env.local scripts/backfill-aud-currency.mjs
 *
 * Exit codes: 0 success, 1 database error, 2 missing config.
 */

import { neon } from "@neondatabase/serverless";

function fail(message, exitCode) {
  console.error(message);
  process.exit(exitCode);
}

/**
 * MenuDocument shape, minus validation: the app re-validates with Zod on
 * every read, so any row this cannot parse would already fail loudly there.
 * Keep the transform structural and never invent prices or labels.
 */
function toAud(doc) {
  return {
    ...doc,
    currency: "AUD",
    categories: (doc.categories ?? []).map((category) => ({
      ...category,
      items: (category.items ?? []).map((item) => ({ ...item, currency: null })),
    })),
  };
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    fail(
      "DATABASE_URL is not set. Put it in .env.local (pass --env-file-if-exists=.env.local) and retry.",
      2
    );
  }
  const sql = neon(url);

  const menus = await sql`select id, doc from menu`;
  let menuCount = 0;
  for (const row of menus) {
    const next = toAud(row.doc);
    await sql`update menu set currency = 'AUD', doc = ${JSON.stringify(next)}, updated_at = now() where id = ${row.id}`;
    menuCount += 1;
  }

  const revisions = await sql`select id, doc from menu_revision`;
  let revisionCount = 0;
  for (const row of revisions) {
    const next = toAud(row.doc);
    await sql`update menu_revision set doc = ${JSON.stringify(next)} where id = ${row.id}`;
    revisionCount += 1;
  }

  const accounts = await sql`
    update restaurant_payment_account set default_currency = 'AUD', updated_at = now()
  `;

  console.log(
    `Backfilled AUD: ${menuCount} menu draft(s), ${revisionCount} published snapshot(s), ` +
      `${accounts.length} payment account row(s) matched.`
  );
}

try {
  await main();
} catch (error) {
  fail(
    `backfill-aud-currency failed: ${error instanceof Error ? error.message : String(error)}`,
    1
  );
}
