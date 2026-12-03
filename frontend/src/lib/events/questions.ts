/**
 * RSVP questions: the intake form's questions, each of which may be marked
 * sensitive. Pure, so the editors and the server share one check.
 */

import { z } from "zod";
import { EVENT_LIMITS, INTAKE_LIMITS, type EventQuestion } from "@/db/schema";
import { DIETARY_KEYS, DIETARY_QUESTION, isDietaryQuestion, questionSchema, type IntakeAnswers } from "@/lib/logistics/intake-values";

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

/**
 * The dietary checklist every RSVP asks first, as the bootcamp registration forms do: each allergy and dietary
 * or religious need, which may be marked Critical, with a write-in for "Other". Automatic, so no form stores it,
 * and not sensitive: whoever plans the catering reads it.
 */
export const RSVP_DIETARY_QUESTION: EventQuestion = { ...DIETARY_QUESTION, sensitive: false };

/** An event's questions as an RSVP asks them: the dietary checklist, then the event's own. */
export function withRsvpDietary(questions: EventQuestion[]): EventQuestion[] {
  return [RSVP_DIETARY_QUESTION, ...questions.filter((q) => !isDietaryQuestion(q))];
}

/** The answer keys each of `questions` is stored under: its id, and for the dietary checklist its critical marks and write-in too. */
export function answerKeysOf(questions: EventQuestion[]): Set<string> {
  return new Set(questions.flatMap((q) => (isDietaryQuestion(q) ? Object.values(DIETARY_KEYS) : [q.id])));
}

/** `answers` cut down to what `questions` asks. */
export function keepAnswersTo(answers: IntakeAnswers, questions: EventQuestion[]): IntakeAnswers {
  const keys = answerKeysOf(questions);
  return Object.fromEntries(Object.entries(answers).filter(([k]) => keys.has(k)));
}
