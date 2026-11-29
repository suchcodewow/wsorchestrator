/**
 * RSVP questions: the intake form's questions, each of which may be marked
 * sensitive. Pure, so the editors and the server share one check.
 */

import { z } from "zod";
import { EVENT_LIMITS, INTAKE_LIMITS, type EventQuestion } from "@/db/schema";
import { questionSchema } from "@/lib/logistics/intake-values";

/** An intake question, checked as the intake form checks it, plus whether its answers are sensitive. */
export const eventQuestionSchema = z
  .object({ sensitive: z.boolean().default(false) })
  .passthrough()
  .transform((raw, ctx): EventQuestion => {
    const { sensitive, ...rest } = raw;
    const parsed = questionSchema.safeParse(rest);
    if (!parsed.success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error.issues[0]?.message ?? "not a question" });
      return z.NEVER;
    }
    return { ...parsed.data, sensitive };
  });

export const rsvpFormSchema = z
  .object({
    introduction: z.string().max(INTAKE_LIMITS.introduction).default(""),
    questions: z.array(eventQuestionSchema).max(INTAKE_LIMITS.questions),
  })
  .refine((f) => new Set(f.questions.map((q) => q.id)).size === f.questions.length, "question ids repeat");

export const rsvpTemplateInputSchema = z
  .object({
    name: z.string().trim().min(1).max(EVENT_LIMITS.name),
    introduction: z.string().max(INTAKE_LIMITS.introduction).default(""),
    questions: z.array(eventQuestionSchema).max(INTAKE_LIMITS.questions),
  })
  .refine((f) => new Set(f.questions.map((q) => q.id)).size === f.questions.length, "question ids repeat");

/** The questions as someone answering sees them: the sensitive flag says their answer is kept private. */
export type RsvpForm = { introduction: string; questions: EventQuestion[] };

/** The questions an event viewer may read the answers to: all of them for an admin, the rest without the sensitive ones. */
export function visibleQuestions(questions: EventQuestion[], seesSensitive: boolean): EventQuestion[] {
  return seesSensitive ? questions : questions.filter((q) => !q.sensitive);
}
