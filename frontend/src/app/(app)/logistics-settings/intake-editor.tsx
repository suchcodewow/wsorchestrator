"use client";

/**
 * Edits one intake form, Pre-Bootcamp or Pre-Intermediate, that the current
 * cohort fills in at /intake: the introduction above it, and its questions in order, each with a kind,
 * whether it is required, and for a list its options. Saving replaces the
 * whole form; a form may have no questions, and then nobody is asked it.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ExternalLink, Loader2, Save } from "lucide-react";
import { FloatingTextarea } from "@/components/ui/floating-field";
import { QuestionListEditor, blankQuestion, questionsComplete } from "@/components/question-list-editor";
import { Button } from "@/components/ui/button";
import { useRequiredCheck } from "@/components/use-required-check";
import { INTAKE_LIMITS, type IntakeFormId, type IntakeQuestion } from "@/db/schema";
import { INTAKE_FORM_LABELS } from "@/lib/logistics/intake-values";
import type { IntakeFormView } from "@/lib/logistics/intake";
import { cn } from "@/lib/utils";
import { riseChild, staggerParent } from "@/lib/motion";

const ERRORS: Record<string, string> = {
  invalid: "Give every question a title, and every list question at least one option, with none repeated.",
  forbidden: "Your own role changed — reload the page.",
};

export function IntakeEditor({ id, form }: { id: IntakeFormId; form: IntakeFormView }) {
  const router = useRouter();
  const [introduction, setIntroduction] = useState(form.introduction);
  const [questions, setQuestions] = useState<IntakeQuestion[]>(form.questions);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(form.updatedAt);

  const missing = new Set<string>();
  if (!questionsComplete(questions)) missing.add("questions");
  const check = useRequiredCheck(missing);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/logistics/intake-forms/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ introduction, questions }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      setSavedAt(body.updatedAt);
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="max-w-3xl space-y-6">
      <motion.div variants={riseChild} className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-xl font-medium tracking-tight">{INTAKE_FORM_LABELS[id]} form</h2>
          <p className="text-sm text-muted-foreground">
            {questions.length} {questions.length === 1 ? "question" : "questions"}
            {savedAt ? (
              <>
                , last saved <span className="font-medium text-foreground">{new Date(savedAt).toLocaleString()}</span>
              </>
            ) : (
              ", not saved yet"
            )}
          </p>
        </div>
        <Button variant="outline" asChild>
          <Link href={`/intake/registration?preview=${id}`} target="_blank">
            <ExternalLink />
            Open the form
          </Link>
        </Button>
      </motion.div>

      <motion.div variants={staggerParent(0.04)} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
        <motion.section variants={riseChild} className="space-y-1.5 px-5 py-4">
          <FloatingTextarea
            id={`${id}-introduction`}
            label="Introduction: dates, rules, what to bring"
            rows={4}
            value={introduction}
            maxLength={INTAKE_LIMITS.introduction}
            onChange={(e) => setIntroduction(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {introduction.length.toLocaleString()} of {INTAKE_LIMITS.introduction.toLocaleString()} characters. Line breaks show as written;
            wrap words in **double asterisks** for bold.
          </p>
        </motion.section>
        <motion.p variants={riseChild} className="px-5 py-4 text-sm text-muted-foreground">
          The form always opens with the dates of the next {id === "bootcamp" ? "Bootcamp" : "Intermediate"} class and this introduction,
          then the Sign-Up and Defer buttons. Once someone signs up, it asks their preferred first name (optional), to confirm their time
          zone and about dietary restrictions and allergies, then the questions below. Those three are automatic and are not edited here.
        </motion.p>
        {questions.length === 0 && (
          <motion.p variants={riseChild} className="px-5 py-8 text-center text-sm text-muted-foreground">
            No questions of its own yet. Everyone is still asked their preferred name, time zone and dietary needs.
          </motion.p>
        )}

        <QuestionListEditor questions={questions} setQuestions={setQuestions} make={blankQuestion} />
      </motion.div>

      {check.tried && missing.has("questions") && (
        <motion.p variants={riseChild} role="alert" className={cn("text-sm text-destructive", check.shake("questions"))}>
          {ERRORS.invalid}
        </motion.p>
      )}

      {error && (
        <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
          {error}
        </motion.p>
      )}

      <motion.div variants={riseChild}>
        <Button variant="brand" disabled={busy} onClick={() => check.run(save)}>
          {busy ? <Loader2 className="animate-spin" /> : <Save />}
          Save
        </Button>
      </motion.div>
    </motion.div>
  );
}
