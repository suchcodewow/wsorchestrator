/** Every table, enum and limit in the database. */

import {
  pgTable,
  text,
  timestamp,
  jsonb,
  boolean,
  integer,
  bigint,
  uuid,
  bigserial,
  primaryKey,
  foreignKey,
  pgEnum,
  index,
  uniqueIndex,
  check,
  customType,
  date,
  doublePrecision,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { AdapterAccountType } from "next-auth/adapters";
import type { DeployedContent } from "@/lib/harness-deploy-selection";
import type { TourTarget } from "@/lib/tours/target";
import type { VideoLanguage } from "@/lib/mimir/map/schema";
import type { ExperienceId } from "@/lib/mimir/experiences";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const themePreference = pgEnum("theme_preference", THEME_PREFERENCES);

/**
 * The workshop area's roles, lowest first — `lib/roles.ts` compares by position.
 */
export const WORKSHOP_ROLES = ["none", "contributor", "operator", "manager", "administrator"] as const;
export type WorkshopRole = (typeof WORKSHOP_ROLES)[number];

export const workshopRole = pgEnum("workshop_role", WORKSHOP_ROLES);

/** The training area's roles, lowest first. No role at all is no access. */
export const TRAINING_ROLES = ["viewer", "administrator"] as const;
export type TrainingRole = (typeof TRAINING_ROLES)[number];

export const trainingRole = pgEnum("training_role", TRAINING_ROLES);

/**
 * The assessments area's roles, lowest first. No role at all is no access.
 * eVals is one part of the area. The database type and its columns keep their
 * original name, `evals_role`, from before the area covered more than eVals.
 */
export const ASSESSMENTS_ROLES = ["viewer", "administrator"] as const;
export type AssessmentsRole = (typeof ASSESSMENTS_ROLES)[number];

export const assessmentsRole = pgEnum("evals_role", ASSESSMENTS_ROLES);

/** The Events area's roles, lowest first. No role at all is no access, beyond the events someone is named on. */
export const EVENTS_ROLES = ["manager", "administrator"] as const;
export type EventsRole = (typeof EVENTS_ROLES)[number];

export const eventsRole = pgEnum("events_role", EVENTS_ROLES);

/**
 * The roles Diagnostic had, as Iris, while it was an area of its own. It is part of the
 * assessments area now — an Assessments Viewer takes it, an Administrator
 * runs it — and the 20261008 migration moved everyone's Iris role into their
 * Assessments role. The columns stay, unread, so an older build still runs
 * against the database after a rollback.
 */
export const IRIS_ROLES = ["taker", "administrator"] as const;
export type IrisRole = (typeof IRIS_ROLES)[number];

export const irisRole = pgEnum("iris_role", IRIS_ROLES);

export const CALENDAR_SCOPES = ["own", "all"] as const;
export type CalendarScope = (typeof CALENDAR_SCOPES)[number];

export const calendarScope = pgEnum("calendar_scope", CALENDAR_SCOPES);

/** A tab a user starred: where it goes, and what the sidebar calls it. */
export type FavoriteTab = { href: string; label: string };

export const users = pgTable("users", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  image: text("image"),
  themePreference: themePreference("theme_preference").notNull().default("system"),
  workshopRole: workshopRole("workshop_role").notNull().default("none"),
  trainingRole: trainingRole("training_role"),
  assessmentsRole: assessmentsRole("evals_role"),
  eventsRole: eventsRole("events_role"),
  /** No longer read; see IRIS_ROLES. */
  irisRole: irisRole("iris_role"),
  isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
  calendarScope: calendarScope("calendar_scope").notNull().default("own"),
  favoriteTabs: jsonb("favorite_tabs")
    .$type<FavoriteTab[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  /** The language they last chose in a Mimir video's player. A video not yet in it plays in English. */
  videoLanguage: text("video_language").$type<VideoLanguage>().notNull().default("en"),
  /** Drifting, glowing dots behind the app, lit for dark and light themes alike. Off until they turn it on. */
  lightningBugMode: boolean("lightning_bug_mode").notNull().default(false),
  /** Made to test the app as, outside production; see src/lib/test-accounts.ts. */
  isTestAccount: boolean("is_test_account").notNull().default(false),
});

export const TEST_ACCOUNT_LIMITS = { name: 80 } as const;

export const accounts = pgTable(
  "accounts",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [primaryKey({ columns: [account.provider, account.providerAccountId] })],
);

export const sessions = pgTable("sessions", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
  /**
   * Lowercased: the employee a platform administrator is viewing the app as
   * in this browser session, or null. Kept on the session rather than the
   * user so it ends at sign-out and never follows them to another device.
   * Read by the session callback in `src/auth.ts`.
   */
  impersonatingEmail: text("impersonating_email"),
});

export const verificationTokens = pgTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (vt) => [primaryKey({ columns: [vt.identifier, vt.token] })],
);

export const runStatus = pgEnum("run_status", [
  "requested",
  "provisioning",
  "applying",
  "ready",
  "destroying",
  "destroy_failed",
  "destroyed",
  "failed",
  "scheduled",
]);

export const CLOUDS = ["aws", "azure", "gcp"] as const;
export type Cloud = (typeof CLOUDS)[number];

export const CLOUD_LABELS: Record<Cloud, string> = {
  aws: "Amazon Web Services",
  azure: "Azure",
  gcp: "Google Cloud Platform",
};

export const WORKSHOP_MODES = ["workshop", "challenge"] as const;
export type WorkshopMode = (typeof WORKSHOP_MODES)[number];

export const workshopMode = pgEnum("workshop_mode", WORKSHOP_MODES);

export const MAX_USERS = 50;

export const WORKSHOP_LIMITS: Record<WorkshopMode, { maxUsers: number; defaultUsers: number; minClouds: number; maxClouds: number }> = {
  workshop: {
    maxUsers: MAX_USERS,
    defaultUsers: 10,
    minClouds: 1,
    maxClouds: CLOUDS.length,
  },
  challenge: { maxUsers: 8, defaultUsers: 1, minClouds: 1, maxClouds: 1 },
};

export const limitsFor = (mode: WorkshopMode) => WORKSHOP_LIMITS[mode];

/**
 * The scenario catalog lives in its own import-free module so the runner's
 * tests can load it and check it against the Terraform manifests it mirrors.
 * Re-exported here because this is where the rest of the workshop vocabulary
 * (`CLOUDS`, `WORKSHOP_MODES`, `WORKSHOP_LIMITS`) lives, and callers should not have
 * to know which of the two files a constant came from.
 */
export { SCENARIOS, isScenarioId, scenariosForCloud, scenariosForClouds, type ScenarioId } from "@/lib/scenario-catalog";

// Also imported, not just re-exported: the runs table below types its column
// with it.
import type { ScenarioId } from "@/lib/scenario-catalog";

export const DAY_SECONDS = 24 * 60 * 60;

export const DEFAULT_TTL_DAYS = 1;
export const MAX_TTL_DAYS = 7;

export const EXTENSION_SECONDS = DAY_SECONDS;

export function editabilityOf(status: RunStatus): "full" | "grow" | "locked" {
  if (status === "scheduled") return "full";
  if (status === "ready") return "grow";
  return "locked";
}

export const workshopRuns = pgTable(
  "workshop_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    mode: workshopMode("mode").notNull().default("workshop"),
    slug: text("slug").notNull(),
    userCount: integer("user_count").notNull(),
    clouds: text("clouds").array().$type<Cloud[]>().notNull().default([]),
    /**
     * Scenario ids the organizer has selected — desired state, which the runner
     * reconciles against what it has actually built. Ids rather than a foreign
     * key: the catalog is code that ships in the runner's image (see
     * `SCENARIOS`), and a long-lived run may name one a later build no longer
     * has.
     */
    scenarios: text("scenarios").array().$type<ScenarioId[]>().notNull().default([]),
    status: runStatus("status").notNull().default("scheduled"),
    scheduledStart: timestamp("scheduled_start", { withTimezone: true }),
    orgUnitPath: text("org_unit_path"),
    gcpProjectId: text("gcp_project_id"),
    statePrefix: text("state_prefix").notNull(),
    harnessOnly: boolean("harness_only").notNull().default(false),
    componentSetId: uuid("component_set_id").references((): AnyPgColumn => harnessComponentSets.id, { onDelete: "set null" }),
    /**
     * The feature flag groups ticked when it was booked: the site's own and the
     * organizer's. Ids rather than a join table, like `scenarios`: the runner
     * reads each group's flags when it provisions, and one deleted since is
     * skipped rather than failing the build.
     */
    featureFlagGroupIds: uuid("feature_flag_group_ids").array().$type<string[]>().notNull().default([]),
    /**
     * The organizer's saved Harness token this run deploys into, or null for
     * this deployment's own account (HarnessEvents). `harnessAccountId` is the
     * token's account, kept so a run whose token has gone can still say where
     * it was built rather than being mistaken for one in the site's account.
     */
    harnessTokenId: uuid("harness_token_id").references((): AnyPgColumn => harnessTokens.id, { onDelete: "set null" }),
    harnessAccountId: text("harness_account_id"),
    /** Which org secrets go into the org: the site's (Orchestrator Settings) and the organizer's (My settings). */
    siteOrgSecrets: boolean("site_org_secrets").notNull().default(true),
    myOrgSecrets: boolean("my_org_secrets").notNull().default(false),
    /** Whether the site's template sources are copied in, and which of the organizer's own. */
    siteTemplates: boolean("site_templates").notNull().default(true),
    templateSourceIds: uuid("template_source_ids").array().$type<string[]>().notNull().default([]),
    /**
     * The organizer's My Content cards ticked when it was booked: contribution
     * captures whose kept changes are built in after the official content. Ids
     * rather than a join table, like `featureFlagGroupIds`: one deleted since is
     * skipped rather than failing the build.
     */
    myContentCaptureIds: uuid("my_content_capture_ids").array().$type<string[]>().notNull().default([]),
    outputs: jsonb("outputs"),
    error: text("error"),
    ttlSeconds: integer("ttl_seconds")
      .notNull()
      .default(DEFAULT_TTL_DAYS * DAY_SECONDS),
    deleteRequested: boolean("delete_requested").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    destroyAttempts: integer("destroy_attempts").notNull().default(0),
    /** Set while a teardown attempt owns this run; see `claimDestroy`. */
    destroyStartedAt: timestamp("destroy_started_at", { withTimezone: true }),
    /**
     * Refreshed every 30 seconds by the runner execution building this run, and
     * cleared when it stops. A stale one is a build that was killed, which the
     * scheduler restarts (`claimBuild`, `deadBuilds` in runner/src/db.ts).
     */
    buildHeartbeatAt: timestamp("build_heartbeat_at", { withTimezone: true }),
    /** How many times the runner restarted this build on its own; reset when it goes ready or a person retries. */
    autoRetries: integer("auto_retries").notNull().default(0),
    /** When the scheduler should start this build again by itself; null when no retry is waiting. */
    retryAt: timestamp("retry_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    destroyedAt: timestamp("destroyed_at", { withTimezone: true }),
    /**
     * The deployment that created this run, and the only one allowed to act on
     * it. Null on rows from before the column, which belong to the database
     * they are in. QA can import a production backup (see
     * `lib/production-import.ts`), and every row that import brings over is
     * stamped `production`, so QA's runner and app leave those workshops alone.
     */
    environment: text("environment"),
  },
  (t) => [
    index("workshop_runs_reaper_idx").on(t.status, t.expiresAt),
    index("workshop_runs_user_idx").on(t.userId, t.createdAt),
    index("workshop_runs_scheduler_idx").on(t.status, t.scheduledStart),
  ],
);

export const CLAIM_LIMITS = { name: 80, from: 80, vacation: 120 } as const;

export const workshopAccounts = pgTable(
  "workshop_accounts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => workshopRuns.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tempPassword: text("temp_password").notNull(),
    azureAccessPass: text("azure_access_pass"),
    azureAccessPassExpiresAt: timestamp("azure_access_pass_expires_at", {
      withTimezone: true,
    }),
    claimedName: text("claimed_name"),
    claimedFrom: text("claimed_from"),
    claimedVacation: text("claimed_vacation"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("workshop_accounts_run_idx").on(t.runId, t.id)],
);

export const runLogs = pgTable(
  "run_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => workshopRuns.id, { onDelete: "cascade" }),
    ts: timestamp("ts", { withTimezone: true }).notNull().defaultNow(),
    stream: text("stream").notNull(),
    message: text("message").notNull(),
  },
  (t) => [index("run_logs_run_idx").on(t.runId, t.id)],
);

export const RESOURCE_KINDS = [
  "org_unit",
  "accounts",
  "harness_org",
  "harness_projects",
  "gcp_project",
  "gke_cluster",
  "azure_resource_group",
  "aks_cluster",
  "aws_account",
  "eks_cluster",
  "harness_delegate",
  "harness_secret",
  "harness_connector",
  "harness_template",
  "harness_components",
  "harness_repos",
] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export const runResources = pgTable(
  "run_resources",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => workshopRuns.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    key: text("key").notNull().default(""),
    label: text("label").notNull(),
    detail: text("detail"),
    url: text("url"),
    done: integer("done"),
    total: integer("total"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("run_resources_run_idx").on(t.runId, t.id), uniqueIndex("run_resources_identity_idx").on(t.runId, t.kind, t.key)],
);

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    source: text("source").notNull().default("manual"),
    prefix: text("prefix").notNull().unique(),
    tokenHash: text("token_hash").notNull(),
    /** Null for a token that never expires; only old bundle tokens carry one. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("api_tokens_user_idx").on(t.userId, t.createdAt)],
);

/**
 * A link that gives whoever follows it, and signs in, the roles it names —
 * as long as they have no access yet. Null means that area is not granted.
 * Only the token's hash is kept; the link itself is shown once.
 */
export const userInvites = pgTable(
  "user_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull().unique(),
    workshopRole: workshopRole("workshop_role"),
    trainingRole: trainingRole("training_role"),
    assessmentsRole: assessmentsRole("evals_role"),
    eventsRole: eventsRole("events_role"),
    /** No longer read or written; see IRIS_ROLES. */
    irisRole: irisRole("iris_role"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    uses: integer("uses").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("user_invites_created_by_idx").on(t.createdBy, t.createdAt)],
);

export const INVITE_TTL_MINUTES = 15;

export const TOKEN_NAME_MAX = 80;

export const MAX_TOKENS_PER_USER = 5;

export const harnessTokens = pgTable(
  "harness_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    accountId: text("account_id").notNull(),
    accountName: text("account_name"),
    principal: text("principal"),
    principalType: text("principal_type"),
    tail: text("tail").notNull(),
    fingerprint: text("fingerprint").notNull(),
    secret: bytea("secret").notNull(),
    permissions: jsonb("permissions")
      .$type<HarnessPermissionCheck[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    deployedOrgName: text("deployed_org_name"),
    deployedOrgIdentifier: text("deployed_org_identifier"),
    deployedAt: timestamp("deployed_at", { withTimezone: true }),
    /** What went into that organization, null for a token never deployed with. */
    deployedContent: jsonb("deployed_content").$type<DeployedContent>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("harness_tokens_user_idx").on(t.userId, t.createdAt),
    uniqueIndex("harness_tokens_fingerprint_idx").on(t.userId, t.fingerprint),
  ],
);

export type HarnessPermissionCheck = {
  permission: string;
  resourceType: string;
  permitted: boolean;
};

export const MAX_HARNESS_TOKENS_PER_USER = 10;

export type HarnessToken = typeof harnessTokens.$inferSelect;

export const COMPONENT_KINDS = ["secret_text", "secret_file", "connector", "template"] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

export const COMPONENT_SCOPES = ["org", "project"] as const;
export type ComponentScope = (typeof COMPONENT_SCOPES)[number];

export const COMPONENT_SET_STATUSES = ["testing", "submitted", "approved", "rejected"] as const;
export type ComponentSetStatus = (typeof COMPONENT_SET_STATUSES)[number];

export const harnessComponentSets = pgTable(
  "harness_component_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    status: text("status").notNull().default("testing"),
    authorId: text("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("harness_component_sets_status_idx").on(t.status, t.updatedAt)],
);

export const harnessComponents = pgTable(
  "harness_components",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    setId: uuid("set_id").references(() => harnessComponentSets.id, {
      onDelete: "cascade",
    }),
    identifier: text("identifier").notNull(),
    kind: text("kind").notNull(),
    scope: text("scope").notNull().default("org"),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    spec: jsonb("spec").notNull(),
    requires: jsonb("requires").notNull().default([]),
    dependsOn: jsonb("depends_on").notNull().default([]),
    versionLabel: text("version_label").notNull().default("1"),
    builtin: boolean("builtin").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("harness_components_baseline_idx")
      .on(t.identifier)
      .where(sql`set_id is null`),
    uniqueIndex("harness_components_set_idx")
      .on(t.setId, t.identifier)
      .where(sql`set_id is not null`),
    index("harness_components_set_list_idx").on(t.setId, t.identifier),
  ],
);

export const labGuides = pgTable(
  "lab_guides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    body: text("body").notNull().default(""),
    authorId: text("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lab_guides_updated_at_idx").on(t.updatedAt)],
);

export const LAB_GUIDE_LIMITS = {
  title: 200,
  summary: 300,
  body: 200_000,
} as const;

export const labWorkshops = pgTable(
  "lab_workshops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    published: boolean("published").notNull().default(false),
    authorId: text("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lab_workshops_published_idx").on(t.published, t.updatedAt)],
);

export const labWorkshopGuides = pgTable(
  "lab_workshop_guides",
  {
    workshopId: uuid("workshop_id")
      .notNull()
      .references(() => labWorkshops.id, { onDelete: "cascade" }),
    guideId: uuid("guide_id")
      .notNull()
      .references(() => labGuides.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workshopId, t.guideId] }),
    index("lab_workshop_guides_order_idx").on(t.workshopId, t.position),
    index("lab_workshop_guides_guide_idx").on(t.guideId),
  ],
);

export const LAB_WORKSHOP_LIMITS = {
  title: 200,
  summary: 300,
  guides: 50,
} as const;

export const labImages = pgTable(
  "lab_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    alt: text("alt").notNull().default(""),
    mimeType: text("mime_type").notNull(),
    bytes: integer("bytes").notNull(),
    data: bytea("data").notNull(),
    authorId: text("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lab_images_created_at_idx").on(t.createdAt)],
);

export const LAB_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export const LAB_IMAGE_LIMITS = {
  name: 200,
  alt: 300,
  bytes: 5 * 1024 * 1024,
} as const;

export const allowedEmailDomains = pgTable(
  "allowed_email_domains",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    domain: text("domain").notNull(),
    note: text("note").notNull().default(""),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("allowed_email_domains_domain_idx").on(t.domain)],
);

export const ALLOWED_DOMAIN_LIMITS = { domain: 253, note: 200 } as const;

export type AllowedEmailDomain = typeof allowedEmailDomains.$inferSelect;

/**
 * The sidebar pages an administrator has hidden for everyone, by the href of
 * their `nav.ts` entry; see `src/lib/hidden-pages.ts`. A page with no row is
 * shown. Hiding only takes the entry out of the menus: the page still opens.
 */
export const hiddenPages = pgTable("hidden_pages", {
  href: text("href").primaryKey(),
  hiddenBy: text("hidden_by").references(() => users.id, { onDelete: "set null" }),
  hiddenAt: timestamp("hidden_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The sites allowed to show the app in a frame; see `src/lib/frame-domains.ts`. */
export const allowedFrameDomains = pgTable(
  "allowed_frame_domains",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    domain: text("domain").notNull(),
    note: text("note").notNull().default(""),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("allowed_frame_domains_domain_idx").on(t.domain)],
);

export const ORG_SECRET_KINDS = ["text", "file"] as const;
export type OrgSecretKind = (typeof ORG_SECRET_KINDS)[number];

export const harnessOrgSecrets = pgTable(
  "harness_org_secrets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Whose secret it is, or null for the site's own. */
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    identifier: text("identifier").notNull(),
    kind: text("kind").notNull(),
    fileName: text("file_name"),
    bytes: integer("bytes").notNull(),
    secret: bytea("secret").notNull(),
    updatedBy: text("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One value per name within an owner. Two indexes rather than one on
    // (user_id, identifier), because Postgres treats nulls as distinct and so
    // would let two site-wide rows share a name.
    uniqueIndex("harness_org_secrets_identifier_idx")
      .on(t.identifier)
      .where(sql`${t.userId} is null`),
    uniqueIndex("harness_org_secrets_user_identifier_idx")
      .on(t.userId, t.identifier)
      .where(sql`${t.userId} is not null`),
  ],
);

export const ORG_SECRET_LIMITS = {
  identifier: 128,
  fileName: 255,
  bytes: 256 * 1024,
} as const;

export type HarnessOrgSecret = typeof harnessOrgSecrets.$inferSelect;

/**
 * A named set of Harness feature flags a workshop can turn on in the account it
 * deploys into: the site's own (Orchestrator Settings → Flags) or one user's
 * (My settings → Flags).
 */
export const featureFlagGroups = pgTable(
  "feature_flag_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Whose group it is, or null for the site's own. */
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Harness feature flag identifiers, each turned on (variation `true`) for the account. */
    flags: text("flags").array().$type<string[]>().notNull().default([]),
    updatedBy: text("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One name per owner, split in two for the reason harness_org_secrets is.
    uniqueIndex("feature_flag_groups_name_idx")
      .on(sql`lower(${t.name})`)
      .where(sql`${t.userId} is null`),
    uniqueIndex("feature_flag_groups_user_name_idx")
      .on(t.userId, sql`lower(${t.name})`)
      .where(sql`${t.userId} is not null`),
  ],
);

export const FEATURE_FLAG_LIMITS = {
  name: 120,
  description: 1000,
  flag: 200,
  flags: 200,
} as const;

export type FeatureFlagGroup = typeof featureFlagGroups.$inferSelect;

export const harnessTemplateSources = pgTable(
  "harness_template_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Whose source it is, or null for the site's own. */
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    accountId: text("account_id").notNull(),
    accountName: text("account_name"),
    orgIdentifier: text("org_identifier").notNull(),
    orgName: text("org_name"),
    projectIdentifier: text("project_identifier").notNull().default(""),
    projectName: text("project_name"),
    tail: text("tail").notNull(),
    fingerprint: text("fingerprint").notNull(),
    secret: bytea("secret").notNull(),
    addedBy: text("added_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // As with org secrets, one index per owner kind, since a nullable user_id
    // inside a single index would not hold the site's own rows apart.
    uniqueIndex("harness_template_sources_idx")
      .on(t.fingerprint, t.orgIdentifier, t.projectIdentifier)
      .where(sql`${t.userId} is null`),
    uniqueIndex("harness_template_sources_user_idx")
      .on(t.userId, t.fingerprint, t.orgIdentifier, t.projectIdentifier)
      .where(sql`${t.userId} is not null`),
  ],
);

/** The limit is per owner: the site has its own, and so does each user. */
export const MAX_TEMPLATE_SOURCES = 25;

export type HarnessTemplateSource = typeof harnessTemplateSources.$inferSelect;

/**
 * Where a workshop's copy of a repository lands: once in the workshop's
 * organization, or once inside every attendee's own project.
 */
export const REPO_SCOPES = ["org", "project"] as const;
export type RepoScope = (typeof REPO_SCOPES)[number];

export const harnessRepos = pgTable(
  "harness_repos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The GitHub URL an administrator typed, kept verbatim to show back. */
    url: text("url").notNull(),
    /** The `owner/name` the Harness importer takes, parsed out of the URL. */
    providerRepo: text("provider_repo").notNull(),
    /** What the repository is called once it is in Harness. */
    identifier: text("identifier").notNull(),
    scope: text("scope").notNull(),
    addedBy: text("added_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One name per scope. Harness keeps org repos and project repos in separate
    // spaces, so the same name at both levels is legal — two rows for the same
    // name at the *same* level is only ever a mistake.
    uniqueIndex("harness_repos_identifier_idx").on(t.identifier, t.scope),
  ],
);

export const REPO_LIMITS = { url: 500, identifier: 100 } as const;

export type HarnessRepo = typeof harnessRepos.$inferSelect;

export const harnessDeployedSecrets = pgTable(
  "harness_deployed_secrets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenId: uuid("token_id").references(() => harnessTokens.id, {
      onDelete: "set null",
    }),
    accountId: text("account_id").notNull(),
    orgIdentifier: text("org_identifier").notNull(),
    secretIdentifier: text("secret_identifier").notNull(),
    kind: text("kind").notNull(),
    harnessUpdatedAt: timestamp("harness_updated_at", { withTimezone: true }),
    writtenAt: timestamp("written_at", { withTimezone: true }).notNull().defaultNow(),
    scrubAfter: timestamp("scrub_after", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("pending"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("harness_deployed_secrets_idx").on(t.accountId, t.orgIdentifier, t.secretIdentifier),
    index("harness_deployed_secrets_due_idx").on(t.status, t.scrubAfter),
  ],
);

export const SCRUB_STATUSES = ["pending", "scrubbed", "skipped", "failed"] as const;
export type ScrubStatus = (typeof SCRUB_STATUSES)[number];

export type HarnessDeployedSecret = typeof harnessDeployedSecrets.$inferSelect;

/**
 * Everyone HiBob has listed, kept up to date in place by each sync, and
 * everyone with a bootcamp history from before the app, whom HiBob may never
 * have sent. Someone HiBob stops sending stays, marked inactive. Until 0034
 * this was `hibob_employees`.
 */
/** Where a captured change lives, and which tab it shows on. */
export const CAPTURE_SOURCES = ["harness", "aws", "azure", "gcp"] as const;
export type CaptureSource = (typeof CAPTURE_SOURCES)[number];

export const CAPTURE_SOURCE_LABELS: Record<CaptureSource, string> = {
  harness: "Harness Org",
  aws: "Amazon Web Services",
  azure: "Azure",
  gcp: "Google Cloud Platform",
};

/** queued: waiting for the runner; capturing: the runner is reading; ready: changes to review; failed: see `error`. */
export const CAPTURE_STATUSES = ["queued", "capturing", "ready", "failed"] as const;
export type CaptureStatus = (typeof CAPTURE_STATUSES)[number];

/** What the person chose for one change. Ignore until they choose. */
export const CHANGE_CHOICES = ["ignore", "recommend", "my_content"] as const;
export type ChangeChoice = (typeof CHANGE_CHOICES)[number];

export const CHANGE_CHOICE_LABELS: Record<ChangeChoice, string> = {
  ignore: "Ignore",
  recommend: "Recommend for official content",
  my_content: "Add to My Content",
};

export const CHANGE_TYPES = ["added", "changed", "removed"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

/** preparing: the runner is turning the saved copy into a recipe; ready: it can be built; failed: see `recipe_error`. */
export const RECIPE_STATUSES = ["preparing", "ready", "failed"] as const;
export type RecipeStatus = (typeof RECIPE_STATUSES)[number];

/**
 * Everything a workshop held at one moment: its Harness org's own content and
 * what is in its clouds, as the runner's readers saw it. `start` is taken when
 * the workshop first finishes building; `latest` on every capture. Kept apart
 * from `workshop_runs` because a snapshot can run to megabytes.
 */
export const workshopSnapshots = pgTable(
  "workshop_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => workshopRuns.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"start" | "latest">().notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    /** `SnapshotItem[]` in `runner/src/contribute/types.ts`. */
    items: jsonb("items").notNull().default([]),
    /** What a reader could not read, so a missing item is not mistaken for a removed one. */
    gaps: jsonb("gaps").notNull().default([]),
  },
  (t) => [uniqueIndex("workshop_snapshots_run_kind_idx").on(t.runId, t.kind)],
);

/**
 * One workshop's card on Contribute: its captures, and the My Content card
 * made of the changes kept from it. One per workshop, so a second capture
 * updates this row rather than adding another.
 */
export const contributionCaptures = pgTable(
  "contribution_captures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null once the workshop's row is gone; the card and its saved copies stay. */
    runId: uuid("run_id").references(() => workshopRuns.id, { onDelete: "set null" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The workshop's name when it was captured, shown on both tabs for as long as the card exists. */
    workshopName: text("workshop_name").notNull(),
    status: text("status").$type<CaptureStatus>().notNull().default("queued"),
    error: text("error"),
    /** Whether the comparison had the workshop's own starting point, or fell back to the official content. */
    baseline: text("baseline").$type<"start" | "official">(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    /** The Harness projects this capture reads, as ticked in the Capture dialog; every project in the org when null. */
    projects: text("projects").array(),
    /**
     * What was captured: `workshop` is a live workshop, compared with its starting point; `account` is a Harness
     * account's own content, read whole with a saved token and never compared.
     */
    kind: text("kind").$type<"workshop" | "account">().notNull().default("workshop"),
    /** An account capture's saved token; null for a workshop, and once the token is deleted. */
    harnessTokenId: uuid("harness_token_id").references(() => harnessTokens.id, { onDelete: "set null" }),
    /** An account capture reads the account's own level. */
    accountLevel: boolean("account_level").notNull().default(false),
    /** The org identifiers an account capture reads, each with every project in it. */
    orgs: text("orgs").array(),
    /** The My Content card's own name; the workshop's name when null. */
    myContentName: text("my_content_name"),
    myContentEnabled: boolean("my_content_enabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("contribution_captures_run_idx")
      .on(t.runId)
      .where(sql`${t.runId} is not null`),
    index("contribution_captures_user_idx").on(t.userId, t.updatedAt),
  ],
);

export const CONTRIBUTION_LIMITS = { myContentName: 120 } as const;

/**
 * One reviewable change on a capture: a card on one of its tabs. A chain (a
 * new stage and the steps added to it) is one change whose `items` hold every
 * piece; a step added to an official stage names that stage in
 * `officialParent`, which shows greyed and cannot be removed.
 */
export const contributionChanges = pgTable(
  "contribution_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    captureId: uuid("capture_id")
      .notNull()
      .references(() => contributionCaptures.id, { onDelete: "cascade" }),
    source: text("source").$type<CaptureSource>().notNull(),
    /** Stable across re-captures of the same workshop: how a change keeps its choice. */
    changeKey: text("change_key").notNull(),
    changeType: text("change_type").$type<ChangeType>().notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    /** `{ kind, name }` of the official item this change was made inside, or null. */
    officialParent: jsonb("official_parent"),
    /** The captured pieces: `{ kind, key, name, before, after }[]`, full copies with secrets removed. */
    items: jsonb("items").notNull().default([]),
    /** Hash of the pieces' content; a re-capture that finds it different updates the change. */
    fingerprint: text("fingerprint").notNull(),
    choice: text("choice").$type<ChangeChoice>().notNull().default("ignore"),
    /** Gone: no longer in the workshop at the last capture; kept so the saved copy is not lost. */
    present: boolean("present").notNull().default(true),
    position: integer("position").notNull().default(0),
    recipe: jsonb("recipe"),
    recipeStatus: text("recipe_status").$type<RecipeStatus>(),
    recipeError: text("recipe_error"),
    choiceBy: text("choice_by").references(() => users.id, { onDelete: "set null" }),
    choiceAt: timestamp("choice_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("contribution_changes_key_idx").on(t.captureId, t.changeKey),
    index("contribution_changes_capture_idx").on(t.captureId, t.source, t.position),
    index("contribution_changes_choice_idx").on(t.choice, t.choiceAt),
  ],
);

export type ContributionCapture = typeof contributionCaptures.$inferSelect;
export type ContributionChange = typeof contributionChanges.$inferSelect;

export const employees = pgTable(
  "employees",
  {
    /**
     * HiBob's own id for the person; for someone with a bootcamp history whom
     * HiBob never sent, the id their history row had.
     */
    id: text("id").primaryKey(),
    /** Lowercased. */
    email: text("email").notNull(),
    /** First and last name as the email has them (`nameFromEmail`), not HiBob's full name. */
    fullName: text("full_name").notNull(),
    /** The readable title, not HiBob's numeric code for it. */
    title: text("title").notNull().default(""),
    department: text("department").notNull().default(""),
    site: text("site").notNull().default(""),
    /** Lowercased; empty for someone who reports to nobody. */
    reportsToEmail: text("reports_to_email").notNull().default(""),
    reportsToName: text("reports_to_name").notNull().default(""),
    /** First day at the company. */
    startDate: date("start_date", { mode: "string" }),
    /** When their current position took effect — a transfer resets it. */
    activeEffectiveDate: date("active_effective_date", { mode: "string" }),
    /** The record as HiBob sent it, less the flattened `/…` duplicates; `{}` for someone HiBob never sent. */
    raw: jsonb("raw").notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Links between this person and the Organization Leader, counting the
     * leader, as the sync that stored them worked it out; null for anyone not
     * under the leader. Who has one is who the Organization tab lists.
     */
    orgDepth: integer("org_depth"),
    /**
     * Lowercased emails from this person's manager up to and including the
     * Organization Leader, joined with `;` as the Sheet's Management Chain
     * column was. Set alongside `orgDepth`, and null wherever it is.
     */
    managementChain: text("management_chain"),
    /**
     * Lowercased emails from this person's manager to the top of the company,
     * joined with `;`, whoever the Organization Leader is (`chainsToTop`).
     * Events rules match "reports up to" on it. Empty for someone who reports
     * to nobody; null for anyone who has left.
     */
    companyChain: text("company_chain"),
    /**
     * Null for anyone not under the leader. Otherwise, first that applies:
     * the track an administrator set by hand (`trackOverride`), which is
     * how someone is made `exempt`; `ignored`
     * for a title on the Ignored list; `deferred` for someone who started too
     * close to the next bootcamp to attend it; then `sales` or `engineer` by
     * their title's list. Null for a title on no list. Who has `sales`,
     * `engineer`, `deferred` or none is who the active bootcamp's Cohort tab
     * lists. Set by `lib/evals/tracks.ts`.
     */
    track: text("track").$type<EmployeeTrack>(),
    /**
     * Their usual time zone, an IANA name such as `America/Chicago`; null
     * until Slack or they say. The HiBob sync fills it from Slack, for everyone it
     * sends, where it is null and never replaces one; the Pre-Bootcamp form's time zone question
     * sets it (`lib/evals/timezones.ts`).
     */
    timezone: text("timezone"),
    /**
     * Who set `timezone`: `slack`, the HiBob sync, which refreshes it each run, or `form`, their own answer,
     * which it never replaces. Null for no zone, and for one stored before this was kept, which stays as it is.
     */
    timezoneSource: text("timezone_source").$type<"slack" | "form">(),
    /**
     * The preferred first name they gave on the Pre-Bootcamp form. `fullName`
     * shows it with their official last name in place of the first name their
     * email gives; their official name stays in `raw`. Null while they
     * have not chosen another (`lib/evals/chosen-names.ts`). The sync keeps it.
     */
    chosenName: text("chosen_name"),
    /**
     * Whether `trackOverride` was set by hand, which is separate from it being
     * null: a person pinned to "undecided" has a null override. Set by
     * `lib/evals/tracks.ts`; the sync keeps it and applies it to `track`.
     */
    trackPinned: boolean("track_pinned").notNull().default(false),
    /** The track an administrator set by hand, while `trackPinned`; null for undecided. */
    trackOverride: text("track_override").$type<EmployeeTrack>(),
    /**
     * False once the sync no longer finds them in HiBob: they left. Their row
     * stays, with what they chose and their history, but they are in no org
     * (`orgDepth`, `managementChain` and `track` are null) and no list or
     * picker offers them. True again if HiBob sends them again. False from the
     * start for someone the old bootcamp history added.
     */
    active: boolean("active").notNull().default(true),
    /**
     * Their Slack user, as `users.lookupByEmail` or the sync's pass over
     * `users.list` last answered; null until asked, and for someone Slack has
     * no account for, who is asked again a day after `slackLookedUpAt`.
     * Slack ids never change, so one found is not asked again.
     */
    slackUserId: text("slack_user_id"),
    slackLookedUpAt: timestamp("slack_looked_up_at", { withTimezone: true }),
    /**
     * Unused: the bootcamp (BTC) and intermediate (INT) history these held
     * became submissions in released bootcamps
     * (`drizzle/20261030174105_bootcamp_history_to_assessments.sql`), and
     * who attended a class is now `lib/evals/attendance.ts`. Nothing reads or
     * writes them; they are dropped after one release.
     */
    btcDate: date("btc_date", { mode: "string" }),
    intDate: date("int_date", { mode: "string" }),
    /** The overall BTC result, from 1 (poor) to 4 (outstanding), to one decimal place. */
    btcScore: doublePrecision("btc_score"),
    /** The overall INT result, scored the same way. */
    intScore: doublePrecision("int_score"),
    /** Score per exercise, e.g. `{"Score-Exams": 4}`. */
    btcIndividualScores: jsonb("btc_individual_scores").$type<Record<string, number>>(),
    intIndividualScores: jsonb("int_individual_scores").$type<Record<string, number>>(),
    /** Who last wrote their history; null for the imported sheet, or a deleted account. */
    historyUpdatedBy: text("history_updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    historyCreatedAt: timestamp("history_created_at", { withTimezone: true }),
    historyUpdatedAt: timestamp("history_updated_at", { withTimezone: true }),
  },
  (t) => [
    index("employees_email_idx").on(t.email),
    index("employees_reports_to_idx").on(t.reportsToEmail),
    check("employees_track_override_check", sql`${t.trackOverride} in ('sales', 'engineer', 'ignored', 'exempt', 'deferred')`),
    check("employees_btc_score_check", sql`${t.btcScore} between 1 and 4`),
    check("employees_int_score_check", sql`${t.intScore} between 1 and 4`),
  ],
);

export type Employee = typeof employees.$inferSelect;

export const HIBOB_SYNC_TRIGGERS = ["schedule", "manual"] as const;
export type HibobSyncTrigger = (typeof HIBOB_SYNC_TRIGGERS)[number];

export const HIBOB_SYNC_STATUSES = ["running", "succeeded", "failed"] as const;
export type HibobSyncStatus = (typeof HIBOB_SYNC_STATUSES)[number];

/** One HiBob sync, scheduled or manual, and how it ended. */
export const hibobSyncRuns = pgTable(
  "hibob_sync_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").$type<HibobSyncTrigger>().notNull(),
    /** Who pressed the button; null for a scheduled run. */
    triggeredBy: text("triggered_by").references(() => users.id, {
      onDelete: "set null",
    }),
    /** `running` until it ends; one that never ends was cut off mid-sync. */
    status: text("status").$type<HibobSyncStatus>().notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Employees stored, on success. */
    employeeCount: integer("employee_count"),
    /** Records HiBob sent with no id or email, or a repeated id. */
    skipped: integer("skipped"),
    /** Why it failed. */
    error: text("error"),
    /** Lowercased; the Organization Leader this sync worked `employees.org_depth` out for. */
    orgLeaderEmail: text("org_leader_email"),
  },
  (t) => [
    index("hibob_sync_runs_started_at_idx").on(t.startedAt),
    // One sync at a time: a second insert while one runs is a conflict.
    uniqueIndex("hibob_sync_runs_one_running_idx")
      .on(t.status)
      .where(sql`${t.status} = 'running'`),
  ],
);

export type HibobSyncRun = typeof hibobSyncRuns.$inferSelect;

/**
 * Everyone Workday's Sales Bootcamp report lists, as the last Workday sync
 * stored them. Read only for now: nothing else in the app reads it while
 * HiBob is the source of truth (`lib/evals/workday.ts`). Keyed by email.
 */
export const workdayEmployees = pgTable(
  "workday_employees",
  {
    /** Lowercased work email. */
    email: text("email").primaryKey(),
    fullName: text("full_name").notNull().default(""),
    title: text("title").notNull().default(""),
    department: text("department").notNull().default(""),
    location: text("location").notNull().default(""),
    /** Lowercased; empty for someone who reports to nobody. */
    managerEmail: text("manager_email").notNull().default(""),
    startDate: date("start_date", { mode: "string" }),
    /** When their current position took effect. */
    activeEffectiveDate: date("active_effective_date", { mode: "string" }),
    workerType: text("worker_type").notNull().default(""),
    employeeType: text("employee_type").notNull().default(""),
    /** Names, not emails, from level 2 down to the person's manager, joined with `;`. */
    managementChain: text("management_chain").notNull().default(""),
    /** The report row as Workday sent it, every column. */
    raw: jsonb("raw").notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    /** False once the report no longer lists them. */
    active: boolean("active").notNull().default(true),
  },
  (t) => [index("workday_employees_manager_idx").on(t.managerEmail)],
);

export type WorkdayEmployee = typeof workdayEmployees.$inferSelect;

/** One Workday sync, scheduled or manual, and how it ended. */
export const workdaySyncRuns = pgTable(
  "workday_sync_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").$type<HibobSyncTrigger>().notNull(),
    /** Who pressed the button; null for a scheduled run. */
    triggeredBy: text("triggered_by").references(() => users.id, {
      onDelete: "set null",
    }),
    /** `running` until it ends; one that never ends was cut off mid-sync. */
    status: text("status").$type<HibobSyncStatus>().notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Workers stored, on success. */
    employeeCount: integer("employee_count"),
    /** Report rows with no work email, or a repeated one. */
    skipped: integer("skipped"),
    error: text("error"),
  },
  (t) => [
    index("workday_sync_runs_started_at_idx").on(t.startedAt),
    uniqueIndex("workday_sync_runs_one_running_idx")
      .on(t.status)
      .where(sql`${t.status} = 'running'`),
  ],
);

export type WorkdaySyncRun = typeof workdaySyncRuns.$inferSelect;

/**
 * The title lists that sort attendees: a title on the Sales or Engineer list
 * gives that role, and one on the Ignored list keeps its holder off the
 * rosters. A title sits on one list at most, compared case-insensitively.
 */
export const EVALS_TITLE_LISTS = ["sales", "engineer", "ignored"] as const;
export type EvalsTitleList = (typeof EVALS_TITLE_LISTS)[number];

/** An employee's track: a title list's, `exempt`, or `deferred`; see `employees.track` for which wins. */
/**
 * `other` is only ever given by adding someone to the cohort by hand
 * (`cohort_additions`): an attendee who is neither Sales nor Engineer, such
 * as a CTO joining, who registers and is catered for but is not assessed.
 */
export const EMPLOYEE_TRACKS = [...EVALS_TITLE_LISTS, "exempt", "deferred", "other"] as const;
export type EmployeeTrack = (typeof EMPLOYEE_TRACKS)[number];

/**
 * eVals-wide settings with exactly one value each, such as the organization
 * leader whose reports eVals draws attendees from. One row per setting, keyed
 * by name rather than a fixed id so a new setting needs no migration beyond
 * an insert.
 */
export const evalsSettings = pgTable("evals_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What the Timed Jobs tab shows and sets for each timed job: whether it is
 * switched on, when it runs, and how its last run went. One row per job,
 * keyed by `lib/timed-jobs-registry.ts`'s key and made the first time the job
 * runs or is switched; a job with no row is on and has never run. Only the
 * last run is kept here. Each job's own history stays where it already is.
 */
export const TIMED_JOB_STATUSES = ["running", "succeeded", "failed", "skipped"] as const;
export type TimedJobStatus = (typeof TIMED_JOB_STATUSES)[number];

export const timedJobs = pgTable("timed_jobs", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  /** A dispatched job's schedule, set on the Timed Jobs tab; null runs it on the registry's default. */
  cron: text("cron"),
  /** The IANA zone `cron` is read in; null with `cron`. */
  timeZone: text("time_zone"),
  /** The latest time the dispatcher started it for, so a tick, or a retried one, never starts it twice for one time. */
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
  lastStartedAt: timestamp("last_started_at", { withTimezone: true }),
  lastFinishedAt: timestamp("last_finished_at", { withTimezone: true }),
  lastStatus: text("last_status", { enum: TIMED_JOB_STATUSES }),
  /** A sentence on how the last run ended, or its error. */
  lastDetail: text("last_detail"),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What the runner's hourly routine checks last found for each thing a workshop
 * build depends on: a credential, a quota, a leftover. One row per check,
 * written by `routineChecks` in runner/src/checks.ts and shown on the Timed
 * Jobs tab; a check the runner no longer has is deleted by the next sweep.
 */
export const ROUTINE_CHECK_STATUSES = ["ok", "warn", "fail", "skipped"] as const;
export type RoutineCheckStatus = (typeof ROUTINE_CHECK_STATUSES)[number];

export const routineChecks = pgTable("routine_checks", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  status: text("status", { enum: ROUTINE_CHECK_STATUSES }).notNull(),
  /** One line on what it found. */
  detail: text("detail").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  /** When the status last changed, so a failure says how long it has lasted. */
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  /** When Slack was last told about it, which spaces out the reminders. */
  notifiedAt: timestamp("notified_at", { withTimezone: true }),
});

export const TEST_GROUP_ARTIFACT_KINDS = ["slack_channel", "calendar_event", "zoom_meeting"] as const;
export type TestGroupArtifactKind = (typeof TEST_GROUP_ARTIFACT_KINDS)[number];

/**
 * What the test group has made outside the app, so turning it off can take it
 * all away: a Slack channel (`key` is its name) or a calendar invite (`key` is
 * the meeting's id, `ref` the Google event id) or a Zoom
 * meeting (`key` is the meeting's id, `ref` the Zoom meeting id).
 */
export const testGroupArtifacts = pgTable(
  "test_group_artifacts",
  {
    kind: text("kind", { enum: TEST_GROUP_ARTIFACT_KINDS }).notNull(),
    key: text("key").notNull(),
    ref: text("ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.key] })],
);

export const EVALS_SETTINGS_KEYS = {
  orgLeaderEmail: "org_leader_email",
  /** `YYYY-MM-DD`, or empty for no cutoff. See `getCandidateCutoffs`. */
  startDateOnOrAfter: "candidate_start_date_on_or_after",
  activeEffectiveDateAfter: "candidate_active_effective_date_after",
  /** Whole days; see `getDeferralDays`. */
  deferralDays: "deferral_days",
  /** `true` to let the Slack channel sync change Slack; anything else is a dry run. */
  slackSyncLive: "slack_sync_live",
  /** `true` to send the daily intake form reminders; anything else sends none. See `lib/logistics/intake-reminders.ts`. */
  intakeRemindersOn: "intake_reminders_on",
  /** The America/New_York day, `YYYY-MM-DD`, the scheduled reminders last went out on, so a retried call sends none twice. */
  intakeRemindersSentOn: "intake_reminders_sent_on",
  /** `true` to post the daily Team Notifications message to the team's Slack channel. See `lib/cohorts/team-notifications.ts`. */
  teamNotificationsOn: "team_notifications_on",
  /** The America/New_York day, `YYYY-MM-DD`, the team message last went out on, so a retried call posts none twice. */
  teamNotificationsSentOn: "team_notifications_sent_on",
  /** `true` to let Val answer questions in a direct message or an allowed channel. See `lib/val/dispatch.ts`. */
  valAssistantOn: "val_assistant_on",
  /** `true` while cohort signals go to the test group instead of the cohort. See `lib/cohorts/test-group.ts`. */
  testGroupOn: "test_group_on",
  /** The slug added to every channel and meeting name the test group makes. */
  testGroupSuffix: "test_group_suffix",
  /** JSON `{ email, fullName }[]`, at most `TEST_GROUP_MAX_MEMBERS`. */
  testGroupMembers: "test_group_members",
  /** `true` to let the Google Meetings sync change calendar invites; anything else is a dry run. */
  meetingSyncLive: "meeting_sync_live",
  /** `true` to have Google email every guest about the sync's changes to an invite; anything else is silent. */
  meetingEmailInvites: "meeting_email_invites",
  /** JSON `{ email, fullName }[]`, at most `MEETING_FACILITATORS_MAX`: who the sync adds to each occurrence a cohort member is on. */
  meetingFacilitators: "meeting_facilitators",
  /** `true` to show the Diagnostic section on a Live Sessions person's page; anything else hides it. */
  liveSessionsDiagnostic: "live_sessions_diagnostic",
  /** `true` to show the Coach Canary section on a Live Sessions person's page; anything else hides it. */
  liveSessionsCoachCanary: "live_sessions_coach_canary",
} as const;

/** Most people the Google Meetings sync adds to every occurrence. */
export const MEETING_FACILITATORS_MAX = 100;

/** Most people the test group holds. */
export const TEST_GROUP_MAX_MEMBERS = 100;

/** The deferral window an administrator can set, in whole days; 0 turns deferral off. */
export const DEFERRAL_DAYS_LIMITS = { min: 0, max: 365 } as const;

export const evalsTitles = pgTable(
  "evals_titles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    list: text("list").notNull(),
    title: text("title").notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("evals_titles_title_idx").on(sql`lower(${t.title})`)],
);

export const EVALS_TITLE_LIMITS = { title: 200, perRequest: 500 } as const;

export type EvalsTitle = typeof evalsTitles.$inferSelect;

/**
 * People added to the Slack messages sent to each attendee's team at the end
 * of a bootcamp, alongside the attendee's management chain: the Sheet's
 * "Add these email to any slack" Config column. One row per email, each
 * someone in `employees`, whose name is read from there.
 */
export const evalsSlackContacts = pgTable(
  "evals_slack_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Lowercased. */
    email: text("email").notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("evals_slack_contacts_email_idx").on(t.email)],
);

export const EVALS_SLACK_CONTACT_LIMITS = { email: 320 } as const;

export type EvalsSlackContact = typeof evalsSlackContacts.$inferSelect;

/** Who a Google meeting invites, each a stage and a track of the active bootcamp's Cohort tab. */
export const MEETING_GROUPS = ["bootcamp_sales", "bootcamp_engineer", "intermediate_sales", "intermediate_engineer"] as const;
export type MeetingGroup = (typeof MEETING_GROUPS)[number];

/** The lengths a Google meeting can run, in minutes. */
export const MEETING_LENGTHS = [15, 30, 60] as const;
export type MeetingLength = (typeof MEETING_LENGTHS)[number];

export const GOOGLE_MEETING_LIMITS = { title: 200 } as const;

/**
 * The meetings on eVals Settings → Google Meetings. Saving one changes nothing
 * outside the app; Sync Now creates or updates its Google Calendar invite and
 * Zoom meeting, and records here what it made.
 */
export const googleMeetings = pgTable(
  "google_meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    groups: text("groups").array().$type<MeetingGroup[]>().notNull().default([]),
    /** The event on the connected account's meetings calendar; null until a sync creates it. */
    googleEventId: text("google_event_id"),
    zoomMeetingId: text("zoom_meeting_id"),
    zoomJoinUrl: text("zoom_join_url"),
    /** Lowercased: whom the last sync put on the invite, so the next one takes off only those it added. */
    invitedEmails: text("invited_emails").array().$type<string[]>().notNull().default([]),
    /** When the title, time, length or groups last changed. */
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
    /** When a sync last brought the invite in line with this row. */
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    /** Why the last sync of this meeting failed; null once one succeeds. */
    syncError: text("sync_error"),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("google_meetings_starts_at_idx").on(t.startsAt, t.id),
    check("google_meetings_duration_check", sql`${t.durationMinutes} in (15, 30, 60)`),
  ],
);

export type GoogleMeeting = typeof googleMeetings.$inferSelect;

/**
 * The Google account Google Meetings sends invites from, connected once by an
 * Assessments Administrator who signs in as it. One row, keyed `meetings`.
 * The refresh token is sealed with `lib/secret-box.ts`.
 */
export const googleConnections = pgTable("google_connections", {
  key: text("key").primaryKey(),
  /** Lowercased; also the Zoom user the meetings are scheduled under. */
  email: text("email").notNull(),
  refreshToken: bytea("refresh_token").notNull(),
  scope: text("scope").notNull(),
  /** The secondary calendar the sync made for the invites; null until the first sync. */
  calendarId: text("calendar_id"),
  /** Lowercased: whom the sync gave edit access to that calendar, so it takes away only those. */
  sharedWith: text("shared_with").array().$type<string[]>().notNull().default([]),
  connectedBy: text("connected_by").references(() => users.id, {
    onDelete: "set null",
  }),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  /** Set while a sync runs, so a second press waits for it rather than inviting everyone twice. */
  syncStartedAt: timestamp("sync_started_at", { withTimezone: true }),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  /** Why the last sync stopped before any meeting, such as a revoked token; null when it ran. */
  lastSyncError: text("last_sync_error"),
});

export const GOOGLE_CONNECTION_KEY = "meetings";

/**
 * The Zoom user Google Meetings schedules its Zoom meetings as, connected once
 * by an Assessments Administrator who signs in to Zoom as it. One row, keyed
 * `meetings`. Zoom rotates the refresh token every time it is used, so the
 * sync saves each new one here; the access token is kept until it expires so
 * that a sync and a cancel running together do not spend the same refresh
 * token twice. Both are sealed with `lib/secret-box.ts`.
 */
export const zoomConnections = pgTable("zoom_connections", {
  key: text("key").primaryKey(),
  /** Lowercased: the Zoom user the meetings are made under. */
  email: text("email").notNull(),
  refreshToken: bytea("refresh_token").notNull(),
  accessToken: bytea("access_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  scope: text("scope").notNull(),
  connectedBy: text("connected_by").references(() => users.id, {
    onDelete: "set null",
  }),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ZOOM_CONNECTION_KEY = "meetings";

/** Which stage of the active bootcamp's Cohort tab a calendar meeting is for. */
export const MEETING_STAGES = ["bootcamp", "intermediate"] as const;
export type MeetingStage = (typeof MEETING_STAGES)[number];

/** Which employee track a calendar meeting is for. */
export const MEETING_TRACKS = ["sales", "engineer", "both"] as const;
export type MeetingTrack = (typeof MEETING_TRACKS)[number];

export const MEETING_SELECTION_LIMITS = { name: 300 } as const;

/**
 * A meeting on the Revenue Enablement calendar that Google Meetings invites
 * the cohort to, picked by its name: every event of that name in the coming
 * weeks is one occurrence of it. Sync Now invites each person it is for to
 * one occurrence before their bootcamp, and to the next one if they miss it.
 */
export const meetingSelections = pgTable(
  "meeting_selections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Trimmed, as the calendar names the events; matched without regard to case. */
    name: text("name").notNull(),
    stage: text("stage").$type<MeetingStage>().notNull(),
    track: text("track").$type<MeetingTrack>().notNull(),
    /**
     * The UTC offsets, in whole hours, the meeting covers: only people whose
     * time zone falls in `timezoneFrom`..`timezoneTo` are invited, running
     * east through the date line when the first is after the second. Both null
     * for no filter (`lib/evals/meeting-plan.ts`).
     */
    timezoneFrom: integer("timezone_from"),
    timezoneTo: integer("timezone_to"),
    /**
     * Days after a person's start date before the meeting suits them: the sync
     * offers each person the first occurrence on or after their start date plus
     * this, or the last one before the bootcamp when none is (`lib/evals/meeting-plan.ts`).
     */
    minDaysAfterStart: integer("min_days_after_start").notNull().default(0),
    /**
     * Whether each person is invited to every occurrence in their window rather
     * than to one at a time until they attend (`lib/evals/meeting-plan.ts`).
     */
    allOccurrences: boolean("all_occurrences").notNull().default(false),
    /** When a live sync last read the calendar for it; null until one has. */
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("meeting_selections_name_idx").on(sql`lower(${t.name})`),
    check("meeting_selections_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
    check("meeting_selections_track_check", sql`${t.track} in ('sales', 'engineer', 'both')`),
    check("meeting_selections_min_days_check", sql`${t.minDaysAfterStart} between 0 and 365`),
    check(
      "meeting_selections_timezone_check",
      sql`(${t.timezoneFrom} is null and ${t.timezoneTo} is null) or (${t.timezoneFrom} between -12 and 14 and ${t.timezoneTo} between -12 and 14)`,
    ),
  ],
);

export type MeetingSelection = typeof meetingSelections.$inferSelect;

/**
 * One event on the calendar of a picked meeting's name: an instance of a
 * recurring event, or a single event. Kept after it ends, so whom it invited
 * and who came are still known.
 */
export const meetingOccurrences = pgTable(
  "meeting_occurrences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetingSelections.id, { onDelete: "cascade" }),
    /** Google's id for the instance, such as `abc_20261021T133000Z`. */
    eventId: text("event_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** The day it starts on in the calendar's time zone, which is what a bootcamp's start date is compared with. */
    startDate: date("start_date").notNull(),
    /** From the Zoom link on the event, to read who joined; null for an event with none. */
    zoomMeetingId: text("zoom_meeting_id"),
    /** When the sync last read who joined from Zoom; null until it has. */
    attendanceReadAt: timestamp("attendance_read_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("meeting_occurrences_event_idx").on(t.meetingId, t.eventId),
    index("meeting_occurrences_starts_at_idx").on(t.meetingId, t.startsAt),
  ],
);

export type MeetingOccurrence = typeof meetingOccurrences.$inferSelect;

/** `administrator` is a meeting facilitator: the stored value predates the name. */
export const MEETING_INVITE_ROLES = ["member", "administrator"] as const;
export type MeetingInviteRole = (typeof MEETING_INVITE_ROLES)[number];

export const MEETING_ATTENDANCE = ["attended", "missed"] as const;
export type MeetingAttendance = (typeof MEETING_ATTENDANCE)[number];

/**
 * Whom the sync invited to one occurrence, how they answered, and whether
 * Zoom saw them join. A guest already on the invite when the sync came to add
 * them has `addedBySync` false, so it never takes them off.
 */
export const meetingInvites = pgTable(
  "meeting_invites",
  {
    occurrenceId: uuid("occurrence_id")
      .notNull()
      .references(() => meetingOccurrences.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    role: text("role").$type<MeetingInviteRole>().notNull(),
    addedBySync: boolean("added_by_sync").notNull().default(true),
    /** Made while the test group was on; turning the test group off takes it away. */
    test: boolean("test").notNull().default(false),
    /** Google's `needsAction`, `accepted`, `tentative` or `declined`, as of the last sync. */
    responseStatus: text("response_status"),
    /** From Zoom once the occurrence is over; null until it is read, or where it cannot be. */
    attendance: text("attendance").$type<MeetingAttendance>(),
    invitedAt: timestamp("invited_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.occurrenceId, t.email] }),
    index("meeting_invites_email_idx").on(t.email),
    check("meeting_invites_role_check", sql`${t.role} in ('member', 'administrator')`),
    check("meeting_invites_attendance_check", sql`${t.attendance} in ('attended', 'missed')`),
  ],
);

export type MeetingInvite = typeof meetingInvites.$inferSelect;

/**
 * An administrator's word on whether someone attended a picked meeting,
 * which overrides what Zoom says: attended, so they are not invited again,
 * or missed, so they are.
 */
export const meetingAttendanceMarks = pgTable(
  "meeting_attendance_marks",
  {
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetingSelections.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    attended: boolean("attended").notNull(),
    markedBy: text("marked_by").references(() => users.id, {
      onDelete: "set null",
    }),
    markedAt: timestamp("marked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.email] }), index("meeting_attendance_marks_email_idx").on(t.email)],
);

/** The scores a class can give, from poor to outstanding, and the decimal places they are kept to. */
export const BOOTCAMP_SCORE = { min: 1, max: 4, decimals: 1 } as const;

/**
 * The Canary Wire's Mindtickle data: one pull of every learner's whole
 * history, which Reporting → Canary Wire slices a month at a time. Only the
 * newest is kept, so saving one deletes the rest — it names ~300 people and
 * who is behind on training, and an old pull answers nothing a new one
 * doesn't. `data` is the `CanaryWireSnapshot` in `lib/canary-wire/snapshot.ts`.
 */
export const canaryWireSnapshots = pgTable("canary_wire_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** When the pull started. Mindtickle's API lags, so the newest completion in it says more about how current it is. */
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
  learners: integer("learners").notNull(),
  data: jsonb("data").notNull(),
  savedBy: text("saved_by").references(() => users.id, { onDelete: "set null" }),
  savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
});

export const CANARY_WIRE_PULL_TRIGGERS = ["manual", "schedule"] as const;
export type CanaryWirePullTrigger = (typeof CANARY_WIRE_PULL_TRIGGERS)[number];
export const CANARY_WIRE_PULL_STATUSES = ["running", "succeeded", "failed"] as const;
export type CanaryWirePullStatus = (typeof CANARY_WIRE_PULL_STATUSES)[number];

/**
 * A pull from Mindtickle into `canary_wire_snapshots`. One takes ~15 minutes,
 * longer than a request may run, so it goes in steps (`lib/canary-wire/pull.ts`)
 * that each work for a few minutes and save `state` for the next; a step holds
 * the lease while it runs so two never work at once. `state` names everyone
 * being pulled, so it is cleared when the pull ends either way.
 */
export const canaryWirePulls = pgTable(
  "canary_wire_pulls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").$type<CanaryWirePullTrigger>().notNull(),
    /** Who pressed Refresh; null for a scheduled pull. */
    startedBy: text("started_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<CanaryWirePullStatus>().notNull().default("running"),
    /** What the pull is doing, as the page shows it. */
    message: text("message").notNull().default(""),
    /** Learners fetched so far, of `total`; 0 of 0 until the rosters are in. */
    done: integer("done").notNull().default(0),
    total: integer("total").notNull().default(0),
    state: jsonb("state"),
    /** Until when a step is working on it; past, any step may take it up. */
    leasedUntil: timestamp("leased_until", { withTimezone: true }),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("canary_wire_pulls_started_at_idx").on(t.startedAt),
    // One pull at a time: a second insert while one runs is a conflict.
    uniqueIndex("canary_wire_pulls_one_running_idx")
      .on(t.status)
      .where(sql`${t.status} = 'running'`),
    check("canary_wire_pulls_trigger_check", sql`${t.trigger} in ('manual', 'schedule')`),
    check("canary_wire_pulls_status_check", sql`${t.status} in ('running', 'succeeded', 'failed')`),
  ],
);

export type CanaryWirePull = typeof canaryWirePulls.$inferSelect;

export const BOOTCAMP_STATUSES = ["scheduled", "active", "complete"] as const;
export type BootcampStatus = (typeof BOOTCAMP_STATUSES)[number];

/**
 * A bootcamp the Scheduler has planned: BTC over `btcDays` from `startDate`,
 * with INT alongside it unless `intDays` is null. `complete` once it has
 * run. At most one is `active`, and its start date is the BTC or INT date that releasing its
 * scores on Reporting → Bootcamp writes to bootcamp history.
 */
export const bootcamps = pgTable(
  "bootcamps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Its first day: the earlier of its classes' first days. */
    startDate: date("start_date", { mode: "string" }).notNull(),
    /** Null when this bootcamp holds no Bootcamp class; it then runs its intermediate alone. */
    btcDays: integer("btc_days"),
    /** Null when this bootcamp holds no intermediate class. */
    intDays: integer("int_days"),
    /** The day of the bootcamp each class's day 1 falls on, counted from `startDate`; 1 unless one class starts later. */
    btcStartDay: integer("btc_start_day").notNull().default(1),
    intStartDay: integer("int_start_day").notNull().default(1),
    status: text("status").$type<BootcampStatus>().notNull().default("scheduled"),
    /** Its Meetings tab's switch: the sync makes a Google meeting for each full day of each class while it is on. */
    meetingsEnabled: boolean("meetings_enabled").notNull().default(false),
    /** Whether Google emails guests about its meetings' invites and changes; off, silent, until turned on. */
    meetingsSendUpdates: boolean("meetings_send_updates").notNull().default(false),
    /** Instructor Sessions: the sync also makes a meeting for each session, for whoever leads or helps with it. */
    meetingsSessions: boolean("meetings_sessions").notNull().default(false),
    /** Where it is held; its rooms are the ones its sessions can use. */
    facilityId: uuid("facility_id").references((): AnyPgColumn => facilities.id, {
      onDelete: "set null",
    }),
    /**
     * When an Assessments Administrator released this bootcamp's BTC scores to
     * managers on Reporting → Bootcamp. Until then only Assessments Viewers see them.
     */
    btcReleasedAt: timestamp("btc_released_at", { withTimezone: true }),
    btcReleasedBy: text("btc_released_by").references(() => users.id, { onDelete: "set null" }),
    /** The same for its INT scores. */
    intReleasedAt: timestamp("int_released_at", { withTimezone: true }),
    intReleasedBy: text("int_released_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("bootcamps_start_date_idx").on(t.startDate),
    // One active bootcamp: a second while one is active is a conflict.
    uniqueIndex("bootcamps_one_active_idx")
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
    check("bootcamps_status_check", sql`${t.status} in ('scheduled', 'active', 'complete')`),
    check("bootcamps_btc_days_check", sql`${t.btcDays} between 1 and 30`),
    check("bootcamps_int_days_check", sql`${t.intDays} between 1 and 30`),
    check("bootcamps_classes_check", sql`${t.btcDays} is not null or ${t.intDays} is not null`),
    check("bootcamps_start_days_check", sql`${t.btcStartDay} between 1 and 60 and ${t.intStartDay} between 1 and 60`),
  ],
);

/** `staff` caps the Additional Staff one bootcamp's dialog sets at once; it is not a column. */
export const BOOTCAMP_LIMITS = { minDays: 1, maxDays: 30, staff: 50, startDay: 60 } as const;
export const BOOTCAMP_DEFAULTS = { btcDays: 4, intDays: 4 } as const;

export type Bootcamp = typeof bootcamps.$inferSelect;

/**
 * Who is added to the active bootcamp's Slack channels beyond its cohort:
 * Bootcamp Contacts to the `sales-` channels, Engineer Contacts to the `se-`
 * ones. One row per email per kind, each someone in `employees`, whose name
 * is read from there. See `lib/cohorts/slack-sync.ts`.
 */
export const CHANNEL_CONTACT_KINDS = ["sales", "se"] as const;
export type ChannelContactKind = (typeof CHANNEL_CONTACT_KINDS)[number];

export const cohortChannelContacts = pgTable(
  "cohort_channel_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<ChannelContactKind>().notNull(),
    /** Lowercased. */
    email: text("email").notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cohort_channel_contacts_kind_email_idx").on(t.kind, t.email),
    check("cohort_channel_contacts_kind_check", sql`${t.kind} in ('sales', 'se')`),
  ],
);

export const CHANNEL_CONTACT_LIMITS = { email: 320 } as const;

/**
 * The Slack app's install in the workspace, from Scheduler → Active bootcamp → Slack's
 * Add to Slack (`lib/slack-app.ts`). At most one row; installing again
 * replaces it. The bot token is sealed with `lib/secret-box.ts`, so a copy of
 * the database without the deployment's key holds nothing usable.
 */
export const slackInstallation = pgTable(
  "slack_installation",
  {
    /** Always true: the one row. */
    id: boolean("id").primaryKey().default(true),
    teamId: text("team_id").notNull(),
    teamName: text("team_name"),
    appId: text("app_id").notNull(),
    botUserId: text("bot_user_id").notNull(),
    /** As Slack granted them, comma-separated. */
    scopes: text("scopes").notNull(),
    token: bytea("token").notNull(),
    installedBy: text("installed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    installedAt: timestamp("installed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("slack_installation_one_row", sql`${t.id}`)],
);

/** The Slack channel id behind each cohort channel name, found or created once. */
export const slackChannels = pgTable("slack_channels", {
  name: text("name").primaryKey(),
  slackChannelId: text("slack_channel_id").notNull(),
  /** Whether the app created it, rather than finding it already there. */
  created: boolean("created").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The private channel each person on Reporting → Live Sessions is discussed
 * in, made by the card's Slack button the first time it is pressed and used
 * by every press after (`lib/reporting/feedback-channels.ts`).
 */
export const feedbackChannels = pgTable(
  "feedback_channels",
  {
    /** Lowercased: the attendee the channel is about. */
    attendeeEmail: text("attendee_email").primaryKey(),
    /** `event-feedback-{first}-{last}`, with a number after it when another attendee has the name. */
    name: text("name").notNull(),
    slackChannelId: text("slack_channel_id").notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("feedback_channels_name_idx").on(t.name)],
);

/**
 * Who has opened each person's card on Reporting → Live Sessions, and when
 * they last did: one row per viewer and person, kept current by
 * `lib/reporting/card-views.ts`.
 */
export const scorecardViews = pgTable(
  "scorecard_views",
  {
    /** Lowercased: whose card was opened. */
    attendeeEmail: text("attendee_email").notNull(),
    viewerId: text("viewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    views: integer("views").notNull().default(1),
    firstViewedAt: timestamp("first_viewed_at", { withTimezone: true }).notNull().defaultNow(),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.attendeeEmail, t.viewerId] })],
);

/**
 * The people the channel sync, or a Live Sessions feedback channel, invited,
 * and so the only ones it may remove:
 * someone added by hand, or already in the channel, is never touched. A row
 * goes when the sync removes them or sees they have left.
 */
export const slackChannelMembers = pgTable(
  "slack_channel_members",
  {
    slackChannelId: text("slack_channel_id").notNull(),
    slackUserId: text("slack_user_id").notNull(),
    /** Lowercased; who they were invited as. */
    email: text("email").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.slackChannelId, t.slackUserId] })],
);

export const SLACK_SYNC_TRIGGERS = ["schedule", "manual"] as const;
export type SlackSyncTrigger = (typeof SLACK_SYNC_TRIGGERS)[number];

/** `skipped` is a run with no active bootcamp to sync. */
/** `skipped` is a run with nothing to do: no active bootcamp to sync, and no reminder due. */
export const SLACK_SYNC_STATUSES = ["running", "succeeded", "skipped", "failed"] as const;
export type SlackSyncStatus = (typeof SLACK_SYNC_STATUSES)[number];

/**
 * What a run set out to do: `channels` keeps the cohort channels in step,
 * `reminders` sends the intake form's reminders that are due, `all` both;
 * `event` adds an event's roster to its channel.
 */
export const SLACK_SYNC_SCOPES = ["all", "channels", "reminders", "event"] as const;
export type SlackSyncScope = (typeof SLACK_SYNC_SCOPES)[number];

/** One run of the cohort Slack sync — its channels, its messages, or both — and how it ended. */
export const slackSyncRuns = pgTable(
  "slack_sync_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").$type<SlackSyncTrigger>().notNull(),
    scope: text("scope").$type<SlackSyncScope>().notNull().default("channels"),
    /** Who pressed the button; null for a scheduled run. */
    triggeredBy: text("triggered_by").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status").$type<SlackSyncStatus>().notNull().default("running"),
    /** A dry run reads Slack and logs what it would do, but changes nothing. */
    dryRun: boolean("dry_run").notNull(),
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, {
      onDelete: "set null",
    }),
    /** The event whose channel an `event` run syncs; null for the cohort sync's. */
    eventId: uuid("event_id").references((): AnyPgColumn => events.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    invited: integer("invited").notNull().default(0),
    removed: integer("removed").notNull().default(0),
    /** Direct messages sent, or in a dry run that would be. */
    messaged: integer("messaged").notNull().default(0),
    /** Emails Slack has no account for. */
    notInSlack: integer("not_in_slack").notNull().default(0),
    /** Changes Slack refused. */
    failures: integer("failures").notNull().default(0),
    /** Stopped before its time ran out; the next run picks up where it left off. */
    unfinished: boolean("unfinished").notNull().default(false),
    /** Why it failed, or why it was skipped. */
    error: text("error"),
    /** Why a part of it did nothing, such as no active bootcamp or reminders turned off. */
    notes: jsonb("notes").$type<string[]>().notNull().default([]),
  },
  (t) => [
    index("slack_sync_runs_started_at_idx").on(t.startedAt),
    check(
      "slack_sync_runs_scope_check",
      sql`${t.scope} in ('all', 'channels', 'reminders', 'event') and (${t.scope} = 'event') = (${t.eventId} is not null)`,
    ),
    // One sync at a time for the cohort, and one for each event: a second insert while one runs is a conflict.
    uniqueIndex("slack_sync_runs_one_running_idx")
      .on(sql`(coalesce(${t.eventId}::text, ''))`)
      .where(sql`${t.status} = 'running'`),
    index("slack_sync_runs_event_idx").on(t.eventId, t.startedAt),
    check("slack_sync_runs_trigger_check", sql`${t.trigger} in ('schedule', 'manual')`),
    check("slack_sync_runs_status_check", sql`${t.status} in ('running', 'succeeded', 'skipped', 'failed')`),
  ],
);

/** `messaged` is a direct message to `email`, its text in `detail`; it has no channel. */
export const SLACK_SYNC_ACTIONS = ["created", "joined", "invited", "removed", "messaged", "not_in_slack", "failed"] as const;
export type SlackSyncAction = (typeof SLACK_SYNC_ACTIONS)[number];

/**
 * What one run did, or in a dry run would have done, to each channel and
 * person. A row with no `channelName` is about the person alone: a direct
 * message, a message Slack refused, or an email with no Slack account.
 */
export const slackSyncChanges = pgTable(
  "slack_sync_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => slackSyncRuns.id, { onDelete: "cascade" }),
    channelName: text("channel_name").notNull(),
    action: text("action").$type<SlackSyncAction>().notNull(),
    /** Lowercased; empty for a change to the channel itself. */
    email: text("email").notNull().default(""),
    /** Slack's error, for a failure; the text, for a message. */
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("slack_sync_changes_run_idx").on(t.runId, t.at)],
);

/** Who a Team Notifications message named, as it showed them, so a reply can act on them. */
export type TeamPostPerson = {
  email: string;
  fullName: string;
  stage: "bootcamp" | "intermediate";
  /** `untracked` for "need a track", `stalled` for "ignored the reminders". */
  list: "untracked" | "stalled";
};

/**
 * Each Team Notifications message a live run posted, so the replies job
 * (`lib/cohorts/team-replies.ts`) can read its thread and act on whom it named.
 */
export const slackTeamPosts = pgTable(
  "slack_team_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channelId: text("channel_id").notNull(),
    /** Slack's id for the message, and its thread's. */
    ts: text("ts").notNull(),
    people: jsonb("people").$type<TeamPostPerson[]>().notNull(),
    /** The newest reply the job has read, so the next run asks only for later ones. */
    lastReplyTs: text("last_reply_ts"),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("slack_team_posts_message_idx").on(t.channelId, t.ts), index("slack_team_posts_posted_idx").on(t.postedAt)],
);

/**
 * The Slack channels Val answers in, by name, as a platform administrator
 * edits them on Admin Settings → Allow Channel Responses. Anywhere else, and
 * in any direct message Val is not part of, Val only says it cannot answer
 * there. See `lib/val/channels.ts`.
 */
export const valChannels = pgTable(
  "val_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Slack's name for the channel, lowercased, without the `#`. */
    name: text("name").notNull(),
    note: text("note").notNull().default(""),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("val_channels_name_idx").on(t.name)],
);

export const VAL_CHANNEL_LIMITS = { name: 80, note: 200 } as const;

export const VAL_MESSAGE_KINDS = ["dm", "mention", "team_reply"] as const;
export type ValMessageKind = (typeof VAL_MESSAGE_KINDS)[number];
export const VAL_MESSAGE_INTENTS = ["refused", "track_change", "question", "chatter"] as const;
export type ValMessageIntent = (typeof VAL_MESSAGE_INTENTS)[number];
export const VAL_MESSAGE_STATUSES = ["claimed", "answered", "failed"] as const;
export type ValMessageStatus = (typeof VAL_MESSAGE_STATUSES)[number];

/**
 * Each Slack message Val took up, whichever way it arrived (Slack's Events
 * API, or the Team Notifications replies job). Its key, the message itself,
 * is the claim: a second delivery of the same message does nothing. It holds
 * no question or answer text, which may name people and scores. Read by key only.
 */
export const valMessages = pgTable(
  "val_messages",
  {
    channelId: text("channel_id").notNull(),
    ts: text("ts").notNull(),
    slackUserId: text("slack_user_id").notNull(),
    /** The app account the Slack user was matched to; null when none was. */
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind").$type<ValMessageKind>().notNull(),
    /** Null until Val has decided what the message is. */
    intent: text("intent").$type<ValMessageIntent>(),
    status: text("status").$type<ValMessageStatus>().notNull().default("claimed"),
    /** The lookups that ran, `{ name, input }[]`; never what they returned. */
    tools: jsonb("tools").$type<{ name: string; input: unknown }[]>(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.channelId, t.ts] }),
    check("val_messages_kind_check", sql`${t.kind} in ('dm', 'mention', 'team_reply')`),
    check("val_messages_intent_check", sql`${t.intent} is null or ${t.intent} in ('refused', 'track_change', 'question', 'chatter')`),
    check("val_messages_status_check", sql`${t.status} in ('claimed', 'answered', 'failed')`),
  ],
);

export const TEAM_REPLY_OUTCOMES = ["not_admin", "ignored", "unclear", "changed", "failed"] as const;
export type TeamReplyOutcome = (typeof TEAM_REPLY_OUTCOMES)[number];

/**
 * Each reply read in a Team Notifications thread, and what came of it. Its key
 * is the claim: a run that cannot insert the row leaves the reply alone.
 */
export const slackTeamReplies = pgTable(
  "slack_team_replies",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => slackTeamPosts.id, { onDelete: "cascade" }),
    /** Slack's id for the reply. */
    ts: text("ts").notNull(),
    slackUserId: text("slack_user_id").notNull(),
    /** The app account the Slack user was matched to; null when none was. */
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    /** Null while a run is still working on it. */
    outcome: text("outcome").$type<TeamReplyOutcome>(),
    /** What was set: `{ email, fullName, track }[]`. */
    changes: jsonb("changes").$type<{ email: string; fullName: string; track: string }[]>(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.ts] }),
    check(
      "slack_team_replies_outcome_check",
      sql`${t.outcome} is null or ${t.outcome} in ('not_admin', 'ignored', 'unclear', 'changed', 'failed')`,
    ),
  ],
);

export const RELEASE_NOTICE_STATUSES = ["running", "succeeded", "failed"] as const;
export type ReleaseNoticeStatus = (typeof RELEASE_NOTICE_STATUSES)[number];

/**
 * One sending of the Slack message a release sends to a class's managers and
 * the Additional Slack Contacts (`lib/reporting/release-notice.ts`), or a
 * preview of it, and how it ended. Shown on Reporting Settings → Feedback
 * Management.
 */
export const releaseNoticeRuns = pgTable(
  "release_notice_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    stage: text("stage").$type<"bootcamp" | "intermediate">().notNull(),
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, { onDelete: "set null" }),
    /** Who pressed Release or Preview. */
    triggeredBy: text("triggered_by").references(() => users.id, { onDelete: "set null" }),
    /** Preview: nothing was released, and nothing sent. */
    preview: boolean("preview").notNull().default(false),
    /** Sent nothing, and logged what it would have: a preview, or Slack in dry run. */
    dryRun: boolean("dry_run").notNull(),
    /** The test group's members were messaged in place of the managers and contacts. */
    testGroup: boolean("test_group").notNull().default(false),
    status: text("status").$type<ReleaseNoticeStatus>().notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    recipients: integer("recipients").notNull().default(0),
    /** Messages sent, or in a dry run that would be. */
    messaged: integer("messaged").notNull().default(0),
    notInSlack: integer("not_in_slack").notNull().default(0),
    failures: integer("failures").notNull().default(0),
    /** Why it failed, or why it sent nothing. */
    error: text("error"),
  },
  (t) => [
    index("release_notice_runs_started_at_idx").on(t.startedAt),
    check("release_notice_runs_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
    check("release_notice_runs_status_check", sql`${t.status} in ('running', 'succeeded', 'failed')`),
  ],
);

export const RELEASE_NOTICE_ACTIONS = ["messaged", "not_in_slack", "failed"] as const;
export type ReleaseNoticeAction = (typeof RELEASE_NOTICE_ACTIONS)[number];

/** One recipient of a release notice run: the message sent (its text in `detail`), no Slack account, or Slack's refusal. */
export const releaseNoticeMessages = pgTable(
  "release_notice_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => releaseNoticeRuns.id, { onDelete: "cascade" }),
    action: text("action").$type<ReleaseNoticeAction>().notNull(),
    /** Lowercased. */
    email: text("email").notNull(),
    /** The message, as Slack mrkdwn; Slack's error, for a failure. */
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("release_notice_messages_run_idx").on(t.runId, t.at),
    check("release_notice_messages_action_check", sql`${t.action} in ('messaged', 'not_in_slack', 'failed')`),
  ],
);

/** `skipped` is a run with nothing to do: no meeting picked, or no active bootcamp. */
export const MEETING_SYNC_STATUSES = ["running", "succeeded", "skipped", "failed"] as const;
export type MeetingSyncStatus = (typeof MEETING_SYNC_STATUSES)[number];

export const MEETING_SYNC_TRIGGERS = ["schedule", "manual"] as const;
export type MeetingSyncTrigger = (typeof MEETING_SYNC_TRIGGERS)[number];

/** One run of the Google Meetings sync, on the schedule or from Sync Now on eVals Settings → Google Meetings, and how it ended. */
export const meetingSyncRuns = pgTable(
  "meeting_sync_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").$type<MeetingSyncTrigger>().notNull().default("manual"),
    /** Who pressed the button; null for a scheduled run. */
    triggeredBy: text("triggered_by").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status").$type<MeetingSyncStatus>().notNull().default("running"),
    /** A dry run reads the calendar and Zoom and logs what it would do, but changes nothing. */
    dryRun: boolean("dry_run").notNull(),
    /** Run for the test group rather than the cohort. */
    testGroup: boolean("test_group").notNull().default(false),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    invited: integer("invited").notNull().default(0),
    removed: integer("removed").notNull().default(0),
    /** People Zoom newly saw join, or who newly did not. */
    attended: integer("attended").notNull().default(0),
    missed: integer("missed").notNull().default(0),
    /** People with no occurrence left before their bootcamp. */
    noneLeft: integer("none_left").notNull().default(0),
    /** Changes Google or Zoom refused. */
    failures: integer("failures").notNull().default(0),
    /** Stopped before its time ran out; the next run picks up where it left off. */
    unfinished: boolean("unfinished").notNull().default(false),
    /** Why it failed, or why it was skipped. */
    error: text("error"),
    /** Why a part of it did nothing, such as Zoom not being connected. */
    notes: jsonb("notes").$type<string[]>().notNull().default([]),
  },
  (t) => [
    index("meeting_sync_runs_started_at_idx").on(t.startedAt),
    // One sync at a time: a second insert while one runs is a conflict.
    uniqueIndex("meeting_sync_runs_one_running_idx")
      .on(t.status)
      .where(sql`${t.status} = 'running'`),
    check("meeting_sync_runs_trigger_check", sql`${t.trigger} in ('schedule', 'manual')`),
    check("meeting_sync_runs_status_check", sql`${t.status} in ('running', 'succeeded', 'skipped', 'failed')`),
  ],
);

/**
 * `cancelled` is an event the old create-a-meeting flow made, taken off the
 * calendar; `none_left` is someone with no occurrence before their bootcamp;
 * `zoom_replaced` is an occurrence moved to a Zoom meeting the connected Zoom
 * user hosts, and `zoom_hosts` a facilitator added to one as an alternative host.
 */
export const MEETING_SYNC_ACTIONS = [
  "invited",
  "removed",
  "attended",
  "missed",
  "none_left",
  "cancelled",
  "zoom_replaced",
  "zoom_hosts",
  "failed",
] as const;
export type MeetingSyncAction = (typeof MEETING_SYNC_ACTIONS)[number];

/** What one run did, or in a dry run would have done, to each meeting and person. */
export const meetingSyncChanges = pgTable(
  "meeting_sync_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => meetingSyncRuns.id, { onDelete: "cascade" }),
    meetingName: text("meeting_name").notNull(),
    /** When the occurrence it is about starts; null for a change to no one occurrence. */
    occurrenceStartsAt: timestamp("occurrence_starts_at", { withTimezone: true }),
    action: text("action").$type<MeetingSyncAction>().notNull(),
    /** Lowercased; empty for a change to the meeting itself. */
    email: text("email").notNull().default(""),
    /** Google's or Zoom's error, for a failure. */
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("meeting_sync_changes_run_idx").on(t.runId, t.at)],
);

/** What someone on a bootcamp's Additional Staff may do there: read it, or change everything but its staff. */
export const STAFF_LEVELS = ["view", "edit"] as const;
export type StaffLevel = (typeof STAFF_LEVELS)[number];

/**
 * No longer read or written: a bootcamp's Additional Staff is in
 * `additionalStaff` now, where `20261203121347_additional_staff.sql` copied
 * these. The table stays until that copy has been checked in production, and
 * is kept here so a local `db:push` does not drop it first.
 */
export const bootcampJudges = pgTable(
  "bootcamp_judges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    level: text("level").$type<StaffLevel>().notNull().default("view"),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bootcamp_judges_bootcamp_email_idx").on(t.bootcampId, t.email),
    index("bootcamp_judges_email_idx").on(t.email),
    check("bootcamp_judges_level_check", sql`${t.level} in ('view', 'edit')`),
  ],
);

/**
 * A place bootcamps are held, set up in Scheduler settings → Facilities. A
 * bootcamp names one, and its sessions pick rooms from it.
 */
export const facilities = pgTable(
  "facilities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** The IANA time zone its bootcamps' sessions are held in; the calendar invites the Meetings tab sends use it. */
    timezone: text("timezone").notNull().default("America/New_York"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("facilities_name_idx").on(sql`lower(${t.name})`)],
);

/** One room of a facility, and how many people it holds. Removing it takes it off every session that used it. */
export const facilityRooms = pgTable(
  "facility_rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    facilityId: uuid("facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    capacity: integer("capacity").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("facility_rooms_name_idx").on(t.facilityId, t.name),
    index("facility_rooms_facility_idx").on(t.facilityId, t.position),
    check("facility_rooms_capacity_check", sql`${t.capacity} between 1 and 10000`),
  ],
);

export const FACILITY_LIMITS = { name: 120, rooms: 100, capacity: 10_000 } as const;

export type Facility = typeof facilities.$inferSelect;
export type FacilityRoom = typeof facilityRooms.$inferSelect;

/**
 * The four parallel schedules of one bootcamp. The SE tracks run on the same
 * days as the class they break out of: `btc_se` beside `btc`, `int_se` beside `int`.
 */
export const SCHEDULE_TRACKS = ["btc", "int", "btc_se", "int_se"] as const;
export type ScheduleTrack = (typeof SCHEDULE_TRACKS)[number];

/**
 * What a session needs, which is all its kind decides:
 *   main          one leader, any number of other instructors, one room
 *   breakout      one leader and other instructors, a room for each of them
 *   unstructured  no one and no room: breaks, lunch, unscheduled time
 */
export const SESSION_KINDS = ["main", "breakout", "unstructured"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/**
 * Who a session is taught to. A class and its SE track are the same people,
 * so a session for engineers clashes with one beside it for engineers or
 * both, and likewise for sales; see `timeline.ts`.
 */
export const SESSION_AUDIENCES = ["both", "sales", "engineers"] as const;
export type SessionAudience = (typeof SESSION_AUDIENCES)[number];

/**
 * Who an event session is taught to. "both" is everyone on its track, shown as
 * All; "general" is the roster's general group, which for now is everyone too.
 * Groups made by rules later (sales, engineers, leadership) are added here.
 */
export const EVENT_SESSION_AUDIENCES = ["both", "general"] as const;
export type EventSessionAudience = (typeof EVENT_SESSION_AUDIENCES)[number];

/** The `employees.track`s each audience is taught to. */
export const AUDIENCE_TRACKS: Record<SessionAudience, readonly ("sales" | "engineer")[]> = {
  both: ["sales", "engineer"],
  sales: ["sales"],
  engineers: ["engineer"],
};

/** The colors a session can be drawn in; `session-style.ts` gives each its classes. */
export const SESSION_COLORS = ["slate", "red", "orange", "amber", "green", "teal", "blue", "violet", "pink"] as const;
export type SessionColor = (typeof SESSION_COLORS)[number];

/**
 * Every day of every track runs from `dayStart` to `dayEnd`, in minutes after
 * midnight, and every session is a whole number of `slot`s long. A session
 * starts where the one before it ends, so these together keep every start on
 * the quarter hour.
 */
export const SCHEDULE_LIMITS = {
  dayStart: 7 * 60,
  dayEnd: 17 * 60,
  /** Nothing may run past midnight. */
  latestEnd: 24 * 60,
  slot: 15,
  maxMinutes: 600,
  sessionsPerDay: 40,
  /** The sessions that can run side by side on one track-day: the main line and two beside it. */
  lanes: 3,
  staff: 12,
  name: 200,
  description: 4000,
  emoji: 16,
  comment: 4000,
  /** The people one comment can tag. */
  mentions: 20,
  types: 50,
  /** The attendees one breakout's groups hold, and the most its class lists for them. */
  groupPeople: 100,
} as const;

/**
 * A quick start for a session: picking one fills in a new session's kind,
 * name, icon, color, length and description, which are then the session's own.
 */
export const sessionTypes = pgTable(
  "session_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    kind: text("kind").$type<SessionKind>().notNull(),
    emoji: text("emoji").notNull().default(""),
    color: text("color").$type<SessionColor>().notNull().default("slate"),
    minutes: integer("minutes").notNull().default(60),
    description: text("description").notNull().default(""),
    position: integer("position").notNull().default(0),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("session_types_name_idx").on(sql`lower(${t.name})`),
    check("session_types_kind_check", sql`${t.kind} in ('main', 'breakout', 'unstructured')`),
    check("session_types_minutes_check", sql`${t.minutes} between 15 and 600 and ${t.minutes} % 15 = 0`),
  ],
);

export type SessionType = typeof sessionTypes.$inferSelect;

/** The same quick starts for an event's schedule: a list of its own, kept by event administrators. */
export const eventSessionTypes = pgTable(
  "event_session_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    kind: text("kind").$type<SessionKind>().notNull(),
    emoji: text("emoji").notNull().default(""),
    color: text("color").$type<SessionColor>().notNull().default("slate"),
    minutes: integer("minutes").notNull().default(60),
    description: text("description").notNull().default(""),
    position: integer("position").notNull().default(0),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("event_session_types_name_idx").on(sql`lower(${t.name})`),
    check("event_session_types_kind_check", sql`${t.kind} in ('main', 'breakout', 'unstructured')`),
    check("event_session_types_minutes_check", sql`${t.minutes} between 15 and 600 and ${t.minutes} % 15 = 0`),
  ],
);

/**
 * One session on one day of one track, from `start` for `minutes`. The
 * sessions of one lane of a track-day never overlap; the time between them is
 * unscheduled. Lane 0 is the day's main line; a session in lane 1 or 2 runs
 * beside the ones it overlaps in the lanes before it.
 */
export const scheduleSessions = pgTable(
  "schedule_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /**
     * The schedule it is on: a bootcamp's or an event's, exactly one of them.
     * An event session's `track` is its event track's id, held in
     * `eventTrackId` as well so deleting the track deletes its sessions.
     */
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").references((): AnyPgColumn => events.id, { onDelete: "cascade" }),
    eventTrackId: uuid("event_track_id").references((): AnyPgColumn => eventTracks.id, { onDelete: "cascade" }),
    track: text("track").$type<ScheduleTrack>().notNull(),
    /** 1-based; day 1 of every track is the bootcamp's start date. */
    day: integer("day").notNull(),
    /** Minutes after midnight, on the quarter hour. */
    start: integer("start_minute").notNull(),
    minutes: integer("minutes").notNull(),
    /** 0 for the main line; 1 or 2 beside it, the newest furthest right. */
    lane: integer("lane").notNull().default(0),
    kind: text("kind").$type<SessionKind>().notNull(),
    /** Ignored for an unstructured session, which teaches no one. */
    audience: text("audience").$type<SessionAudience>().notNull().default("both"),
    /** The type it was started from, if any; nothing follows from it afterwards. */
    typeId: uuid("type_id").references(() => sessionTypes.id, { onDelete: "set null" }),
    /** An event session's type, from the Events Settings list; `typeId` is a bootcamp session's. */
    eventTypeId: uuid("event_type_id").references(() => eventSessionTypes.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    emoji: text("emoji").notNull().default(""),
    color: text("color").$type<SessionColor>().notNull().default("slate"),
    /** A main session's room. A breakout's rooms are on its staff. */
    roomId: uuid("room_id").references(() => facilityRooms.id, { onDelete: "set null" }),
    /** The eVals assessment a breakout's instructors score their groups on; null on any other kind. */
    assessmentId: uuid("assessment_id").references(() => evalsAssessments.id, { onDelete: "set null" }),
    /**
     * A breakout with "No assessment" picked on purpose: nothing is scored, so
     * nothing warns that no assessment is picked. An event's breakouts always
     * have it. False on any other kind, and on a breakout given an assessment.
     */
    noAssessment: boolean("no_assessment").notNull().default(false),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("schedule_sessions_day_idx").on(t.bootcampId, t.track, t.day, t.start),
    index("schedule_sessions_event_idx").on(t.eventId, t.track, t.day, t.start),
    check(
      "schedule_sessions_track_check",
      sql`(${t.bootcampId} is not null and ${t.eventId} is null and ${t.eventTrackId} is null and ${t.track} in ('btc', 'int', 'btc_se', 'int_se'))
        or (${t.bootcampId} is null and ${t.eventId} is not null and ${t.eventTrackId} is not null and ${t.track} = ${t.eventTrackId}::text)`,
    ),
    check("schedule_sessions_kind_check", sql`${t.kind} in ('main', 'breakout', 'unstructured')`),
    check("schedule_sessions_no_assessment_check", sql`not ${t.noAssessment} or (${t.kind} = 'breakout' and ${t.assessmentId} is null)`),
    // 'general' is an event audience (`EVENT_SESSION_AUDIENCES`); a bootcamp session never holds it.
    check(
      "schedule_sessions_audience_check",
      sql`${t.audience} in ('both', 'sales', 'engineers') or (${t.eventId} is not null and ${t.audience} = 'general')`,
    ),
    check("schedule_sessions_day_check", sql`${t.day} between 1 and 30`),
    check("schedule_sessions_minutes_check", sql`${t.minutes} between 15 and 600 and ${t.minutes} % 15 = 0`),
    check("schedule_sessions_lane_check", sql`${t.lane} between 0 and 2`),
    check("schedule_sessions_start_check", sql`${t.start} >= 0 and ${t.start} % 15 = 0 and ${t.start} + ${t.minutes} <= 1440`),
  ],
);

export type ScheduleSession = typeof scheduleSessions.$inferSelect;

/**
 * Who runs a session: exactly one leader, and any other instructors. Each is
 * an administrator or on the schedule's Additional Staff when added. In a breakout
 * each has their own room. Names are read from `employees`, or for an
 * administrator from their account (`lib/scheduler/schedule.ts`).
 */
export const scheduleSessionStaff = pgTable(
  "schedule_session_staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => scheduleSessions.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    leader: boolean("leader").notNull().default(false),
    roomId: uuid("room_id").references(() => facilityRooms.id, { onDelete: "set null" }),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    uniqueIndex("schedule_session_staff_email_idx").on(t.sessionId, t.email),
    uniqueIndex("schedule_session_staff_leader_idx")
      .on(t.sessionId)
      .where(sql`${t.leader}`),
  ],
);

/**
 * Who goes with whom in a breakout: each attendee taught it, by email, and
 * the instructor whose room they go to to be evaluated. An attendee is in one
 * group at most; one in none is not yet assigned. Only a breakout keeps any,
 * and only with instructors still on its staff. Names are read from
 * `employees`.
 */
export const scheduleSessionGroups = pgTable(
  "schedule_session_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => scheduleSessions.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    /** Lowercased; one of the session's staff. */
    instructorEmail: text("instructor_email").notNull(),
    position: integer("position").notNull().default(0),
  },
  (t) => [uniqueIndex("schedule_session_groups_email_idx").on(t.sessionId, t.email)],
);

/** A note on a session, kept with who wrote it and when. */
export const scheduleSessionComments = pgTable(
  "schedule_session_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => scheduleSessions.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
    /** Copied in, so the comment still says who wrote it after their account is gone. */
    authorName: text("author_name").notNull().default(""),
    authorEmail: text("author_email").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("schedule_session_comments_session_idx").on(t.sessionId, t.createdAt)],
);

/** Every track keeps a checklist per day, the SE tracks their own. */
export const CHECKLIST_TRACKS = SCHEDULE_TRACKS;
export type ChecklistTrack = ScheduleTrack;

/** `itemsPerDay` caps one track-day's checklist, so it is read whole. */
export const CHECKLIST_LIMITS = { name: 200, itemsPerDay: 100 } as const;

/** The Prep Day checklist, for before the bootcamp starts: day 0 of Bootcamp, the only track with a day 0. */
export const CHECKLIST_PREP_DAY = { track: "btc", day: 0 } as const;

/** Each track-day's checklist is in two halves: the day, and the evening after it. */
export const CHECKLIST_PERIODS = ["am", "pm"] as const;
export type ChecklistPeriod = (typeof CHECKLIST_PERIODS)[number];

/**
 * Something to do before one half of one day of one track starts, or on
 * Bootcamp's day 0 before the bootcamp does (`CHECKLIST_PREP_DAY`). The day's
 * limit counts both halves together. Its owner, if any, is
 * an administrator or on the schedule's Additional Staff, kept by email; who wrote
 * it and who ticked it are copied in, so they outlast the accounts.
 */
export const scheduleChecklistItems = pgTable(
  "schedule_checklist_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** A bootcamp's item; exactly one of this and `eventId` is set. */
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, { onDelete: "cascade" }),
    /** An event's item, on the track `eventTrackId`, whose id is its `track` as text, as a session's is. */
    eventId: uuid("event_id").references((): AnyPgColumn => events.id, { onDelete: "cascade" }),
    eventTrackId: uuid("event_track_id").references((): AnyPgColumn => eventTracks.id, { onDelete: "cascade" }),
    track: text("track").$type<ChecklistTrack>().notNull(),
    /** 1-based, as a schedule session's; 0 is Bootcamp's Prep Day. */
    day: integer("day").notNull(),
    period: text("period").$type<ChecklistPeriod>().notNull().default("am"),
    /** Its place in its half-day, first at 0; dragging a card on the board changes it. Ties fall back to when it was added. */
    position: integer("position").notNull().default(0),
    name: text("name").notNull(),
    /**
     * The time it is due, in minutes after midnight; null for none. Only a Day
     * item of a class-day shows it on the schedule; moved to Prep Day or an
     * Evening it keeps it, unused, until it is moved back.
     */
    alarm: integer("alarm"),
    /** Lowercased; null when nobody owns it. */
    ownerEmail: text("owner_email"),
    ownerName: text("owner_name").notNull().default(""),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: text("done_by").references(() => users.id, { onDelete: "set null" }),
    doneByName: text("done_by_name").notNull().default(""),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    createdByEmail: text("created_by_email").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("schedule_checklist_items_day_idx").on(t.bootcampId, t.track, t.day, t.createdAt),
    index("schedule_checklist_items_place_idx").on(t.bootcampId, t.track, t.day, t.period, t.position),
    index("schedule_checklist_items_owner_idx").on(t.ownerEmail),
    index("schedule_checklist_items_event_idx").on(t.eventId, t.track, t.day, t.createdAt),
    check(
      "schedule_checklist_items_track_check",
      sql`(${t.bootcampId} is not null and ${t.eventId} is null and ${t.eventTrackId} is null and ${t.track} in ('btc', 'int', 'btc_se', 'int_se'))
        or (${t.bootcampId} is null and ${t.eventId} is not null and ${t.eventTrackId} is not null and ${t.track} = ${t.eventTrackId}::text)`,
    ),
    check("schedule_checklist_items_day_check", sql`${t.day} between 0 and 30 and (${t.day} > 0 or ${t.track} = 'btc')`),
    check("schedule_checklist_items_period_check", sql`${t.period} in ('am', 'pm')`),
    check("schedule_checklist_items_alarm_check", sql`${t.alarm} between 0 and 1439`),
  ],
);

export type ScheduleChecklistItem = typeof scheduleChecklistItems.$inferSelect;

/** The class an assessment scores, as a bootcamp holds them. */
export const EVALS_ASSESSMENT_STAGES = ["bootcamp", "intermediate"] as const;
export type EvalsAssessmentStage = (typeof EVALS_ASSESSMENT_STAGES)[number];

/** The assessments the app keeps itself, one for each stage; nobody scores or edits them by hand. */
export const EVALS_BUILT_IN_ASSESSMENTS = ["participation"] as const;
export type EvalsBuiltInAssessment = (typeof EVALS_BUILT_IN_ASSESSMENTS)[number];

/** Who an assessment scores: one track, or both. */
export const EVALS_ASSESSMENT_AUDIENCES = ["sales", "engineer", "both"] as const;
export type EvalsAssessmentAudience = (typeof EVALS_ASSESSMENT_AUDIENCES)[number];

/**
 * Something attendees are scored on during a bootcamp, defined in eVals
 * Settings → Assessments. Its criteria are rows of their own, so an
 * assessment can gain or lose one without a column changing anywhere.
 */
export const evalsAssessments = pgTable(
  "evals_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    stage: text("stage").$type<EvalsAssessmentStage>().notNull(),
    audience: text("audience").$type<EvalsAssessmentAudience>().notNull(),
    /** Inactive assessments are kept, with their scores, but not offered for scoring. */
    active: boolean("active").notNull().default(true),
    /** Set on the app's own assessments, which stay inactive so no judge is offered them, and which eVals Settings leaves out. */
    builtIn: text("built_in").$type<EvalsBuiltInAssessment>(),
    /**
     * How much it counts in Live Sessions' weighted score, against the class's other
     * assessments: 2 counts double 1. Unweighted scores ignore it.
     */
    weight: doublePrecision("weight").notNull().default(1),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("evals_assessments_stage_idx").on(t.stage, t.active),
    check("evals_assessments_weight_check", sql`${t.weight} > 0 and ${t.weight} <= 100`),
    uniqueIndex("evals_assessments_built_in_idx")
      .on(t.builtIn, t.stage)
      .where(sql`${t.builtIn} is not null`),
    check("evals_assessments_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
    check("evals_assessments_audience_check", sql`${t.audience} in ('sales', 'engineer', 'both')`),
  ],
);

export type EvalsAssessment = typeof evalsAssessments.$inferSelect;

/**
 * One thing an assessment scores from 1 to 4. A criterion that has been
 * scored is retired rather than deleted, so the scores given against it keep
 * pointing somewhere; a retired criterion is no longer asked.
 */
export const evalsAssessmentCriteria = pgTable(
  "evals_assessment_criteria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => evalsAssessments.id, { onDelete: "cascade" }),
    /** Order on the form, from 0. */
    position: integer("position").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("evals_assessment_criteria_assessment_idx").on(t.assessmentId, t.position)],
);

export type EvalsAssessmentCriterion = typeof evalsAssessmentCriteria.$inferSelect;

export const EVALS_ASSESSMENT_LIMITS = {
  name: 200,
  criterionName: 200,
  description: 2000,
  criteria: 50,
  comment: 4000,
  feedback: 8000,
} as const;

/**
 * The one assessment of one attendee at one bootcamp. Anyone who can score
 * may revise it; whoever saved it last owns it. The assessment's name and
 * each criterion's are copied in, so renaming either later leaves what was
 * scored readable.
 */
export const evalsSubmissions = pgTable(
  "evals_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Restrict: removing a bootcamp would take its scores with it.
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "restrict" }),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => evalsAssessments.id, { onDelete: "restrict" }),
    /** The attendee, lowercased. */
    attendeeEmail: text("attendee_email").notNull(),
    assessmentName: text("assessment_name").notNull(),
    /**
     * The mean of the criterion scores, to one decimal place. Null only on a
     * Participation assessment before Generate, which no average counts.
     */
    averageScore: doublePrecision("average_score"),
    positiveFeedback: text("positive_feedback").notNull().default(""),
    constructiveFeedback: text("constructive_feedback").notNull().default(""),
    /** Whoever saved it last. */
    ownerId: text("owner_id").references(() => users.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    /** Also the version a revision must name, so two judges cannot silently overwrite each other. */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("evals_submissions_one_idx").on(t.bootcampId, t.assessmentId, t.attendeeEmail),
    index("evals_submissions_assessment_idx").on(t.assessmentId),
    index("evals_submissions_attendee_email_idx").on(t.attendeeEmail),
    check("evals_submissions_average_check", sql`${t.averageScore} between 1 and 4`),
  ],
);

export type EvalsSubmission = typeof evalsSubmissions.$inferSelect;

/** One criterion's score in a submission. */
export const evalsSubmissionScores = pgTable(
  "evals_submission_scores",
  {
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => evalsSubmissions.id, { onDelete: "cascade" }),
    // Restrict: a scored criterion is retired, never deleted.
    criterionId: uuid("criterion_id")
      .notNull()
      .references(() => evalsAssessmentCriteria.id, { onDelete: "restrict" }),
    criterionName: text("criterion_name").notNull(),
    score: integer("score").notNull(),
    comment: text("comment").notNull().default(""),
  },
  (t) => [
    primaryKey({ columns: [t.submissionId, t.criterionId] }),
    index("evals_submission_scores_criterion_idx").on(t.criterionId),
    check("evals_submission_scores_score_check", sql`${t.score} between 1 and 4`),
  ],
);

export type EvalsSubmissionScore = typeof evalsSubmissionScores.$inferSelect;

/** The range an entrance or exit exam is scored in, as a percentage. */
export const BOOTCAMP_EXAM = { min: 0, max: 100, decimals: 1 } as const;

/** The range a Bootcamp Sales rep's Pipeline Generation points are entered in. */
export const BOOTCAMP_PG = { min: 0, max: 10000, decimals: 1 } as const;

/** The range an assessment's weight is set in, one decimal place. */
export const ASSESSMENT_WEIGHT = { min: 0.1, max: 100, decimals: 1, default: 1 } as const;

/**
 * An administrator's overall view of one attendee in one class: the overall
 * feedback a manager reads under the scorecard, and the entrance and exit
 * exams, whose average counts towards the overall score as one assessment.
 */
export const bootcampClassReviews = pgTable(
  "bootcamp_class_reviews",
  {
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    stage: text("stage").$type<EvalsAssessmentStage>().notNull(),
    /** The attendee, lowercased. */
    attendeeEmail: text("attendee_email").notNull(),
    positiveFeedback: text("positive_feedback").notNull().default(""),
    constructiveFeedback: text("constructive_feedback").notNull().default(""),
    /** Optional; a manager sees them only when there are any. */
    otherNotes: text("other_notes").notNull().default(""),
    /** Percentages, to one decimal place; null until entered. */
    entranceExam: doublePrecision("entrance_exam"),
    exitExam: doublePrecision("exit_exam"),
    /** A Bootcamp Sales rep's Pipeline Generation points, to one decimal place; null until entered. */
    pgPoints: doublePrecision("pg_points"),
    /** Whoever saved it last. */
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    /** Also the version an edit must name. */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.bootcampId, t.stage, t.attendeeEmail] }),
    index("bootcamp_class_reviews_attendee_email_idx").on(t.attendeeEmail),
    check("bootcamp_class_reviews_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
    check("bootcamp_class_reviews_entrance_check", sql`${t.entranceExam} between 0 and 100`),
    check("bootcamp_class_reviews_exit_check", sql`${t.exitExam} between 0 and 100`),
    check("bootcamp_class_reviews_pg_check", sql`${t.pgPoints} between 0 and 10000`),
  ],
);

export type BootcampClassReview = typeof bootcampClassReviews.$inferSelect;

/**
 * Who registered for which class: one row per bootcamp, class and person,
 * written when they save their stage's registration form for the class it
 * offers then (`lib/cohorts/registrations.ts`). It is what ties a sign-up to
 * a bootcamp; the form's answers stay in `intake_responses`. Deferring, or a
 * track that is not trained, takes them out of a class not yet released.
 */
export const bootcampRegistrations = pgTable(
  "bootcamp_registrations",
  {
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    stage: text("stage").$type<EvalsAssessmentStage>().notNull(),
    /** Lowercased. */
    email: text("email").notNull(),
    /** Saved by a member of the cohort test group; deleted when the group is turned off. */
    test: boolean("test").notNull().default(false),
    /** Their first save of the form for this class. */
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
    /** Their latest. */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.bootcampId, t.stage, t.email] }),
    index("bootcamp_registrations_email_idx").on(t.email),
    check("bootcamp_registrations_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
  ],
);

export const PARTICIPATION_POLARITIES = ["positive", "negative"] as const;
export type ParticipationPolarity = (typeof PARTICIPATION_POLARITIES)[number];

/** `maxCount` is the highest a descriptor's counter goes for one attendee. */
export const PARTICIPATION_LIMITS = { maxCount: 3, name: 120, descriptors: 40, adjustments: 100 } as const;

/**
 * Something judges can mark an attendee for during live sessions, set up on
 * eVals Settings → Participation. Taking one off the list retires it, so the
 * marks already made stay readable; a retired one counts for nothing.
 */
export const participationDescriptors = pgTable(
  "participation_descriptors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    polarity: text("polarity").$type<ParticipationPolarity>().notNull(),
    position: integer("position").notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("participation_descriptors_position_idx").on(t.polarity, t.position),
    check("participation_descriptors_polarity_check", sql`${t.polarity} in ('positive', 'negative')`),
  ],
);

export type ParticipationDescriptor = typeof participationDescriptors.$inferSelect;

/** Where one attendee stands on one descriptor in one class, shared by every judge. */
export const participationMarks = pgTable(
  "participation_marks",
  {
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    stage: text("stage").$type<EvalsAssessmentStage>().notNull(),
    /** The attendee, lowercased. */
    attendeeEmail: text("attendee_email").notNull(),
    descriptorId: uuid("descriptor_id")
      .notNull()
      .references(() => participationDescriptors.id, { onDelete: "cascade" }),
    count: integer("count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.bootcampId, t.stage, t.attendeeEmail, t.descriptorId] }),
    index("participation_marks_descriptor_idx").on(t.descriptorId),
    check("participation_marks_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
    check("participation_marks_count_check", sql`${t.count} between 0 and 3`),
  ],
);

/** One click of an arrow: who moved which counter, kept so the popup can say who adjusted it. */
export const participationMarkEvents = pgTable(
  "participation_mark_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    stage: text("stage").$type<EvalsAssessmentStage>().notNull(),
    attendeeEmail: text("attendee_email").notNull(),
    descriptorId: uuid("descriptor_id")
      .notNull()
      .references(() => participationDescriptors.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    /** Copied so the line still reads after the account goes. */
    actorName: text("actor_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("participation_mark_events_attendee_idx").on(t.bootcampId, t.stage, t.attendeeEmail),
    index("participation_mark_events_descriptor_idx").on(t.descriptorId),
    check("participation_mark_events_delta_check", sql`${t.delta} in (-1, 1)`),
  ],
);

/**
 * The transcript of one recording a judge made while scoring an attendee,
 * filed as their submission is — by bootcamp, assessment and attendee — so it
 * is kept whether or not the scores are saved yet, and stays with them after.
 * The audio itself never leaves the judge's browser; only this text does.
 */
export const evalsTranscripts = pgTable(
  "evals_transcripts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Restrict, as for submissions: removing either would take the transcripts with it.
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "restrict" }),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => evalsAssessments.id, { onDelete: "restrict" }),
    /** The attendee, lowercased. */
    attendeeEmail: text("attendee_email").notNull(),
    /** The recording's id in the judge's browser; sending it again returns this row rather than a second. */
    recordingId: uuid("recording_id").notNull(),
    recordedById: text("recorded_by_id").references(() => users.id, { onDelete: "set null" }),
    /** Copied in, so the transcript still says who recorded it after they leave. */
    recordedByName: text("recorded_by_name").notNull().default(""),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    /** Deepgram's transcript of the whole recording, paragraphs split by blank lines. */
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("evals_transcripts_recording_idx").on(t.recordingId),
    index("evals_transcripts_attendee_idx").on(t.bootcampId, t.assessmentId, t.attendeeEmail, t.recordedAt),
    index("evals_transcripts_assessment_idx").on(t.assessmentId),
  ],
);

export type EvalsTranscript = typeof evalsTranscripts.$inferSelect;

/** What an "@" tag is in: a session comment, a checklist item, or the comment on one criterion of an eVals submission. */
export const MENTION_KINDS = ["comment", "checklist", "score"] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];

/**
 * Someone tagged with "@", kept by email since someone on Additional Staff may have no
 * account, and listed on that person's inbox. Exactly one of `commentId`,
 * `checklistItemId` and `submissionId` is set. A score comment's tag names
 * the submission and the criterion rather than the score row, because a
 * revision replaces the scores; the save keeps the tags still in the text
 * and drops the rest. Who tagged and when are copied in for the same reason:
 * whoever saves an eVals submission last owns it.
 */
export const mentions = pgTable(
  "mentions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    commentId: uuid("comment_id").references(() => scheduleSessionComments.id, { onDelete: "cascade" }),
    checklistItemId: uuid("checklist_item_id").references(() => scheduleChecklistItems.id, { onDelete: "cascade" }),
    submissionId: uuid("submission_id").references(() => evalsSubmissions.id, { onDelete: "cascade" }),
    criterionId: uuid("criterion_id").references(() => evalsAssessmentCriteria.id, { onDelete: "cascade" }),
    /**
     * The bootcamp or event whose people could be tagged, and whose page it
     * links to: exactly one of them. An event's mentions are only ever on its
     * sessions' comments.
     */
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").references((): AnyPgColumn => events.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    /** As the list of who could be tagged had it; the text spells it after an "@". */
    fullName: text("full_name").notNull().default(""),
    taggedBy: text("tagged_by").references(() => users.id, { onDelete: "set null" }),
    taggedByName: text("tagged_by_name").notNull().default(""),
    taggedByEmail: text("tagged_by_email").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("mentions_comment_email_idx").on(t.commentId, t.email),
    uniqueIndex("mentions_checklist_item_email_idx").on(t.checklistItemId, t.email),
    uniqueIndex("mentions_score_email_idx").on(t.submissionId, t.criterionId, t.email),
    index("mentions_email_idx").on(t.email),
    check(
      "mentions_one_source_check",
      sql`num_nonnulls(${t.commentId}, ${t.checklistItemId}, ${t.submissionId}) = 1 and (${t.submissionId} is null) = (${t.criterionId} is null)`,
    ),
    check(
      "mentions_one_schedule_check",
      sql`num_nonnulls(${t.bootcampId}, ${t.eventId}) = 1 and (${t.eventId} is null or ${t.commentId} is not null or ${t.checklistItemId} is not null)`,
    ),
  ],
);

/**
 * How an audited action reached the app: a signed-in browser, a personal
 * access token, the app itself (the runner, Cloud Scheduler, Auth.js),
 * someone with no account (an attendee claiming a workshop login), or a
 * person's reply in Slack (`lib/cohorts/team-replies.ts`).
 */
export const AUDIT_VIA = ["session", "token", "system", "anonymous", "slack"] as const;
export type AuditVia = (typeof AUDIT_VIA)[number];
export const auditVia = pgEnum("audit_via", AUDIT_VIA);

/** Whether it worked: refused at the gate (403), or tried and failed (any other 4xx/5xx). */
export const AUDIT_OUTCOMES = ["succeeded", "denied", "failed"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];
export const auditOutcome = pgEnum("audit_outcome", AUDIT_OUTCOMES);

/**
 * One action anyone or anything took: every change made through the API, a
 * sign-in or sign-out, a saved preference, and what the runner did to a
 * workshop. Written by `src/lib/audit.ts` (and `runner/src/db.ts`), never
 * updated, and kept when the actor's account is deleted — the name and email
 * are copied in for that reason.
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorName: text("actor_name"),
    actorEmail: text("actor_email"),
    via: auditVia("via").notNull(),
    /** "PATCH /api/users/{id}" for a route; "auth.sign-in", "runner.provisioned" and the like otherwise. */
    action: text("action").notNull(),
    /** What the action does, in words — the API reference's summary for a route. */
    summary: text("summary").notNull(),
    /** The URL actually requested, for a route. */
    path: text("path"),
    /** The id the action was aimed at, if any. */
    target: text("target"),
    /** A readable name for it, where the action knew one. */
    targetLabel: text("target_label"),
    status: integer("status"),
    outcome: auditOutcome("outcome").notNull(),
    /** The request body with secrets redacted, the error code, and anything the action added. */
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    ip: text("ip"),
  },
  (t) => [
    index("audit_events_at_idx").on(t.at),
    index("audit_events_actor_idx").on(t.actorId, t.at),
    index("audit_events_action_idx").on(t.action, t.at),
  ],
);

export type AuditEvent = typeof auditEvents.$inferSelect;

export type WorkshopRun = typeof workshopRuns.$inferSelect;
export type LabGuide = typeof labGuides.$inferSelect;
export type LabWorkshop = typeof labWorkshops.$inferSelect;
export type LabImage = typeof labImages.$inferSelect;
export type WorkshopAccount = typeof workshopAccounts.$inferSelect;
export type RunLog = typeof runLogs.$inferSelect;
export type RunResource = typeof runResources.$inferSelect;
export type RunStatus = (typeof runStatus.enumValues)[number];

// ─── Diagnostic ───────────────────────────────────────────────────────────────────
// Adaptive placement tests. The questions live in code (lib/iris/items.ts);
// these tables hold who takes them, what they answered, and which questions
// are approved.

/** The track a taker sells in, which weights their overall score. */
export const irisTakers = pgTable(
  "iris_takers",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    track: text("track").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("iris_takers_track_check", sql`${t.track} in ('AE', 'SE', 'SDR')`)],
);

/**
 * One sitting of one subject. A live sitting is the record, and there is one
 * per person, subject and form; a preview is an administrator trying the
 * questions out, and is never reported. Between answers it holds where the
 * engine is and which question is on screen.
 */
export const irisAttempts = pgTable(
  "iris_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    form: text("form").notNull(),
    mode: text("mode").notNull(),
    level: integer("level").notNull(),
    up: integer("up").notNull().default(0),
    down: integer("down").notNull().default(0),
    phase: text("phase").notNull().default("main"),
    tieLeft: integer("tie_left").notNull().default(0),
    /** The question on screen; null once the sitting is over. */
    currentItemId: text("current_item_id"),
    /** The order the question on screen shows its options in, as indexes into A–D; null shows them A–D. */
    optionOrder: integer("option_order").array(),
    shownAt: timestamp("shown_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    placement: integer("placement"),
    confidence: text("confidence"),
    questions: integer("questions").notNull().default(0),
    /** Which question bank the sitting was on; the October 2026 redo cleared everything before it. */
    questionSet: text("question_set").notNull().default("2026-10"),
  },
  (t) => [
    uniqueIndex("iris_attempts_one_live_idx")
      .on(t.userId, t.subject, t.form)
      .where(sql`${t.mode} = 'live'`),
    index("iris_attempts_finished_idx").on(t.form, t.finishedAt),
    check("iris_attempts_form_check", sql`${t.form} in ('A', 'B', 'C')`),
    check("iris_attempts_mode_check", sql`${t.mode} in ('live', 'preview')`),
    check("iris_attempts_level_check", sql`${t.level} between 1 and 3`),
    check("iris_attempts_phase_check", sql`${t.phase} in ('main', 'tiebreak')`),
    check("iris_attempts_placement_check", sql`${t.placement} is null or ${t.placement} between 1 and 3`),
  ],
);

export type IrisAttempt = typeof irisAttempts.$inferSelect;

/**
 * One answered question, in order. `choice` is the option's index, -1 for "I
 * don't know", or -2 for a typed answer, whose words and grade are in
 * `iris_text_answers`. `correct` is the grade that counts: Claude's, until an
 * Assessments Administrator overturns it.
 */
export const irisResponses = pgTable(
  "iris_responses",
  {
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => irisAttempts.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    itemId: text("item_id").notNull(),
    /** Statistics are per version, so a reworded question starts over. */
    itemVersion: text("item_version").notNull(),
    level: integer("level").notNull(),
    subtopic: text("subtopic").notNull(),
    choice: integer("choice").notNull(),
    correct: boolean("correct").notNull(),
    ms: integer("ms").notNull(),
    phase: text("phase").notNull(),
    answeredAt: timestamp("answered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.attemptId, t.seq] }),
    index("iris_responses_item_idx").on(t.itemId, t.itemVersion),
    check("iris_responses_choice_check", sql`${t.choice} between -2 and 3`),
  ],
);

export const IRIS_GRADE_CONFIDENCES = ["high", "low"] as const;
export type IrisGradeConfidence = (typeof IRIS_GRADE_CONFIDENCES)[number];

/** `pending` waits on an Assessments Administrator; `upheld` and `overturned` are their decision. */
export const IRIS_GRADE_REVIEW_STATUSES = ["pending", "upheld", "overturned"] as const;
export type IrisGradeReviewStatus = (typeof IRIS_GRADE_REVIEW_STATUSES)[number];

/**
 * A typed answer and Claude's grade of it, one per typed response. A grade
 * Claude was unsure of in a live sitting still counts, so the test goes on,
 * and waits here as `pending` until an Assessments Administrator upholds or
 * overturns it.
 */
export const irisTextAnswers = pgTable(
  "iris_text_answers",
  {
    attemptId: uuid("attempt_id").notNull(),
    seq: integer("seq").notNull(),
    answer: text("answer").notNull(),
    /** The key it was graded against. */
    keyVersion: integer("key_version").notNull(),
    model: text("model").notNull(),
    /** Claude's grade, kept as given; the response's `correct` is the one that counts. */
    gradedCorrect: boolean("graded_correct").notNull(),
    /** The key's ideas or terms Claude found in the answer. */
    matched: text("matched")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    confidence: text("confidence").$type<IrisGradeConfidence>().notNull(),
    reason: text("reason").notNull().default(""),
    /** Null for a grade nobody needs to look at. */
    reviewStatus: text("review_status").$type<IrisGradeReviewStatus>(),
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    gradedAt: timestamp("graded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.attemptId, t.seq] }),
    // Named by hand: the name Drizzle would make is past Postgres's 63 characters.
    foreignKey({
      columns: [t.attemptId, t.seq],
      foreignColumns: [irisResponses.attemptId, irisResponses.seq],
      name: "iris_text_answers_response_fk",
    }).onDelete("cascade"),
    index("iris_text_answers_review_idx").on(t.reviewStatus, t.gradedAt),
    check("iris_text_answers_confidence_check", sql`${t.confidence} in ('high', 'low')`),
    check(
      "iris_text_answers_review_status_check",
      sql`${t.reviewStatus} is null or ${t.reviewStatus} in ('pending', 'upheld', 'overturned')`,
    ),
  ],
);

export type IrisTextAnswer = typeof irisTextAnswers.$inferSelect;

export const IRIS_REVIEW_STATUSES = ["approved", "rejected", "draft"] as const;
export type IrisReviewStatus = (typeof IRIS_REVIEW_STATUSES)[number];

/**
 * A reviewer's decision on one version of one question. A question with no
 * row for its current version is a draft, and only an approved question is
 * served in a live sitting.
 */
export const irisItemReviews = pgTable(
  "iris_item_reviews",
  {
    itemId: text("item_id").primaryKey(),
    itemVersion: text("item_version").notNull(),
    status: text("status").notNull(),
    note: text("note").notNull().default(""),
    reviewerId: text("reviewer_id").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("iris_item_reviews_status_check", sql`${t.status} in ('approved', 'rejected', 'draft')`)],
);

export const IRIS_NOTE_MAX = 2000;

/**
 * The Diagnostic's Participants added by hand on Diagnostic Settings, by
 * email, lowercased. Only a Participant can take the tests. The bootcamp
 * attendees auto-enroll brings in are not stored here: they are worked out
 * on each read while it is on (`lib/iris/participants.ts`), so stopping it
 * removes every one of them and leaves these alone.
 */
export const irisParticipants = pgTable(
  "iris_participants",
  {
    email: text("email").primaryKey(),
    /**
     * The track an administrator chose on adding them, for someone with no
     * account yet; a track in `iris_takers` wins. Null leaves it to them.
     */
    track: text("track"),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("iris_participants_track_check", sql`${t.track} is null or ${t.track} in ('AE', 'SE', 'SDR')`)],
);

/** Diagnostic-wide settings, one row per key; a key with no row reads as its default. */
export const irisSettings = pgTable("iris_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const IRIS_SETTINGS_KEYS = {
  /** "true" while bootcamp attendees who have RSVP'd and are on a track are Participants. */
  bootcampAutoEnroll: "bootcamp_auto_enroll",
  /** "true" while the daily reminders are sent in Slack; otherwise each run is a dry run. */
  remindersLive: "reminders_live",
  /** The America/New_York day the schedule last sent reminders, so it sends once a day. */
  remindersSentOn: "reminders_sent_on",
  /** "true" while anyone who graduated Intermediate and sat the Diagnostic before the Bootcamp is a Participant for Form C, the retake. */
  postIntermediateAutoEnroll: "post_intermediate_auto_enroll",
  /** Followed by a subject: "true" while finishing that subject's test assigns Mindtickle modules (Diagnostic Settings → Automation). */
  automationEnabledPrefix: "automation_enabled_",
} as const;

/**
 * The Mindtickle modules a Diagnostic placement assigns, set on Diagnostic
 * Settings → Automation: one row per (subject, track, level, module). A module
 * is named by its series too, since Mindtickle assigns a module within one.
 * The names are kept as they were when chosen, so the page reads without
 * calling Mindtickle.
 */
export const irisAutomationModules = pgTable(
  "iris_automation_modules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subject: text("subject").notNull(),
    track: text("track").notNull(),
    level: integer("level").notNull(),
    seriesId: text("series_id").notNull(),
    moduleId: text("module_id").notNull(),
    seriesName: text("series_name").notNull(),
    moduleName: text("module_name").notNull(),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("iris_automation_modules_cell_module_idx").on(t.subject, t.track, t.level, t.seriesId, t.moduleId),
    check("iris_automation_modules_track_check", sql`${t.track} in ('AE', 'SE', 'SDR')`),
    check("iris_automation_modules_level_check", sql`${t.level} between 1 and 3`),
  ],
);

export type IrisAutomationModule = typeof irisAutomationModules.$inferSelect;

export const IRIS_REMINDER_TRIGGERS = ["schedule", "manual"] as const;
export type IrisReminderTrigger = (typeof IRIS_REMINDER_TRIGGERS)[number];
export const IRIS_REMINDER_STATUSES = ["running", "succeeded", "skipped", "failed"] as const;
export type IrisReminderStatus = (typeof IRIS_REMINDER_STATUSES)[number];
export const IRIS_REMINDER_OUTCOMES = ["messaged", "not_in_slack", "failed"] as const;
export type IrisReminderOutcome = (typeof IRIS_REMINDER_OUTCOMES)[number];

/**
 * One run of the Diagnostic's Slack reminders: the daily schedule's, or
 * Remind Now's on Diagnostic Settings → Slack. A dry run logs whom it would
 * message, and what, without sending anything. See `lib/iris/reminders.ts`.
 */
export const irisReminderRuns = pgTable(
  "iris_reminder_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger").$type<IrisReminderTrigger>().notNull(),
    triggeredBy: text("triggered_by").references(() => users.id, { onDelete: "set null" }),
    dryRun: boolean("dry_run").notNull(),
    status: text("status").$type<IrisReminderStatus>().notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Participants with tests left when it ran. */
    due: integer("due").notNull().default(0),
    messaged: integer("messaged").notNull().default(0),
    notInSlack: integer("not_in_slack").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    /** Why it did less than it set out to: skipped, cut short, or Slack not connected for a dry run. */
    note: text("note"),
    error: text("error"),
  },
  (t) => [
    index("iris_reminder_runs_started_at_idx").on(t.startedAt),
    uniqueIndex("iris_reminder_runs_one_running_idx")
      .on(t.status)
      .where(sql`${t.status} = 'running'`),
    check("iris_reminder_runs_trigger_check", sql`${t.trigger} in ('schedule', 'manual')`),
    check("iris_reminder_runs_status_check", sql`${t.status} in ('running', 'succeeded', 'skipped', 'failed')`),
  ],
);

/** Each Participant one reminder run messaged, or would have, or could not: with the text, or why not. */
export const irisReminderMessages = pgTable(
  "iris_reminder_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => irisReminderRuns.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    fullName: text("full_name").notNull().default(""),
    outcome: text("outcome").$type<IrisReminderOutcome>().notNull(),
    /** The message sent, or that a dry run would send; or Slack's error. */
    detail: text("detail").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("iris_reminder_messages_run_idx").on(t.runId, t.at),
    check("iris_reminder_messages_outcome_check", sql`${t.outcome} in ('messaged', 'not_in_slack', 'failed')`),
  ],
);

export type IrisReminderRun = typeof irisReminderRuns.$inferSelect;

/**
 * A smiley or confused rating given during a sitting, with a comment if one
 * was written, from the faces above the question. It keeps the question that
 * was on screen, its version and its wording then, so a later rewording does
 * not change what it was about.
 */
export const irisFeedback = pgTable(
  "iris_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    attemptId: uuid("attempt_id").references(() => irisAttempts.id, { onDelete: "set null" }),
    subject: text("subject").notNull(),
    mode: text("mode").notNull(),
    /** The sitting's 1-based number for the question on screen. */
    number: integer("number").notNull(),
    itemId: text("item_id").notNull(),
    itemVersion: text("item_version").notNull(),
    stem: text("stem").notNull(),
    rating: text("rating").$type<VideoFeedbackRating>().notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set when an Assessments Administrator closes it; Feedback hides closed ones unless asked. */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: text("closed_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    index("iris_feedback_created_at_idx").on(t.createdAt),
    index("iris_feedback_item_idx").on(t.itemId),
    check("iris_feedback_rating_check", sql`${t.rating} in ('up', 'down')`),
    check("iris_feedback_mode_check", sql`${t.mode} in ('live', 'preview')`),
  ],
);

export type IrisFeedback = typeof irisFeedback.$inferSelect;

/* ------------------------------------------------------------------ */
/* Mimir                                                               */
/* ------------------------------------------------------------------ */

/** Who said a turn in a coach conversation. */
export const MIMIR_MESSAGE_ROLES = ["user", "assistant"] as const;
export type MimirMessageRole = (typeof MIMIR_MESSAGE_ROLES)[number];

export const MIMIR_MESSAGE_MAX = 4000;

export const MIMIR_REP_ROLES = ["SDR", "AE", "SE"] as const;
export type MimirRepRole = (typeof MIMIR_REP_ROLES)[number];

export const MIMIR_COACH_STYLES = ["socratic", "direct"] as const;
export type MimirCoachStyle = (typeof MIMIR_COACH_STYLES)[number];

/** Whose voice the coach speaks in. Only the voice: what it teaches and how it marks are the same for each. */
export const MIMIR_COACH_PERSONALITIES = ["canary", "lasso", "taylor"] as const;
export type MimirCoachPersonality = (typeof MIMIR_COACH_PERSONALITIES)[number];
export const MIMIR_COACH_NAMES: Record<MimirCoachPersonality, string> = {
  canary: "Coach Canary",
  lasso: "Coach Lasso",
  taylor: "Coach Taylor",
};

/** What one person has told Mimir about themselves, for the coach. Kept apart from the Diagnostic track. */
export const mimirProfiles = pgTable(
  "mimir_profiles",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<MimirRepRole>(),
    coachStyle: text("coach_style").$type<MimirCoachStyle>().notNull().default("socratic"),
    coachPersonality: text("coach_personality").$type<MimirCoachPersonality>().notNull().default("canary"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("mimir_profiles_role_check", sql`${t.role} is null or ${t.role} in ('SDR', 'AE', 'SE')`),
    check("mimir_profiles_coach_style_check", sql`${t.coachStyle} in ('socratic', 'direct')`),
    check("mimir_profiles_coach_personality_check", sql`${t.coachPersonality} in ('canary', 'lasso', 'taylor')`),
  ],
);

/**
 * Training → Games: each game's setup, one row per game (`guess_who`), saved
 * from Games settings. A game with no row plays its defaults. The shape of
 * `config` is the game's own, validated by its schema in `lib/games/`.
 */
export const trainingGames = pgTable("training_games", {
  key: text("key").primaryKey(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Training → Games → Guess Who, shared with the room: the game a facilitator
 * opened to reps, who flip their team's cards from their own laptops at the
 * fixed link `/guess-who`. Sharing a game ends any other, so there is at most
 * one row; `code` names it for the facilitator's screen and the API. `config`
 * is the setup the game started with, so a later change in settings doesn't
 * move a game under way; `state` is the play
 * (`src/lib/games/guess-who-play.ts`), and `rev` counts its changes so every
 * screen can tell when it is behind. It lasts until the facilitator ends it.
 */
export const guessWhoSessions = pgTable("guess_who_sessions", {
  code: text("code").primaryKey(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull(),
  state: jsonb("state").$type<Record<string, unknown>>().notNull(),
  rev: integer("rev").notNull().default(0),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Training → Presentations: a Google Slides deck, by its Drive file, to present
 * full screen and read speaker notes from. The deck itself stays in Google;
 * `syncedAt` is when its slides were last read from there.
 */
export const presentations = pgTable(
  "presentations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    googleFileId: text("google_file_id").notNull(),
    /** The deck's own title in Google when it was last read. */
    googleTitle: text("google_title").notNull().default(""),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("presentations_name_idx").on(t.name)],
);

/**
 * One slide of a presentation's Google deck, in deck order. `fingerprint` is
 * a hash of everything that draws the slide (its elements, layout and master),
 * so a sync knows which slides changed. `image` is a cache of Google's picture
 * of the slide, fetched the first time it is asked for: it is current while
 * `imageFingerprint` matches `fingerprint`.
 */
export const presentationSlides = pgTable(
  "presentation_slides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    presentationId: uuid("presentation_id")
      .notNull()
      .references(() => presentations.id, { onDelete: "cascade" }),
    googlePageId: text("google_page_id").notNull(),
    position: integer("position").notNull(),
    /** Skipped in Google: kept so a deck's numbering matches, never presented. */
    skipped: boolean("skipped").notNull().default(false),
    notes: text("notes").notNull().default(""),
    fingerprint: text("fingerprint").notNull(),
    image: bytea("image"),
    imageFingerprint: text("image_fingerprint"),
  },
  (t) => [
    uniqueIndex("presentation_slides_page_idx").on(t.presentationId, t.googlePageId),
    index("presentation_slides_order_idx").on(t.presentationId, t.position),
  ],
);

/**
 * A presentation's own page, shown among its deck's slides but not part of the
 * deck: `before` is the Google page id of the slide it comes just before, so
 * it follows that slide wherever the deck moves it; null, or a slide since
 * removed, puts it last. Pages before the same slide go in `position` order.
 * `document` is a `PageDocument` (`lib/presentations/page.ts`).
 *
 * A page made by converting a slide `replaces` it: the slide is not shown, and
 * the page stands in its place. `sourceFingerprint` is the slide's fingerprint
 * when it was converted, so a page whose slide has changed since says so.
 */
export const presentationPages = pgTable(
  "presentation_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    presentationId: uuid("presentation_id")
      .notNull()
      .references(() => presentations.id, { onDelete: "cascade" }),
    before: text("before_page_id"),
    position: integer("position").notNull(),
    document: jsonb("document").$type<Record<string, unknown>>().notNull(),
    notes: text("notes").notNull().default(""),
    replaces: text("replaces_page_id"),
    sourceFingerprint: text("source_fingerprint"),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("presentation_pages_order_idx").on(t.presentationId, t.position)],
);

/**
 * A picture a presentation's pages draw: a converted slide's background, or
 * one element cut from Google's drawing of it. WebP; never changed once made.
 */
export const presentationAssets = pgTable(
  "presentation_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    presentationId: uuid("presentation_id")
      .notNull()
      .references(() => presentations.id, { onDelete: "cascade" }),
    image: bytea("image").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("presentation_assets_presentation_idx").on(t.presentationId)],
);

export const PRESENTATION_LIMITS = {
  name: 200,
  /** A deck larger than this is refused rather than read; Bootcamp's master deck has about 330. */
  slides: 600,
  /** The presentation's own pages, beside its deck's slides. */
  pages: 200,
  /** The elements a slide's conversion makes live, topmost first; the rest stay in its background. */
  convertedElements: 40,
} as const;

/** Mimir-wide settings, one row per key; a key with no row reads as its default. */
export const mimirSettings = pgTable("mimir_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const MIMIR_SETTINGS_KEYS = {
  /** Facts about the platform every sales-facing coaching prompt carries. */
  platformContext: "platform_context",
  /** Canonical names the coach must use, appended to every prompt. */
  namingGuard: "naming_guard",
} as const;

export const MIMIR_SETTING_MAX = 8000;

/**
 * Superseded by `mimir_map_versions` and `mimir_concept_videos`, which
 * `20261102140335_mimir_map_versions.sql` filled from it. Nothing reads or
 * writes it now; it is kept only so a revision still serving during that
 * deploy finds what it expects, and can be dropped by a later migration.
 */
export const mimirMap = pgTable("mimir_map", {
  id: text("id").primaryKey(),
  content: jsonb("content").$type<Record<string, unknown>>().notNull(),
  importedBy: text("imported_by").references(() => users.id, { onDelete: "set null" }),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
});

export const MIMIR_MAP_SOURCES = ["import", "deck", "edit", "restore", "migration"] as const;
export type MimirMapSource = (typeof MIMIR_MAP_SOURCES)[number];

/**
 * The concept map, every version of it: the slides, the concepts they rely on
 * and the course order, without the videos (`mimir_concept_videos`). The
 * highest version is the live map. Each import, published deck and edit adds
 * one, as the next number after the one it was made from, so the primary key
 * refuses a second change made from the same version. The repository is
 * public and this content is not, so it is imported in Mimir Settings → Map
 * rather than seeded. Validated by `lib/mimir/map/content.ts` on the way in
 * and on the way out.
 */
export const mimirMapVersions = pgTable(
  "mimir_map_versions",
  {
    version: integer("version").primaryKey(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    source: text("source").$type<MimirMapSource>().notNull(),
    /** What changed, in a line, for the history. */
    summary: text("summary").notNull().default(""),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("mimir_map_versions_source_check", sql`${t.source} in ('import', 'deck', 'edit', 'restore', 'migration')`),
    check("mimir_map_versions_version_check", sql`${t.version} > 0`),
  ],
);

/**
 * A concept's video in one language, by the concept's id: English is the
 * video itself, any other a translation of it, rendered on its own. Mimir
 * Studio writes these and nothing else, so it never races an edit to the map.
 * A translation is kept only while it matches the English: replacing the
 * English deletes the others in the same transaction. A concept taken off the
 * map keeps its rows, and has its video again if it comes back.
 */
export const mimirConceptVideos = pgTable(
  "mimir_concept_videos",
  {
    conceptId: text("concept_id").notNull(),
    language: text("language").$type<VideoLanguage>().notNull(),
    /** Where the file is in the recordings bucket. */
    object: text("object").notNull(),
    seconds: doublePrecision("seconds").notNull(),
    /** What the narrator says: the coach reads it to know the video. */
    transcript: text("transcript").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.conceptId, t.language] }),
    check("mimir_concept_videos_language_check", sql`${t.language} in ('en', 'es')`),
  ],
);

/** One main point of a concept, and whether this person has put it in their own words. */
export type MimirConceptPoint = { text: string; covered: boolean };

/**
 * One person's standing on one concept of the map: how far through its video
 * they are and where to resume, whether the coach has marked them as
 * knowing it, whether the coach has recommended they watch the video, and
 * which of its main points they have covered. The concept id is a key into the imported map, not a foreign key.
 */
export const mimirConceptProgress = pgTable(
  "mimir_concept_progress",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conceptId: text("concept_id").notNull(),
    /** Where they left off, in seconds. */
    videoSeconds: doublePrecision("video_seconds").notNull().default(0),
    /** The furthest point they have reached, in seconds: the ring on the map. */
    videoFurthest: doublePrecision("video_furthest").notNull().default(0),
    /** The video's length as the player last reported it. */
    videoDuration: doublePrecision("video_duration").notNull().default(0),
    /** Set once they have watched to the end, and kept if they watch again. */
    videoCompletedAt: timestamp("video_completed_at", { withTimezone: true }),
    videoUpdatedAt: timestamp("video_updated_at", { withTimezone: true }),
    /** The coach is satisfied they know the main points. */
    masteredAt: timestamp("mastered_at", { withTimezone: true }),
    /** The coach asked them to watch the video; cleared once mastered. */
    recommendedAt: timestamp("recommended_at", { withTimezone: true }),
    /** The main points they are checked on, each ticked once they have said it; null until there is a checklist. */
    points: jsonb("points").$type<MimirConceptPoint[]>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.conceptId] })],
);

/**
 * One person's runs of a hands-on experience kept whole: each finished run adds
 * an attempt and keeps the best score. The Developer experience has no score,
 * only whether it was finished. The experiences run in the browser, so a
 * score is what the person's browser reported. The slide review, which never
 * ends, keeps a row per slide instead, in `mimir_slide_review_runs`.
 */
export const mimirExperienceProgress = pgTable(
  "mimir_experience_progress",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    experience: text("experience").$type<Exclude<ExperienceId, "slide-review">>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    /** The highest score of any attempt; null for an experience without a score. */
    bestScore: integer("best_score"),
    firstCompletedAt: timestamp("first_completed_at", { withTimezone: true }).notNull().defaultNow(),
    lastCompletedAt: timestamp("last_completed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.experience] }),
    check("mimir_experience_progress_experience_check", sql`${t.experience} in ('developer', 'enterprise-developer', 'security')`),
  ],
);

export type MimirExperienceProgress = typeof mimirExperienceProgress.$inferSelect;

/**
 * Each slide of the slide review someone finished: the seed it was made from,
 * which rebuilds it exactly, and how they did. The score is worked out on the
 * server from the seed and what they found, so only `found` and
 * `wrong_clicks` come from the browser.
 */
export const mimirSlideReviewRuns = pgTable(
  "mimir_slide_review_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    seed: integer("seed").notNull(),
    /** The theme the seed made, by its id in the slide review's bank. */
    theme: text("theme").notNull(),
    found: integer("found").notNull(),
    /** How many mistakes the slide had. */
    total: integer("total").notNull(),
    wrongClicks: integer("wrong_clicks").notNull(),
    score: integer("score").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mimir_slide_review_runs_user_idx").on(t.userId, t.createdAt)],
);

export type MimirSlideReviewRun = typeof mimirSlideReviewRuns.$inferSelect;

/**
 * A smiley or confused rating on a slide review slide, with a comment if one
 * was written, from the faces above the slide. The seed rebuilds the slide it
 * was about.
 */
export const mimirSlideFeedback = pgTable(
  "mimir_slide_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    seed: integer("seed").notNull(),
    theme: text("theme").notNull(),
    rating: text("rating").$type<VideoFeedbackRating>().notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("mimir_slide_feedback_created_at_idx").on(t.createdAt),
    check("mimir_slide_feedback_rating_check", sql`${t.rating} in ('up', 'down')`),
  ],
);

export type MimirSlideFeedback = typeof mimirSlideFeedback.$inferSelect;

/**
 * One person's conversation with the map coach, the whole of it. The system
 * prompt (the course) is fixed when it starts: the coach's earlier turns are
 * only valid against the prompt they were written under. Its rep-context slot
 * is filled afresh on every turn. `stateHash` is the progress snapshot the
 * coach was last given, so it is sent again only when it changes.
 */
export const mimirCoachConversations = pgTable("mimir_coach_conversations", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  model: text("model").notNull(),
  systemPrompt: text("system_prompt").notNull(),
  stateHash: text("state_hash").notNull().default(""),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One turn of the map coach, in order. `content` is exactly what the Claude
 * API was sent or returned, kept so the conversation replays unchanged;
 * `text` is what the page shows. A greeting's hidden request is not shown.
 */
export const mimirCoachMessages = pgTable(
  "mimir_coach_messages",
  {
    userId: text("user_id").notNull(),
    seq: integer("seq").notNull(),
    role: text("role").$type<MimirMessageRole>().notNull(),
    shown: boolean("shown").notNull().default(true),
    content: jsonb("content").$type<unknown>().notNull(),
    text: text("text").notNull(),
    usage: jsonb("usage").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.seq] }),
    // Named by hand: the name Drizzle would make is past Postgres's 63 characters.
    foreignKey({ columns: [t.userId], foreignColumns: [mimirCoachConversations.userId], name: "mimir_coach_messages_user_fk" }).onDelete(
      "cascade",
    ),
    check("mimir_coach_messages_role_check", sql`${t.role} in ('user', 'assistant')`),
  ],
);

/**
 * How one person uses the map coach, for the people who run Mimir to read in
 * the database. Never shown to the person it describes. `peakMastered` is the
 * most concepts they have ever stood mastered on at once, so it outlives a
 * new conversation and a re-imported map.
 */
export const mimirCoachStats = pgTable("mimir_coach_stats", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Messages they typed to the coach; the coach's greetings are not counted. */
  messagesSent: integer("messages_sent").notNull().default(0),
  peakMastered: integer("peak_mastered").notNull().default(0),
  /** Times they pressed "Reset chat memory" (once "New conversation"). */
  newConversations: integer("new_conversations").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const INTAKE_QUESTION_KINDS = ["short", "paragraph", "choice", "checkboxes", "dropdown"] as const;
export type IntakeQuestionKind = (typeof INTAKE_QUESTION_KINDS)[number];

/**
 * One question on the logistics intake form. `options` is used by choice,
 * checkboxes and dropdown only; `other` adds a free-text "Other" to choice
 * and checkboxes.
 */
export type IntakeQuestion = {
  id: string;
  kind: IntakeQuestionKind;
  title: string;
  description: string;
  required: boolean;
  options: string[];
  other: boolean;
};

export const INTAKE_LIMITS = {
  title: 2000,
  description: 10000,
  /** The text above a form's first question. */
  introduction: 10000,
  questions: 50,
  options: 30,
  option: 500,
  answer: 5000,
} as const;

/**
 * The intake forms, one for each stage of the current cohort: `bootcamp` is
 * Pre-Bootcamp and `intermediate` Pre-Intermediate.
 */
export const INTAKE_FORM_IDS = ["bootcamp", "intermediate"] as const;
export type IntakeFormId = (typeof INTAKE_FORM_IDS)[number];

/**
 * The intake form someone in the current cohort fills in at /intake, one row
 * per stage, as Logistics settings edits it: an introduction above its
 * questions, and the questions; its heading is fixed by the stage
 * (`INTAKE_FORM_HEADINGS`). Until a form is first saved it is the default in
 * `src/lib/logistics/intake-values.ts`.
 */
export const intakeForms = pgTable(
  "intake_forms",
  {
    id: text("id").$type<IntakeFormId>().primaryKey(),
    /** Shown above the first question, its line breaks kept; empty for none. */
    introduction: text("introduction").notNull().default(""),
    questions: jsonb("questions").$type<IntakeQuestion[]>().notNull().default([]),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("intake_forms_id_check", sql`${t.id} in ('bootcamp', 'intermediate')`)],
);

/**
 * One person's answers to one form, keyed by question id, as the form stood
 * when they saved them, under the email they were signed in with. Changing
 * their answers adds a row rather than replacing the last: their latest row
 * is their answers, and the ones before it are kept.
 */
export const intakeResponses = pgTable(
  "intake_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    form: text("form").$type<IntakeFormId>().notNull().default("bootcamp"),
    email: text("email").notNull(),
    answers: jsonb("answers").$type<Record<string, string | string[]>>().notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    /** Saved by a member of the cohort test group; deleted when the group is turned off. */
    test: boolean("test").notNull().default(false),
  },
  (t) => [
    index("intake_responses_form_email_idx").on(t.form, t.email, t.submittedAt),
    check("intake_responses_form_check", sql`${t.form} in ('bootcamp', 'intermediate')`),
  ],
);

/** The people a daily survey is for: one survey per stage, day and `employees.track`. */
export const SURVEY_AUDIENCES = ["sales", "engineer"] as const;
export type SurveyAudience = (typeof SURVEY_AUDIENCES)[number];

export const SURVEY_LIMITS = {
  /** One free-text answer. */
  answer: 5000,
  /** The people one survey can be assigned to. */
  people: 500,
} as const;

/** A session as a daily survey asks about it, copied from the schedule when the survey was assigned. */
export type SurveySession = {
  id: string;
  track: ScheduleTrack;
  name: string;
  emoji: string;
  start: number;
  minutes: number;
  /** Its leader's name when the survey was assigned; absent when it had none. */
  leader?: string;
};

/** Claude's summary of one session's ratings and feedback, keyed by session id. */
export type SurveySessionSummaries = Record<string, string>;

/** One person's answers to one daily survey: a rating and optional feedback for each session. */
export type SurveySessionAnswers = Record<string, { rating: number; feedback: string }>;

/**
 * The survey one stage's attendees on one employee track fill in about one
 * day of a bootcamp: the class and its SE track together, since they are the
 * same people. Its sessions are the day's as they stood when it was assigned.
 *
 * Or an event's: the survey the roster on one of its tracks fills in about one
 * day of that track, with no stage or audience. Exactly one of `bootcampId`
 * and `eventId` is set.
 */
export const dailySurveys = pgTable(
  "daily_surveys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").references((): AnyPgColumn => events.id, { onDelete: "cascade" }),
    eventTrackId: uuid("event_track_id").references((): AnyPgColumn => eventTracks.id, { onDelete: "cascade" }),
    /** A bootcamp's; null on an event's. */
    stage: text("stage").$type<IntakeFormId>(),
    /** 1-based, as on the schedule: of the bootcamp, or of the event's track. */
    day: integer("day").notNull(),
    /** A bootcamp's; null on an event's. */
    audience: text("audience").$type<SurveyAudience>(),
    sessions: jsonb("sessions").$type<SurveySession[]>().notNull().default([]),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set while the survey is unassigned: hidden from attendees, its answers kept for Survey Results. */
    unassignedAt: timestamp("unassigned_at", { withTimezone: true }),
    /** Claude's summary of each session, from Survey Results' Generate AI Summary; empty until then. */
    summaries: jsonb("summaries").$type<SurveySessionSummaries>().notNull().default({}),
    summarizedAt: timestamp("summarized_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("daily_surveys_day_idx").on(t.bootcampId, t.stage, t.day, t.audience),
    uniqueIndex("daily_surveys_event_day_idx").on(t.eventTrackId, t.day),
    index("daily_surveys_event_idx").on(t.eventId),
    check(
      "daily_surveys_owner_check",
      sql`(${t.bootcampId} is not null and ${t.eventId} is null and ${t.eventTrackId} is null and ${t.stage} is not null and ${t.audience} is not null)
        or (${t.bootcampId} is null and ${t.eventId} is not null and ${t.eventTrackId} is not null and ${t.stage} is null and ${t.audience} is null)`,
    ),
    check("daily_surveys_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
    check("daily_surveys_audience_check", sql`${t.audience} in ('sales', 'engineer')`),
    check("daily_surveys_day_check", sql`${t.day} between 1 and 30`),
  ],
);

export type DailySurvey = typeof dailySurveys.$inferSelect;

/**
 * One person's copy of a daily survey, under their lowercased email, and
 * their answers once they have given them. They can change their answers;
 * the row keeps the latest.
 */
export const dailySurveyAssignments = pgTable(
  "daily_survey_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => dailySurveys.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    fullName: text("full_name").notNull().default(""),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    sessionAnswers: jsonb("session_answers").$type<SurveySessionAnswers>(),
    /** 1 to 5; null until they answer. */
    dayRating: integer("day_rating"),
    dayChange: text("day_change").notNull().default(""),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("daily_survey_assignments_person_idx").on(t.surveyId, t.email),
    index("daily_survey_assignments_email_idx").on(t.email, t.assignedAt),
    check("daily_survey_assignments_day_rating_check", sql`${t.dayRating} between 1 and 5`),
  ],
);

export type DailySurveyAssignment = typeof dailySurveyAssignments.$inferSelect;

export const SUPERLATIVE_LIMITS = {
  /** One superlative's wording, "Most likely to close a deal on the first call". */
  title: 200,
  /** The superlatives on the standing list, so on one survey. */
  superlatives: 30,
} as const;

/** One superlative: what the class votes for a classmate on. */
export type Superlative = { id: string; title: string };

/** Someone a superlatives survey can be voted for, copied from the class when it was sent. */
export type SuperlativeNominee = { email: string; fullName: string };

/** One person's votes: the lowercased email of the classmate they chose, keyed by superlative id. */
export type SuperlativeVotes = Record<string, string>;

/**
 * The standing list of superlatives every Bootcamp's survey asks, edited on
 * Logistics settings. One row; a survey copies the list when it is sent, so
 * editing it never changes a survey already out.
 */
export const superlativeLists = pgTable(
  "superlative_lists",
  {
    id: text("id").$type<"bootcamp">().primaryKey(),
    superlatives: jsonb("superlatives").$type<Superlative[]>().notNull().default([]),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("superlative_lists_id_check", sql`${t.id} = 'bootcamp'`)],
);

/**
 * A Bootcamp's superlatives survey, sent from its schedule: the whole class,
 * Sales and Engineers together, votes a classmate for each superlative. The
 * superlatives and the class are copied in when it is sent. Or an event's,
 * which its roster votes on among themselves. Exactly one of `bootcampId` and
 * `eventId` is set.
 */
export const superlativeSurveys = pgTable(
  "superlative_surveys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").references((): AnyPgColumn => events.id, { onDelete: "cascade" }),
    superlatives: jsonb("superlatives").$type<Superlative[]>().notNull().default([]),
    nominees: jsonb("nominees").$type<SuperlativeNominee[]>().notNull().default([]),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set while it is unassigned: hidden from the class, its votes kept for Survey Results. */
    unassignedAt: timestamp("unassigned_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("superlative_surveys_bootcamp_idx").on(t.bootcampId),
    uniqueIndex("superlative_surveys_event_idx").on(t.eventId),
    check("superlative_surveys_owner_check", sql`(${t.bootcampId} is null) <> (${t.eventId} is null)`),
  ],
);

/** One person's copy of a superlatives survey, under their lowercased email, and their votes once given. */
export const superlativeAssignments = pgTable(
  "superlative_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => superlativeSurveys.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    fullName: text("full_name").notNull().default(""),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    votes: jsonb("votes").$type<SuperlativeVotes>(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("superlative_assignments_person_idx").on(t.surveyId, t.email),
    index("superlative_assignments_email_idx").on(t.email, t.assignedAt),
  ],
);

export const FOOD_ORDER_LIMITS = {
  vendor: 200,
  needs: 5000,
  fileName: 200,
  /** Under the 10 MB a request body may be. */
  bytes: 8 * 1024 * 1024,
} as const;

/**
 * Food ordered for a bootcamp, from ezCater or anywhere else: who it is from,
 * when it arrives, and what the training team needs from it, with the
 * vendor's PDF if one was uploaded. Lists select every column but
 * `fileData`, which only the PDF route reads.
 */
export const foodOrders = pgTable(
  "food_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vendor: text("vendor").notNull(),
    arrivesAt: timestamp("arrives_at", { withTimezone: true }).notNull(),
    needs: text("needs").notNull().default(""),
    fileName: text("file_name"),
    fileBytes: integer("file_bytes"),
    fileData: bytea("file_data"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("food_orders_arrives_at_idx").on(t.arrivesAt)],
);

export const GUEST_SPEAKER_PROGRAMS = ["bootcamp", "intermediate"] as const;
export type GuestSpeakerProgram = (typeof GUEST_SPEAKER_PROGRAMS)[number];

export const GUEST_SPEAKER_ROLES = ["teach", "commentator", "judge", "speaker"] as const;
export type GuestSpeakerRole = (typeof GUEST_SPEAKER_ROLES)[number];

/**
 * Who taught, commentated or judged which session at a cohort kept outside
 * the Scheduler, such as those before it, entered by a Training
 * administrator on the Guest judges tab. A cohort run in the Scheduler keeps
 * its Additional Staff in `additional_staff` instead.
 */
export const guestSpeakerHistory = pgTable(
  "guest_speaker_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The first of the cohort's month. */
    cohort: date("cohort", { mode: "string" }).notNull(),
    program: text("program").$type<GuestSpeakerProgram>().notNull(),
    /** Empty for someone the sheet names on no session. */
    session: text("session").notNull().default(""),
    role: text("role").$type<GuestSpeakerRole>().notNull(),
    fullName: text("full_name").notNull(),
    /** Lowercased, from HiBob; null for someone no longer in it. */
    email: text("email"),
  },
  (t) => [
    uniqueIndex("guest_speaker_history_entry_idx").on(t.cohort, t.program, t.session, t.role, t.fullName),
    index("guest_speaker_history_email_idx").on(t.email),
    check("guest_speaker_history_program_check", sql`${t.program} in ('bootcamp', 'intermediate')`),
    check("guest_speaker_history_role_check", sql`${t.role} in ('teach', 'commentator', 'judge', 'speaker')`),
  ],
);

/**
 * Cohorts the guest speaker history lists before anyone is down for them, so
 * an upcoming one shows as a space to fill in. A month with history entries
 * or a Scheduler bootcamp shows whether or not it has a row here.
 */
export const guestSpeakerCohorts = pgTable("guest_speaker_cohorts", {
  /** The first of the cohort's month. */
  cohort: date("cohort", { mode: "string" }).primaryKey(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const RECORDING_TRACK_KINDS = ["camera", "screen"] as const;
export type RecordingTrackKind = (typeof RECORDING_TRACK_KINDS)[number];

export const RECORDING_TRACK_STATUSES = ["uploading", "assembling", "ready", "failed"] as const;
export type RecordingTrackStatus = (typeof RECORDING_TRACK_STATUSES)[number];

export const RECORDING_LIMITS = {
  /** The name the person recording gives on the page. */
  contributor: 200,
  mimeType: 100,
  /**
   * One chunk's body. The browser sends at most 4 MB (`VIDEO_PIECE_BYTES`);
   * this stays under the 10 MB of a request body Next.js reads, past which it
   * keeps the first 10 MB and drops the rest without an error.
   */
  chunkBytes: 8 * 1024 * 1024,
  /** Sequence numbers run from 0; a day of 2-second chunks is 43,200. */
  chunks: 100_000,
} as const;

/**
 * One stream of one take: the camera with the microphone, or the shared
 * screen. A take is the streams sharing a `takeId`, recorded together by the
 * signed-in account in `recordedBy`, under the name they typed. The browser records each locally and uploads it
 * a chunk at a time; the chunks are kept by `lib/recording/storage.ts`, not
 * here. `offsetMs` is when this stream started after the take's first one, to
 * line the files up in an editor.
 */
export const recordingTracks = pgTable(
  "recording_tracks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Who recorded it: anyone in the org can, signed in, without a role. Only they may add to it. */
    recordedBy: text("recorded_by").references(() => users.id, { onDelete: "set null" }),
    takeId: uuid("take_id").notNull(),
    kind: text("kind").$type<RecordingTrackKind>().notNull(),
    mimeType: text("mime_type").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    offsetMs: integer("offset_ms").notNull().default(0),
    /** Who recorded it, as they typed their name on the page; the same on every stream of a take. */
    contributor: text("contributor").notNull().default(""),
    status: text("status").$type<RecordingTrackStatus>().notNull().default("uploading"),
    /** Known once the browser says the stream ended. */
    chunks: integer("chunks"),
    durationMs: integer("duration_ms"),
    fileBytes: bigint("file_bytes", { mode: "number" }),
    error: text("error"),
    lastChunkAt: timestamp("last_chunk_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("recording_tracks_take_kind_idx").on(t.takeId, t.kind),
    index("recording_tracks_started_at_idx").on(t.startedAt),
    check("recording_tracks_kind_check", sql`${t.kind} in ('camera', 'screen')`),
    check("recording_tracks_status_check", sql`${t.status} in ('uploading', 'assembling', 'ready', 'failed')`),
  ],
);

/** The videos a viewer can rate: a Mimir concept's video, or one stream of a recorded take. */
export const VIDEO_FEEDBACK_KINDS = ["mimir_concept", "recording"] as const;
export type VideoFeedbackKind = (typeof VIDEO_FEEDBACK_KINDS)[number];

export const VIDEO_FEEDBACK_RATINGS = ["up", "down"] as const;
export type VideoFeedbackRating = (typeof VIDEO_FEEDBACK_RATINGS)[number];

/**
 * What an administrator has decided about a comment: waiting, to act on, or to
 * set aside; `applied` once a regenerated video has taken it into account.
 */
export const VIDEO_FEEDBACK_STATUSES = ["pending", "accepted", "ignored", "applied"] as const;
export type VideoFeedbackStatus = (typeof VIDEO_FEEDBACK_STATUSES)[number];

export const VIDEO_FEEDBACK_LIMITS = {
  comment: 2000,
  /** The longest video anything here plays, in seconds: the same bound as a Mimir progress report. */
  position: 6 * 3600,
} as const;

/**
 * One smiley or confused rating on a video, from the buttons over the player:
 * who gave it, which video, where in it they were, and what they wrote if
 * they used the comment button beside the face. Every click is its own row.
 * A Mimir concept is a key into the imported map, not a foreign key; a
 * recording's stream is, so its feedback goes when the take is deleted.
 * `videoLabel` is the video's name when the feedback was given.
 */
export const videoFeedback = pgTable(
  "video_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    videoKind: text("video_kind").$type<VideoFeedbackKind>().notNull(),
    conceptId: text("concept_id"),
    recordingTrackId: uuid("recording_track_id").references(() => recordingTracks.id, { onDelete: "cascade" }),
    videoLabel: text("video_label").notNull().default(""),
    rating: text("rating").$type<VideoFeedbackRating>().notNull(),
    /** Where the video was, in seconds, when the face or comment button was pressed. */
    positionSeconds: doublePrecision("position_seconds").notNull(),
    /** Which version was playing, since the same moment falls at a different second in each: its language, and its file. */
    language: text("language").$type<VideoLanguage>().notNull().default("en"),
    /** Null for feedback older than this column, and for a recording, which has one version. */
    videoObject: text("video_object"),
    comment: text("comment"),
    /** Only a comment is accepted or ignored; a bare rating stays pending. */
    status: text("status").$type<VideoFeedbackStatus>().notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("video_feedback_created_at_idx").on(t.createdAt),
    index("video_feedback_concept_id_idx").on(t.conceptId),
    index("video_feedback_recording_track_id_idx").on(t.recordingTrackId),
    check("video_feedback_video_kind_check", sql`${t.videoKind} in ('mimir_concept', 'recording')`),
    check("video_feedback_rating_check", sql`${t.rating} in ('up', 'down')`),
    check("video_feedback_status_check", sql`${t.status} in ('pending', 'accepted', 'ignored', 'applied')`),
    check("video_feedback_language_check", sql`${t.language} in ('en', 'es')`),
    check(
      "video_feedback_video_check",
      sql`(${t.videoKind} = 'mimir_concept' and ${t.conceptId} is not null) or (${t.videoKind} = 'recording' and ${t.recordingTrackId} is not null)`,
    ),
  ],
);

/**
 * Mimir Studio's work: a new slide deck turned into a draft concept map
 * (`deck`), or one concept's video made again (`video`). Each runs as the
 * `mimir-studio` Cloud Run job (`scripts/explainer-video/studio/`), which
 * reports back by updating its row.
 *
 * A deck job is `uploading` until its file is in the bucket, then `queued`,
 * `running`, and `ready` with the draft in `result`; an administrator then
 * `published` or `discarded` it. A video job goes from `queued` to
 * `succeeded`. Either can end `failed`, with `error`.
 */
export const MIMIR_STUDIO_JOB_KINDS = ["deck", "video"] as const;
export type MimirStudioJobKind = (typeof MIMIR_STUDIO_JOB_KINDS)[number];

export const MIMIR_STUDIO_JOB_STATUSES = [
  "uploading",
  "queued",
  "running",
  "ready",
  "succeeded",
  "failed",
  "published",
  "discarded",
] as const;
export type MimirStudioJobStatus = (typeof MIMIR_STUDIO_JOB_STATUSES)[number];

/** The statuses of a job still under way: only one deck at a time, and one video per concept. */
export const MIMIR_STUDIO_ACTIVE: MimirStudioJobStatus[] = ["uploading", "queued", "running"];

export const mimirStudioJobs = pgTable(
  "mimir_studio_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<MimirStudioJobKind>().notNull(),
    status: text("status").$type<MimirStudioJobStatus>().notNull(),
    /** The concept a video job makes the video for; null for a deck. */
    conceptId: text("concept_id"),
    /** The concept's name when the job was asked for. */
    label: text("label").notNull().default(""),
    /** What the job was given: the deck's file name and size, or the notes a video is made with. */
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    /** What it made: the draft map, or the new video's object and length. */
    result: jsonb("result").$type<Record<string, unknown>>(),
    /** The step it is on, in a few words. */
    progress: text("progress"),
    error: text("error"),
    /** The Cloud Run execution it runs as, once started. */
    execution: text("execution"),
    requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("mimir_studio_jobs_created_at_idx").on(t.createdAt),
    index("mimir_studio_jobs_concept_id_idx").on(t.conceptId),
    uniqueIndex("mimir_studio_jobs_one_deck_idx")
      .on(t.kind)
      .where(sql`${t.kind} = 'deck' and ${t.status} in ('uploading', 'queued', 'running')`),
    uniqueIndex("mimir_studio_jobs_one_video_idx")
      .on(t.conceptId)
      .where(sql`${t.kind} = 'video' and ${t.status} in ('uploading', 'queued', 'running')`),
    check("mimir_studio_jobs_kind_check", sql`${t.kind} in ('deck', 'video')`),
    check(
      "mimir_studio_jobs_status_check",
      sql`${t.status} in ('uploading', 'queued', 'running', 'ready', 'succeeded', 'failed', 'published', 'discarded')`,
    ),
    check("mimir_studio_jobs_concept_check", sql`(${t.kind} = 'deck') = (${t.conceptId} is null)`),
  ],
);

export const TOUR_PLACEMENTS = ["auto", "top", "bottom", "left", "right"] as const;
export type TourPlacement = (typeof TOUR_PLACEMENTS)[number];

export const TOUR_LIMITS = { steps: 30, title: 120, body: 1000 } as const;

/**
 * A walk-through of one kind of page: highlight boxes shown in order, each
 * pointing at an element, played the first time someone opens the page and
 * whenever they press the header's question mark. `pathPattern` says which
 * pages (`/workshops/[id]`); `pathRegex` is made from it on save, so a page's
 * tour is found in one query. Saving replaces every step and adds one to
 * `version`, which plays the tour again for everyone who saw an earlier one.
 */
export const pageTours = pgTable(
  "page_tours",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pathPattern: text("path_pattern").notNull(),
    pathRegex: text("path_regex").notNull(),
    /** How many segments the pattern writes out; the most specific match wins. */
    specificity: integer("specificity").notNull(),
    version: integer("version").notNull().default(1),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("page_tours_path_pattern_idx").on(t.pathPattern)],
);

export type PageTour = typeof pageTours.$inferSelect;

export const pageTourSteps = pgTable(
  "page_tour_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tourId: uuid("tour_id")
      .notNull()
      .references(() => pageTours.id, { onDelete: "cascade" }),
    /** 0-based; the order the steps play in. */
    position: integer("position").notNull(),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    placement: text("placement").$type<TourPlacement>().notNull().default("auto"),
    target: jsonb("target").$type<TourTarget>().notNull(),
  },
  (t) => [
    uniqueIndex("page_tour_steps_position_idx").on(t.tourId, t.position),
    check("page_tour_steps_placement_check", sql`${t.placement} in ('auto', 'top', 'bottom', 'left', 'right')`),
  ],
);

export type PageTourStep = typeof pageTourSteps.$inferSelect;

/** The version of a tour someone last saw, finished or skipped; a newer one plays for them again. */
export const pageTourViews = pgTable(
  "page_tour_views",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tourId: uuid("tour_id")
      .notNull()
      .references(() => pageTours.id, { onDelete: "cascade" }),
    seenVersion: integer("seen_version").notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.tourId] }), index("page_tour_views_tour_id_idx").on(t.tourId)],
);

export const COHORT_ADDITION_TRACKS = ["sales", "engineer"] as const;
export type CohortAdditionTrack = (typeof COHORT_ADDITION_TRACKS)[number];

/**
 * People a Training administrator added to the current cohort by hand, for
 * the one-off attendee the cohort's rules leave out: someone outside the
 * org, past the start-date cutoffs, or on a track that skips them. Each is
 * added to one stage, and counts as a candidate while that is still the stage
 * their attendance puts them in (`isCandidate`): someone added to Bootcamp
 * carries on to Intermediate as anyone else does. They are pinned to the track
 * given here as if an administrator had set it, and can be set to another the
 * same way; with no pin, the HiBob sync and every retrack give them this one
 * (`trackFor`). Kept apart from `employees`, which the sync rewrites.
 */
export const cohortAdditions = pgTable(
  "cohort_additions",
  {
    /** Lowercased. */
    email: text("email").primaryKey(),
    stage: text("stage").$type<"bootcamp" | "intermediate">().notNull(),
    track: text("track").$type<CohortAdditionTrack>().notNull(),
    /** Left from the Other track, which is gone: always null now. */
    follows: text("follows").$type<"sales" | "engineer">(),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("cohort_additions_stage_check", sql`${t.stage} in ('bootcamp', 'intermediate')`),
    check("cohort_additions_track_check", sql`${t.track} in ('sales', 'engineer')`),
    check("cohort_additions_follows_check", sql`${t.follows} is null or ${t.follows} in ('sales', 'engineer')`),
  ],
);

/* ------------------------------------------------------------------ *
 * Events: an SKO, a QBR or any gathering at one place, with any number
 * of tracks, a roster drawn from HiBob by rules, and an RSVP form.
 * ------------------------------------------------------------------ */

/**
 * What someone named on one event's Additional Staff may do there: `view`
 * reads it, `edit` changes it, and `admin` also reads the answers to its
 * sensitive RSVP questions. Only an Events Administrator grants `admin`.
 */
export const EVENT_ACCESS_LEVELS = ["view", "edit", "admin"] as const;
/** Set by hand; any number of events may be active at once. The list leaves complete ones out unless asked. */
export const EVENT_STATUSES = ["active", "complete"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export type EventAccessLevel = (typeof EVENT_ACCESS_LEVELS)[number];

/** An RSVP question: an intake question that may be marked sensitive, which only event admins read the answers to. */
export type EventQuestion = IntakeQuestion & { sensitive: boolean };

export const EVENT_LIMITS = {
  name: 200,
  location: 300,
  /** Tracks on one event. */
  tracks: 20,
  /** The days a track runs. */
  trackDays: 30,
  /** How far from the event's start a track may begin, in days. */
  trackStart: 60,
  /** People named on one event's Additional Staff. */
  staff: 200,
  /** People on one event's roster. */
  roster: 10_000,
  /** Rule groups, RSVP templates. */
  ruleGroups: 200,
  /** Rule groups in one space (Required, Optional or Ignored) of one track. */
  spaceGroups: 20,
  /** People in one track's Leader Choice. */
  trackLeaders: 100,
  /** People in one track's Required Teams. */
  trackTeams: 100,
  /** Choices one leader saves at once. */
  leaderChoices: 2_000,
  /** "Everyone below someone" choices one leader saves at once. */
  belowChoices: 200,
  /** Why someone required cannot attend. */
  declineReason: 1000,
  templates: 200,
  rules: 30,
  /** Values one rule matches against. */
  values: 50,
  value: 300,
  personName: 100,
  role: 200,
  notes: 2000,
  presenter: 200,
} as const;

/** How a rule group combines its rules: everyone matching each of them, or anyone matching one. */
export const RULE_MATCHES = ["all", "any"] as const;
export type RuleMatch = (typeof RULE_MATCHES)[number];

/** One rule of a group; `field` and `operator` are from `lib/events/fields.ts`, which turns them into SQL. */
export type EventRule = { id: string; field: string; operator: string; values: string[] };

/**
 * Who should attend, as rules on the HiBob employee list, set up in Event
 * Settings → Rules. An event names one, and its roster is whoever matches.
 */
export const eventRuleGroups = pgTable(
  "event_rule_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    match: text("match").$type<RuleMatch>().notNull().default("all"),
    rules: jsonb("rules").$type<EventRule[]>().notNull().default([]),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("event_rule_groups_name_idx").on(sql`lower(${t.name})`),
    check("event_rule_groups_match_check", sql`${t.match} in ('all', 'any')`),
  ],
);

/** An RSVP form to start an event's from, set up in Event Settings → RSVP Templates. */
export const eventRsvpTemplates = pgTable(
  "event_rsvp_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    introduction: text("introduction").notNull().default(""),
    questions: jsonb("questions").$type<EventQuestion[]>().notNull().default([]),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("event_rsvp_templates_name_idx").on(sql`lower(${t.name})`)],
);

/**
 * One event at one place. Its days are its tracks' days, counted from
 * `startDate`, which is the first day of its earliest track: `events.ts` sets
 * it from the tracks' dates whenever they are saved. Its roster follows its tracks' rule groups after every HiBob
 * sync; its RSVP form is its own copy, however it was started. Harness books a hotel for everyone on it from
 * `hotelFrom` to `hotelTo`, or for nobody while both are null; each attendee picks their own nights within them on
 * the RSVP.
 */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** The time zone it is held in, an IANA name such as `America/Chicago`, or blank for none given. */
    location: text("location").notNull().default(""),
    /**
     * Whether someone living more than `earlyArrivalZones` time zones from `location` may check in two days
     * before their first track, not one (`lib/events/regions.ts`).
     */
    earlyArrival: boolean("early_arrival").notNull().default(false),
    /** How many time zones away that is: their offset from `location` must be more than this many hours. */
    earlyArrivalZones: integer("early_arrival_zones").notNull().default(3),
    /** The rooms its sessions pick from, if it is held at one of Scheduler settings' facilities. */
    facilityId: uuid("facility_id").references(() => facilities.id, { onDelete: "set null" }),
    /** Day 1 of the event: its earliest track's first day, never set on its own. */
    startDate: date("start_date", { mode: "string" }).notNull(),
    status: text("status").$type<EventStatus>().notNull().default("active"),
    /** No longer read or written. */
    rosterLocked: boolean("roster_locked").notNull().default(false),
    /** No longer read or written: a track says whether Harness books its hotel (`eventTracks.hotel`). */
    hotelFrom: date("hotel_from", { mode: "string" }),
    hotelTo: date("hotel_to", { mode: "string" }),
    rsvpOpen: boolean("rsvp_open").notNull().default(false),
    /** Its Slack tab's switch: Sync now does nothing while it is off. */
    slackEnabled: boolean("slack_enabled").notNull().default(false),
    /** Its Slack channel's name; blank for the one made from its own name (`eventChannelName`). */
    slackChannel: text("slack_channel").notNull().default(""),
    /** Whether its channel is made `public`, `private`, or not at all (`off`): Sync now makes none while `off`. */
    slackChannelMode: text("slack_channel_mode").$type<"public" | "private" | "off">().notNull().default("public"),
    /** Its daily RSVP reminders, direct messages to everyone on the roster who has not answered; only ever on while Slack is. */
    slackRsvpReminders: boolean("slack_rsvp_reminders").notNull().default(false),
    /** The America/New_York day its reminders last went out, so a retried tick does not message anyone twice. */
    slackRsvpRemindedOn: date("slack_rsvp_reminded_on", { mode: "string" }),
    /** Daily direct messages to each Leader Choice leader with anyone in their org still to decide; only ever on while Slack is. */
    slackLeaderReminders: boolean("slack_leader_reminders").notNull().default(false),
    /** The America/New_York day the leader reminders last went out. */
    slackLeaderRemindedOn: date("slack_leader_reminded_on", { mode: "string" }),
    /** The America/New_York day Val last told the administrators that every track has wrapped up while the event is still active. */
    slackWrapupRemindedOn: date("slack_wrapup_reminded_on", { mode: "string" }),
    /** Its Meetings tab's switch: the sync makes a Google meeting for each full day of each track while it is on. */
    meetingsEnabled: boolean("meetings_enabled").notNull().default(false),
    /** Whether Google emails guests about its meetings' invites and changes; off, silent, until turned on. */
    meetingsSendUpdates: boolean("meetings_send_updates").notNull().default(false),
    rsvpIntroduction: text("rsvp_introduction").notNull().default(""),
    rsvpQuestions: jsonb("rsvp_questions").$type<EventQuestion[]>().notNull().default([]),
    /** The template its form was last started from; nothing follows from it afterwards. */
    rsvpTemplateId: uuid("rsvp_template_id").references(() => eventRsvpTemplates.id, { onDelete: "set null" }),
    rosterRefreshedAt: timestamp("roster_refreshed_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("events_start_idx").on(t.startDate),
    index("events_status_idx").on(t.status, t.startDate),
    check("events_status_check", sql`${t.status} in ('active', 'complete')`),
    check("events_slack_reminders_check", sql`not ${t.slackRsvpReminders} or ${t.slackEnabled}`),
    check("events_slack_leader_reminders_check", sql`not ${t.slackLeaderReminders} or ${t.slackEnabled}`),
    check("events_slack_channel_check", sql`${t.slackChannel} = '' or ${t.slackChannel} ~ '^[a-z0-9][a-z0-9_-]{0,79}$'`),
    check("events_slack_channel_mode_check", sql`${t.slackChannelMode} in ('public', 'private', 'off')`),
    check(
      "events_hotel_check",
      sql`(${t.hotelFrom} is null) = (${t.hotelTo} is null) and (${t.hotelFrom} is null or ${t.hotelTo} > ${t.hotelFrom})`,
    ),
  ],
);

/**
 * The spaces of a track, each filled by rule groups. Whom a track's Ignored group matches is left off that track,
 * whatever else matches them; of the rest, anyone its Required group matches is required on it, and anyone only an
 * Optional group matches is optional. An event's roster is everyone some track puts on it.
 */
export const ROSTER_SPACES = ["required", "optional", "ignored"] as const;
export type RosterSpace = (typeof ROSTER_SPACES)[number];

/** How strongly someone on a roster is expected: required if any track of theirs requires them. */
export const ROSTER_ATTENDANCE = ["required", "optional"] as const;
export type RosterAttendance = (typeof ROSTER_ATTENDANCE)[number];

/**
 * One track of an event, running `days` days from its `startDay`. Its rule groups, in `eventTrackGroups`, say who
 * is on it; with none, everyone on the roster is. `hotelFrom` and `hotelTo` are no longer read or written: the hotel
 * is the event's (`events.hotelFrom`), where `20261204135644_event_hotel_regions.sql` copied them.
 */
export const eventTracks = pgTable(
  "event_tracks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    startDay: integer("start_day").notNull().default(1),
    days: integer("days").notNull().default(1),
    hotelFrom: integer("hotel_from"),
    hotelTo: integer("hotel_to"),
    /** Whether Harness books a hotel for it: nights from the day before its first day to its last. */
    hotel: boolean("hotel").notNull().default(false),
    /** Its Google meetings' title; blank for the track's name. */
    meetingTitle: text("meeting_title").notNull().default(""),
    /** Its Google meetings' description; blank for none. */
    meetingDescription: text("meeting_description").notNull().default(""),
    /** When its Google meeting on its first day starts, `HH:MM` in the event's time zone. */
    meetingFirstDayStart: text("meeting_first_day_start").notNull().default("07:00"),
    /** When its Google meeting on its last day ends, `HH:MM` in the event's time zone. */
    meetingLastDayEnd: text("meeting_last_day_end").notNull().default("17:00"),
    /** Its Slack channel's name; blank for the one made from the track's name (`eventChannelName`). */
    slackChannel: text("slack_channel").notNull().default(""),
    /** Whether its channel is made `public`, `private`, or not at all (`off`, until someone turns it on). */
    slackChannelMode: text("slack_channel_mode").$type<"public" | "private" | "off">().notNull().default("off"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("event_tracks_event_idx").on(t.eventId, t.position),
    check("event_tracks_slack_channel_check", sql`${t.slackChannel} = '' or ${t.slackChannel} ~ '^[a-z0-9][a-z0-9_-]{0,79}$'`),
    check("event_tracks_slack_channel_mode_check", sql`${t.slackChannelMode} in ('public', 'private', 'off')`),
    check("event_tracks_days_check", sql`${t.days} between 1 and 30 and ${t.startDay} between 1 and 60`),
    check(
      "event_tracks_meeting_times_check",
      sql`${t.meetingFirstDayStart} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.meetingLastDayEnd} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      "event_tracks_hotel_check",
      sql`(${t.hotelFrom} is null) = (${t.hotelTo} is null) and (${t.hotelFrom} is null or ${t.hotelFrom} between 0 and 90 and ${t.hotelTo} between ${t.hotelFrom} and 90)`,
    ),
  ],
);

/** One rule group in one space of one track. A group is in at most one space of a track. */
export const eventTrackGroups = pgTable(
  "event_track_groups",
  {
    trackId: uuid("track_id")
      .notNull()
      .references(() => eventTracks.id, { onDelete: "cascade" }),
    ruleGroupId: uuid("rule_group_id")
      .notNull()
      .references(() => eventRuleGroups.id, { onDelete: "cascade" }),
    space: text("space").$type<RosterSpace>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.trackId, t.ruleGroupId] }),
    index("event_track_groups_group_idx").on(t.ruleGroupId),
    check("event_track_groups_space_check", sql`${t.space} in ('required', 'optional', 'ignored')`),
  ],
);

/**
 * A track's Leader Choice: people who manage someone, each of whom decides, on
 * this track, for everyone in their org the rules leave out, or overrides what
 * the rules say. Each person is decided by the nearest leader above them; a
 * leader under another leader owns their own branch.
 */
export const eventTrackLeaders = pgTable(
  "event_track_leaders",
  {
    trackId: uuid("track_id")
      .notNull()
      .references(() => eventTracks.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.trackId, t.email] }), index("event_track_leaders_email_idx").on(t.email)],
);

/**
 * A track's Required Teams: people who manage someone, and everyone who reports up to each of them, the person
 * included, is required on the track. A Required rule, read from `company_chain` like any "Reports up to" rule.
 */
export const eventTrackTeams = pgTable(
  "event_track_teams",
  {
    trackId: uuid("track_id")
      .notNull()
      .references(() => eventTracks.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.trackId, t.email] })],
);

/** What a leader can choose for someone on a track: on it as required or optional, or off it. */
export const LEADER_CHOICES = ["required", "optional", "no"] as const;
export type LeaderChoice = (typeof LEADER_CHOICES)[number];

/**
 * One leader's choice for one person on one track. It beats the track's rules, as a pick made by hand does, and
 * stays when the person moves to another org or the leader leaves the track; a pick made by hand for the whole
 * person on the roster beats it in turn.
 */
export const eventLeaderChoices = pgTable(
  "event_leader_choices",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => eventTracks.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    choice: text("choice").$type<LeaderChoice>().notNull(),
    /** The leader it was saved as, lowercased. */
    leaderEmail: text("leader_email").notNull(),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.trackId, t.email] }),
    index("event_leader_choices_event_idx").on(t.eventId, t.email),
    check("event_leader_choices_choice_check", sql`${t.choice} in ('required', 'optional', 'no')`),
  ],
);

/**
 * No longer read or written: an event's Additional Staff is in
 * `additionalStaff` now, where `20261203121347_additional_staff.sql` copied
 * these. Kept until that copy has been checked in production.
 */
export const eventAccess = pgTable(
  "event_access",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    level: text("level").$type<EventAccessLevel>().notNull(),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.email] }),
    index("event_access_email_idx").on(t.email),
    check("event_access_level_check", sql`${t.level} in ('view', 'edit', 'admin')`),
  ],
);

/** Every level someone on Additional Staff can hold: `admin` only on an event. */
export const ADDITIONAL_STAFF_LEVELS = ["view", "edit", "admin"] as const;
export type AdditionalStaffLevel = (typeof ADDITIONAL_STAFF_LEVELS)[number];

/**
 * Additional Staff: someone named on one bootcamp's or one event's staff, at
 * the level they hold there. Exactly one of `bootcampId` and `eventId` is set.
 *
 * On a bootcamp they are from the employee list, added by a Training
 * administrator, at `view` or `edit`: at either they read the bootcamp's
 * schedule and can run its sessions, and while it is active they score its
 * attendees on the eVals page (`lib/scheduler/staff-access.ts`); at `edit` they
 * change everything of it but who is on its staff.
 *
 * On an event they are anyone at all, by email, employee or not: `view` reads
 * it, `edit` changes it, and `admin` also reads the answers to its sensitive
 * RSVP questions and changes who is on its staff (`lib/events/access.ts`).
 */
export const additionalStaff = pgTable(
  "additional_staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id").references(() => bootcamps.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    level: text("level").$type<AdditionalStaffLevel>().notNull().default("view"),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("additional_staff_bootcamp_email_idx").on(t.bootcampId, t.email),
    uniqueIndex("additional_staff_event_email_idx").on(t.eventId, t.email),
    index("additional_staff_email_idx").on(t.email),
    check("additional_staff_owner_check", sql`num_nonnulls(${t.bootcampId}, ${t.eventId}) = 1`),
    check(
      "additional_staff_level_check",
      sql`${t.level} in ('view', 'edit', 'admin') and (${t.level} <> 'admin' or ${t.eventId} is not null)`,
    ),
  ],
);

export type AdditionalStaffRow = typeof additionalStaff.$inferSelect;

/** How someone came to be on a roster: matched by the event's rules, added by hand, or chosen by a leader. */
export const ROSTER_SOURCES = ["rule", "added", "leader"] as const;
export type RosterSource = (typeof ROSTER_SOURCES)[number];

/**
 * One person in scope to attend an event. An employee is their email, and
 * their name and details are read from `employees`; someone from outside the
 * company has at least a first name, last name and role, and an email only if
 * given. `excluded` is someone taken off by hand, whom the rules never put
 * back; `left` someone HiBob no longer sends. `tracksPinned` keeps the tracks
 * picked for them by hand through a rules refresh, and `attendancePinned` the
 * space picked for them, Required or Optional; anyone added by hand has one.
 * `updatedAt` is when anything about them on the roster last changed, an RSVP
 * of theirs included; `addedAt`, at first, the moment they were put on it.
 */
export const eventRoster = pgTable(
  "event_roster",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Lowercased; null for an outside guest given none. */
    email: text("email"),
    external: boolean("external").notNull().default(false),
    /** An outside guest's; an employee's are read from `employees`. */
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    role: text("role").notNull().default(""),
    source: text("source").$type<RosterSource>().notNull(),
    excluded: boolean("excluded").notNull().default(false),
    left: boolean("left").notNull().default(false),
    tracksPinned: boolean("tracks_pinned").notNull().default(false),
    attendance: text("attendance").$type<RosterAttendance>().notNull().default("required"),
    attendancePinned: boolean("attendance_pinned").notNull().default(false),
    notes: text("notes").notNull().default(""),
    /** The days an organizer set for them to check in and out of the event's hotel, in place of what they picked; both or neither. */
    hotelArrivalOverride: date("hotel_arrival_override", { mode: "string" }),
    hotelDepartureOverride: date("hotel_departure_override", { mode: "string" }),
    addedBy: text("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("event_roster_email_idx")
      .on(t.eventId, t.email)
      .where(sql`${t.email} is not null`),
    index("event_roster_event_idx").on(t.eventId, t.addedAt),
    index("event_roster_updated_idx").on(t.eventId, t.updatedAt),
    check("event_roster_source_check", sql`${t.source} in ('rule', 'added', 'leader')`),
    check("event_roster_attendance_check", sql`${t.attendance} in ('required', 'optional')`),
  ],
);

/**
 * An event's Custom jobs: a prompt the app carries out on a schedule while the
 * event is active, as the application and never as the person who wrote it. A
 * job reads only the sheets listed for it, posts only to the Slack channels
 * listed for it, and changes only its own event's Roster. Every run is kept
 * with each change it made, so the latest run can be undone.
 */
export const EVENT_CUSTOM_JOB_STATUSES = ["running", "succeeded", "failed", "skipped"] as const;
export type EventCustomJobStatus = (typeof EVENT_CUSTOM_JOB_STATUSES)[number];

export const eventCustomJobs = pgTable(
  "event_custom_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prompt: text("prompt").notNull(),
    cron: text("cron").notNull(),
    timeZone: text("time_zone").notNull().default("UTC"),
    /** Off keeps the job and its history but never runs it. */
    enabled: boolean("enabled").notNull().default(true),
    /** The latest time the dispatcher started it for, so a tick, or a retried one, never starts it twice for one time. */
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    lastStartedAt: timestamp("last_started_at", { withTimezone: true }),
    lastStatus: text("last_status", { enum: EVENT_CUSTOM_JOB_STATUSES }),
    lastDetail: text("last_detail"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("event_custom_jobs_event_idx").on(t.eventId)],
);

/** A Google Sheet a job may read, checked as opened when it was saved. */
export const eventCustomJobSheets = pgTable(
  "event_custom_job_sheets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => eventCustomJobs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    spreadsheetId: text("spreadsheet_id").notNull(),
    /** The spreadsheet's own title, as found when it was checked. */
    title: text("title").notNull().default(""),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("event_custom_job_sheets_job_idx").on(t.jobId)],
);

/** A Slack channel a job may post to, checked as one Val is in when it was saved. */
export const eventCustomJobChannels = pgTable(
  "event_custom_job_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => eventCustomJobs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    channelId: text("channel_id").notNull(),
    /** The channel's own name in Slack, as found when it was checked. */
    channelName: text("channel_name").notNull().default(""),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("event_custom_job_channels_job_idx").on(t.jobId)],
);

/** One run of a job, scheduled, run now, or a test run that changes nothing. */
export const eventCustomJobRuns = pgTable(
  "event_custom_job_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => eventCustomJobs.id, { onDelete: "cascade" }),
    trigger: text("trigger", { enum: ["schedule", "manual", "test"] as const }).notNull(),
    status: text("status", { enum: EVENT_CUSTOM_JOB_STATUSES }).notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    startedBy: text("started_by").references(() => users.id, { onDelete: "set null" }),
    /** What the run did, in plain language. */
    summary: text("summary"),
    error: text("error"),
    /** Set when an administrator undid the run's changes. */
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneBy: text("undone_by").references(() => users.id, { onDelete: "set null" }),
    undoNote: text("undo_note"),
  },
  (t) => [index("event_custom_job_runs_job_idx").on(t.jobId, t.startedAt)],
);

/**
 * One change a run made (or, on a test run, would have made), with the
 * Roster entry as it was before and after, which is what undoing it reads.
 * A Slack post is recorded too but cannot be undone.
 */
export const EVENT_CUSTOM_CHANGE_KINDS = ["roster_add", "roster_update", "roster_remove", "slack_post"] as const;
export type EventCustomChangeKind = (typeof EVENT_CUSTOM_CHANGE_KINDS)[number];

export const eventCustomJobChanges = pgTable(
  "event_custom_job_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => eventCustomJobRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    kind: text("kind", { enum: EVENT_CUSTOM_CHANGE_KINDS }).notNull(),
    /** A test run's changes are only listed; nothing was done. */
    applied: boolean("applied").notNull().default(true),
    /** The Roster entry's id, for the roster kinds. */
    rosterId: uuid("roster_id"),
    /** One line for the history: "Added Vikram Rajan (vikram.rajan@capgemini.com)". */
    label: text("label").notNull(),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    undone: boolean("undone").notNull().default(false),
    undoNote: text("undo_note"),
  },
  (t) => [index("event_custom_job_changes_run_idx").on(t.runId, t.seq)],
);

/** The tracks one person on a roster attends. */
export const eventRosterTracks = pgTable(
  "event_roster_tracks",
  {
    rosterId: uuid("roster_id")
      .notNull()
      .references(() => eventRoster.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => eventTracks.id, { onDelete: "cascade" }),
    /**
     * Whether this track requires them or only invites them: by its own rules, or as picked by hand for the
     * whole person (`event_roster.attendance`, pinned). The person's own `attendance` is required if any of
     * these is.
     */
    attendance: text("attendance").$type<RosterAttendance>().notNull().default("required"),
  },
  (t) => [
    primaryKey({ columns: [t.rosterId, t.trackId] }),
    index("event_roster_tracks_track_idx").on(t.trackId),
    check("event_roster_tracks_attendance_check", sql`${t.attendance} in ('required', 'optional')`),
  ],
);

/**
 * What changed someone's place on a roster and why (`lib/events/roster-history.ts`).
 * `cause` says what started it: `hand` an edit on the roster, `refresh` the Refresh button, `leader` a Leader
 * Choice save, `event` the event saved, `rules` a rule group changed, `sync` a HiBob sync, `hibob` HiBob marking
 * them inactive or active again.
 */
export const ROSTER_CHANGE_CAUSES = ["hand", "refresh", "leader", "event", "rules", "sync", "hibob"] as const;
export type RosterChangeCause = (typeof ROSTER_CHANGE_CAUSES)[number];

/**
 * One change to one person on an event's roster, as a line of their history. It is found by email (or, for a guest
 * given none, by roster id), so it outlives the roster row when the rules drop someone and later put them back.
 */
export const eventRosterChanges = pgTable(
  "event_roster_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** The roster row it was about; not a reference, since the row may since be gone. */
    rosterId: uuid("roster_id"),
    /** Lowercased; null for a guest given none. */
    email: text("email"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** Whoever made it; null for HiBob and the system. */
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    cause: text("cause").$type<RosterChangeCause>().notNull(),
    /** What changed, in words: "Added to SKO as Required". */
    summary: text("summary").notNull(),
    /** Where they stood when it happened, if it matters: "Had RSVP'd coming; hotel Feb 2 to Feb 5". */
    note: text("note").notNull().default(""),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index("event_roster_changes_email_idx").on(t.eventId, t.email, t.at),
    index("event_roster_changes_roster_idx").on(t.eventId, t.rosterId, t.at),
    check("event_roster_changes_cause_check", sql`${t.cause} in ('hand', 'refresh', 'leader', 'event', 'rules', 'sync', 'hibob')`),
  ],
);

/**
 * No longer read or written. An event's sessions are in `scheduleSessions` now,
 * where `20261202154818_schedule_sessions_for_events.sql` copied these; the
 * table stays until that copy has been checked in production, and is kept
 * here so a local `db:push` does not drop it first.
 */
export const eventSessions = pgTable(
  "event_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => eventTracks.id, { onDelete: "cascade" }),
    /** 1-based within the track: day 1 is the track's first day. */
    day: integer("day").notNull(),
    start: integer("start_minute").notNull(),
    minutes: integer("minutes").notNull(),
    lane: integer("lane").notNull().default(0),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    emoji: text("emoji").notNull().default(""),
    color: text("color").$type<SessionColor>().notNull().default("slate"),
    roomId: uuid("room_id").references(() => facilityRooms.id, { onDelete: "set null" }),
    presenter: text("presenter").notNull().default(""),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("event_sessions_day_idx").on(t.trackId, t.day, t.start),
    index("event_sessions_event_idx").on(t.eventId),
    check("event_sessions_day_check", sql`${t.day} between 1 and 30`),
    check("event_sessions_minutes_check", sql`${t.minutes} between 15 and 600 and ${t.minutes} % 15 = 0`),
    check("event_sessions_lane_check", sql`${t.lane} between 0 and 2`),
    check("event_sessions_start_check", sql`${t.start} >= 0 and ${t.start} % 15 = 0 and ${t.start} + ${t.minutes} <= 1440`),
  ],
);

/**
 * One person's RSVP to one event, as its form stood when they saved it.
 * Changing it adds a row: the latest is their answer, the ones before it are
 * kept. `attending` is the answer to the question every RSVP opens with;
 * `declineReason` is why someone required cannot come, given when they say so.
 */
export const eventRsvpResponses = pgTable(
  "event_rsvp_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Lowercased. */
    email: text("email").notNull(),
    /** Whether they will attend any track: true when `trackIds` names one, or is null. */
    attending: boolean("attending").notNull(),
    /** The tracks they will attend; null for every track they are on. */
    trackIds: uuid("track_ids").array().$type<string[]>(),
    /** "I'm local for this event: no hotel needed". */
    local: boolean("local").notNull().default(false),
    declineReason: text("decline_reason").notNull().default(""),
    answers: jsonb("answers").$type<Record<string, string | string[]>>().notNull().default({}),
    /** Who saved it, when someone with edit access answered for them. */
    savedBy: text("saved_by").references(() => users.id, { onDelete: "set null" }),
    /** The days they check in to and out of the hotel Harness books: the days of the hotel tracks they attend; null for no room. */
    hotelArrival: date("hotel_arrival", { mode: "string" }),
    hotelDeparture: date("hotel_departure", { mode: "string" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("event_rsvp_responses_event_email_idx").on(t.eventId, t.email, t.submittedAt),
    check(
      "event_rsvp_responses_hotel_check",
      sql`(${t.hotelArrival} is null) = (${t.hotelDeparture} is null) and (${t.hotelArrival} is null or ${t.hotelDeparture} > ${t.hotelArrival})`,
    ),
  ],
);

export const EVENT_MEETING_STATUSES = ["running", "succeeded", "failed"] as const;
export type EventMeetingStatus = (typeof EVENT_MEETING_STATUSES)[number];
export const EVENT_MEETING_ACTIONS = ["created", "updated", "cancelled", "invited", "removed", "failed"] as const;
export type EventMeetingAction = (typeof EVENT_MEETING_ACTIONS)[number];

/** One Google meeting the sync made on the calendar: one full day of one track, with who it invited. */
export const eventMeetings = pgTable(
  "event_meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Null once its track is deleted; the next sync takes the meeting off the calendar. */
    trackId: uuid("track_id").references(() => eventTracks.id, { onDelete: "set null" }),
    day: date("day", { mode: "string" }).notNull(),
    /** The event's id on the calendar. */
    googleEventId: text("google_event_id").notNull(),
    /** Lowercased: whom the sync invited, so it takes off only those. */
    guests: text("guests").array().$type<string[]>().notNull().default([]),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    /** The hours it was last given on the calendar, as `meetingTiming` writes them; blank for an all-day meeting. */
    timing: text("timing").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("event_meetings_track_day_idx").on(t.trackId, t.day), index("event_meetings_event_idx").on(t.eventId, t.day)],
);

/** One run of an event's Meetings sync, or preview of it, and how it ended. */
export const eventMeetingRuns = pgTable(
  "event_meeting_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    trigger: text("trigger").$type<"schedule" | "manual">().notNull(),
    triggeredBy: text("triggered_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<EventMeetingStatus>().notNull().default("running"),
    /** Reads the calendar's state as last stored and logs what it would do, but changes nothing. */
    dryRun: boolean("dry_run").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    created: integer("created").notNull().default(0),
    invited: integer("invited").notNull().default(0),
    removed: integer("removed").notNull().default(0),
    failures: integer("failures").notNull().default(0),
    error: text("error"),
    notes: jsonb("notes").$type<string[]>().notNull().default([]),
  },
  (t) => [
    index("event_meeting_runs_event_idx").on(t.eventId, t.startedAt),
    uniqueIndex("event_meeting_runs_one_running_idx")
      .on(t.eventId)
      .where(sql`${t.status} = 'running'`),
    check("event_meeting_runs_trigger_check", sql`${t.trigger} in ('schedule', 'manual')`),
    check("event_meeting_runs_status_check", sql`${t.status} in ('running', 'succeeded', 'failed')`),
  ],
);

/** What a run did, or in a dry run would have done, to each meeting and guest. */
export const eventMeetingChanges = pgTable(
  "event_meeting_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => eventMeetingRuns.id, { onDelete: "cascade" }),
    trackName: text("track_name").notNull(),
    day: date("day", { mode: "string" }),
    action: text("action").$type<EventMeetingAction>().notNull(),
    /** Lowercased; empty for a change to the meeting itself. */
    email: text("email").notNull().default(""),
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("event_meeting_changes_run_idx").on(t.runId, t.at)],
);

/** The classes a bootcamp's Meetings tab makes meetings for: Bootcamp and Intermediate. */
export const BOOTCAMP_MEETING_CLASSES = ["btc", "int"] as const;
export type BootcampMeetingClass = (typeof BOOTCAMP_MEETING_CLASSES)[number];

/** What each class's meetings are titled and described, and the hours of its first and last day. A class with no row uses the defaults. */
export const bootcampMeetingClasses = pgTable(
  "bootcamp_meeting_classes",
  {
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    class: text("class").$type<BootcampMeetingClass>().notNull(),
    /** Blank for the class's own name. */
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    firstDayStart: text("first_day_start").notNull().default("07:00"),
    lastDayEnd: text("last_day_end").notNull().default("17:00"),
  },
  (t) => [
    primaryKey({ columns: [t.bootcampId, t.class] }),
    check("bootcamp_meeting_classes_class_check", sql`${t.class} in ('btc', 'int')`),
    check(
      "bootcamp_meeting_classes_times_check",
      sql`${t.firstDayStart} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.lastDayEnd} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

/** One Google meeting the sync made on the Revenue Enablement calendar: one full day of one class, with who it invited. */
export const bootcampMeetings = pgTable(
  "bootcamp_meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    class: text("class").$type<BootcampMeetingClass>().notNull(),
    day: date("day", { mode: "string" }).notNull(),
    /** The event's id on the calendar. */
    googleEventId: text("google_event_id").notNull(),
    /** Lowercased: whom the sync invited, so it takes off only those. */
    guests: text("guests").array().$type<string[]>().notNull().default([]),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    /** The hours it was last given on the calendar, as `meetingTiming` writes them. */
    timing: text("timing").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bootcamp_meetings_class_day_idx").on(t.bootcampId, t.class, t.day),
    check("bootcamp_meetings_class_check", sql`${t.class} in ('btc', 'int')`),
  ],
);

/** One Google meeting the sync made for a session, with who it invited: the session's staff. */
export const bootcampSessionMeetings = pgTable(
  "bootcamp_session_meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    /** Null once its session is deleted; the next sync takes the meeting off the calendar. */
    sessionId: uuid("session_id").references(() => scheduleSessions.id, { onDelete: "set null" }),
    day: date("day", { mode: "string" }).notNull(),
    /** The event's id on the calendar. */
    googleEventId: text("google_event_id").notNull(),
    /** Lowercased: whom the sync invited, so it takes off only those. */
    guests: text("guests").array().$type<string[]>().notNull().default([]),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    /** The day and hours it was last given on the calendar. */
    timing: text("timing").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bootcamp_session_meetings_session_idx").on(t.sessionId),
    index("bootcamp_session_meetings_bootcamp_idx").on(t.bootcampId, t.day),
  ],
);

/** One run of a bootcamp's Meetings sync, or preview of it, and how it ended. */
export const bootcampMeetingRuns = pgTable(
  "bootcamp_meeting_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bootcampId: uuid("bootcamp_id")
      .notNull()
      .references(() => bootcamps.id, { onDelete: "cascade" }),
    trigger: text("trigger").$type<"schedule" | "manual">().notNull(),
    triggeredBy: text("triggered_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<EventMeetingStatus>().notNull().default("running"),
    /** Reads the calendar's state as last stored and logs what it would do, but changes nothing. */
    dryRun: boolean("dry_run").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    created: integer("created").notNull().default(0),
    invited: integer("invited").notNull().default(0),
    removed: integer("removed").notNull().default(0),
    failures: integer("failures").notNull().default(0),
    error: text("error"),
    notes: jsonb("notes").$type<string[]>().notNull().default([]),
  },
  (t) => [
    index("bootcamp_meeting_runs_bootcamp_idx").on(t.bootcampId, t.startedAt),
    uniqueIndex("bootcamp_meeting_runs_one_running_idx")
      .on(t.bootcampId)
      .where(sql`${t.status} = 'running'`),
    check("bootcamp_meeting_runs_trigger_check", sql`${t.trigger} in ('schedule', 'manual')`),
    check("bootcamp_meeting_runs_status_check", sql`${t.status} in ('running', 'succeeded', 'failed')`),
  ],
);

/** What a run did, or in a dry run would have done, to each meeting and guest. */
export const bootcampMeetingChanges = pgTable(
  "bootcamp_meeting_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => bootcampMeetingRuns.id, { onDelete: "cascade" }),
    className: text("class_name").notNull(),
    day: date("day", { mode: "string" }),
    action: text("action").$type<EventMeetingAction>().notNull(),
    /** Lowercased; empty for a change to the meeting itself. */
    email: text("email").notNull().default(""),
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("bootcamp_meeting_changes_run_idx").on(t.runId, t.at)],
);

export type EventRecord = typeof events.$inferSelect;
export type EventTrack = typeof eventTracks.$inferSelect;
export type EventRuleGroup = typeof eventRuleGroups.$inferSelect;
export type EventRsvpTemplate = typeof eventRsvpTemplates.$inferSelect;
