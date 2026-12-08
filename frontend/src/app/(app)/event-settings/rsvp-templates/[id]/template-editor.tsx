"use client";

/** Edits one RSVP template: its name, the introduction above its questions, and the questions. Saving replaces the whole template. */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowLeft, Loader2, Save, Trash2 } from "lucide-react";
import { QuestionListEditor, blankQuestion, questionsComplete } from "@/components/question-list-editor";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { FloatingField, FloatingTextarea } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
import { EVENT_LIMITS, INTAKE_LIMITS, type EventQuestion } from "@/db/schema";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { formatWhen } from "@/lib/format-values";

const ERRORS: Record<string, string> = {
  invalid: "Give every question a title, and every list question at least one option, with none repeated.",
  duplicate: "Another template has that name.",
  full: "There are as many templates as there can be; remove one first.",
  not_found: "Someone removed this template.",
};

const blank = (): EventQuestion => ({ ...blankQuestion(), sensitive: false });

export type EditableTemplate = { id: string; name: string; introduction: string; questions: EventQuestion[]; updatedAt: string };

export function TemplateEditor({ template }: { template: EditableTemplate | null }) {
  const router = useRouter();
  const [name, setName] = useState(template?.name ?? "");
  const [introduction, setIntroduction] = useState(template?.introduction ?? "");
  const [questions, setQuestions] = useState<EventQuestion[]>(template?.questions ?? []);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const missing = new Set<string>();
  if (!name.trim()) missing.add("template-name");
  if (!questionsComplete(questions)) missing.add("questions");
  const check = useRequiredCheck(missing);

  async function save() {
    setBusy("save");
    setError(null);
    try {
      const res = await fetch(template ? `/api/event-settings/templates/${template.id}` : "/api/event-settings/templates", {
        method: template ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, introduction, questions }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      if (template) router.refresh();
      else router.replace(`/event-settings/rsvp-templates/${body.id}`);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!template) return;
    if (
      !(await confirmDialog({
        title: `Remove the template “${template.name}”?`,
        description: "Events that started from it keep their own copy of its questions.",
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    setBusy("delete");
    setError(null);
    try {
      const res = await fetch(`/api/event-settings/templates/${template.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        setError(`Could not remove it (${res.status}).`);
        return;
      }
      router.replace("/event-settings/rsvp-templates");
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="max-w-3xl space-y-6">
      <motion.div variants={riseChild} className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <Link
            href="/event-settings/rsvp-templates"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            RSVP Templates
          </Link>
          <h2 className="text-xl font-medium tracking-tight">{template ? template.name : "New template"}</h2>
          <p className="text-sm text-muted-foreground">
            {questions.length} {questions.length === 1 ? "question" : "questions"}
            {template ? <>, last saved {formatWhen(template.updatedAt)}</> : ", not saved yet"}
          </p>
        </div>
        {template && (
          <Button
            variant="ghost"
            disabled={busy !== null}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={remove}
          >
            {busy === "delete" ? <Loader2 className="animate-spin" /> : <Trash2 />}
            Remove
          </Button>
        )}
      </motion.div>

      <motion.div variants={staggerParent(0.04)} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
        <motion.section variants={riseChild} className="px-5 py-4">
          <FloatingField
            id="template-name"
            label="Name"
            required
            {...check.flag("template-name")}
            wrapperClassName={check.shake("template-name")}
            value={name}
            maxLength={EVENT_LIMITS.name}
            onChange={(e) => setName(e.target.value)}
          />
        </motion.section>
        <motion.section variants={riseChild} className="px-5 py-4">
          <FloatingTextarea
            id="template-introduction"
            label="Introduction (shown above the first question)"
            value={introduction}
            maxLength={INTAKE_LIMITS.introduction}
            onChange={(e) => setIntroduction(e.target.value)}
          />
        </motion.section>
        <QuestionListEditor questions={questions} setQuestions={setQuestions} make={blank} sensitive />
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
        <Button variant="brand" disabled={busy !== null} onClick={() => check.run(save)}>
          {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />}
          {template ? "Save" : "Create template"}
        </Button>
      </motion.div>
    </motion.div>
  );
}
