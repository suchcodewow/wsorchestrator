"use client";

/**
 * Everything Assessments sees behind a person's INT and BTC: each class's
 * overall feedback and exams first, then each assessment, with every
 * criterion's score and comment and both feedback boxes, each closed until
 * opened.
 * With Edit on, each opens to a form and an Assessments Administrator corrects
 * any of it in place; every form saves itself a moment after a change, and
 * Close saves whatever is still waiting. One with no criteria, as the old bootcamp history left, has its
 * score set directly. A Participation assessment's score is set by hand on
 * four buttons, never from its marks; the running bootcamp's shows its marks
 * too, and with Edit on they move as they do in the popup.
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AiCommentsButton } from "@/components/ai-comments-button";
import { ParticipationMarks } from "@/components/participation/participation-dialog";
import { FloatingField, FloatingTextarea } from "@/components/ui/floating-field";
import { Textarea } from "@/components/ui/textarea";
import { BOOTCAMP_EXAM, BOOTCAMP_PG, BOOTCAMP_SCORE, EVALS_ASSESSMENT_LIMITS } from "@/db/schema";
import { DEFAULT_PARTICIPATION_SCORE } from "@/lib/evals/participation-values";
import {
  CONSTRUCTIVE_REQUIRED_NOTE,
  CRITERION_SCORES,
  POSITIVE_REQUIRED_NOTE,
  STAGE_LABELS,
  averageScore,
  requiredFeedback,
  wholeScore,
} from "@/lib/evals/assessment-values";
import type { TrackFilter } from "@/lib/list-specs";
import {
  countsPg,
  examAverage,
  formatRanked,
  pgPending,
  unweightedScore,
  weightedScore,
  type OverallSide,
  type ReleaseStage,
} from "@/lib/reporting/bootcamp-values";
import { cn } from "@/lib/utils";
import { formatDate, formatScore, formatWhen } from "@/lib/format-values";
import { Field } from "../class-card";
import type { ViewReview, ViewSubmission } from "./person-view";

const SAVE_ERRORS: Record<string, string> = {
  conflict: "Someone changed this since the page loaded. Reload to see their version.",
  feedback_required: "This average needs the feedback marked required.",
  invalid: "Something here isn't valid; check each field.",
  not_found: "This has been removed.",
};

/**
 * Saves `body` to `url`, keeping the error to show, if any. It returns the
 * `updatedAt` the server gave the saved version, which the next save revises,
 * or null when it failed; the page's data reloads when editing closes.
 */
function useSave() {
  const [error, setError] = useState<string | null>(null);

  async function save(url: string, body: unknown, method: "PATCH" | "PUT" = "PATCH"): Promise<string | null> {
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const { error: code } = (await res.json().catch(() => ({}))) as { error?: string };
        setError((code && SAVE_ERRORS[code]) || `Could not save (${res.status})`);
        return null;
      }
      const out = (await res.json().catch(() => ({}))) as { submission?: { updatedAt?: string }; review?: { updatedAt?: string } };
      return out.submission?.updatedAt ?? out.review?.updatedAt ?? null;
    } catch {
      setError("Could not save");
      return null;
    }
  }

  return { save, error };
}

/** A form with unsaved changes: whether they can be saved as they stand, and how. */
type PendingEdit = { valid: boolean; save: () => Promise<boolean> };

const EditRegistry = createContext<((id: string, edit: PendingEdit | null) => void) | null>(null);

/**
 * The Administration View's forms save themselves; each with changes still
 * waiting registers here, and `saveAll`, which Close runs, saves each in turn.
 * A form that cannot be saved as it stands holds up closing.
 */
export function useEditSession() {
  const router = useRouter();
  const [edits, setEdits] = useState<Record<string, PendingEdit>>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const register = useCallback((id: string, edit: PendingEdit | null) => {
    setEdits((all) => {
      if (!edit && !(id in all)) return all;
      const next = { ...all };
      if (edit) next[id] = edit;
      else delete next[id];
      return next;
    });
  }, []);

  async function saveAll(): Promise<boolean> {
    const list = Object.values(edits);
    if (list.some((e) => !e.valid)) {
      setProblem("Some changes can't be saved yet; check the fields marked in each.");
      return false;
    }
    setSaving(true);
    setProblem(null);
    let failed = 0;
    for (const edit of list) if (!(await edit.save())) failed++;
    setSaving(false);
    router.refresh();
    if (failed > 0) {
      setProblem(`${failed} of ${list.length} could not be saved; each says why.`);
      return false;
    }
    return true;
  }

  return { register, changed: Object.keys(edits).length, saving, problem, saveAll, clearProblem: () => setProblem(null) };
}

export const EditSessionProvider = EditRegistry.Provider;

/** How long after the last change a form saves itself. */
const AUTOSAVE_MS = 800;

/**
 * Tells the edit session whether this form has changes, and saves them
 * `AUTOSAVE_MS` after the last one, while they are valid; Close saves any
 * still waiting. `save` is read when it runs, so it may change every render,
 * and `snapshot` names the form's current values, so a change restarts the
 * wait. One save runs at a time per form, and one that failed is not retried
 * until something changes again.
 */
function usePendingEdit(
  id: string,
  changed: boolean,
  valid: boolean,
  snapshot: string,
  save: () => Promise<boolean>,
  immediateRef?: { current: boolean },
) {
  const router = useRouter();
  const register = useContext(EditRegistry);
  const saveRef = useRef(save);
  const running = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    saveRef.current = save;
  });
  const run = useCallback(async (): Promise<boolean> => {
    while (running.current) await running.current;
    const now = saveRef.current();
    running.current = now.finally(() => {
      running.current = null;
    });
    return now;
  }, []);
  useEffect(() => {
    if (!register) return;
    register(id, changed ? { valid, save: run } : null);
    return () => register(id, null);
  }, [register, id, changed, valid, run]);
  useEffect(() => {
    if (!changed || !valid) return;
    // A pick on buttons has nothing more to wait for, so it saves at once and the page's scores recalculate.
    const now = immediateRef?.current === true;
    if (immediateRef) immediateRef.current = false;
    const timer = setTimeout(
      () =>
        void run().then((ok) => {
          if (ok && now) router.refresh();
        }),
      now ? 0 : AUTOSAVE_MS,
    );
    return () => clearTimeout(timer);
  }, [changed, valid, snapshot, run, immediateRef, router]);
}

/** The later of two `updatedAt` versions, which is the one a save must revise. */
function latestVersion(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return a ?? b;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/**
 * A class's assessments as saved, Participation left out, their plain mean,
 * its Participation score, and its weighted and unweighted scores, as the
 * lists and the manager's view work them out.
 */
function classScores(items: ViewSubmission[], review: ViewReview | null, track: TrackFilter | null) {
  const counted = items.filter((s) => s.builtIn === null && s.averageScore !== null);
  const scored = counted.map((s) => s.averageScore!);
  const pgPoints = review?.pgPoints ?? null;
  const parts = {
    assessments: counted.map((s) => ({ score: s.averageScore!, weight: s.weight })),
    entrance: review?.entranceExam ?? null,
    exit: review?.exitExam ?? null,
    pgPoints,
    topPg: review?.topPg ?? null,
    withPg: countsPg(items[0]!.stage, track, pgPoints),
    // A class's scores are final once it is released.
    final: items.some((s) => s.released),
  };
  return {
    scored,
    average: averageScore(scored),
    participation: items.find((s) => s.builtIn === "participation")?.averageScore ?? null,
    weighted: weightedScore(parts),
    unweighted: unweightedScore(parts),
    pgCounts: parts.withPg,
    pending: pgPending(parts),
  };
}

/** One card per class someone was assessed in: INT before BTC, each newest bootcamp first, as fetched. */
export function SubmissionGroups({
  personKey,
  track,
  submissions,
  reviews,
  editing,
}: {
  personKey: string;
  track: TrackFilter | null;
  submissions: ViewSubmission[];
  reviews: ViewReview[];
  editing: boolean;
}) {
  const groups: { key: string; first: ViewSubmission; items: ViewSubmission[] }[] = [];
  const ordered = [...submissions.filter((s) => s.stage === "intermediate"), ...submissions.filter((s) => s.stage !== "intermediate")];
  for (const s of ordered) {
    const key = `${s.bootcamp.id}:${s.stage}`;
    const group = groups.find((g) => g.key === key);
    if (group) group.items.push(s);
    else groups.push({ key, first: s, items: [s] });
  }

  // Once they have been to INT, their BTC is history: its cards start closed.
  const atIntermediate = submissions.some((s) => s.stage === "intermediate");

  return (
    <>
      {groups.map(({ key, first, items }) => (
        <ClassGroup
          key={key}
          personKey={personKey}
          track={track}
          first={first}
          items={items}
          review={reviews.find((r) => r.bootcampId === first.bootcamp.id && r.stage === first.stage) ?? null}
          editing={editing}
          collapsible={atIntermediate && first.stage === "bootcamp"}
        />
      ))}
    </>
  );
}

/**
 * One class at one bootcamp: its review, then each assessment. A collapsible
 * one starts closed, showing only its overall score, the exams counted as in
 * the manager's view; closed, its forms stay in the page with what was typed.
 */
function ClassGroup({
  personKey,
  track,
  first,
  items,
  review,
  editing,
  collapsible,
}: {
  personKey: string;
  track: TrackFilter | null;
  first: ViewSubmission;
  items: ViewSubmission[];
  review: ViewReview | null;
  editing: boolean;
  collapsible: boolean;
}) {
  const [open, setOpen] = useState(!collapsible);
  const { scored, average, participation, weighted, unweighted, pgCounts, pending } = classScores(items, review, track);
  const bodyId = `class-${first.bootcamp.id}-${first.stage}`;
  const toggle = () => setOpen((was) => !was);

  return (
    <div className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div
        onClick={collapsible ? toggle : undefined}
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 px-5 py-3",
          collapsible && "cursor-pointer transition-colors hover:bg-muted/30",
        )}
      >
        <div className="flex items-start gap-2">
          {collapsible && (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              aria-label={`${STAGE_LABELS[first.stage]} details`}
              onClick={(ev) => {
                ev.stopPropagation();
                toggle();
              }}
              className="-mx-1 mt-1 cursor-pointer rounded-md px-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
            </button>
          )}
          <div className="space-y-0.5">
            <h4 className="font-medium">
              {STAGE_LABELS[first.stage]} · {formatDate(first.bootcamp.startDate)}
            </h4>
            {open && (
              <p className="text-xs text-muted-foreground">
                {STAGE_LABELS[first.stage]} average {formatScore(average)} over {scored.length}{" "}
                {scored.length === 1 ? "assessment" : "assessments"} · unweighted {formatRanked(unweighted)} · Participation{" "}
                {formatRanked(participation)}, in neither · {pgCounts ? "60% assessments, 10% each exam, 20% PG" : "60% assessments, 20% each exam"}
                {pending && " · PG pending: counted without it until the class is released, then as 0"}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {open &&
            (first.released ? (
              <Badge variant="secondary">Released to managers</Badge>
            ) : (
              <Badge variant="outline" className="text-muted-foreground">
                Not released
              </Badge>
            ))}
          <span className="text-xl font-medium tabular-nums" title="The weighted score">
            {formatRanked(weighted)}
            {weighted !== null && <span className="text-sm text-muted-foreground"> / 4</span>}
          </span>
        </div>
      </div>
      <div id={bodyId} hidden={!open} className="divide-y">
        {editing ? (
          <ClassReviewForm
            key="review"
            personKey={personKey}
            bootcampId={first.bootcamp.id}
            stage={first.stage}
            review={review}
            pg={pgCounts || first.stage === "bootcamp"}
            sources={{
              positive: items.some((s) => s.positiveFeedback.trim()),
              constructive: items.some((s) => s.constructiveFeedback.trim()),
            }}
          />
        ) : (
          <ClassReviewRow review={review} pg={pgCounts} />
        )}
        {items.map((s) =>
          editing ? (
            <EditableSubmission key={s.id} submission={s} personKey={personKey} />
          ) : (
            <SubmissionRow key={s.id} submission={s} personKey={personKey} />
          ),
        )}
      </div>
    </div>
  );
}

/** Marks are kept only for the running bootcamp, so only its Participation assessment has any to show. */
const hasMarks = (s: ViewSubmission) => s.builtIn === "participation" && s.bootcamp.status === "active";

function SubmissionHeading({
  submission: s,
  average,
  action,
}: {
  submission: ViewSubmission;
  average: number | null;
  /** Beside the score, such as the buttons that set it. */
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 space-y-0.5">
        <h5 className="font-medium wrap-break-word">{s.assessmentName}</h5>
        <p className="text-xs text-muted-foreground">
          {s.ownerName ?? "Unknown judge"} · {formatWhen(s.updatedAt)}
        </p>
      </div>
      <div className="flex items-center gap-3">
        {action}
        <span className="text-xl font-medium tabular-nums">{formatScore(average)}</span>
      </div>
    </div>
  );
}

/**
 * An assessment's heading, which opens and closes what is behind it. Closed,
 * that stays in the page, so a form keeps whatever has been typed.
 */
function Collapsible({
  submission: s,
  average,
  action,
  open,
  onToggle,
  children,
}: {
  submission: ViewSubmission;
  average: number | null;
  action?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const detailsId = `assessment-${s.id}`;
  return (
    <section>
      <div onClick={onToggle} className="flex cursor-pointer items-start gap-2 px-5 py-4 transition-colors hover:bg-muted/30">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={`${s.assessmentName} details`}
          onClick={(ev) => {
            ev.stopPropagation();
            onToggle();
          }}
          className="-mx-1 mt-0.5 cursor-pointer rounded-md px-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
        </button>
        <div className="min-w-0 flex-1">
          <SubmissionHeading submission={s} average={average} action={action} />
        </div>
      </div>
      <div id={detailsId} hidden={!open} className="space-y-4 px-5 pb-4">
        {children}
      </div>
    </section>
  );
}

/** One assessment, closed until opened; one with nothing behind its heading does not open. */
function SubmissionRow({ submission: s, personKey }: { submission: ViewSubmission; personKey: string }) {
  const [open, setOpen] = useState(false);
  const hasFeedback = Boolean(s.positiveFeedback || s.constructiveFeedback);

  if (s.scores.length === 0 && !hasFeedback && !hasMarks(s)) {
    return (
      <section className="px-5 py-4">
        <SubmissionHeading submission={s} average={s.averageScore} />
      </section>
    );
  }

  return (
    <Collapsible submission={s} average={s.averageScore} open={open} onToggle={() => setOpen((was) => !was)}>
      {hasMarks(s) && open && <ParticipationMarks employeeId={personKey} stage={s.stage} />}
      {s.scores.length > 0 && (
        <ul className="space-y-3">
          {s.scores.map((c) => (
            <li key={c.criterionId} className="space-y-0.5">
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className="min-w-0 wrap-break-word">{c.criterionName}</span>
                <span className="tabular-nums">{c.score}</span>
              </div>
              {c.comment && <p className="whitespace-pre-line text-sm text-muted-foreground wrap-break-word">{c.comment}</p>}
            </li>
          ))}
        </ul>
      )}
      {hasFeedback && (
        <dl className={cn("grid gap-4", (s.scores.length > 0 || hasMarks(s)) && "border-t pt-4")}>
          <Field label="Positive feedback">
            <span className="whitespace-pre-line">{s.positiveFeedback || "—"}</span>
          </Field>
          <Field label="Constructive feedback">
            <span className="whitespace-pre-line">{s.constructiveFeedback || "—"}</span>
          </Field>
        </dl>
      )}
    </Collapsible>
  );
}

/** Holds whether the form is open. A form is never rebuilt while editing, so what is being typed survives each save. */
function EditableSubmission({ submission: s, personKey }: { submission: ViewSubmission; personKey: string }) {
  const [open, setOpen] = useState(false);
  return <SubmissionForm submission={s} personKey={personKey} open={open} onToggle={() => setOpen((was) => !was)} />;
}

function SubmissionForm({
  submission: s,
  personKey,
  open,
  onToggle,
}: {
  submission: ViewSubmission;
  personKey: string;
  open: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const { save, error } = useSave();
  const [scores, setScores] = useState(() => s.scores.map((c) => ({ ...c })));
  const [positive, setPositive] = useState(s.positiveFeedback);
  const [constructive, setConstructive] = useState(s.constructiveFeedback);
  // What was last saved, which changes are measured against, and the version the next save revises.
  const [base, setBase] = useState(() => ({
    scores: s.scores.map((c) => ({ ...c })),
    positive: s.positiveFeedback,
    constructive: s.constructiveFeedback,
    averageScore: s.averageScore,
  }));
  const revised = useRef(s.updatedAt);
  // A blank Participation score shows as a 3 but is only saved once someone picks one.
  const [touched, setTouched] = useState(false);
  const pickedNow = useRef(false);
  // An assessment with no criteria, as the old bootcamp history left, takes its score as typed.
  const direct = s.scores.length === 0;
  // Participation's score is picked by hand on the 1 to 4 buttons, since marks never move it; one still blank is a 3.
  const picked = s.builtIn === "participation";
  const [typed, setTyped] = useState(
    s.averageScore === null ? (picked ? String(DEFAULT_PARTICIPATION_SCORE) : "") : String(s.averageScore),
  );

  const typedScore = Number(typed);
  const typedValid =
    typed.trim() !== "" &&
    Number.isFinite(typedScore) &&
    typedScore >= BOOTCAMP_SCORE.min &&
    typedScore <= BOOTCAMP_SCORE.max &&
    Number(typedScore.toFixed(1)) === typedScore;
  const average = direct ? (typedValid ? typedScore : null) : averageScore(scores.map((c) => c.score));
  const needed = direct || average === null ? null : requiredFeedback(wholeScore(average));
  const missing =
    (direct && !typedValid) || (needed === "positive" && !positive.trim()) || (needed === "constructive" && !constructive.trim());
  const changed =
    positive !== base.positive ||
    constructive !== base.constructive ||
    (direct && touched && typedScore !== base.averageScore) ||
    scores.some((c, i) => c.score !== base.scores[i]!.score || c.comment !== base.scores[i]!.comment);

  usePendingEdit(
    `submission-${s.id}`,
    changed,
    !missing,
    JSON.stringify([scores, positive, constructive, typed]),
    async () => {
      const sent = { scores, positive, constructive, averageScore: direct ? typedScore : base.averageScore };
      const saved = await save(`/api/reporting/bootcamp/submissions/${s.id}`, {
        scores: scores.map(({ criterionId, score, comment }) => ({ criterionId, score, comment })),
        positiveFeedback: positive,
        constructiveFeedback: constructive,
        ...(direct && { averageScore: typedScore }),
        // A mark moved in the popup also saves the assessment, so the page's own version may be the later one.
        revises: latestVersion(revised.current, s.updatedAt),
      });
      if (saved === null) return false;
      revised.current = saved;
      setBase({ ...sent, scores: sent.scores.map((c) => ({ ...c })) });
      return true;
    },
    pickedNow,
  );

  function set(i: number, change: Partial<{ score: number; comment: string }>) {
    setScores((all) => all.map((c, j) => (j === i ? { ...c, ...change } : c)));
  }

  return (
    <Collapsible
      submission={s}
      average={average}
      open={open}
      onToggle={onToggle}
      action={
        picked && (
          <div role="radiogroup" aria-label="Participation score" onClick={(ev) => ev.stopPropagation()} className="flex gap-1.5">
            {CRITERION_SCORES.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={typedScore === n}
                onClick={() => {
                  setTouched(true);
                  pickedNow.current = true;
                  setTyped(String(n));
                }}
                className={cn(
                  "flex size-8 items-center justify-center rounded-md border text-sm font-medium transition-colors",
                  typedScore === n ? "border-brand bg-brand text-brand-foreground" : "border-input bg-field hover:bg-muted/50",
                )}
              >
                {n}
              </button>
            ))}
          </div>
        )
      }
    >
      {hasMarks(s) && open && <ParticipationMarks employeeId={personKey} stage={s.stage} onMoved={() => router.refresh()} />}
      {direct && !picked && (
        <div className="flex justify-end">
          <FloatingField
            id={`score-direct-${personKey}-${s.stage}`}
            label="Score"
            type="number"
            inputMode="decimal"
            min={BOOTCAMP_SCORE.min}
            max={BOOTCAMP_SCORE.max}
            step={0.1}
            value={typed}
            aria-invalid={!typedValid}
            onChange={(e) => {
              setTouched(true);
              setTyped(e.target.value);
            }}
            className="tnum"
            wrapperClassName="w-32 shrink-0"
          />
        </div>
      )}
      <ul className="space-y-4">
        {scores.map((c, i) => (
          <li key={c.criterionId} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-0 text-sm wrap-break-word">{c.criterionName}</span>
              <div role="radiogroup" aria-label={`Score for ${c.criterionName}`} className="flex gap-1.5">
                {CRITERION_SCORES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={c.score === n}
                    onClick={() => {
                      pickedNow.current = true;
                      set(i, { score: n });
                    }}
                    className={cn(
                      "flex size-8 items-center justify-center rounded-md border text-sm font-medium transition-colors",
                      c.score === n ? "border-brand bg-brand text-brand-foreground" : "border-input bg-field hover:bg-muted/50",
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <Textarea
              aria-label={`Comment on ${c.criterionName}`}
              placeholder="Comment (optional)"
              value={c.comment}
              maxLength={EVALS_ASSESSMENT_LIMITS.comment}
              onChange={(e) => set(i, { comment: e.target.value })}
              className="min-h-14"
            />
          </li>
        ))}
      </ul>
      <div className="grid gap-4 border-t pt-4">
        <FeedbackBox
          id={`${s.id}-positive`}
          label="Positive feedback"
          value={positive}
          onChange={setPositive}
          note={needed === "positive" ? POSITIVE_REQUIRED_NOTE : null}
        />
        <FeedbackBox
          id={`${s.id}-constructive`}
          label="Constructive feedback"
          value={constructive}
          onChange={setConstructive}
          note={needed === "constructive" ? CONSTRUCTIVE_REQUIRED_NOTE : null}
        />
      </div>
      {direct && !picked && !typedValid && (
        <p className="text-sm text-muted-foreground">
          Scores run from {BOOTCAMP_SCORE.min} to {BOOTCAMP_SCORE.max}, to one decimal place.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </Collapsible>
  );
}

function FeedbackBox({
  id,
  label,
  value,
  onChange,
  note,
  action,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Set when the average makes this box required. */
  note: string | null;
  /** Beside the label, such as the button that has Claude write it. */
  action?: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      {action && <div className="flex min-h-8 items-center justify-end gap-2">{action}</div>}
      {note && <p className="text-xs text-amber-600 dark:text-amber-500">{note}</p>}
      <FloatingTextarea
        id={id}
        label={note ? `${label} *` : label}
        value={value}
        required={note !== null}
        aria-invalid={note !== null && !value.trim()}
        maxLength={EVALS_ASSESSMENT_LIMITS.feedback}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const percent = (n: number | null) => (n === null ? "—" : `${n}%`);

/** The exams' average; a dash until both are in. */
function ExamAverage({ entrance, exit }: { entrance: number | null; exit: number | null }) {
  return (
    <Field label="Exam average">
      <span className="tabular-nums">{percent(examAverage(entrance, exit))}</span>
    </Field>
  );
}

/** A Bootcamp Sales rep's PG points, and their share of the class's top. */
function PgShown({ points, top }: { points: number | null; top: number | null }) {
  return (
    <Field label="Pipeline Generation">
      <span className="tabular-nums">
        {points === null ? "—" : `${points} ${points === 1 ? "point" : "points"}`}
        {points !== null && top ? <span className="text-muted-foreground"> · {((points / top) * 100).toFixed(2)}% of the top</span> : null}
      </span>
    </Field>
  );
}

/** A class's overall feedback, exams and, with `pg`, PG, as entered. */
function ClassReviewRow({ review, pg }: { review: ViewReview | null; pg: boolean }) {
  return (
    <section className="space-y-3 px-5 py-3">
      <dl className="grid gap-3">
        <Field label="Overall positive feedback">
          <span className="whitespace-pre-line">{review?.positiveFeedback || "—"}</span>
        </Field>
        <Field label="Overall constructive feedback">
          <span className="whitespace-pre-line">{review?.constructiveFeedback || "—"}</span>
        </Field>
        <Field label="Other notes">
          <span className="whitespace-pre-line">{review?.otherNotes || "—"}</span>
        </Field>
      </dl>
      <dl className={cn("grid gap-3", pg ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
        <Field label="Entrance exam">
          <span className="tabular-nums">{percent(review?.entranceExam ?? null)}</span>
        </Field>
        <Field label="Exit exam">
          <span className="tabular-nums">{percent(review?.exitExam ?? null)}</span>
        </Field>
        <ExamAverage entrance={review?.entranceExam ?? null} exit={review?.exitExam ?? null} />
        {pg && <PgShown points={review?.pgPoints ?? null} top={review?.topPg ?? null} />}
      </dl>
    </section>
  );
}

/** What is typed as PG points: null when blank, NaN when it is no number of points to one decimal place. */
function parsePg(typed: string): number | null {
  if (typed.trim() === "") return null;
  const n = Number(typed);
  return Number.isFinite(n) && n >= BOOTCAMP_PG.min && n <= BOOTCAMP_PG.max && Number(n.toFixed(BOOTCAMP_PG.decimals)) === n ? n : NaN;
}

/** What is typed as an exam: null when blank, NaN when it is no percentage to one decimal place. */
function parseExam(typed: string): number | null {
  if (typed.trim() === "") return null;
  const n = Number(typed);
  return Number.isFinite(n) && n >= BOOTCAMP_EXAM.min && n <= BOOTCAMP_EXAM.max && Number(n.toFixed(BOOTCAMP_EXAM.decimals)) === n
    ? n
    : NaN;
}

const SUGGEST_ERRORS: Record<string, string> = {
  no_feedback: "No assessment in this class has feedback on that side to sum up.",
  not_found: "This person was not assessed in this class.",
  unconfigured: "Claude is not set up on this deployment.",
  upstream: "Claude could not write this just now. Try again.",
};

/**
 * A class's overall feedback and both exams, as an administrator enters them,
 * saved as they type. Each feedback box's sparkle has
 * Claude sum up that side of every assessment's saved feedback into the box,
 * for the administrator to edit; it saves like anything typed.
 */
function ClassReviewForm({
  personKey,
  bootcampId,
  stage,
  review,
  pg,
  sources,
}: {
  personKey: string;
  bootcampId: string;
  stage: ReleaseStage;
  review: ViewReview | null;
  /** Whether to ask for PG points: a Bootcamp class, where Sales have them. */
  pg: boolean;
  /** Whether any assessment here has saved feedback on each side. */
  sources: Record<OverallSide, boolean>;
}) {
  const { save, error } = useSave();
  const [writing, setWriting] = useState<OverallSide | null>(null);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [positive, setPositive] = useState(review?.positiveFeedback ?? "");
  const [constructive, setConstructive] = useState(review?.constructiveFeedback ?? "");
  const [notes, setNotes] = useState(review?.otherNotes ?? "");
  const [entranceTyped, setEntranceTyped] = useState(review?.entranceExam == null ? "" : String(review.entranceExam));
  const [exitTyped, setExitTyped] = useState(review?.exitExam == null ? "" : String(review.exitExam));
  const [pgTyped, setPgTyped] = useState(review?.pgPoints == null ? "" : String(review.pgPoints));
  const entrance = parseExam(entranceTyped);
  const exit = parseExam(exitTyped);
  const pgPoints = parsePg(pgTyped);
  const examsValid = !Number.isNaN(entrance) && !Number.isNaN(exit);
  const pgValid = !Number.isNaN(pgPoints);
  const valid = examsValid && pgValid;
  // What was last saved, which changes are measured against, and the version the next save revises.
  const [base, setBase] = useState({
    positive: review?.positiveFeedback ?? "",
    constructive: review?.constructiveFeedback ?? "",
    notes: review?.otherNotes ?? "",
    entrance: review?.entranceExam ?? null,
    exit: review?.exitExam ?? null,
    pgPoints: review?.pgPoints ?? null,
  });
  const revised = useRef(review?.updatedAt ?? null);
  const changed =
    positive !== base.positive ||
    constructive !== base.constructive ||
    notes !== base.notes ||
    entrance !== base.entrance ||
    exit !== base.exit ||
    pgPoints !== base.pgPoints;
  const id = `${bootcampId}-${stage}`;

  usePendingEdit(`review-${id}`, changed, valid, JSON.stringify([positive, constructive, notes, entranceTyped, exitTyped, pgTyped]), async () => {
    const sent = { positive, constructive, notes, entrance, exit, pgPoints };
    const saved = await save(
      `/api/reporting/bootcamp/people/${encodeURIComponent(personKey)}/review`,
      {
        bootcampId,
        stage,
        positiveFeedback: positive,
        constructiveFeedback: constructive,
        otherNotes: notes,
        entranceExam: entrance,
        exitExam: exit,
        pgPoints,
        revises: revised.current,
      },
      "PUT",
    );
    if (saved === null) return false;
    revised.current = saved;
    setBase(sent);
    return true;
  });

  async function suggest(side: OverallSide) {
    setWriting(side);
    setSuggestError(null);
    try {
      const res = await fetch(`/api/reporting/bootcamp/people/${encodeURIComponent(personKey)}/review/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bootcampId, stage, side }),
      });
      const body = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || typeof body.text !== "string") {
        setSuggestError((body.error && SUGGEST_ERRORS[body.error]) || `Could not generate (${res.status})`);
        return;
      }
      (side === "positive" ? setPositive : setConstructive)(body.text);
    } catch {
      setSuggestError("Could not reach the server.");
    } finally {
      setWriting(null);
    }
  }

  const sparkle = (side: OverallSide) => (
    <AiCommentsButton
      pending={writing === side}
      disabled={!sources[side] || (writing !== null && writing !== side)}
      reason={sources[side] ? undefined : `No assessment here has ${side} feedback to sum up`}
      label={`Generate overall ${side} feedback from every assessment`}
      onClick={() => void suggest(side)}
    />
  );

  return (
    <section className="space-y-3 px-5 py-3">
      <FeedbackBox
        id={`${id}-overall-positive`}
        label="Overall positive feedback"
        value={positive}
        onChange={setPositive}
        note={null}
        action={sparkle("positive")}
      />
      <FeedbackBox
        id={`${id}-overall-constructive`}
        label="Overall constructive feedback"
        value={constructive}
        onChange={setConstructive}
        note={null}
        action={sparkle("constructive")}
      />
      {suggestError && (
        <p role="alert" className="text-sm text-destructive">
          {suggestError}
        </p>
      )}
      <FeedbackBox id={`${id}-other-notes`} label="Other notes" value={notes} onChange={setNotes} note={null} />
      <div className={cn("grid gap-3", pg ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
        <ExamInput id={`${id}-entrance`} label="Entrance exam" value={entranceTyped} onChange={setEntranceTyped} />
        <ExamInput id={`${id}-exit`} label="Exit exam" value={exitTyped} onChange={setExitTyped} />
        <dl className="self-end">
          <ExamAverage entrance={examsValid ? entrance : null} exit={examsValid ? exit : null} />
        </dl>
        {pg && (
          <div className="flex items-center gap-1.5">
            <div className="flex-1">
              <FloatingField
                id={`${id}-pg`}
                label="PG points"
                type="number"
                inputMode="decimal"
                min={BOOTCAMP_PG.min}
                max={BOOTCAMP_PG.max}
                step={0.1}
                value={pgTyped}
                aria-invalid={!pgValid}
                onChange={(e) => setPgTyped(e.target.value)}
                className="tnum"
              />
            </div>
          </div>
        )}
      </div>
      {pg && (
        <p className="text-xs text-muted-foreground">
          Pipeline Generation is for Bootcamp Sales reps: their points count 20% of the score, as a share of the class&apos;s top.
        </p>
      )}
      {!examsValid && (
        <p className="text-sm text-muted-foreground">
          Exams run from {BOOTCAMP_EXAM.min} to {BOOTCAMP_EXAM.max}%, to one decimal place.
        </p>
      )}
      {!pgValid && (
        <p className="text-sm text-muted-foreground">
          PG points run from {BOOTCAMP_PG.min} to {BOOTCAMP_PG.max.toLocaleString()}, to one decimal place.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

function ExamInput({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex-1">
        <FloatingField
          id={id}
          label={label}
          type="number"
          inputMode="decimal"
          min={BOOTCAMP_EXAM.min}
          max={BOOTCAMP_EXAM.max}
          step={0.1}
          value={value}
          aria-invalid={Number.isNaN(parseExam(value))}
          onChange={(e) => onChange(e.target.value)}
          className="tnum"
        />
      </div>
      <span className="text-sm text-muted-foreground">%</span>
    </div>
  );
}
