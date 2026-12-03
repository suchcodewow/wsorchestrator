"use client";

/**
 * An RSVP as someone on the roster answers it, laid out as the bootcamp
 * registration forms are: the event's instructions first, then "Yes, I will
 * attend" or "No, I can't attend". Either is saved the moment it is pressed;
 * someone coming then answers the dietary checklist every RSVP asks and the
 * event's questions, starting from what they last saved. Each save is kept;
 * the latest is their answer.
 */

import { useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Loader2, Lock, Save, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { EventQuestion } from "@/db/schema";
import { DIETARY_KEYS, HAS_OPTIONS, isDietaryQuestion, type IntakeAnswers } from "@/lib/logistics/intake-values";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Answer, DietaryChecklist, OTHER, Rich, unwrittenOther } from "../../intake/registration/intake-form";
import { formatWhen } from "@/lib/format-values";
import { formatDays } from "../../(app)/events/format";

export type RsvpView = {
  eventId: string;
  name: string;
  location: string;
  startDate: string;
  endDate: string;
  open: boolean;
  form: { introduction: string; questions: EventQuestion[] };
  attending: boolean | null;
  answers: IntakeAnswers;
  submittedAt: string | null;
};

const ERRORS: Record<string, string> = {
  required: "Answer every question marked with *.",
  not_an_option: "One of your answers is not one the form offers. The form may have changed: reload the page.",
  not_a_name: "Give a first name only: letters, with no spaces.",
  closed: "The RSVP has closed.",
  not_on_roster: "You are no longer on this event's list.",
};

/** Saved answers as the inputs hold them: one a list question does not offer is its "Other". */
function startingFrom(rsvp: RsvpView) {
  const answers: IntakeAnswers = {};
  const others: Record<string, string> = {};
  for (const q of rsvp.form.questions) {
    if (isDietaryQuestion(q)) {
      for (const key of Object.values(DIETARY_KEYS)) if (rsvp.answers[key] !== undefined) answers[key] = rsvp.answers[key]!;
      continue;
    }
    const saved = rsvp.answers[q.id];
    if (saved === undefined) continue;
    if (!HAS_OPTIONS.has(q.kind) || !q.other) {
      answers[q.id] = saved;
      continue;
    }
    const values = Array.isArray(saved) ? saved : [saved];
    const outside = values.find((v) => !q.options.includes(v));
    if (outside !== undefined) others[q.id] = outside;
    const held = values.map((v) => (v === outside ? OTHER : v));
    answers[q.id] = q.kind === "checkboxes" ? held : held[0]!;
  }
  return { answers, others };
}

export function RsvpFiller({ rsvp }: { rsvp: RsvpView }) {
  const [start] = useState(() => startingFrom(rsvp));
  const [attending, setAttending] = useState<boolean | null>(rsvp.attending);
  const [answers, setAnswers] = useState<IntakeAnswers>(start.answers);
  const [others, setOthers] = useState<Record<string, string>>(start.others);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"yes" | "no" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(rsvp.submittedAt);
  const [justSaved, setJustSaved] = useState(false);
  const questions = rsvp.form.questions;

  function payload(): IntakeAnswers {
    const out: IntakeAnswers = {};
    for (const q of questions) {
      if (isDietaryQuestion(q)) {
        for (const key of Object.values(DIETARY_KEYS)) if (answers[key] !== undefined) out[key] = answers[key]!;
        continue;
      }
      const a = answers[q.id];
      if (a === undefined) continue;
      const other = (others[q.id] ?? "").trim();
      out[q.id] = Array.isArray(a) ? a.map((v) => (v === OTHER ? other : v)).filter(Boolean) : a === OTHER ? other : a;
    }
    return out;
  }

  /** Saves only whether they are coming, the moment they say. */
  async function answer(coming: boolean) {
    setBusy(coming ? "yes" : "no");
    setError(null);
    setJustSaved(false);
    try {
      const res = await fetch(`/api/events/${rsvp.eventId}/rsvp/me`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attending: coming }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      setAttending(coming);
      setSavedAt(new Date().toISOString());
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setJustSaved(false);
    const out = payload();
    const unanswered = questions.filter((q) => {
      const a = out[q.id];
      return q.required && (a === undefined || (Array.isArray(a) ? a.length === 0 : a.trim() === ""));
    });
    const unwritten = questions.filter((q) => unwrittenOther(q, out));
    const wrong = [...unanswered, ...unwritten];
    setMissing(new Set(wrong.map((q) => q.id)));
    if (wrong.length > 0) {
      setError(ERRORS.required!);
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const res = await fetch(`/api/events/${rsvp.eventId}/rsvp/me`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attending: true, answers: out }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (body?.questionId) setMissing(new Set([body.questionId]));
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      setSavedAt(new Date().toISOString());
      setJustSaved(true);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const choice = (
    <div className="flex flex-wrap items-center gap-3 px-5 py-4">
      <Button type="button" variant="brand" disabled={busy !== null} onClick={() => void answer(true)}>
        {busy === "yes" && <Loader2 className="animate-spin" />}
        Yes, I will attend
      </Button>
      <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void answer(false)}>
        {busy === "no" && <Loader2 className="animate-spin" />}
        No, I can&apos;t attend
      </Button>
    </div>
  );

  return (
    <motion.form variants={staggerParent(0.05)} initial="hidden" animate="show" onSubmit={submit} noValidate className="space-y-6">
      <motion.div variants={riseChild} className="space-y-1.5">
        <h1 className="text-3xl font-medium tracking-tight">{rsvp.name}</h1>
        <p className="text-sm text-muted-foreground">
          {[formatDays(rsvp.startDate, rsvp.endDate), rsvp.location].filter(Boolean).join(" · ")}
        </p>
      </motion.div>

      <fieldset disabled={!rsvp.open || busy !== null} className="min-w-0 space-y-6">
        <motion.div variants={riseChild} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
          {(rsvp.form.introduction || savedAt || !rsvp.open) && (
            <div className="space-y-3 px-5 py-4 text-sm leading-relaxed">
              {rsvp.form.introduction && (
                <p className="whitespace-pre-line">
                  <Rich text={rsvp.form.introduction} />
                </p>
              )}
              {!rsvp.open ? (
                <p className="text-muted-foreground">
                  The RSVP is closed{attending === null ? "." : `; your answer was that you are ${attending ? "" : "not "}coming.`}
                </p>
              ) : (
                savedAt && <p className="text-muted-foreground">Answered {formatWhen(savedAt)}. Change anything below and save again.</p>
              )}
            </div>
          )}

          {rsvp.open && attending === null && choice}

          {rsvp.open && attending === false && (
            <div className="space-y-3 px-5 py-4">
              <p role="status" className="flex items-center gap-2 text-sm font-medium">
                <CheckCircle2 className="size-4 text-brand" />
                You can&apos;t attend
              </p>
              <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void answer(true)}>
                {busy === "yes" && <Loader2 className="animate-spin" />}
                Yes, I will attend after all
              </Button>
            </div>
          )}

          {attending &&
            questions.map((q) => (
              <fieldset key={q.id} className={cn("space-y-3 px-5 py-4", missing.has(q.id) && "bg-destructive/5")}>
                <legend className="sr-only">{q.title}</legend>
                <div className="space-y-1">
                  <p className="text-sm font-medium" aria-hidden>
                    {q.title}
                    {q.required && <span className="text-destructive"> *</span>}
                  </p>
                  {q.description && <p className="text-sm whitespace-pre-line text-muted-foreground">{q.description}</p>}
                  {q.sensitive && (
                    <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Lock className="size-3" />
                      Only the event&apos;s admins see this answer
                    </p>
                  )}
                </div>
                {isDietaryQuestion(q) ? (
                  <DietaryChecklist title={q.title} answers={answers} onChange={(patch) => setAnswers((a) => ({ ...a, ...patch }))} />
                ) : (
                  <Answer
                    question={q}
                    value={answers[q.id]}
                    other={others[q.id] ?? ""}
                    onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))}
                    onOther={(v) => setOthers((o) => ({ ...o, [q.id]: v }))}
                  />
                )}
                {missing.has(q.id) && (
                  <p className="text-xs text-destructive">
                    {isDietaryQuestion(q) ? "Write in what your other need is." : "This question needs an answer."}
                  </p>
                )}
              </fieldset>
            ))}
        </motion.div>

        {error && (
          <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
            {error}
          </motion.p>
        )}

        {rsvp.open && attending && (
          <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="brand" disabled={busy !== null}>
              {busy === "save" ? <Loader2 className="animate-spin" /> : savedAt ? <Save /> : <Send />}
              {savedAt ? "Save changes" : "Submit"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void answer(false)}>
              {busy === "no" && <Loader2 className="animate-spin" />}I can&apos;t attend
            </Button>
            {justSaved && (
              <span role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 text-brand" />
                Your answers are saved.
              </span>
            )}
          </motion.div>
        )}
      </fieldset>
    </motion.form>
  );
}
