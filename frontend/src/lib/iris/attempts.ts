/**
 * Taking a Diagnostic test. The engine runs here, not in the browser: a taker is
 * sent one question at a time without its answer, posts their choice, and is
 * graded against the bank. A sitting in progress is stored, so leaving and
 * coming back resumes it rather than starting a fresh, rerollable run.
 *
 * Nobody sees their own placement, administrators included, so a sitting is the same
 * for everyone and an administrator can run one to check it. It is recorded for the
 * cohort records and routes training; showing it would turn a starting point into a grade.
 */

import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { irisAttempts, irisParticipants, irisResponses, irisTakers, irisTextAnswers, users, type IrisAttempt } from "@/db/schema";
import {
  ENGINE,
  IDK,
  TYPED,
  confidenceOf,
  drawItem,
  isTextItem,
  placementOf,
  submit,
  type Asked,
  type Confidence,
  type Form,
  type IrisItem,
  type Level,
  type Phase,
} from "@/lib/iris/engine";
import { gradeTextAnswer, type GradeError, type Grader } from "@/lib/iris/grade";
import { canSitPostIntermediate } from "@/lib/iris/participants";
import { ITEMS_BY_ID, approvedCounts, isLive, poolFor } from "@/lib/iris/reviews";
import { textAnswerProblem } from "@/lib/iris/text-answer";
import { OPEN_SUBJECT_KEYS, SUBJECTS, type SubjectKey, type Track } from "@/lib/iris/subjects";
import { canManageIris, canTakeIris, type Access } from "@/lib/roles";

/**
 * What a taker is shown of a question: its wording and options, nothing else.
 * Not even its id, which spells its level ("sdlc-l2-04"): watching that move
 * up or down would tell a taker whether their last answer was right. A typed
 * question has no options, and its key never leaves the server.
 */
export type Question = { kind: "choice" | "text"; stem: string; options: readonly string[] };

/** What a taker is sent: the wording, and the options in the order shown to them. */
export const toQuestion = (item: IrisItem, order: readonly number[] = [0, 1, 2, 3]): Question =>
  isTextItem(item)
    ? { kind: "text", stem: item.stem, options: [] }
    : { kind: "choice", stem: item.stem, options: order.map((i) => item.options[i]!) };

/** The order the next question shows its options in; a typed question has none. */
const orderFor = (item: IrisItem, random: () => number) => (isTextItem(item) ? null : shuffledOrder(random));

export type SittingView = {
  attemptId: string;
  subject: SubjectKey;
  form: Form;
  mode: "live" | "preview";
  /** 1-based number of the question on screen; an answer names it, so one from a stale tab is caught. */
  number: number;
  /** How far through the most questions a sitting can take, 0–100, never past 100. */
  progress: number;
  question: Question;
};

/** A random order for a question's four options, as indexes into A–D. */
export function shuffledOrder(random: () => number = Math.random): number[] {
  const order = [0, 1, 2, 3];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/** Whether the question on screen is still in the bank: one from a bank since replaced is not. */
const onBank = (attempt: Pick<IrisAttempt, "currentItemId">) => attempt.currentItemId !== null && ITEMS_BY_ID.has(attempt.currentItemId);

/** The order the question on screen is shown in; A–D when none was stored. */
const orderOf = (attempt: Pick<IrisAttempt, "optionOrder">) => (attempt.optionOrder?.length === 4 ? attempt.optionOrder : [0, 1, 2, 3]);

function viewOf(attempt: IrisAttempt): SittingView {
  const item = ITEMS_BY_ID.get(attempt.currentItemId!)!;
  const order = orderOf(attempt);
  return {
    attemptId: attempt.id,
    subject: attempt.subject as SubjectKey,
    form: attempt.form as Form,
    mode: attempt.mode as "live" | "preview",
    number: attempt.questions + 1,
    progress: Math.min(100, Math.round((attempt.questions / ENGINE.MAX) * 100)),
    // Each taker sees the options in their own order, so an answer cannot be passed on as a letter.
    question: toQuestion(item, order),
  };
}

/** `unavailable`: has questions, too few approved yet. A subject with no questions yet is not listed at all. */
export type SubjectStatus = "available" | "in_progress" | "completed" | "unavailable";

export type MyIris = {
  track: Track | null;
  form: Form;
  subjects: {
    key: SubjectKey;
    name: string;
    blurb: string | null;
    status: SubjectStatus;
  }[];
  completed: number;
  /** How many subjects have questions, so "3 of 5 done" leaves out the ones still coming. */
  open: number;
};

/**
 * Someone's own view: their track and where they are with each subject.
 * Nobody is told their level here, administrators included, so it reads the same for everyone.
 */
/**
 * The track `userId` is in: the one they chose, else the one an administrator
 * chose on adding them as a Participant, else null.
 */
export async function trackOf(userId: string): Promise<Track | null> {
  const [row] = await db
    .select({ track: sql<string | null>`coalesce(${irisTakers.track}, ${irisParticipants.track})` })
    .from(users)
    .leftJoin(irisTakers, eq(irisTakers.userId, users.id))
    .leftJoin(irisParticipants, eq(irisParticipants.email, sql`lower(${users.email})`))
    .where(eq(users.id, userId));
  return (row?.track as Track | null | undefined) ?? null;
}

export async function myIris(userId: string, form: Form = "A"): Promise<MyIris> {
  const track = await trackOf(userId);
  const sittings = await db
    .select({ subject: irisAttempts.subject, finishedAt: irisAttempts.finishedAt })
    .from(irisAttempts)
    .where(and(eq(irisAttempts.userId, userId), eq(irisAttempts.form, form), eq(irisAttempts.mode, "live")));
  const bySubject = new Map(sittings.map((s) => [s.subject, s]));
  const approved = await approvedCounts(form);

  const subjects = OPEN_SUBJECT_KEYS.map((key) => {
    const sitting = bySubject.get(key);
    const status: SubjectStatus = sitting
      ? sitting.finishedAt
        ? "completed"
        : "in_progress"
      : isLive(approved[key])
        ? "available"
        : "unavailable";
    return { key, name: SUBJECTS[key].name, blurb: SUBJECTS[key].blurb, status };
  });
  return {
    track,
    form,
    subjects,
    completed: subjects.filter((s) => s.status === "completed").length,
    open: subjects.length,
  };
}

export async function setTrack(userId: string, track: Track): Promise<void> {
  await db
    .insert(irisTakers)
    .values({ userId, track, updatedAt: new Date() })
    .onConflictDoUpdate({ target: irisTakers.userId, set: { track, updatedAt: new Date() } });
}

/**
 * - `no_track`      — the taker has not said which track they are in.
 * - `already_taken` — a live sitting of this subject and form is finished.
 * - `not_ready`     — too few approved questions to run it.
 * - `not_enrolled`  — Form C, the retake after Intermediate, for someone Post-Intermediate Auto-Enroll does not cover.
 */
export type StartError = "no_track" | "already_taken" | "not_ready" | "not_enrolled";

/** Starts a sitting, or picks up the one in progress. */
export async function startSitting(
  userId: string,
  subject: SubjectKey,
  form: Form,
  mode: "live" | "preview",
  random: () => number = Math.random,
): Promise<{ ok: true; sitting: SittingView; resumed: boolean } | { ok: false; error: StartError }> {
  if (mode === "live" && !(await trackOf(userId))) return { ok: false, error: "no_track" };
  if (mode === "live" && form === "C" && !(await canSitPostIntermediate(userId))) return { ok: false, error: "not_enrolled" };

  const [open] = await db
    .select()
    .from(irisAttempts)
    .where(
      and(
        eq(irisAttempts.userId, userId),
        eq(irisAttempts.subject, subject),
        eq(irisAttempts.form, form),
        eq(irisAttempts.mode, mode),
        isNull(irisAttempts.finishedAt),
      ),
    );
  if (open && onBank(open)) return { ok: true, sitting: viewOf(open), resumed: true };
  // An open sitting on a question no longer in the bank cannot be resumed: start over.
  if (open) await db.delete(irisAttempts).where(eq(irisAttempts.id, open.id));

  if (mode === "live") {
    const [done] = await db
      .select({ id: irisAttempts.id })
      .from(irisAttempts)
      .where(
        and(eq(irisAttempts.userId, userId), eq(irisAttempts.subject, subject), eq(irisAttempts.form, form), eq(irisAttempts.mode, "live")),
      );
    if (done) return { ok: false, error: "already_taken" };
  }

  const pool = await poolFor(subject, form, mode);
  if (pool.length < ENGINE.MIN) return { ok: false, error: "not_ready" };
  const first = drawItem(pool, [], ENGINE.START, random);
  if (!first) return { ok: false, error: "not_ready" };

  const [created] = await db
    .insert(irisAttempts)
    .values({
      userId,
      subject,
      form,
      mode,
      level: ENGINE.START,
      currentItemId: first.id,
      optionOrder: orderFor(first, random),
      shownAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  // Two tabs starting the same live subject at once: the second finds the first's.
  if (!created) return startSitting(userId, subject, form, mode, random);
  return { ok: true, sitting: viewOf(created), resumed: false };
}

export type SittingMode = "live" | "preview";

/**
 * The sittings `access` may carry on: live ones for a Participant, previews
 * for an Assessments Administrator. Someone no longer a Participant cannot
 * go on with a live sitting they left open.
 */
export function sittingModes(access: Access): SittingMode[] {
  return [...(canTakeIris(access) ? ["live" as const] : []), ...(canManageIris(access) ? ["preview" as const] : [])];
}

const EVERY_MODE: readonly SittingMode[] = ["live", "preview"];

/** Whatever the taker has open on `attemptId`, for a page reload; null for a sitting not in one of `modes`. */
export async function openSitting(
  userId: string,
  attemptId: string,
  modes: readonly SittingMode[] = EVERY_MODE,
): Promise<SittingView | null> {
  const [attempt] = await db
    .select()
    .from(irisAttempts)
    .where(and(eq(irisAttempts.id, attemptId), eq(irisAttempts.userId, userId)));
  return attempt && modes.includes(attempt.mode as SittingMode) && !attempt.finishedAt && onBank(attempt) ? viewOf(attempt) : null;
}

/**
 * - `not_found` — no such sitting of theirs, or not one they may carry on.
 * - `finished`  — it is over.
 * - `stale`     — they answered a question number that is no longer the one on
 *                 screen, from a second tab; `sitting` is the current one.
 * - `invalid_choice` — not one of the options or "I don't know".
 * - `invalid_answer` — a typed answer to a question with options, or one that is
 *                 empty or longer than the box allows.
 * - `grading_failed` — the typed answer could not be graded; nothing was
 *                 recorded, so the taker can send it again. `cause` says why.
 */
export type AnswerError = "not_found" | "finished" | "stale" | "invalid_choice" | "invalid_answer" | "grading_failed";

/** An option's position on screen, -1 for "I don't know", or the words of a typed answer. */
export type Reply = number | { text: string };

export type AnswerResult =
  | { ok: true; done: false; sitting: SittingView }
  | {
      ok: true;
      done: true;
      subject: SubjectKey;
      mode: "live" | "preview";
      questions: number;
      /** Recorded for the cohort records; the answer route never sends it to the one who sat. */
      placement: Level;
      confidence: Confidence;
    }
  | { ok: false; error: AnswerError; sitting?: SittingView; cause?: GradeError };

/** Longest time on one question worth recording; past this the taker walked away. */
const MAX_MS = 60 * 60 * 1000;

export async function answer(
  userId: string,
  attemptId: string,
  number: number,
  reply: Reply,
  random: () => number = Math.random,
  modes: readonly SittingMode[] = EVERY_MODE,
  grade: Grader = gradeTextAnswer,
): Promise<AnswerResult> {
  const typed = typeof reply === "object" ? reply.text.trim() : null;
  const choice = typeof reply === "number" ? reply : TYPED;
  if (typed === null && (!Number.isInteger(choice) || choice < IDK || choice > 3)) return { ok: false, error: "invalid_choice" };
  if (typed !== null && textAnswerProblem(typed)) return { ok: false, error: "invalid_answer" };

  // Which questions it may draw from next is a plain read, made before the
  // lock below. Reading it inside the transaction took a second connection
  // while the first was held, so a handful of answers at once could take
  // every connection in the pool and stall waiting for one more.
  const [sitting] = await db
    .select()
    .from(irisAttempts)
    .where(and(eq(irisAttempts.id, attemptId), eq(irisAttempts.userId, userId)));
  if (!sitting || !modes.includes(sitting.mode as SittingMode)) return { ok: false, error: "not_found" };
  if (sitting.finishedAt || !sitting.currentItemId) return { ok: false, error: "finished" };
  if (!onBank(sitting)) return { ok: false, error: "not_found" };
  if (sitting.questions + 1 !== number) return { ok: false, error: "stale", sitting: viewOf(sitting) };
  const onScreen = ITEMS_BY_ID.get(sitting.currentItemId)!;
  // A typed answer goes only with a typed question; a typed question takes nothing but words or "I don't know".
  if (typed !== null && !isTextItem(onScreen)) return { ok: false, error: "invalid_answer" };
  if (typed === null && isTextItem(onScreen) && choice !== IDK) return { ok: false, error: "invalid_choice" };

  // Graded before the lock, as the pool is read: a taker can wait seconds on
  // Claude, and nothing is held meanwhile. "I don't know" is never sent. A
  // grade that fails records nothing, so the taker sends the same words again.
  let graded: { correct: boolean; row: Omit<typeof irisTextAnswers.$inferInsert, "attemptId" | "seq"> } | null = null;
  if (typed !== null && isTextItem(onScreen)) {
    const result = await grade(onScreen, typed);
    if (!result.ok) return { ok: false, error: "grading_failed", cause: result.error };
    const { correct, matched, confidence, reason } = result.grade;
    graded = {
      correct,
      row: {
        answer: typed,
        keyVersion: onScreen.key.keyVersion,
        model: result.model,
        gradedCorrect: correct,
        matched,
        confidence,
        reason,
        // A grade Claude was unsure of counts, so the test goes on, and waits for someone to check it.
        // A preview is nobody's record, so its grades are never queued.
        reviewStatus: confidence === "low" && sitting.mode === "live" ? "pending" : null,
      },
    };
  }

  const pool = await poolFor(sitting.subject as SubjectKey, sitting.form as Form, sitting.mode as "live" | "preview");

  // The lock is on this one sitting only, so two tabs cannot record two
  // answers to one question; other takers are never waiting on it.
  return db.transaction(async (tx) => {
    const [attempt] = await tx
      .select()
      .from(irisAttempts)
      .where(and(eq(irisAttempts.id, attemptId), eq(irisAttempts.userId, userId)))
      .for("update");
    if (!attempt) return { ok: false, error: "not_found" };
    if (attempt.finishedAt || !attempt.currentItemId) return { ok: false, error: "finished" };
    if (!onBank(attempt)) return { ok: false, error: "not_found" };
    // Another tab may have answered while this one was being graded.
    if (attempt.questions + 1 !== number || attempt.currentItemId !== onScreen.id) {
      return { ok: false, error: "stale", sitting: viewOf(attempt) };
    }

    const item = onScreen;
    // `choice` is a position on screen; the original option it shows is what is graded and stored.
    const original = graded ? TYPED : choice === IDK ? IDK : orderOf(attempt)[choice]!;
    const correct = graded ? graded.correct : original !== IDK && !isTextItem(item) && original === item.answer;
    const history = await tx
      .select({
        id: irisResponses.itemId,
        level: irisResponses.level,
        subtopic: irisResponses.subtopic,
        correct: irisResponses.correct,
        phase: irisResponses.phase,
      })
      .from(irisResponses)
      .where(eq(irisResponses.attemptId, attempt.id))
      .orderBy(asc(irisResponses.seq));
    const asked = history as Asked[];

    const state = {
      level: attempt.level as Level,
      up: attempt.up,
      down: attempt.down,
      phase: attempt.phase as Phase,
      tieLeft: attempt.tieLeft,
    };
    const step = submit(state, asked, item, correct, pool, random);
    const now = new Date();
    const ms = Math.min(MAX_MS, Math.max(0, now.getTime() - (attempt.shownAt?.getTime() ?? now.getTime())));

    await tx.insert(irisResponses).values({
      attemptId: attempt.id,
      seq: asked.length + 1,
      itemId: item.id,
      itemVersion: item.version,
      level: item.level,
      subtopic: item.subtopic,
      choice: original,
      correct,
      ms,
      phase: step.phase,
      answeredAt: now,
    });
    if (graded) await tx.insert(irisTextAnswers).values({ attemptId: attempt.id, seq: asked.length + 1, ...graded.row, gradedAt: now });

    const questions = asked.length + 1;
    const engine = {
      level: step.state.level,
      up: step.state.up,
      down: step.state.down,
      phase: step.state.phase,
      tieLeft: step.state.tieLeft,
      questions,
    };

    if (step.next) {
      const [updated] = await tx
        .update(irisAttempts)
        .set({ ...engine, currentItemId: step.next.id, optionOrder: orderFor(step.next, random), shownAt: now })
        .where(eq(irisAttempts.id, attempt.id))
        .returning();
      return { ok: true, done: false, sitting: viewOf(updated!) };
    }

    const all: Asked[] = [...asked, { id: item.id, level: item.level, subtopic: item.subtopic, correct, phase: step.phase }];
    const placement = placementOf(all);
    const confidence = confidenceOf(all);
    await tx
      .update(irisAttempts)
      .set({
        ...engine,
        currentItemId: null,
        optionOrder: null,
        shownAt: null,
        finishedAt: now,
        placement,
        confidence,
      })
      .where(eq(irisAttempts.id, attempt.id));
    return {
      ok: true,
      done: true,
      subject: attempt.subject as SubjectKey,
      mode: attempt.mode as "live" | "preview",
      questions,
      placement,
      confidence,
    };
  });
}
