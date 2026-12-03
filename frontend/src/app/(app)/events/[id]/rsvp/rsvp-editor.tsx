"use client";

/**
 * The event's RSVP form: the introduction above it and its questions, which
 * can start from an Event Settings template. Everyone answers whether they
 * are coming; those coming answer the dietary checklist every RSVP asks, then
 * the questions. A sensitive question's
 * answers are read only at Admin.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Check, Copy, ExternalLink, Loader2, Lock, Save } from "lucide-react";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";
import { PillSwitch } from "@/components/pill-switch";
import { QUESTION_SELECT, QuestionListEditor, blankQuestion, questionsComplete } from "@/components/question-list-editor";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { INTAKE_LIMITS, type EventQuestion } from "@/db/schema";
import { KIND_LABELS } from "@/lib/logistics/intake-values";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";

const blank = (): EventQuestion => ({ ...blankQuestion(), sensitive: false });

export function RsvpEditor({
  eventId,
  initial,
  templates,
  canEdit,
}: {
  eventId: string;
  initial: { introduction: string; questions: EventQuestion[]; open: boolean };
  templates: { id: string; name: string; questions: number }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [introduction, setIntroduction] = useState(initial.introduction);
  const [questions, setQuestions] = useState<EventQuestion[]>(initial.questions);
  const [open, setOpen] = useState(initial.open);
  const [busy, setBusy] = useState<"save" | "open" | "template" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [dirty, setDirty] = useState(false);
  const link = `/rsvp/${eventId}`;

  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setDirty(true);
    };

  async function put(body: object, kind: "save" | "open") {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/rsvp/form`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError(
          res.status === 400
            ? "Give every question a title, and every list question at least one option."
            : `Could not save (${res.status}).`,
        );
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError("Could not reach the server.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function applyTemplate(id: string) {
    const template = templates.find((t) => t.id === id);
    if (!template) return;
    if (
      questions.length > 0 &&
      !(await confirmDialog({
        title: `Replace the form with ${template.name}?`,
        description: "Its introduction and questions take the place of these. Answers already given stay as they were.",
        confirmLabel: "Replace",
      }))
    )
      return;
    setBusy("template");
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/rsvp/template`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId: id }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(res.status === 404 ? "That template was removed." : `Could not use it (${res.status}).`);
        return;
      }
      setIntroduction(body.introduction);
      setQuestions(body.questions);
      setDirty(false);
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  async function copyLink() {
    await navigator.clipboard.writeText(new URL(link, window.location.origin).toString());
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (!canEdit) {
    return (
      <div className="max-w-3xl space-y-4">
        <p className="text-sm text-muted-foreground">
          {open ? "Open" : "Closed"}, {questions.length} {questions.length === 1 ? "question" : "questions"}
        </p>
        <ol className="divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
          {questions.map((q, i) => (
            <li key={q.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
              <span>
                {i + 1}. {q.title}
                {q.required && <span className="text-destructive"> *</span>}
              </span>
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                {q.sensitive && <Lock className="size-3.5" />}
                {KIND_LABELS[q.kind]}
              </span>
            </li>
          ))}
          {questions.length === 0 && <li className="px-5 py-6 text-center text-muted-foreground">Only whether they are coming.</li>}
        </ol>
      </div>
    );
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="max-w-3xl space-y-6">
      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <PillSwitch
            label={open ? "Open" : "Closed"}
            on={open}
            disabled={busy !== null}
            onChange={async (next) => {
              if (await put({ open: next }, "open")) setOpen(next);
            }}
          />
          <Button variant="outline" size="sm" onClick={copyLink}>
            {copied ? <Check /> : <Copy />}
            Copy link
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href={link} target="_blank">
              <ExternalLink />
              Open the form
            </Link>
          </Button>
        </div>
        {templates.length > 0 && (
          <select
            aria-label="Start from a template"
            value=""
            disabled={busy !== null}
            onChange={(e) => void applyTemplate(e.target.value)}
            className={cn(QUESTION_SELECT, "w-auto")}
          >
            <option value="">Start from a template…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.questions})
              </option>
            ))}
          </select>
        )}
      </motion.div>

      <motion.div variants={staggerParent(0.04)} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
        <motion.section variants={riseChild} className="space-y-1.5 px-5 py-4">
          <label htmlFor="rsvp-introduction" className="text-sm font-medium">
            Introduction
          </label>
          <AutoGrowTextarea
            id="rsvp-introduction"
            placeholder="Shown above the questions: dates, the venue, what to bring"
            value={introduction}
            maxLength={INTAKE_LIMITS.introduction}
            onChange={(e) => edit(setIntroduction)(e.target.value)}
          />
        </motion.section>
        <motion.p variants={riseChild} className="rounded-xl border bg-card px-5 py-2.5 text-sm text-muted-foreground">
          Every RSVP asks for dietary needs first, as the bootcamp forms do; their tally is on RSVP responses.
        </motion.p>
        <QuestionListEditor
          questions={questions}
          setQuestions={(next) => {
            setQuestions(next);
            setDirty(true);
          }}
          make={blank}
          sensitive
        />
      </motion.div>

      {error && (
        <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
          {error}
        </motion.p>
      )}

      <motion.div variants={riseChild} className="flex items-center gap-3">
        <Button
          variant="brand"
          disabled={!questionsComplete(questions) || busy !== null}
          onClick={async () => {
            if (await put({ introduction, questions }, "save")) setDirty(false);
          }}
        >
          {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />}
          Save
        </Button>
        {dirty && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
      </motion.div>
    </motion.div>
  );
}
