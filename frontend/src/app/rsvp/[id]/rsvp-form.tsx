"use client";

/**
 * An RSVP as someone on the roster answers it, laid out as the bootcamp
 * registration forms are: the event's instructions first, then "Yes, I will
 * attend" or "No, I can't attend", with the tracks they are on and their
 * dates always shown. Either is saved the moment it is pressed; someone coming
 * then picks the days they check in and out when Harness books the hotel, and
 * answers the dietary checklist every RSVP asks and the event's questions,
 * starting from what they last saved. Each save is kept; the latest is their
 * answer. Someone required who can't attend says why before it is saved.
 */

import { useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Loader2, Lock, Save, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EVENT_LIMITS, type EventQuestion } from "@/db/schema";
import { DIETARY_KEYS, HAS_OPTIONS, isDietaryQuestion, type IntakeAnswers } from "@/lib/logistics/intake-values";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Answer, DietaryChecklist, OTHER, Rich, unwrittenOther } from "../../intake/registration/intake-form";
import { formatWhen } from "@/lib/format-values";
import { shiftDay } from "@/lib/events/track-dates";
import { formatDays } from "../../(app)/events/format";

export type RsvpView = {
  eventId: string;
  name: string;
  location: string;
  startDate: string;
  endDate: string;
  open: boolean;
  tracks: { name: string; startDate: string; endDate: string }[];
  /** The first check-in and last check-out of the hotel Harness books, or null if it books none. */
  hotel: { from: string; to: string } | null;
  form: { introduction: string; questions: EventQuestion[] };
  /** Whether they are required, and so say why if they can't attend. */
  required: boolean;
  attending: boolean | null;
  declineReason: string;
  answers: IntakeAnswers;
  hotelArrival: string | null;
  hotelDeparture: string | null;
  submittedAt: string | null;
};

/** The hotel's place in `missing`, alongside the questions'. */
const HOTEL = "hotel";

const ERRORS: Record<string, string> = {
  required: "Answer every question marked with *.",
  not_an_option: "One of your answers is not one the form offers. The form may have changed: reload the page.",
  not_a_name: "Give a first name only: letters, with no spaces.",
  closed: "The RSVP has closed.",
  not_on_roster: "You are no longer on this event's list.",
  hotel_dates: "Pick both hotel dates, checking out after you check in, or neither.",
  reason_required: "Say why you can't attend.",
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
  const [arrival, setArrival] = useState(rsvp.hotelArrival ?? "");
  const [departure, setDeparture] = useState(rsvp.hotelDeparture ?? "");
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"yes" | "no" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(rsvp.submittedAt);
  const [justSaved, setJustSaved] = useState(false);
  /** Someone required writing why they can't attend, before it is saved. */
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState(rsvp.declineReason);
  const [savedReason, setSavedReason] = useState(rsvp.declineReason);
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

  /** "No, I can't attend": saved at once, or first asks why of someone required. */
  function decline() {
    setError(null);
    if (rsvp.required) setDeclining(true);
    else void answer(false);
  }

  /** Saves only whether they are coming, the moment they say, with why not from someone required. */
  async function answer(coming: boolean) {
    const why = !coming && rsvp.required ? reason.trim() : "";
    if (!coming && rsvp.required && !why) {
      setError(ERRORS.reason_required!);
      return;
    }
    setBusy(coming ? "yes" : "no");
    setError(null);
    setJustSaved(false);
    try {
      const res = await fetch(`/api/events/${rsvp.eventId}/rsvp/me`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attending: coming, ...(why && { declineReason: why }) }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      setAttending(coming);
      setDeclining(false);
      setSavedReason(why);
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
    const hotelWrong = Boolean(rsvp.hotel) && (!arrival !== !departure || (arrival !== "" && departure <= arrival));
    setMissing(new Set([...wrong.map((q) => q.id), ...(hotelWrong ? [HOTEL] : [])]));
    if (wrong.length > 0) {
      setError(ERRORS.required!);
      return;
    }
    if (hotelWrong) {
      setError(ERRORS.hotel_dates!);
      return;
    }
    const hotelDates =
      rsvp.hotel && arrival ? { hotelArrival: arrival, hotelDeparture: departure } : { hotelArrival: null, hotelDeparture: null };
    setBusy("save");
    setError(null);
    try {
      const res = await fetch(`/api/events/${rsvp.eventId}/rsvp/me`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attending: true, answers: out, ...hotelDates }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (body?.questionId) setMissing(new Set([body.questionId]));
        if (body?.error === "hotel_dates") setMissing(new Set([HOTEL]));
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
      <Button type="button" variant="outline" disabled={busy !== null} onClick={decline}>
        {busy === "no" && <Loader2 className="animate-spin" />}
        No, I can&apos;t attend
      </Button>
    </div>
  );

  const why = (
    <div className="space-y-3 px-5 py-4">
      <label htmlFor="rsvp-reason" className="text-sm font-medium">
        Why can&apos;t you attend? *
      </label>
      <Textarea
        id="rsvp-reason"
        value={reason}
        maxLength={EVENT_LIMITS.declineReason}
        onChange={(e) => setReason(e.target.value)}
        aria-invalid={error === ERRORS.reason_required}
        autoFocus
      />
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="brand" disabled={busy !== null || reason.trim() === ""} onClick={() => void answer(false)}>
          {busy === "no" ? <Loader2 className="animate-spin" /> : <Send />}
          Send
        </Button>
        <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setDeclining(false)}>
          Back
        </Button>
      </div>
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

          {rsvp.tracks.length > 0 && (
            <div className="space-y-1.5 px-5 py-4 text-sm">
              <p className="font-medium">{rsvp.tracks.length === 1 ? "Your track" : "Your tracks"}</p>
              <ul className="space-y-1">
                {rsvp.tracks.map((t, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-x-4">
                    <span>{t.name}</span>
                    <span className="text-muted-foreground tabular-nums">{formatDays(t.startDate, t.endDate)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {rsvp.open && declining && why}

          {rsvp.open && attending === null && !declining && choice}

          {rsvp.open && attending === false && !declining && (
            <div className="space-y-3 px-5 py-4">
              <p role="status" className="flex items-center gap-2 text-sm font-medium">
                <CheckCircle2 className="size-4 text-brand" />
                You can&apos;t attend
              </p>
              {savedReason && <p className="text-sm whitespace-pre-line text-muted-foreground">{savedReason}</p>}
              <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void answer(true)}>
                {busy === "yes" && <Loader2 className="animate-spin" />}
                Yes, I will attend after all
              </Button>
            </div>
          )}

          {attending && rsvp.hotel && (
            <fieldset className={cn("space-y-3 px-5 py-4", missing.has(HOTEL) && "bg-destructive/5")}>
              <legend className="sr-only">Hotel</legend>
              <p className="text-sm font-medium">
                Harness will book the hotel. International attendees can book up to 2 days before the event.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm">
                  <span className="text-muted-foreground">Arrival</span>
                  <Input
                    type="date"
                    value={arrival}
                    min={rsvp.hotel.from}
                    max={shiftDay(rsvp.hotel.to, -1)}
                    onChange={(e) => {
                      setArrival(e.target.value);
                      if (departure && e.target.value && departure <= e.target.value) setDeparture("");
                    }}
                    className="datetime-field tabular-nums"
                  />
                </label>
                <label className="grid gap-1.5 text-sm">
                  <span className="text-muted-foreground">Departure</span>
                  <Input
                    type="date"
                    value={departure}
                    min={arrival ? shiftDay(arrival, 1) : shiftDay(rsvp.hotel.from, 1)}
                    max={rsvp.hotel.to}
                    onChange={(e) => setDeparture(e.target.value)}
                    className="datetime-field tabular-nums"
                  />
                </label>
              </div>
              {missing.has(HOTEL) && <p className="text-xs text-destructive">{ERRORS.hotel_dates}</p>}
            </fieldset>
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
            <Button type="button" variant="ghost" disabled={busy !== null || declining} onClick={decline}>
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
