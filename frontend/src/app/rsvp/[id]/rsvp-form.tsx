"use client";

/**
 * An RSVP as someone on the roster answers it: whether they are coming, and
 * if they are, the event's questions, starting from what they last saved.
 * Each save is kept; the latest is their answer.
 */

import { useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Loader2, Lock, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { EventQuestion } from "@/db/schema";
import { HAS_OPTIONS, type IntakeAnswers } from "@/lib/logistics/intake-values";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Answer, OTHER, Rich } from "../../intake/registration/intake-form";
import { formatWhen } from "../../(app)/cohort-settings/format";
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(rsvp.submittedAt);
  const questions = rsvp.form.questions;

  function payload(): IntakeAnswers {
    const out: IntakeAnswers = {};
    for (const q of questions) {
      const a = answers[q.id];
      if (a === undefined) continue;
      const other = (others[q.id] ?? "").trim();
      out[q.id] = Array.isArray(a) ? a.map((v) => (v === OTHER ? other : v)).filter(Boolean) : a === OTHER ? other : a;
    }
    return out;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (attending === null) return;
    const out = attending ? payload() : {};
    if (attending) {
      const unanswered = questions.filter((q) => {
        const a = out[q.id];
        return q.required && (a === undefined || (Array.isArray(a) ? a.length === 0 : a.trim() === ""));
      });
      setMissing(new Set(unanswered.map((q) => q.id)));
      if (unanswered.length > 0) {
        setError(ERRORS.required!);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${rsvp.eventId}/rsvp/me`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attending, answers: out }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (body?.questionId) setMissing(new Set([body.questionId]));
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      setSavedAt(new Date().toISOString());
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <motion.form variants={staggerParent(0.05)} initial="hidden" animate="show" onSubmit={submit} className="space-y-6">
      <motion.div variants={riseChild} className="space-y-1.5">
        <h1 className="text-2xl font-medium tracking-tight">{rsvp.name}</h1>
        <p className="text-sm text-muted-foreground">
          {[formatDays(rsvp.startDate, rsvp.endDate), rsvp.location].filter(Boolean).join(" · ")}
          {savedAt && <>, answered {formatWhen(savedAt)}</>}
        </p>
      </motion.div>

      {rsvp.form.introduction && (
        <motion.p variants={riseChild} className="text-sm whitespace-pre-line">
          <Rich text={rsvp.form.introduction} />
        </motion.p>
      )}

      {!rsvp.open && (
        <motion.p variants={riseChild} className="rounded-xl border px-4 py-3 text-sm text-muted-foreground">
          The RSVP is closed{rsvp.attending === null ? "." : `; your answer was that you are ${rsvp.attending ? "" : "not "}coming.`}
        </motion.p>
      )}

      <fieldset disabled={!rsvp.open || busy} className="min-w-0 space-y-6">
        <motion.div variants={riseChild} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
          <section className="space-y-2 px-5 py-4">
            <h2 className="text-sm font-medium">
              Are you coming? <span className="text-destructive">*</span>
            </h2>
            <div className="flex gap-2">
              {[true, false].map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  aria-pressed={attending === v}
                  onClick={() => setAttending(v)}
                  className={cn(
                    "rounded-md border px-4 py-1.5 text-sm transition-colors",
                    attending === v ? "border-brand bg-brand/10 font-medium" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {v ? "Yes" : "No"}
                </button>
              ))}
            </div>
          </section>

          {attending &&
            questions.map((q) => (
              <section key={q.id} className={cn("space-y-2 px-5 py-4", missing.has(q.id) && "bg-destructive/5")}>
                <div className="space-y-0.5">
                  <h2 className="text-sm font-medium">
                    {q.title}
                    {q.required && <span className="text-destructive"> *</span>}
                  </h2>
                  {q.description && <p className="text-xs whitespace-pre-line text-muted-foreground">{q.description}</p>}
                  {q.sensitive && (
                    <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Lock className="size-3" />
                      Only the event&apos;s admins see this answer
                    </p>
                  )}
                </div>
                <Answer
                  question={q}
                  value={answers[q.id]}
                  other={others[q.id] ?? ""}
                  onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))}
                  onOther={(v) => setOthers((o) => ({ ...o, [q.id]: v }))}
                />
              </section>
            ))}
        </motion.div>

        {error && (
          <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
            {error}
          </motion.p>
        )}

        {rsvp.open && (
          <motion.div variants={riseChild} className="flex items-center gap-3">
            <Button type="submit" variant="brand" disabled={attending === null || busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Send />}
              {savedAt ? "Update my answer" : "Send"}
            </Button>
            {savedAt && !busy && !error && (
              <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4 text-emerald-600" />
                Saved
              </span>
            )}
          </motion.div>
        )}
      </fieldset>
    </motion.form>
  );
}
