"use client";

/**
 * The questions of a form, in order, each with a kind, whether it is
 * required, and for a list its options: the rows of a form editor's card,
 * which the editor around them saves. An intake form's and an event's RSVP
 * use it; an RSVP's questions can also be marked sensitive.
 */

import type { Dispatch, SetStateAction } from "react";
import { motion } from "framer-motion";
import { ArrowDown, ArrowUp, Copy, Lock, Plus, Trash2, X } from "lucide-react";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { INTAKE_LIMITS, INTAKE_QUESTION_KINDS, type IntakeQuestion, type IntakeQuestionKind } from "@/db/schema";
import { HAS_OPTIONS, HAS_OTHER, KIND_LABELS } from "@/lib/logistics/intake-values";
import { riseChild } from "@/lib/motion";
import { cn } from "@/lib/utils";

export const QUESTION_SELECT = cn(
  "h-9 w-full rounded-md border border-input bg-field px-2 text-sm text-foreground shadow-xs outline-none",
  "focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
);

export type EditableQuestion = IntakeQuestion & { sensitive?: boolean };

export const newQuestionId = () => `q-${crypto.randomUUID().slice(0, 8)}`;

export const blankQuestion = (): IntakeQuestion => ({
  id: newQuestionId(),
  kind: "short",
  title: "",
  description: "",
  required: false,
  options: [],
  other: false,
});

/** Whether every question has a title, and every list question options with none blank. */
export function questionsComplete(questions: IntakeQuestion[]): boolean {
  return questions.every(
    (q) => q.title.trim().length > 0 && (!HAS_OPTIONS.has(q.kind) || (q.options.length > 0 && q.options.every((o) => o.trim().length > 0))),
  );
}

export function QuestionListEditor<Q extends EditableQuestion>({
  questions,
  setQuestions,
  make,
  sensitive = false,
}: {
  questions: Q[];
  setQuestions: Dispatch<SetStateAction<Q[]>>;
  /** A new, empty question. */
  make: () => Q;
  /** Offer a Sensitive box on each question, for answers only an event's Admin reads. */
  sensitive?: boolean;
}) {
  function change(id: string, patch: Partial<Q>) {
    setQuestions((list) => list.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  }

  function setKind(q: Q, kind: IntakeQuestionKind) {
    const options = HAS_OPTIONS.has(kind) && q.options.length === 0 ? ["Option 1"] : q.options;
    change(q.id, { kind, options, other: HAS_OTHER.has(kind) && q.other } as Partial<Q>);
  }

  function move(index: number, by: -1 | 1) {
    setQuestions((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });
  }

  function duplicate(index: number) {
    setQuestions((list) => {
      const next = [...list];
      next.splice(index + 1, 0, {
        ...list[index]!,
        id: newQuestionId(),
        options: [...list[index]!.options],
      });
      return next;
    });
  }

  return (
    <>
      {questions.map((q, i) => (
        <motion.section key={q.id} variants={riseChild} className="space-y-3 px-5 py-4">
          <div className="flex items-start gap-2">
            <span className="mt-2 w-6 shrink-0 text-sm text-muted-foreground">{i + 1}.</span>
            <div className="grid flex-1 items-start gap-3 sm:grid-cols-[1fr_11rem]">
              <AutoGrowTextarea
                aria-label={`Question ${i + 1}`}
                placeholder="Question"
                value={q.title}
                maxLength={INTAKE_LIMITS.title}
                onChange={(e) => change(q.id, { title: e.target.value } as Partial<Q>)}
              />
              <select
                aria-label={`Question ${i + 1} kind`}
                value={q.kind}
                onChange={(e) => setKind(q, e.target.value as IntakeQuestionKind)}
                className={QUESTION_SELECT}
              >
                {INTAKE_QUESTION_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-3 pl-8">
            <AutoGrowTextarea
              aria-label={`Question ${i + 1} description`}
              placeholder="Description (optional)"
              value={q.description}
              maxLength={INTAKE_LIMITS.description}
              onChange={(e) => change(q.id, { description: e.target.value } as Partial<Q>)}
            />

            {HAS_OPTIONS.has(q.kind) ? (
              <OptionsEditor question={q} index={i} onChange={(patch) => change(q.id, patch as Partial<Q>)} />
            ) : (
              <p className="border-b border-dashed pb-1 text-sm text-muted-foreground">
                {q.kind === "short" ? "Short answer text" : "Long answer text"}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={q.required}
                    onChange={(e) => change(q.id, { required: e.target.checked } as Partial<Q>)}
                    className="size-3.5 shrink-0 accent-brand"
                  />
                  Required
                </label>
                {sensitive && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={q.sensitive ?? false}
                      onChange={(e) => change(q.id, { sensitive: e.target.checked } as Partial<Q>)}
                      className="size-3.5 shrink-0 accent-brand"
                    />
                    <Lock className="size-3.5 text-muted-foreground" />
                    Sensitive, for Admin only
                  </label>
                )}
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon" aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move question ${i + 1} down`}
                  disabled={i === questions.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Duplicate question ${i + 1}`}
                  disabled={questions.length >= INTAKE_LIMITS.questions}
                  onClick={() => duplicate(i)}
                >
                  <Copy className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove question ${i + 1}`}
                  className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setQuestions((list) => list.filter((x) => x.id !== q.id))}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </motion.section>
      ))}

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3 px-5 py-4">
        <Button
          variant="outline"
          disabled={questions.length >= INTAKE_LIMITS.questions}
          onClick={() => setQuestions((list) => [...list, make()])}
        >
          <Plus />
          Add question
        </Button>
        {questions.length > 0 && (
          <span className="text-sm text-muted-foreground">
            {questions.filter((q) => q.required).length} of {questions.length} required
            {sensitive && questions.some((q) => q.sensitive) && <>, {questions.filter((q) => q.sensitive).length} sensitive</>}
          </span>
        )}
      </motion.div>
    </>
  );
}

/** A list question's options, each removable, and the "Other" a choice or checkboxes question may add. */
function OptionsEditor({
  question: q,
  index,
  onChange,
}: {
  question: IntakeQuestion;
  index: number;
  onChange: (patch: Partial<IntakeQuestion>) => void;
}) {
  const marker = (n: number) =>
    q.kind === "dropdown" ? (
      <span className="w-4 shrink-0 text-right text-sm text-muted-foreground">{n}.</span>
    ) : (
      <span className={cn("size-4 shrink-0 border border-muted-foreground/50", q.kind === "choice" ? "rounded-full" : "rounded-sm")} />
    );

  function setOption(n: number, value: string) {
    onChange({ options: q.options.map((o, j) => (j === n ? value : o)) });
  }

  return (
    <div className="space-y-2">
      {q.options.map((option, n) => (
        <div key={n} className="flex items-center gap-2">
          {marker(n + 1)}
          <Input
            aria-label={`Question ${index + 1} option ${n + 1}`}
            value={option}
            maxLength={INTAKE_LIMITS.option}
            onChange={(e) => setOption(n, e.target.value)}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove option ${n + 1}`}
            disabled={q.options.length === 1}
            onClick={() => onChange({ options: q.options.filter((_, j) => j !== n) })}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      ))}
      {q.other && (
        <div className="flex items-center gap-2">
          {marker(q.options.length + 1)}
          <span className="flex-1 border-b border-dashed pb-1 text-sm text-muted-foreground">Other: their own answer</span>
          <Button variant="ghost" size="icon" aria-label="Remove Other" onClick={() => onChange({ other: false })}>
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1 text-sm">
        <Button
          variant="ghost"
          size="sm"
          disabled={q.options.length >= INTAKE_LIMITS.options}
          onClick={() =>
            onChange({
              options: [...q.options, `Option ${q.options.length + 1}`],
            })
          }
        >
          <Plus />
          Add option
        </Button>
        {HAS_OTHER.has(q.kind) && !q.other && (
          <Button variant="ghost" size="sm" onClick={() => onChange({ other: true })}>
            Add &ldquo;Other&rdquo;
          </Button>
        )}
      </div>
    </div>
  );
}
