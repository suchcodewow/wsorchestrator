"use client";

/**
 * An RSVP as someone on the roster answers it, laid out as the bootcamp
 * registration forms are: the event's instructions first, then the tracks they
 * are on with their dates and whether each is required of them, each answered
 * yes or no, or one button for yes to all of them. Someone attending a track Harness books a hotel for may say they
 * are local and need none; the days are the tracks'. Whoever attends any then
 * answers the dietary checklist every RSVP asks and the event's questions,
 * starting from what they last saved. Each save is kept; the latest is their
 * answer. Someone who declines a required track says why.
 */

import { useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Loader2, Lock, Save, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FloatingTextarea } from "@/components/ui/floating-field";
import { EVENT_LIMITS, type EventQuestion } from "@/db/schema";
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
  tracks: { id: string; name: string; startDate: string; endDate: string; hotel: boolean; attendance: "required" | "optional" }[];
  /** Whether Harness books a hotel for any of them. */
  hotel: boolean;
  /** The tracks they will attend, as last saved. */
  trackIds: string[];
  local: boolean;
  form: { introduction: string; questions: EventQuestion[] };
  /** Whether they are required, and so say why if they decline a required track. */
  required: boolean;
  attending: boolean | null;
  declineReason: string;
  answers: IntakeAnswers;
  hotelArrival: string | null;
  hotelDeparture: string | null;
  /** The days an organizer set for them, which they cannot change here. */
  hotelSet: { arrival: string; departure: string } | null;
  submittedAt: string | null;
};

const ERRORS: Record<string, string> = {
  required: "Answer every question marked with *.",
  not_an_option: "One of your answers is not one the form offers. The form may have changed: reload the page.",
  not_a_name: "Give a first name only: letters, with no spaces.",
  not_on_roster: "You are no longer on this event's list.",
  unknown_track: "A track was removed. Reload the page.",
  reason_required: "Say why you can't attend.",
  unanswered: "Answer yes or no for each track.",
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
  /** Each track they said yes (true) or no (false) to; absent until answered. */
  const [said, setSaid] = useState<Record<string, boolean>>(() =>
    rsvp.attending === null ? {} : Object.fromEntries(rsvp.tracks.map((t) => [t.id, rsvp.trackIds.includes(t.id)])),
  );
  const [local, setLocal] = useState(rsvp.local);
  const [answers, setAnswers] = useState<IntakeAnswers>(start.answers);
  const [others, setOthers] = useState<Record<string, string>>(start.others);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(rsvp.submittedAt);
  const [justSaved, setJustSaved] = useState(false);
  /** Why someone can't attend a track required of them. */
  const [reason, setReason] = useState(rsvp.declineReason);
  const questions = rsvp.form.questions;
  /** With no tracks to pick from, they are attending or not by answering at all. */
  const picked = rsvp.tracks.filter((t) => said[t.id] === true).map((t) => t.id);
  const attending = rsvp.tracks.length === 0 || picked.length > 0;
  const allPicked = rsvp.tracks.length > 0 && picked.length === rsvp.tracks.length;
  const unanswered = rsvp.tracks.some((t) => said[t.id] === undefined);
  const needsHotel = rsvp.tracks.some((t) => t.hotel && said[t.id] === true);
  const mustSayWhy = rsvp.tracks.some((t) => t.attendance === "required" && said[t.id] === false);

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

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setJustSaved(false);
    if (unanswered) {
      setError(ERRORS.unanswered!);
      return;
    }
    const out = attending ? payload() : {};
    const blank = attending
      ? questions.filter((q) => {
          const a = out[q.id];
          return q.required && (a === undefined || (Array.isArray(a) ? a.length === 0 : a.trim() === ""));
        })
      : [];
    const unwritten = attending ? questions.filter((q) => unwrittenOther(q, out)) : [];
    const wrong = [...blank, ...unwritten];
    setMissing(new Set(wrong.map((q) => q.id)));
    if (wrong.length > 0) {
      setError(ERRORS.required!);
      return;
    }
    if (mustSayWhy && reason.trim() === "") {
      setError(ERRORS.reason_required!);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${rsvp.eventId}/rsvp/me`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attending,
          ...(rsvp.tracks.length > 0 && { tracks: picked }),
          local: needsHotel && local,
          answers: out,
          ...(mustSayWhy && { declineReason: reason.trim() }),
        }),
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
      setBusy(false);
    }
  }

  return (
    <motion.form variants={staggerParent(0.05)} initial="hidden" animate="show" onSubmit={submit} noValidate className="space-y-6">
      <motion.div variants={riseChild} className="space-y-1.5">
        <h1 className="text-3xl font-medium tracking-tight">{rsvp.name}</h1>
        <p className="text-sm text-muted-foreground">
          {[formatDays(rsvp.startDate, rsvp.endDate), rsvp.location.replace(/_/g, " ")].filter(Boolean).join(" · ")}
        </p>
      </motion.div>

      <fieldset disabled={busy} className="min-w-0 space-y-6">
        <motion.div variants={riseChild} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
          {(rsvp.form.introduction || savedAt) && (
            <div className="space-y-3 px-5 py-4 text-sm leading-relaxed">
              {rsvp.form.introduction && (
                <p className="whitespace-pre-line">
                  <Rich text={rsvp.form.introduction} />
                </p>
              )}
              {savedAt && <p className="text-muted-foreground">Answered {formatWhen(savedAt)}. Change anything below and save again.</p>}
            </div>
          )}

          {rsvp.tracks.length > 0 && (
            <fieldset className="space-y-3 px-5 py-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <legend className="font-medium">
                  Please RSVP for each track. If you decline a required track, please provide your reason.
                </legend>
                {rsvp.tracks.length > 1 && (
                  <Button
                    type="button"
                    size="sm"
                    variant={allPicked ? "brand" : "outline"}
                    onClick={() => setSaid(Object.fromEntries(rsvp.tracks.map((t) => [t.id, true])))}
                  >
                    {allPicked && <CheckCircle2 />}
                    I&apos;ll attend all events
                  </Button>
                )}
              </div>
              <ul className="space-y-3">
                {rsvp.tracks.map((t) => (
                  <li key={t.id}>
                    <fieldset className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                      <legend className="sr-only">{t.name}</legend>
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        {t.name}
                        {t.attendance === "required" ? (
                          <span className="text-xs font-medium text-orange-600 dark:text-orange-400">Required</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Optional</span>
                        )}
                        <span className="text-muted-foreground tabular-nums">{formatDays(t.startDate, t.endDate)}</span>
                      </span>
                      <span className="flex items-center gap-4">
                        {([true, false] as const).map((yes) => (
                          <label key={String(yes)} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="radio"
                              name={`track-${t.id}`}
                              checked={said[t.id] === yes}
                              onChange={() => setSaid((s) => ({ ...s, [t.id]: yes }))}
                              className="size-4 accent-brand"
                            />
                            {yes ? "Yes" : "No"}
                          </label>
                        ))}
                      </span>
                    </fieldset>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}

          {mustSayWhy && (
            <div className="px-5 py-4">
              <FloatingTextarea
                id="rsvp-reason"
                label="Why can't you attend? *"
                value={reason}
                maxLength={EVENT_LIMITS.declineReason}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={error === ERRORS.reason_required}
              />
            </div>
          )}

          {needsHotel &&
            (rsvp.hotelSet ? (
              <p className="px-5 py-4 text-sm">
                Your hotel is booked from {formatDays(rsvp.hotelSet.arrival, rsvp.hotelSet.departure).replace(" – ", " to ")}. Ask the
                organizers to change it.
              </p>
            ) : (
              <div className="px-5 py-4">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} className="size-4 accent-brand" />
                  I&apos;m local for this event - no hotel needed
                </label>
              </div>
            ))}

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

        <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="brand" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : savedAt ? <Save /> : <Send />}
            {savedAt ? "Save changes" : "Submit"}
          </Button>
          {justSaved && (
            <span role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-brand" />
              Your answers are saved.
            </span>
          )}
        </motion.div>
      </fieldset>
    </motion.form>
  );
}
