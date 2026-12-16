/** Lists workshops, and books a new one. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { sessionOrToken } from "@/lib/api-auth";
import {
  CLOUDS,
  DAY_SECONDS,
  DEFAULT_TTL_DAYS,
  WORKSHOP_MODES,
  MAX_TTL_DAYS,
  MAX_USERS,
  SCENARIOS,
  limitsFor,
  type ScenarioId,
} from "@/db/schema";
import { canCreateWorkshops, canUseWorkshops } from "@/lib/roles";
import { withClusterScenario } from "@/lib/scenario-catalog";
import { createScheduledRun, listRunsForUser, startNowScheduledStart } from "@/lib/runs";
import { startRunNow } from "@/lib/trigger";
import { audited } from "@/lib/audit";
import { usableFlagGroupIds } from "@/lib/feature-flag-groups";
import { workshopHarnessAccount } from "@/lib/harness-tokens";
import { ownTemplateSourceIds } from "@/lib/harness-templates";
import { usableMyContentIds } from "@/lib/contribute/captures";

export async function GET(req: Request) {
  const caller = await sessionOrToken(req);
  if (!caller) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Someone without workshop access has no workshops, including ones they booked
  // before losing it — the same rule `ownedBy` applies to a single event.
  if (!canUseWorkshops(caller.access)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const runs = await listRunsForUser(caller.id);
  return NextResponse.json({ runs });
}

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    mode: z.enum(WORKSHOP_MODES).default("workshop"),
    userCount: z.number().int().min(1).max(MAX_USERS),
    ttlDays: z.number().int().min(1).max(MAX_TTL_DAYS).default(DEFAULT_TTL_DAYS),
    clouds: z.array(z.enum(CLOUDS)).max(CLOUDS.length),
    scenarios: z
      .array(z.enum(SCENARIOS.map((s) => s.id) as [ScenarioId, ...ScenarioId[]]))
      .max(SCENARIOS.length)
      .default([]),
    featureFlagGroupIds: z.array(z.string().uuid()).max(200).default([]),
    harnessTokenId: z.string().uuid().nullable().default(null),
    siteOrgSecrets: z.boolean().default(true),
    myOrgSecrets: z.boolean().default(false),
    siteTemplates: z.boolean().default(true),
    templateSourceIds: z.array(z.string().uuid()).max(100).default([]),
    myContentCaptureIds: z.array(z.string().uuid()).max(100).default([]),
    scheduledStart: z.string().datetime().optional(),
    startNow: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    const limits = limitsFor(v.mode);
    if (v.userCount > limits.maxUsers) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["userCount"],
        message: `a ${v.mode} allows at most ${limits.maxUsers} user(s)`,
      });
    }
    const cloudCount = new Set(v.clouds).size;
    if (cloudCount > limits.maxClouds) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clouds"],
        message: `a ${v.mode} allows at most ${limits.maxClouds} cloud(s)`,
      });
    }
    if (cloudCount < limits.minClouds) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["clouds"],
        message: `a ${v.mode} needs at least ${limits.minClouds} cloud(s)`,
      });
    }
    // A scenario builds on a cloud environment, so selecting one for a cloud
    // this workshop does not run on describes something that can never be applied.
    const stranded = v.scenarios.filter((id) => {
      const scenario = SCENARIOS.find((s) => s.id === id);
      return !scenario || !v.clouds.includes(scenario.cloud);
    });
    if (stranded.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["scenarios"],
        message: `scenario(s) ${stranded.join(", ")} need a cloud this workshop does not run on`,
      });
    }
  });

export const POST = audited(async function POST(req: Request) {
  const caller = await sessionOrToken(req);
  if (!caller) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (!canCreateWorkshops(caller.access)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const { startNow, scheduledStart } = parsed.data;
  if (!startNow && !scheduledStart) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  // Only the site's groups and the caller's own; naming anyone else's is refused
  // rather than quietly dropped, so a script learns its id was wrong.
  const requested = [...new Set(parsed.data.featureFlagGroupIds)];
  const featureFlagGroupIds = await usableFlagGroupIds(caller.id, requested);
  if (featureFlagGroupIds.length !== requested.length) {
    return NextResponse.json({ error: "unknown_flag_group" }, { status: 400 });
  }

  // The caller's own template sources only, refused rather than dropped like the groups.
  const requestedSources = [...new Set(parsed.data.templateSourceIds)];
  const templateSourceIds = await ownTemplateSourceIds(caller.id, requestedSources);
  if (templateSourceIds.length !== requestedSources.length) {
    return NextResponse.json({ error: "unknown_template_source" }, { status: 400 });
  }

  // The caller's own My Content cards that are switched on, refused rather than dropped like the sources.
  const requestedContent = [...new Set(parsed.data.myContentCaptureIds)];
  const myContentCaptureIds = await usableMyContentIds(caller.id, requestedContent);
  if (myContentCaptureIds.length !== requestedContent.length) {
    return NextResponse.json({ error: "unknown_my_content" }, { status: 400 });
  }

  // Null deploys into this deployment's own Harness account.
  let harness: { tokenId: string; accountId: string; accountName: string | null } | null = null;
  if (parsed.data.harnessTokenId) {
    const account = await workshopHarnessAccount(caller.id, parsed.data.harnessTokenId);
    if (!account.ok) return NextResponse.json({ error: account.error }, { status: 400 });
    harness = { tokenId: parsed.data.harnessTokenId, accountId: account.accountId, accountName: account.accountName };
  }

  const result = await createScheduledRun({
    name: parsed.data.name,
    mode: parsed.data.mode,
    userCount: parsed.data.userCount,
    ttlSeconds: parsed.data.ttlDays * DAY_SECONDS,
    clouds: [...new Set(parsed.data.clouds)],
    // Normalised, so booking something that needs a cluster books the cluster
    // too even when the caller is not the dialog.
    scenarios: withClusterScenario([...new Set(parsed.data.scenarios)] as ScenarioId[], parsed.data.clouds),
    featureFlagGroupIds,
    harness,
    content: {
      siteOrgSecrets: parsed.data.siteOrgSecrets,
      myOrgSecrets: parsed.data.myOrgSecrets,
      siteTemplates: parsed.data.siteTemplates,
      templateSourceIds,
      myContentCaptureIds,
    },
    userId: caller.id,
    scheduledStart: startNow ? startNowScheduledStart() : new Date(scheduledStart!),
    startNow,
  });

  const started = startNow ? await startRunNow(result.run.id) : false;
  return NextResponse.json({ run: result.run, started }, { status: 201 });
});
