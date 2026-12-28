/**
 * The lookups Val may run to answer a question: read-only app code, each
 * returning capped rows, each checked against what the asker could see in the
 * app. `read_page` reaches anything else the app's API shows them. Claude
 * picks them and writes the answer from what they return; it never writes a
 * query. See docs/val-assistant.md.
 */

import "server-only";

import { countCurrentCohort, listCurrentCohort, type CurrentCohortFilter } from "@/lib/evals/current-cohort";
import { bootcampScores, readerOf } from "@/lib/reporting/bootcamp";
import { canSeeCurrentCohort } from "@/lib/roles";
import { upcomingBootcamps } from "@/lib/scheduler/bootcamps";
import { classesLabel } from "@/lib/scheduler/timeline";
import type { ValActor } from "@/lib/val/actor";
import { describePages } from "@/lib/val/pages";
import { findPeople } from "@/lib/val/people";
import { readApp } from "@/lib/val/read";
import { TOOL_INPUTS, type ToolName } from "@/lib/val/values";
import type * as z from "zod/v4";

/** The most names `cohort_people` gives. */
const PEOPLE_SHOWN = 50;

/** The lookups an asker may use: someone Val cannot place may only ask when the bootcamps are. */
export function toolsFor(actor: ValActor | null): ToolName[] {
  if (!actor) return ["upcoming_bootcamps"];
  return [
    ...(canSeeCurrentCohort(actor.access) ? (["cohort_counts", "cohort_people"] as const) : []),
    "upcoming_bootcamps",
    "bootcamp_scores",
    "find_people",
    "describe_pages",
    "read_page",
  ];
}

function cohortFilterOf(input: z.infer<typeof TOOL_INPUTS.cohort_counts>): CurrentCohortFilter {
  return {
    stage: input.stage ?? null,
    track: input.track ?? null,
    ...(input.rsvped === true ? { rsvped: true } : input.rsvped === false ? { unanswered: true } : {}),
    ...(input.manages === undefined ? {} : { manages: input.manages }),
  };
}

const STAGE_LABEL = { bootcamp: "Bootcamp", intermediate: "Intermediate" } as const;

/** Runs one lookup for `actor`; what it returns is what Claude reads. Never throws for bad input. */
export async function runTool(name: string, rawInput: unknown, actor: ValActor | null, deadline: number): Promise<unknown> {
  if (!(name in TOOL_INPUTS) || !toolsFor(actor).includes(name as ToolName)) {
    return { error: "This lookup is not available to the person asking." };
  }
  const parsed = TOOL_INPUTS[name as ToolName].safeParse(rawInput ?? {});
  if (!parsed.success) return { error: `Invalid input: ${parsed.error.issues.map((i) => i.message).join("; ")}` };

  switch (name as ToolName) {
    case "cohort_counts": {
      const input = parsed.data as z.infer<typeof TOOL_INPUTS.cohort_counts>;
      return { count: await countCurrentCohort(cohortFilterOf(input)), filters: input };
    }
    case "cohort_people": {
      const input = parsed.data as z.infer<typeof TOOL_INPUTS.cohort_people>;
      const filter = cohortFilterOf(input);
      const [total, page] = await Promise.all([
        countCurrentCohort(filter),
        listCurrentCohort(filter, { q: "", sort: "fullName", dir: "asc", page: 1 }),
      ]);
      const people = page.rows.slice(0, PEOPLE_SHOWN).map((p) => ({
        name: p.fullName,
        title: p.title || null,
        stage: STAGE_LABEL[p.stage],
        track: p.track,
      }));
      return { total, shown: people.length, people };
    }
    case "upcoming_bootcamps": {
      const sessions = await upcomingBootcamps();
      return { bootcamps: sessions.map((s) => ({ starts: s.startDate, ends: s.endDate, classes: classesLabel(s) })) };
    }
    case "bootcamp_scores": {
      const input = parsed.data as z.infer<typeof TOOL_INPUTS.bootcamp_scores>;
      const reader = readerOf({ access: actor!.access, email: actor!.email, id: actor!.id });
      const result = await bootcampScores(reader, {
        bootcamps: input.bootcamps,
        stage: input.stage ?? null,
        minScore: input.min_score ?? null,
        maxScore: input.max_score ?? null,
      });
      return {
        bootcampsStarting: result.bootcampStarts,
        scores: result.rows.map((r) => ({ name: r.name, class: STAGE_LABEL[r.stage], bootcampStarting: r.bootcampStart, score: r.score })),
        moreNotShown: result.more,
      };
    }
    case "find_people":
      return findPeople(actor!, parsed.data as z.infer<typeof TOOL_INPUTS.find_people>);
    case "describe_pages":
      return describePages((parsed.data as z.infer<typeof TOOL_INPUTS.describe_pages>).paths);
    case "read_page":
      return readApp(actor!, parsed.data as z.infer<typeof TOOL_INPUTS.read_page>, deadline);
  }
}
