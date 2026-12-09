/**
 * Day in the Life: Enterprise Developer. The same kind of change as the
 * Developer experience, made at Globalcorp, where the code takes a day and
 * getting it to production takes the rest of the sprint and then some. This
 * holds everything the exercise needs that isn't drawing: the sprint's
 * calendar, the one-line change, the troubleshooting wiki that never quite
 * matches, the teams a ticket can go to, and the forms and what each field
 * has to say before it can be sent. Nothing here is real.
 */

import type { Task } from "@/lib/mimir/code-lab/scenario";

export const COMPANY = "Globalcorp";
export const REPO = "globalcorp/storefront-web";
export const FILE = "index.html";
/** What the storefront builds with: the second ticket has to say so. */
export const BUILD_STACK = "Node.js 20 with npm";

export const TICKET = {
  id: "STORE-2291",
  title: "Lower the free-shipping threshold to $50",
  from: "Michael, Product",
  body: "Finance signed off on free shipping from $50 for the holiday push. Can we update the banner on the home page?",
};

export const SUGGESTED_BRANCH = "feature/STORE-2291-free-shipping";

// ---------------------------------------------------------------- the sprint

/** Business days in a sprint: two weeks, Monday to Friday. */
export const SPRINT_DAYS = 10;
/** The first day of the first sprint, a Monday. */
const SPRINT_START = Date.UTC(2027, 2, 1);

/** The calendar date of business day n (1 is the sprint's first Monday), skipping weekends. */
export function businessDate(day: number): Date {
  const weeks = Math.floor((day - 1) / 5);
  const weekday = (day - 1) % 5;
  return new Date(SPRINT_START + (weeks * 7 + weekday) * 86_400_000);
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const LONG = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export const weekdayOf = (day: number) => WEEKDAY.format(businessDate(day));
export const longDateOf = (day: number) => LONG.format(businessDate(day));
export const shortDateOf = (day: number) => SHORT.format(businessDate(day));

/** The sprint a business day falls in, from 1. */
export const sprintOf = (day: number) => Math.floor((day - 1) / SPRINT_DAYS) + 1;
/** The first business day of a sprint. */
export const sprintStart = (sprint: number) => (sprint - 1) * SPRINT_DAYS + 1;

/** How the sprint's bar is coloured: on track until the work runs past the sprint's last day, then late. */
export function sprintHealth(day: number, sprint = 1): "on-track" | "late" {
  return day - sprintStart(sprint) + 1 > SPRINT_DAYS ? "late" : "on-track";
}

/** The first business day the bar turns orange, as trouble sets in: Wednesday, March 10. */
export const WARNING_DAY = 8;

/** The business day each part of the story happens on. */
export const DAYS = {
  code: 1,
  approved: 3,
  firstTicket: 3,
  emailPlatform: 5,
  askedForNumber: 6,
  ticketWrong: 7,
  retryBuild: 8,
  jiraFiled: 8,
  deployed: 15,
} as const;

/** The day the next sprint's work can start: the Monday after the deployment. */
export const NEXT_CYCLE_DAY = DAYS.deployed + 1;
/** How far into the next sprint that is before a line of its code is written. */
export const DAYS_BEHIND = NEXT_CYCLE_DAY - sprintStart(sprintOf(NEXT_CYCLE_DAY));

// ---------------------------------------------------------------- the change

const ORIGINAL_THRESHOLD = "$75";

export const START_CODE = `<!DOCTYPE html>
<html>
<head>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; color: #0f172a; }
  .ship { background: #0f3d6e; color: white; text-align: center; padding: 10px; font-size: 14px; }
  .hero { padding: 36px 24px; text-align: center; background: #e8eef6; }
  .hero h1 { margin: 0 0 8px; font-size: 28px; }
</style>
</head>
<body>
  <div class="ship">Free shipping on orders over ${ORIGINAL_THRESHOLD}</div>
  <section class="hero">
    <h1>Globalcorp Outfitters</h1>
    <p>Gear for the holidays, from the people who brought you quarterly planning.</p>
  </section>
</body>
</html>
`;

type Range = [number, number];
const shipAt = (code: string): Range | null => /<div class="ship">([\s\S]*?)<\/div>/d.exec(code)?.indices?.[1] ?? null;
const thresholdAt = (code: string): Range | null => {
  const at = shipAt(code);
  if (!at) return null;
  const m = /\$\s*\d+/.exec(code.slice(...at));
  return m ? [at[0] + m.index, at[0] + m.index + m[0].length] : at;
};

export const TASKS: Task[] = [
  {
    id: "threshold",
    label: "Change the free-shipping banner from $75 to $50",
    hint: 'The blue strip at the top of the page is the line with class="ship". Change $75 to $50.',
    suggestion: '<div class="ship">Free shipping on orders over $50</div>',
    done: (code) => {
      const at = shipAt(code);
      return !!at && /\$\s*50\b/.test(code.slice(...at));
    },
    locate: thresholdAt,
  },
];

// ---------------------------------------------------------------- the failure

/** The code a ticket has to quote. */
export const ERROR_CODE = "E-PLAT-4471/b";

export const BUILD_LOG = `[gcb] 14:52:07 stage=sbom-sign pool=gcb-07 runner=ip-10-88-4-112
[gcb] 14:52:09 resolving attestation chain for layer sha256:9f3c51e0…a7e1
[gcb] 14:52:11 WARN provenance predicate v0.2 deprecated, coercing to v1
[gcb] 14:52:11 FATAL ${ERROR_CODE}: attestation digest mismatch (expected=2c8e…, got=<nil>)
[gcb] 14:52:11 exit status 137 · build #88412 FAILED · see go/build-errors`;

export type WikiEntry = {
  code: string;
  title: string;
  /** The line a build prints when it hits this one, which is never quite the line in the email. */
  symptom: string;
  appliesTo: string;
  steps: string[];
  updated: string;
};

/** The Platform Team's "Common build errors" page: dozens of codes, each close to the one that failed and none of them it. */
export const WIKI: WikiEntry[] = [
  {
    code: "E-PLAT-4471/a",
    title: "Attestation digest mismatch (Maven)",
    symptom: "FATAL E-PLAT-4471/a: attestation digest mismatch (expected=…, got=…)",
    appliesTo: "Maven builds on gcb-03 and gcb-04 pools",
    steps: [
      "Purge ~/.m2/repository/com/globalcorp/attest.",
      "Set GCB_ATTEST_COMPAT=legacy in pipeline.yaml.",
      "Re-run with -Dsbom.strict=false.",
    ],
    updated: "Mar 2021",
  },
  {
    code: "E-PLAT-4471/c",
    title: "Attestation digest mismatch after base image rotation",
    symptom: "FATAL E-PLAT-4471/c: attestation digest mismatch (base=ubi8-golden)",
    appliesTo: "Images built FROM ubi8-golden before the Q3 rotation",
    steps: [
      "Bump the base image tag to ubi8-golden:2024.3.",
      "Request a new signing key from PKI-CERT-SERVICES.",
      "Wait 48 hours for key propagation.",
    ],
    updated: "Nov 2023",
  },
  {
    code: "E-PLAT-4471",
    title: "Attestation failure (legacy pipelines)",
    symptom: "ERROR 4471 attestation failed",
    appliesTo: "Jenkins 1.x pipelines only. Decommissioned 2019.",
    steps: ["Migrate to GCB.", "See the GCB migration guide (link broken)."],
    updated: "Jun 2018",
  },
  {
    code: "E-PLT-4471/b",
    title: "Attestation digest mismatch (old naming)",
    symptom: "FATAL E-PLT-4471/b: digest mismatch",
    appliesTo: "Retired. Codes moved to the E-PLAT- prefix; see the new page.",
    steps: ["This page is no longer maintained."],
    updated: "Jan 2020",
  },
  {
    code: "E-PLAT-4417/b",
    title: "SBOM upload timed out",
    symptom: "FATAL E-PLAT-4417/b: sbom upload timeout after 600s",
    appliesTo: "Builds over 2 GB",
    steps: ["Split the build into smaller artifacts.", "Raise SBOM_UPLOAD_TIMEOUT to 1800.", "Open a ticket with SUPPLY-CHAIN-SEC-SBOM."],
    updated: "Aug 2024",
  },
  {
    code: "E-PLAT-4714/b",
    title: "Provenance predicate rejected",
    symptom: "FATAL E-PLAT-4714/b: predicate type not allow-listed",
    appliesTo: "Python wheels built with Poetry",
    steps: [
      "Add the predicate to allowlist.json in platform-config.",
      "Get two approvals from SDLC-GOVERNANCE.",
      "Wait for the nightly sync.",
    ],
    updated: "Feb 2025",
  },
  {
    code: "E-PLAT-4472/b",
    title: "Attestation signature expired",
    symptom: "FATAL E-PLAT-4472/b: signature expired at …",
    appliesTo: "Builds signed with the 2023 key",
    steps: ["Rotate to the 2025 key.", "Clear the signing cache: gcb cache purge --scope=sign."],
    updated: "Jan 2025",
  },
  {
    code: "E-PLAT-4470/b",
    title: "Attestation chain incomplete",
    symptom: "FATAL E-PLAT-4470/b: chain incomplete (missing intermediate)",
    appliesTo: "Builds on gcb-01 during the PKI migration window",
    steps: ["Retry after 02:00 UTC.", "If it fails again, retry after 02:00 UTC the next day."],
    updated: "Sep 2024",
  },
  {
    code: "E-PLAT-4471/b2",
    title: "Digest mismatch on multi-arch images",
    symptom: "FATAL E-PLAT-4471/b2: manifest list digest mismatch (arch=arm64)",
    appliesTo: "Images built for both amd64 and arm64",
    steps: ["Build each architecture separately.", "Push the manifest list last.", "Set GCB_MULTIARCH=1."],
    updated: "Apr 2025",
  },
  {
    code: "W-PLAT-4471/b",
    title: "Attestation digest mismatch (warning only)",
    symptom: "WARN W-PLAT-4471/b: attestation digest mismatch, continuing",
    appliesTo: "Non-production branches. Safe to ignore.",
    steps: ["No action needed. The build continues."],
    updated: "Jul 2024",
  },
  {
    code: "E-PLAT-4481/b",
    title: "SBOM signer out of memory",
    symptom: "FATAL E-PLAT-4481/b: signer killed (OOM), exit 137",
    appliesTo: "Builds with more than 4,000 dependencies",
    steps: ["Set SIGNER_HEAP=4g.", "Remove unused dependencies.", "Request a large runner from BUILD-FARM-GCB-OPS."],
    updated: "Oct 2024",
  },
  {
    code: "E-PLAT-4371/b",
    title: "Artifact registry quota exceeded",
    symptom: "FATAL E-PLAT-4371/b: quota exceeded for project gc-artifacts-prod",
    appliesTo: "All builds, during quarter-end",
    steps: ["Delete old snapshots.", "Ask ARTIFACTORY-ADMINS for a quota increase (allow 10 business days)."],
    updated: "Dec 2024",
  },
  {
    code: "E-PLAT-4471/B",
    title: "Attestation mismatch (Windows runners)",
    symptom: "FATAL E-PLAT-4471/B: digest mismatch (CRLF in predicate)",
    appliesTo: "Builds on Windows Server runners",
    steps: ["Set git config core.autocrlf false.", "Re-clone the repository.", "Ask DCS-WINTEL-L2 to reimage the runner."],
    updated: "May 2023",
  },
  {
    code: "E-PLAT-4071/b",
    title: "Lockfile drift detected",
    symptom: "FATAL E-PLAT-4071/b: lockfile does not match manifest",
    appliesTo: "npm, Yarn and pnpm builds using the internal mirror",
    steps: ["Delete node_modules and the lockfile.", "Run npm install against npm-mirror.gc.internal.", "Commit the new lockfile."],
    updated: "Mar 2025",
  },
  {
    code: "E-PLAT-4471/b-ext",
    title: "Digest mismatch from external base images",
    symptom: "FATAL E-PLAT-4471/b-ext: unsigned external layer (docker.io)",
    appliesTo: "Images pulling from Docker Hub",
    steps: ["Mirror the image to registry.gc.internal.", "Open an exception request with SEC-APPSEC-INTAKE."],
    updated: "Jun 2025",
  },
  {
    code: "E-PLAT-4461/b",
    title: "Signing service unreachable",
    symptom: "FATAL E-PLAT-4461/b: dial tcp sign.gc.internal:443: i/o timeout",
    appliesTo: "Builds in the us-east-2 pools",
    steps: ["Check the firewall rule with NETENG-FW-CHANGES.", "Retry from us-west-2."],
    updated: "Jan 2025",
  },
  {
    code: "E-PLAT-4471/b (Gradle)",
    title: "Digest mismatch with Gradle build cache",
    symptom: "FATAL E-PLAT-4471/b: attestation digest mismatch (gradle-cache=remote)",
    appliesTo: "Gradle 7 builds with the remote cache on",
    steps: ["Run ./gradlew --no-build-cache.", "Purge the remote cache node gc-gradle-07."],
    updated: "Feb 2024",
  },
  {
    code: "E-PLAT-4479/b",
    title: "Provenance builder ID unknown",
    symptom: "FATAL E-PLAT-4479/b: builder.id not recognized",
    appliesTo: "Pipelines copied from another business unit",
    steps: ["Register the pipeline in CMDB.", "Wait for the CMDB nightly export.", "Re-run."],
    updated: "Nov 2024",
  },
  {
    code: "E-PLAT-4471/d",
    title: "Digest mismatch after cancelled build",
    symptom: "FATAL E-PLAT-4471/d: stale attestation from build #… (cancelled)",
    appliesTo: "Builds restarted within 10 minutes of a cancel",
    steps: ["Wait 10 minutes.", "Re-run the build."],
    updated: "Aug 2023",
  },
  {
    code: "E-PLAT-4771/b",
    title: "Container scan blocked the release",
    symptom: "FATAL E-PLAT-4771/b: 3 critical CVEs above threshold",
    appliesTo: "All container builds",
    steps: ["Upgrade the affected packages.", "Or file a risk acceptance with SEC-APPSEC-INTAKE (CISO sign-off)."],
    updated: "Apr 2025",
  },
  {
    code: "E-PLAT-4471/b-137",
    title: "Exit 137 during sbom-sign (Java)",
    symptom: "FATAL E-PLAT-4471/b-137: JVM killed during sbom-sign",
    appliesTo: "Java 11 builds on gcb-07",
    steps: ["Set -XX:MaxRAMPercentage=60.", "Upgrade to Java 17.", "Ask BUILD-FARM-GCB-OPS to move you off gcb-07."],
    updated: "Sep 2024",
  },
  {
    code: "E-PLAT-4401/b",
    title: "Pipeline YAML schema invalid",
    symptom: "FATAL E-PLAT-4401/b: pipeline.yaml: unknown key 'stages.sign'",
    appliesTo: "Pipelines on schema v3",
    steps: ["Upgrade pipeline.yaml to schema v4.", "Read the v4 migration notes (internal, 42 pages)."],
    updated: "Jul 2025",
  },
  {
    code: "E-PLAT-4471/e",
    title: "Digest mismatch on release branches",
    symptom: "FATAL E-PLAT-4471/e: release/* branches require golden attestation",
    appliesTo: "Branches named release/*",
    steps: ["Rename the branch.", "Or request golden attestation from PE-GOLDEN-PATH-WG."],
    updated: "Mar 2024",
  },
  {
    code: "E-PLAT-4474/b",
    title: "Attestation storage full",
    symptom: "FATAL E-PLAT-4474/b: no space left on device (/var/attest)",
    appliesTo: "Runners older than 90 days",
    steps: ["Ask BUILD-FARM-GCB-OPS to rotate the runner."],
    updated: "Dec 2023",
  },
  {
    code: "E-PLAT-4471/b (macOS)",
    title: "Digest mismatch on Apple silicon",
    symptom: "FATAL E-PLAT-4471/b: digest mismatch (host=darwin-arm64)",
    appliesTo: "Local builds with gcb-cli on a Mac",
    steps: ["Run the build in the pipeline instead of locally.", "Or install Rosetta and gcb-cli 2.x."],
    updated: "Jan 2025",
  },
  {
    code: "E-PLAT-4571/b",
    title: "License policy violation",
    symptom: "FATAL E-PLAT-4571/b: GPL-3.0 dependency in distribution",
    appliesTo: "Anything shipped to customers",
    steps: ["Remove the dependency.", "Or ask Legal (allow 6 to 8 weeks)."],
    updated: "Feb 2025",
  },
  {
    code: "E-PLAT-4471/b-n18",
    title: "Digest mismatch with Node.js 18",
    symptom: "FATAL E-PLAT-4471/b-n18: npm provenance not supported (node=18)",
    appliesTo: "Node.js 18 builds",
    steps: ["Upgrade to Node.js 20.", "Set NPM_CONFIG_PROVENANCE=true."],
    updated: "May 2025",
  },
  {
    code: "E-PLAT-4441/b",
    title: "Runner pool drained",
    symptom: "FATAL E-PLAT-4441/b: no runners available in pool gcb-07",
    appliesTo: "Builds during the monthly patch window",
    steps: ["Wait for the patch window to end (third Tuesday, 18:00 to 06:00 UTC)."],
    updated: "Oct 2024",
  },
  {
    code: "E-PLAT-4471/f",
    title: "Digest mismatch: clock skew",
    symptom: "FATAL E-PLAT-4471/f: attestation timestamp in the future",
    appliesTo: "Runners with NTP drift over 5 seconds",
    steps: ["Ask LINUX-ENG-RHEL to resync NTP on the runner.", "Re-run."],
    updated: "Jun 2024",
  },
  {
    code: "E-PLAT-4170/b",
    title: "Secrets scan failed",
    symptom: "FATAL E-PLAT-4170/b: possible credential in commit",
    appliesTo: "All repositories",
    steps: ["Remove the secret from history.", "Rotate it.", "Tell SEC-APPSEC-INTAKE."],
    updated: "Apr 2025",
  },
  {
    code: "E-PLAT-4471/b-legacy",
    title: "Digest mismatch, pre-2022 repositories",
    symptom: "FATAL E-PLAT-4471/b-legacy: repo not onboarded to attestation v2",
    appliesTo: "Repositories created before 2022 (storefront-web was created in 2023)",
    steps: ["Onboard to attestation v2 through the portal.", "The portal is being replaced; use the old form for now."],
    updated: "Aug 2024",
  },
  {
    code: "E-PLAT-4472/a",
    title: "Signature algorithm deprecated",
    symptom: "FATAL E-PLAT-4472/a: RSA-2048 no longer accepted",
    appliesTo: "Builds signed before the ECDSA cutover",
    steps: ["Re-sign with ECDSA P-256.", "Update cosign to 2.x."],
    updated: "Mar 2025",
  },
];

// ---------------------------------------------------------------- the teams

/** Who a ticket can be assigned to. Nobody knows which one handles builds. */
export const ASSIGNMENT_GROUPS = [
  "APPSUPP-RETAIL-ORDERS-OFFSHORE",
  "ARTIFACTORY-ADMINS",
  "BUILD-FARM-GCB-OPS",
  "BUILD-TOOLS-LEGACY (DO NOT USE)",
  "BUILD-TOOLS-LEGACY-NEW",
  "CI-CD-COE-GLOBAL",
  "CIO-INFRA-MIDDLEWARE-L3",
  "CLOUD-CCOE-AWS",
  "CLOUD-CCOE-AZURE",
  "DB-ORACLE-DBA-L3",
  "DCS-WINTEL-L2",
  "DEVOPS-TOOLCHAIN-APAC",
  "DEVOPS-TOOLCHAIN-EMEA",
  "EAI-INTEGRATION-HUB",
  "ENT-ARCH-REVIEW-BOARD",
  "GBS-SERVICE-DESK-L1",
  "IAM-PROVISIONING-REQ",
  "ITSM-QUEUE-OVERFLOW",
  "KUBE-PLATFORM-L2",
  "LINUX-ENG-RHEL",
  "MAINFRAME-BATCH-OPS",
  "NETENG-FW-CHANGES",
  "OBSERVABILITY-SPLUNK-ADMIN",
  "PE-GOLDEN-PATH-WG",
  "PKI-CERT-SERVICES",
  "PLAT-ENG-BLD-OPS-T1",
  "PLAT-ENG-BLD-OPS-T2",
  "PLAT-ENG-BLDOPS-T2 (EMEA)",
  "PLATFORM SERVICES TRIAGE (OLD)",
  "PLATFORM-SVCS-TRIAGE",
  "QA-ENV-BOOKING",
  "RELEASE-MGMT-CAB-SUPPORT",
  "SDLC-GOVERNANCE",
  "SEC-APPSEC-INTAKE",
  "SRE-CORE-PLATFORM-PAGING",
  "SUPPLY-CHAIN-SEC-SBOM",
] as const;

/** The group the Platform Team says the ticket should have gone to all along. */
export const RIGHT_GROUP = "PLAT-ENG-BLD-OPS-T2";

export const FIRST_TICKET = "INC0048213";
export const SECOND_TICKET = "INC0051877";
export const JIRA_KEY = "DPLY-7734";

// ---------------------------------------------------------------- the forms

export type Field = {
  id: string;
  label: string;
  kind: "text" | "textarea" | "select";
  options?: readonly string[];
  /** Filled in already, and not to be changed. */
  fixed?: string;
  /** What the guide says to enter. Null for a field the guide gives up on. */
  guide: string | null;
  /** Whether what was entered will do. A field without one only has to be filled in. */
  ok?: (value: string) => boolean;
  /** Left out of the guide's list beside the form, though it is still required: the learner has to work it out. */
  unlisted?: boolean;
};

const has =
  (...words: string[]) =>
  (v: string) =>
    words.every((w) => v.toLowerCase().includes(w.toLowerCase()));
const is = (want: string) => (v: string) => v.trim().toLowerCase() === want.toLowerCase();

const CATEGORIES = ["Hardware", "Software", "Software (Legacy)", "Network", "Database", "Inquiry / Help", "Access", "Facilities"];
const SUBCATEGORIES = ["Build failure", "Build / Compile", "Builds (Platform)", "CI/CD", "Deployment", "Pipeline (Legacy)", "Other"];
const LEVELS = ["1 - High", "2 - Medium", "3 - Low"];

/** The first ticket, as the guide has someone fill it in: vague, and sent to whoever they guess. */
export function firstTicketFields(caller: string): Field[] {
  return [
    { id: "caller", label: "Caller", kind: "text", fixed: caller, guide: null },
    { id: "category", label: "Category", kind: "select", options: CATEGORIES, guide: "Software", ok: is("Software") },
    { id: "subcategory", label: "Subcategory", kind: "select", options: SUBCATEGORIES, guide: "Build failure", ok: is("Build failure") },
    { id: "ci", label: "Configuration item", kind: "text", guide: "storefront-web", ok: has("storefront") },
    { id: "impact", unlisted: true, label: "Impact", kind: "select", options: LEVELS, guide: "3 - Low", ok: is("3 - Low") },
    { id: "urgency", unlisted: true, label: "Urgency", kind: "select", options: LEVELS, guide: "2 - Medium", ok: is("2 - Medium") },
    { id: "short", unlisted: true, label: "Short description", kind: "text", guide: "My build failed", ok: has("build") },
    {
      id: "description",
      unlisted: true,
      label: "Description",
      kind: "textarea",
      guide: "My build is failing. Can someone help?",
      ok: has("build"),
    },
    { id: "group", unlisted: true, label: "Assignment group", kind: "select", options: ASSIGNMENT_GROUPS, guide: null },
  ];
}

/** The second ticket, the way the Platform Team wants it: the right group, the error code and the build stack. */
export function secondTicketFields(caller: string): Field[] {
  return [
    { id: "caller", label: "Caller", kind: "text", fixed: caller, guide: null },
    { id: "category", label: "Category", kind: "select", options: CATEGORIES, guide: "Software", ok: is("Software") },
    {
      id: "subcategory",
      label: "Subcategory",
      kind: "select",
      options: SUBCATEGORIES,
      guide: "Builds (Platform)",
      ok: is("Builds (Platform)"),
    },
    { id: "ci", label: "Configuration item", kind: "text", guide: "storefront-web", ok: has("storefront") },
    { id: "impact", unlisted: true, label: "Impact", kind: "select", options: LEVELS, guide: "3 - Low", ok: is("3 - Low") },
    { id: "urgency", unlisted: true, label: "Urgency", kind: "select", options: LEVELS, guide: "2 - Medium", ok: is("2 - Medium") },
    { id: "short", unlisted: true, label: "Short description", kind: "text", guide: `Build fails with ${ERROR_CODE}`, ok: has(ERROR_CODE) },
    {
      id: "description",
      unlisted: true,
      label: "Description",
      kind: "textarea",
      guide: `Build #88412 fails at sbom-sign with ${ERROR_CODE}. Stack: ${BUILD_STACK}. Previous ticket ${FIRST_TICKET}.`,
      ok: has(ERROR_CODE, "node"),
    },
    {
      id: "group",
      unlisted: true,
      label: "Assignment group",
      kind: "select",
      options: ASSIGNMENT_GROUPS,
      guide: RIGHT_GROUP,
      ok: is(RIGHT_GROUP),
    },
  ];
}

const ISSUE_TYPES = [
  "Deployment Request",
  "Deployment Request (v2)",
  "Deployment Request (Emergency)",
  "Release Train Intake",
  "Change (Standard)",
];
const ENVIRONMENTS = ["PROD", "PROD-US", "PROD-US (DR)", "PRD", "Production (legacy DC)", "Staging", "UAT"];
const BUILD_TYPES = [
  "Container (OCI), golden",
  "Container (OCI), non-golden, Node",
  "Container (OCI), non-golden, Node (v1 attestation)",
  "Container (OCI), non-golden, JVM",
  "Fat JAR (deprecated)",
  "AMI, golden v2",
  "Static assets (CDN), signed",
  "Static assets (CDN), unsigned",
  "Hybrid (container + CDN)",
  "Other (explain in description)",
];
const WINDOWS = ["Next CAB window (Tue 22:00 UTC)", "Next CAB window (Thu 22:00 UTC)", "Emergency (needs VP)", "Freeze exception"];
const RISKS = ["Low", "Low-Medium", "Medium", "Medium-High", "High", "Not assessed"];

/** The deployment request in Jira: much of the ServiceNow ticket again, typed by hand, plus questions about the build. */
export function jiraFields(reporter: string): Field[] {
  return [
    { id: "reporter", label: "Reporter", kind: "text", fixed: reporter, guide: null },
    {
      id: "type",
      unlisted: true,
      label: "Issue type",
      kind: "select",
      options: ISSUE_TYPES,
      guide: "Deployment Request (v2)",
      ok: is("Deployment Request (v2)"),
    },
    { id: "summary", label: "Summary", kind: "text", guide: `Deploy storefront-web for ${TICKET.id}`, ok: has("storefront") },
    { id: "app", label: "Application ID (CMDB)", kind: "text", guide: "APP-00417", ok: is("APP-00417") },
    { id: "env", unlisted: true, label: "Target environment", kind: "select", options: ENVIRONMENTS, guide: "PROD-US", ok: is("PROD-US") },
    {
      id: "buildType",
      unlisted: true,
      label: "Build type",
      kind: "select",
      options: BUILD_TYPES,
      guide: "Container (OCI), non-golden, Node",
      ok: is("Container (OCI), non-golden, Node"),
    },
    { id: "artifact", label: "Artifact version", kind: "text", guide: "storefront-web:1.48.0+b88419", ok: has("1.48.0") },
    { id: "stack", label: "Build stack", kind: "text", guide: BUILD_STACK, ok: has("node") },
    { id: "snow", label: "Related ServiceNow ticket", kind: "text", guide: SECOND_TICKET, ok: has(SECOND_TICKET) },
    { id: "window", unlisted: true, label: "Deployment window", kind: "select", options: WINDOWS, guide: WINDOWS[0]!, ok: is(WINDOWS[0]!) },
    { id: "risk", label: "Change risk", kind: "select", options: RISKS, guide: "Low-Medium", ok: is("Low-Medium") },
    { id: "rollback", label: "Rollback plan", kind: "textarea", guide: "Redeploy storefront-web:1.47.2", ok: has("1.47") },
  ];
}

/** Whether every field that has to say something says it, and every other one is filled in. */
export function formComplete(fields: Field[], values: Record<string, string>): boolean {
  return fields.every((f) => fieldOk(f, values[f.id] ?? f.fixed ?? ""));
}

export function fieldOk(field: Field, value: string): boolean {
  if (field.fixed !== undefined) return true;
  if (!value.trim()) return false;
  return field.ok ? field.ok(value) : true;
}

/** The days the deployment request waits, and what it waits on each day. */
export const JIRA_WAITS: { status: string; note: string }[] = [
  { status: "Triage", note: "Waiting for the Release Management triage rotation." },
  { status: "Needs info", note: "Release Management asks whether the change is “customer facing”. You reply yes." },
  { status: "Awaiting CAB", note: "Missed Tuesday’s Change Advisory Board by an hour. Next one is Thursday." },
  { status: "CAB review", note: "CAB approves, on the condition that someone from QA signs off." },
  { status: "Awaiting QA sign-off", note: "QA is at an offsite. Their out-of-office says Monday." },
  { status: "Scheduled", note: "QA signs off. Deployment scheduled for tonight’s window." },
];
