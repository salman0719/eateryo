import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import { schema } from "@/lib/db/schema";

/**
 * In-process Postgres (PGlite) with the real generated migrations applied.
 * Tests therefore exercise the actual DDL that will run on Neon, with zero
 * external services — which is why migrations are generated offline with
 * drizzle-kit instead of against a live DB.
 */
export async function createTestDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  return { client, db };
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>["db"];

/** Seed a Better Auth-compatible user row directly (signup path tested separately). */
export async function seedUser(db: TestDb, email: string, name: string): Promise<string> {
  const { user } = await import("@/lib/db/schema");
  const id = crypto.randomUUID();
  // Production rows read lowercase (the auth config normalises on create);
  // seeds follow the same invariant so a mixed-case link meets the row.
  await db.insert(user).values({ id, name, email: email.trim().toLowerCase() });
  return id;
}
