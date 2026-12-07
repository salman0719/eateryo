import { isNull } from "drizzle-orm";
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import type { BrandAssetImage } from "@/features/brand-assets/schema";
import type { DinerTheme } from "@/features/diner-theme/schema";

/**
 * Canonical server DB schema (Drizzle, Postgres/Neon).
 *
 * Two groups of tables:
 * 1. Better Auth tables (`user`, `session`, `account`, `verification`, plus
 *    the two-factor plugin's `twoFactor` and its `user.twoFactorEnabled`).
 *    Table/field names follow Better Auth's contract exactly so the Drizzle
 *    adapter (see `src/lib/auth/index.ts`) finds them without remapping.
 * 2. Tenancy tables for this product (`restaurant`, `restaurant_membership`).
 *    One owner/staff membership per (restaurant, user); diners never get
 *    accounts — diners never get one.
 *
 * Signed-out IndexedDB use does not touch any of this — the
 * server is an opt-in upgrade path, never a required one.
 */

const createdAt = () => timestamp("created_at").notNull().defaultNow();
const updatedAt = () => timestamp("updated_at").notNull().defaultNow();

/** Better Auth `user` model. Magic link is the only human sign-in. */
export const user = pgTable("user", {
  id: text("id").primaryKey().notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  /** Two-factor plugin flag (storage only; enrolment not built yet). */
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  /**
   * Password-nudge dismissal: set once when the account turns down the
   * post-sign-in password offer, so it shows at most once ever. Null
   * means never asked or never dismissed; setting a password ends the
   * nudge by itself (the eligibility read requires no password).
   */
  passwordNudgeDismissedAt: timestamp("password_nudge_dismissed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Better Auth `session` model — cookie sessions for signed-in owners/staff. */
export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    tokenUnique: uniqueIndex("session_token_unique").on(t.token),
  })
);

/** Better Auth `account` model (provider accounts; magic link writes here too). */
export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    accountId: text("account_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    providerAccountUnique: uniqueIndex("account_provider_account_unique").on(
      t.providerId,
      t.accountId
    ),
  })
);

/** Better Auth `verification` model (magic-link tokens live here). */
export const verification = pgTable("verification", {
  id: text("id").primaryKey().notNull(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Self-serve password reset token (P5 — storage, no behaviour yet).
 *
 * The emailed link carries the raw token once; only its SHA-256 hash is
 * stored, like the invitation and order-tracking tokens. Single use:
 * consuming a valid token stamps `usedAt`, and an expired or spent token
 * reads as invalid. 30-minute expiry per the password plan §10. B4's
 * no-secret rule for `account_access_state` is untouched — this table
 * holds the hash, the panel never selects it.
 */
export const passwordResetToken = pgTable(
  "password_reset_token",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: createdAt(),
  },
  (t) => ({
    tokenUnique: uniqueIndex("password_reset_token_hash_unique").on(t.tokenHash),
  })
);

/**
 * Better Auth `twoFactor` model (storage only, no behaviour).
 *
 * Shape confirmed against better-auth 1.7.10 (`two-factor/schema.ts`):
 * table `two_factor`, secret + user id indexed, `backupCodes` one JSON
 * string, `verified` defaulting true. The plugin returns none of the
 * secret columns to callers (`returned: false`); the repo upholds the
 * same rule by never selecting this table outside the auth library.
 * Backup codes are JSON by default and encrypted only when the plugin is
 * configured with `storeBackupCodes: "encrypted"` — a P6 runtime choice,
 * recorded here so it is not missed.
 */
export const twoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: timestamp("locked_until"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    secretIdx: index("two_factor_secret_idx").on(t.secret),
    userIdx: index("two_factor_user_id_idx").on(t.userId),
  })
);

/**
 * Platform operators (the admin panel's identity — B0).
 *
 * One row per user; the panel reads this table per request, server-side,
 * and it is never exposed to the browser (no Better Auth additional field).
 * V1 enforces operator-only: `viewer` exists in the enum for the V2
 * read-only support role, which nothing checks yet. Revocation sets
 * `revokedAt` instead of deleting the row, so the grant history survives;
 * it never touches the user's café memberships. The first operators are
 * created by the CLI script (`npm run admin:platform`), which leaves
 * `grantedBy` null for the bootstrap grant.
 */
export const platformAdmin = pgTable(
  "platform_admin",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["operator", "viewer"] })
      .notNull()
      .$defaultFn(() => "operator" as const),
    grantedBy: text("granted_by"),
    grantedAt: timestamp("granted_at").notNull().defaultNow(),
    revokedAt: timestamp("revoked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt().$onUpdateFn(() => new Date()),
  },
  (t) => ({
    userUnique: uniqueIndex("platform_admin_user_unique").on(t.userId),
  })
);

/** Platform operator roles. V1 enforces `operator` only; `viewer` is V2. */
export type PlatformAdminRole = "operator" | "viewer";

/**
 * Account suspensions (the platform safety action — B1).
 *
 * Suspension belongs to an ACCOUNT, never a café: diners keep ordering and
 * published menus keep serving while an owner is investigated. One row per
 * suspension; `liftedAt` is set on restore. The partial unique index holds
 * at most one OPEN suspension per account — a second suspend is a conflict,
 * never a second row. History (with its reason) survives restore, so a
 * later operator can see why it happened. Reasons mirror the prototype's
 * seed (`Abuse or spam`, `Owner request`) plus the `other` escape hatch.
 */
export const SUSPENSION_REASONS = ["abuse_or_spam", "owner_request", "other"] as const;

export type SuspensionReason = (typeof SUSPENSION_REASONS)[number];

export const accountSuspension = pgTable(
  "account_suspension",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    reason: text("reason", { enum: SUSPENSION_REASONS }).notNull(),
    note: text("note"),
    suspendedBy: text("suspended_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    liftedAt: timestamp("lifted_at"),
    liftedBy: text("lifted_by").references(() => user.id, {
      onDelete: "set null",
    }),
    liftNote: text("lift_note"),
  },
  (t) => ({
    openUnique: uniqueIndex("account_suspension_open_unique")
      .on(t.userId)
      .where(isNull(t.liftedAt)),
  })
);

/**
 * Platform audit trail (B1 records the base four; B4/B5 add families).
 *
 * Append-only in the repository: no update, no delete. Actor and target
 * addresses are snapshotted so history stays readable after an account is
 * removed; the id columns are best-effort links that null out with the
 * user. Reads are deliberately not logged (plan §8). Mirrors
 * `restaurant_audit_event`'s shape minus the restaurant scope — the
 * platform has no tenant.
 */
export const PLATFORM_EVENT_ACTIONS = [
  "account.suspended",
  "account.restored",
  "operator.granted",
  "operator.access_revoked",
  "password.reset",
  "account.unlocked",
  "two_factor.reset",
] as const;

export type PlatformEventAction = (typeof PLATFORM_EVENT_ACTIONS)[number];

export const platformEvent = pgTable(
  "platform_event",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    action: text("action", { enum: PLATFORM_EVENT_ACTIONS }).notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** Snapshot of the actor's address (null for the CLI bootstrap grant). */
    actorEmail: text("actor_email"),
    targetUserId: text("target_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** Snapshot of the affected account's address. */
    targetEmail: text("target_email"),
    /** Free-form human detail, e.g. the restore note. */
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => ({
    actionCreatedIdx: index("platform_event_action_created_idx").on(t.action, t.createdAt),
  })
);

/**
 * Operator-visible sign-in state for one account (B4 — operator side only).
 *
 * Password enforcement in the app ships with the password work, not V1:
 * this table records what the operator panel shows and what its two
 * actions change — never a hash, never a token. `passwordSetAt` is null
 * until the account sets its first password (the link-only cutover);
 * `resetRequired` + `resetSentAt` mark an outstanding forced reset;
 * `failedAttempts` + `lockedUntil` are the 5-attempt/15-minute lockout
 * the operator's Unlock action clears. Rows are created on demand by
 * the actions below, so a missing row reads as "no password yet".
 */
export const accountAccessState = pgTable("account_access_state", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  passwordSetAt: timestamp("password_set_at"),
  resetRequired: boolean("reset_required").notNull().default(false),
  resetSentAt: timestamp("reset_sent_at"),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until"),
  updatedAt: updatedAt().$onUpdateFn(() => new Date()),
});

/**
 * A restaurant (café) tenant. `slug` is the café's public `/r/<slug>`
 * address — the prefix of every table QR code and every published menu link
 * (`/r/<restaurant>/<menu>`) — claimed from the name when it is first
 * needed, so it is nullable until then.
 */
/** Default rough pickup estimate, shown when the owner leaves it blank. */
export const DEFAULT_PICKUP_ESTIMATE = "Ready in about 20 min";

/** Which till a pickup diner pays at. `choice` lets the diner pick per order. */
export type PickupPayment = "online" | "counter" | "choice";

export const restaurant = pgTable(
  "restaurant",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    slug: text("slug"),
    /**
     * IANA time zone the menus' opening windows are written in
     * (`src/features/availability/schema.ts` stores wall-clock times).
     * Captured from the owner's browser when opening times are saved and
     * used to decide open/closed for diners; null means UTC (the fallback
     * for restaurants that have never saved hours).
     */
    timeZone: text("time_zone"),
    /**
     * New-order email alerts (R0.4): on by default; a null address means
     * the owners' account emails. Owners flip both in Settings.
     */
    orderAlertsEnabled: boolean("order_alerts_enabled").notNull().default(true),
    orderAlertEmail: text("order_alert_email"),
    /**
     * Pickup orders (slice 1): owner switch, OFF by default; which till the
     * diner pays at (`online` = pay online, `counter` = pay at pickup,
     * `choice` = the diner picks per order); and the rough ready estimate
     * shown verbatim (no clock, no slots). The 120-char cap lives in the
     * feature layer (`src/features/pickup/prefs.ts`), not in DDL.
     */
    pickupEnabled: boolean("pickup_enabled").notNull().default(false),
    pickupPayment: text("pickup_payment", { enum: ["online", "counter", "choice"] })
      .notNull()
      .default("online"),
    pickupEstimate: text("pickup_estimate").notNull().default(DEFAULT_PICKUP_ESTIMATE),
    /**
     * Brand assets (Settings step): logo + cover photo, the same stored
     * shape as a dish photo. Null until the owner uploads one; removal
     * clears the reference while the file stays on the host, because a
     * published page may still serve the old one.
     */
    logo: jsonb("logo").$type<BrandAssetImage | null>(),
    cover: jsonb("cover").$type<BrandAssetImage | null>(),
    /**
     * Diner page theme (V1): a preset id, or null for the shipped
     * Eucalyptus look. Scoped to the diner subtree at render time — never
     * `:root` — so it re-skins the diner without touching the owner app.
     */
    dinerTheme: jsonb("diner_theme").$type<DinerTheme>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt().$onUpdateFn(() => new Date()),
  },
  (t) => ({
    slugUnique: uniqueIndex("restaurant_slug_unique").on(t.slug),
  })
);

/** Roles within a restaurant. Diners/customers never hold a membership. */
export type RestaurantRole = "owner" | "staff";

/** Owner/staff membership linking a Better Auth user to a restaurant. */
export const restaurantMembership = pgTable(
  "restaurant_membership",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "staff"] })
      .notNull()
      .$defaultFn(() => "owner" as RestaurantRole),
    /**
     * Explicit capability grant for this membership (see
     * `src/features/tenancy/permissions.ts`). Empty means "the role's
     * defaults", so existing rows need no backfill; a non-empty array is the
     * member's full staff grant. Owners always hold every capability.
     */
    permissions: text("permissions").array().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => ({
    membershipUnique: uniqueIndex("restaurant_membership_unique").on(t.restaurantId, t.userId),
  })
);

/**
 * A pending invitation to join a restaurant by email.
 *
 * Only the SHA-256 hash of the token is stored; the raw token travels once,
 * in the invitation email, and is the only credential needed to view the
 * invite. Accepting requires a signed-in account whose email matches — the
 * token alone can never grant access to a different address. Rows are kept
 * after acceptance for audit and cascade away with the restaurant.
 */
export const restaurantInvitation = pgTable(
  "restaurant_invitation",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    /** Normalized (lowercase, trimmed) invitee address. */
    email: text("email").notNull(),
    role: text("role", { enum: ["owner", "staff"] }).notNull(),
    /** SHA-256 hex of the one-time token; the raw token is only emailed. */
    tokenHash: text("token_hash").notNull(),
    invitedBy: text("invited_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at").notNull(),
    acceptedAt: timestamp("accepted_at"),
    createdAt: createdAt(),
  },
  (t) => ({
    tokenUnique: uniqueIndex("restaurant_invitation_token_unique").on(t.tokenHash),
    restaurantEmailIdx: index("restaurant_invitation_restaurant_email_idx").on(
      t.restaurantId,
      t.email
    ),
  })
);

/** Team actions recorded for the audit trail (newest first when listed). */
export const AUDIT_ACTIONS = [
  "invitation_sent",
  "invitation_resent",
  "invitation_revoked",
  "invitation_accepted",
  "member_added",
  "member_role_changed",
  "member_removed",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/**
 * One team-management event, for the account's activity list.
 *
 * Names and addresses are snapshotted (`actor_name`, `target_name`,
 * `target_email`) so history stays readable after an account is deleted;
 * the id columns are best-effort links and go null with the user. Rows
 * cascade with the restaurant.
 */
export const restaurantAuditEvent = pgTable(
  "restaurant_audit_event",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    /** Snapshot of the actor's display name (or address when blank). */
    actorName: text("actor_name").notNull(),
    action: text("action", { enum: AUDIT_ACTIONS }).notNull(),
    /** Snapshot of the affected account/address. */
    targetEmail: text("target_email"),
    targetName: text("target_name"),
    /** Free-form human detail, e.g. "staff → owner" or the invited role. */
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => ({
    restaurantCreatedIdx: index("restaurant_audit_restaurant_created_idx").on(
      t.restaurantId,
      t.createdAt
    ),
  })
);

/**
 * A menu document owned by a restaurant (server-backed menus).
 * `doc` is the full canonical `MenuDocument` as jsonb, re-validated with
 * the same Zod schema on every read and write so a malformed row fails
 * loudly instead of rendering garbage (AGENTS.md, one canonical schema).
 * `title`/`currency` are denormalized for cheap library listings, and
 * `updated_at` mirrors `doc.updatedAt`: it is the single column the
 * "changed elsewhere" conflict check compares against, and it is stamped
 * from the server clock on every write — the server owns the timeline.
 */
export const menu = pgTable(
  "menu",
  {
    /** Client-generated (app) id — preserved by "Move my menus to my account". */
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    currency: text("currency"),
    doc: jsonb("doc").$type<unknown>().notNull(),
    /**
     * Opening windows (`src/features/availability/schema.ts`): an empty
     * array means always open. Stored on the menu row — not in `doc` — so
     * a time change takes effect without republishing, and the table
     * landing can filter live menus without reading every snapshot.
     */
    availability: jsonb("availability").$type<unknown>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    // Library listings are scoped to one restaurant.
    restaurantIdx: index("menu_restaurant_idx").on(t.restaurantId),
  })
);

/**
 * An immutable published snapshot of a menu. Publishing copies the
 * canonical document here, so a later edit never silently changes what a
 * diner's order is priced against — "publish changes" creates the next
 * revision and moves the live pointer. `sourceUpdatedAt` records the
 * `menu.updated_at` the snapshot was taken from: when the live revision's
 * value no longer matches the menu row, the owner has draft changes that are
 * not published.
 *
 * `doc` is re-validated with the canonical Zod schema on read, exactly like
 * `menu.doc`; history rows are never rewritten.
 */
export const menuRevision = pgTable(
  "menu_revision",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    menuId: text("menu_id")
      .notNull()
      .references(() => menu.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    doc: jsonb("doc").$type<unknown>().notNull(),
    /** The menu revision this snapshot was published from (conflict-free compare). */
    sourceUpdatedAt: timestamp("source_updated_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    menuIdx: index("menu_revision_menu_idx").on(t.menuId, t.createdAt),
  })
);

/**
 * The live pointer for a menu: whether table ordering offers it,
 * which revision it serves, and its address segment under the café.
 *
 * There is no public menu page to serve: diners arrive through a table card
 * and order from the snapshot the pointer selects. A view count was removed
 * with that page — nothing counts a "view" that no longer exists.
 *
 * The slug is unique **inside one restaurant**, not globally: two cafés can
 * both hold `lunch` in their own addresses, so no one gets an unpredictable
 * "-2" suffix for a title somebody else happened to use first. Unpublishing
 * keeps this row and its slug (`publishedAt` and `liveRevisionId` become
 * null), so the address stays with the same café instead of being recycled
 * by whoever grabs it next. Publishing again reuses it.
 */
export const publishedMenu = pgTable(
  "published_menu",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    menuId: text("menu_id")
      .notNull()
      .references(() => menu.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    liveRevisionId: text("live_revision_id").references(() => menuRevision.id, {
      onDelete: "set null",
    }),
    /** Null = reserved but not offered by table ordering. */
    publishedAt: timestamp("published_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt().$onUpdateFn(() => new Date()),
  },
  (t) => ({
    menuUnique: uniqueIndex("published_menu_menu_unique").on(t.menuId),
    restaurantSlugUnique: uniqueIndex("published_menu_restaurant_slug_unique").on(
      t.restaurantId,
      t.slug
    ),
  })
);

/**
 * A table order (ordering across devices).
 *
 * `restaurant_id` scopes the order to a tenant; `menu_id` is nullable and
 * clears if the menu is deleted, while `menu_title`/`currency` and every line
 * keep a snapshot so order history survives menu edits and deletions. The
 * total is computed on the server only and stored in integer cents; it is
 * null as soon as any line has no price (never a partial
 * sum). Status is one of new / preparing / served / cancelled and only ever moves forward.
 */
export const order = pgTable(
  "order",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    menuId: text("menu_id").references(() => menu.id, { onDelete: "set null" }),
    menuTitle: text("menu_title").notNull(),
    /** Free-form table label copied from the link: "3", "Patio 2", "Bar". */
    tableLabel: text("table_label").notNull(),
    /**
     * How the diner gets the food: `dine_in` (table QR, the default) or
     * `pickup` (ordered ahead, collected at the counter). Pickup rows keep
     * `table_label = 'Pickup'` — the column stays not-null, and the label
     * reads as the collection point on the board. Existing rows are
     * dine-in.
     */
    kind: text("kind", { enum: ["dine_in", "pickup"] })
      .notNull()
      .default("dine_in"),
    currency: text("currency"),
    note: text("note"),
    /** The diner's name; null on rows written before the details step. */
    dinerName: text("diner_name"),
    /** The number the café can reach a pickup diner on; null on dine-in rows. */
    pickupPhone: text("pickup_phone"),
    /** Ready-email only. Null = no email is ever sent for that order. */
    pickupEmail: text("pickup_email"),
    status: text("status", { enum: ["new", "preparing", "served", "cancelled"] })
      .notNull()
      .$defaultFn(() => "new" as const),
    /** Server-computed cents; null when any line is unpriced. */
    totalCents: integer("total_cents"),
    /**
     * Card-payment state for the order (Commit 2 — café Stripe payments).
     * Independent of the kitchen `status`: a ticket is workable whether it
     * is unpaid, paid, or failed. Only forward transitions are written
     * (`src/features/payments/schema.ts`); `paid` leaves only via `refunded`.
     */
    paymentStatus: text("payment_status", {
      enum: ["unpaid", "pending", "paid", "failed", "refunded"],
    })
      .notNull()
      .$defaultFn(() => "unpaid" as const),
    /** Which provider took the payment (`stripe`); null while unpaid. */
    paymentProvider: text("payment_provider"),
    /** The Checkout Session id (`cs_…`) — one open session is reused per order. */
    paymentReference: text("payment_reference"),
    /** The PaymentIntent id (`pi_…`) — what refunds pair against. */
    paymentIntentId: text("payment_intent_id"),
    /** Display-only card label (`Visa •••• 4242`). No PAN, expiry, or CVC. */
    paymentMethodLabel: text("payment_method_label"),
    /** When the payment completed, server clock. */
    paidAt: timestamp("paid_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt().$onUpdateFn(() => new Date()),
  },
  (t) => ({
    restaurantCreatedIdx: index("order_restaurant_created_idx").on(t.restaurantId, t.createdAt),
    restaurantStatusIdx: index("order_restaurant_status_idx").on(t.restaurantId, t.status),
  })
);

/** One line of an order: a snapshot of the menu item at ordering time. */
export const orderLine = pgTable(
  "order_line",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orderId: text("order_id")
      .notNull()
      .references(() => order.id, { onDelete: "cascade" }),
    menuItemId: text("menu_item_id").notNull(),
    name: text("name").notNull(),
    variantName: text("variant_name"),
    /** Integer cents, or null when the menu showed no price. */
    unitPriceCents: integer("unit_price_cents"),
    quantity: integer("quantity").notNull(),
    /**
     * Which menu this line came from (multi-menu table orders). Nullable
     * like `order.menu_id`: clears when the menu is deleted, and stays
     * null on rows written before per-line provenance existed.
     */
    menuId: text("menu_id").references(() => menu.id, { onDelete: "set null" }),
    /** Menu title snapshot, so history reads without loading the menu. */
    menuTitle: text("menu_title"),
  },
  (t) => ({
    orderIdx: index("order_line_order_idx").on(t.orderId),
  })
);

/**
 * One picked add-on on an order line.
 *
 * A snapshot like the line itself: group/choice names as the kitchen reads
 * them, and the server-resolved delta in cents (null when the menu showed
 * none). Rows cascade with the line, so deleting an order never orphans a
 * pick — and history never rewrites when the menu is renamed.
 */
export const orderLineOption = pgTable(
  "order_line_option",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orderLineId: text("order_line_id")
      .notNull()
      .references(() => orderLine.id, { onDelete: "cascade" }),
    groupName: text("group_name").notNull(),
    choiceName: text("choice_name").notNull(),
    /** Delta in cents, or null when the menu showed no extra. */
    priceDeltaCents: integer("price_delta_cents"),
  },
  (t) => ({
    lineIdx: index("order_line_option_line_idx").on(t.orderLineId),
  })
);

/**
 * Read-only tracking tokens for diners (order tracking v1).
 *
 * One row per issued token: only the SHA-256 hash is stored, never the raw
 * token. The token is scoped to a single order, read-only, and expires via
 * `expiresAt` (7-day hard cap) plus a lazy terminal grace check in the repo
 * (24h after served/cancelled). Rows cascade with the order.
 */
export const orderTracking = pgTable(
  "order_tracking",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orderId: text("order_id")
      .notNull()
      .references(() => order.id, { onDelete: "cascade" }),
    /** SHA-256 hex of the bearer token; the raw token is returned once only. */
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    tokenUnique: uniqueIndex("order_tracking_token_unique").on(t.tokenHash),
    orderIdx: index("order_tracking_order_idx").on(t.orderId),
  })
);

/**
 * Fixed-window counters for the anonymous order endpoint.
 * `key` is a one-way hash of the caller's address plus the window minute, so
 * no raw IP is stored; rows are tiny and can be swept by age.
 */
export const orderRateLimit = pgTable("order_rate_limit", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start").notNull(),
  count: integer("count").notNull().default(0),
});

/**
 * New-order email receipts (R0.4): one row per emailed order. The unique
 * order id makes sends idempotent (a retry never double-emails), and the
 * restaurant+time index backs the digest guard that skips the chatter when
 * a rush would otherwise fire an email per order every minute.
 */
export const orderEmailLog = pgTable(
  "order_email_log",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    orderId: text("order_id").notNull(),
    email: text("email").notNull(),
    sentAt: createdAt(),
  },
  (t) => ({
    orderUnique: uniqueIndex("order_email_log_order_unique").on(t.orderId),
    restaurantSentIdx: index("order_email_log_restaurant_sent_idx").on(t.restaurantId, t.sentAt),
  })
);

/**
 * Pickup ready-email receipts (pickup slice 4): one row per pickup order
 * emailed to the diner when the kitchen marks it served ("Ready"). The
 * unique order id makes sends idempotent — a retried Serve tap or a
 * repeated PATCH never double-emails. Null-email orders never reach this
 * table: no send attempt means no row, no error.
 */
export const pickupReadyEmailLog = pgTable(
  "pickup_ready_email_log",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    orderId: text("order_id").notNull(),
    email: text("email").notNull(),
    sentAt: createdAt(),
  },
  (t) => ({
    orderUnique: uniqueIndex("pickup_ready_email_log_order_unique").on(t.orderId),
  })
);

/**
 * One extraction, recorded for the free-launch cost brake.
 *
 * `user_id` is null for the anonymous local-first flow, which is instead
 * identified by `caller_hash` — a one-way hash of the caller's address, never
 * the address itself. `input_tokens`/`output_tokens` are what the provider
 * reported (null when it reported nothing), and `cost_micros` is null unless
 * both token counts and per-token rates are configured: no invented prices.
 *
 * Rows are the source of truth for the monthly per-account cap and for the
 * spend panel; they are kept as an audit trail even after the cap changes.
 */
export const extractionUsage = pgTable(
  "extraction_usage",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    /** Hashed caller address for anonymous extraction; null when signed in. */
    callerHash: text("caller_hash"),
    requestId: text("request_id").notNull(),
    /**
     * Vendor that served the attempt. Defaults to `gemini` so rows written
     * before Groq existed (all Gemini) keep an honest value.
     */
    provider: text("provider", { enum: ["gemini", "groq"] })
      .notNull()
      .default("gemini"),
    model: text("model").notNull(),
    pages: integer("pages").notNull(),
    imageBytes: integer("image_bytes").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    /** Micro-USD (1e-6 dollars); null when rates or token counts are unknown. */
    costMicros: bigint("cost_micros", { mode: "number" }),
    status: text("status", { enum: ["succeeded", "failed"] }).notNull(),
    errorCode: text("error_code"),
    createdAt: createdAt(),
  },
  (t) => ({
    userCreatedIdx: index("extraction_usage_user_created_idx").on(t.userId, t.createdAt),
    callerCreatedIdx: index("extraction_usage_caller_created_idx").on(t.callerHash, t.createdAt),
  })
);

/**
 * Assistant usage ledger (A1). One row per model attempt, successful or not.
 *
 * `neurons` is the provider's own metering (Workers AI returns `usage.neurons`)
 * so the cost column is exact rather than rate-guessed; it is null when the
 * provider omitted the figure. The daily ceiling counts rows across all
 * accounts because the Workers AI free allocation is shared by the account.
 */
export const assistantUsage = pgTable(
  "assistant_usage",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    requestId: text("request_id").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    /** Fractional neurons are normal (e.g. 0.794 for a 32-token ping). */
    neurons: doublePrecision("neurons"),
    /** Paid-equivalent micro-USD at $0.011 / 1,000 neurons; null when unknown. */
    costMicros: bigint("cost_micros", { mode: "number" }),
    latencyMs: integer("latency_ms"),
    status: text("status", { enum: ["succeeded", "failed"] }).notNull(),
    errorCode: text("error_code"),
    createdAt: createdAt(),
  },
  (t) => ({
    userCreatedIdx: index("assistant_usage_user_created_idx").on(t.userId, t.createdAt),
    createdIdx: index("assistant_usage_created_idx").on(t.createdAt),
  })
);

/**
 * A café's own card-payment connection (Commit 2 — café Stripe payments).
 *
 * One row per (restaurant, provider); v1 holds `stripe` only. `mode` is the
 * café's choice (`online` vs pay-at-the-counter `at_venue`, the default);
 * `livemode` is Stripe's own flag (test vs live account) — two different
 * things that a single `mode` column would confuse. `requirementCodes`
 * stores Stripe's requirement **codes** only, never the KYC values.
 */
export const restaurantPaymentAccount = pgTable(
  "restaurant_payment_account",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["stripe"] })
      .notNull()
      .$defaultFn(() => "stripe" as const),
    mode: text("mode", { enum: ["online", "at_venue"] })
      .notNull()
      .$defaultFn(() => "at_venue" as const),
    /** Stripe's test/live flag for this connected account. */
    livemode: boolean("livemode").notNull().default(false),
    /** The `acct_…` id on the provider. */
    externalAccountId: text("external_account_id").notNull(),
    /** Cached capability verdict: active / pending / restricted / unavailable. */
    status: text("status", { enum: ["pending", "active", "restricted", "unavailable"] })
      .notNull()
      .$defaultFn(() => "pending" as const),
    chargesEnabled: boolean("charges_enabled").notNull().default(false),
    payoutsEnabled: boolean("payouts_enabled").notNull().default(false),
    detailsSubmitted: boolean("details_submitted").notNull().default(false),
    country: text("country"),
    defaultCurrency: text("default_currency"),
    /** Stripe requirement codes only (e.g. `individual.verification.document`). */
    requirementCodes: text("requirement_codes").array().notNull().default([]),
    /** When the account was first linked. */
    connectedAt: timestamp("connected_at"),
    /** When Stripe's status was last read (webhook or manual check). */
    statusCheckedAt: timestamp("status_checked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt().$onUpdateFn(() => new Date()),
  },
  (t) => ({
    restaurantProviderUnique: uniqueIndex(
      "restaurant_payment_account_restaurant_provider_unique"
    ).on(t.restaurantId, t.provider),
    externalAccountUnique: uniqueIndex("restaurant_payment_account_external_account_unique").on(
      t.externalAccountId
    ),
  })
);

/**
 * Stripe webhook replay guard (Commit 2). `id` is the event id (`evt_…`), so
 * a redelivered event is a no-op insert. `accountId` is the connected
 * account the event arrived for (pair authorisation); `orderId` the order it
 * was applied to, when any. Rows cascade with the order.
 */
export const stripeEvent = pgTable("stripe_event", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  accountId: text("account_id"),
  orderId: text("order_id").references(() => order.id, { onDelete: "cascade" }),
  receivedAt: createdAt(),
});

/** Everything the Drizzle adapter and app code share. */
export const schema = {
  user,
  session,
  account,
  verification,
  passwordResetToken,
  twoFactor,
  platformAdmin,
  accountAccessState,
  restaurant,
  restaurantMembership,
  restaurantInvitation,
  restaurantAuditEvent,
  menu,
  menuRevision,
  publishedMenu,
  order,
  orderLine,
  orderLineOption,
  orderTracking,
  orderRateLimit,
  orderEmailLog,
  pickupReadyEmailLog,
  restaurantPaymentAccount,
  stripeEvent,
  extractionUsage,
  assistantUsage,
};

/** A restaurant as seen by a member: restaurant fields + that member's role. */
export type RestaurantWithRole = {
  id: string;
  name: string;
  slug: string | null;
  createdAt: Date;
  updatedAt: Date;
  role: RestaurantRole;
};
