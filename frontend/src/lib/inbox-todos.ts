/**
 * Everything someone still has to do outside a checklist, gathered for My
 * inbox: an event RSVP they have not answered, a Leader Choice page with people
 * still to decide, the registration form, daily surveys and superlatives they
 * have not filled in, and a Diagnostic test not yet finished. These are the
 * same conditions the Slack reminders act on, read for one person, so nothing
 * is on the list that Slack would not also chase. Each source is read a page
 * at most, and the list is sorted with the dated items first, soonest first.
 */

import "server-only";

import { and, asc, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { eventRoster, eventRsvpResponses, eventTrackLeaders, eventTracks, events } from "@/db/schema";
import { endDate } from "@/lib/events/events";
import { leaderSummary } from "@/lib/events/leader-choice";
import { easternDay } from "@/lib/events/rsvp-reminders";
import { dueParticipants } from "@/lib/iris/reminders";
import { SUBJECTS } from "@/lib/iris/subjects";
import { PAGE_SIZE } from "@/lib/paging";
import { listMyForms } from "@/lib/surveys/my-forms";
import type { InboxTodo } from "@/lib/inbox-todo-values";

/** Events with an RSVP `email` has not answered: on the roster, not excluded or gone, the event not over. */
async function rsvpTodos(email: string, today: string): Promise<InboxTodo[]> {
  const rows = await db
    .select({ id: events.id, name: events.name, startDate: events.startDate, endDate })
    .from(eventRoster)
    .innerJoin(events, eq(events.id, eventRoster.eventId))
    .where(
      and(
        eq(eventRoster.email, email),
        eq(eventRoster.excluded, false),
        eq(eventRoster.left, false),
        eq(events.status, "active"),
        sql`${endDate} >= ${today}`,
        sql`not exists (select 1 from ${eventRsvpResponses} x where x.event_id = ${eventRoster.eventId} and x.email = ${eventRoster.email})`,
      ),
    )
    .orderBy(asc(events.startDate), events.id)
    .limit(PAGE_SIZE);
  return rows.map((e) => ({
    kind: "rsvp",
    id: e.id,
    title: `RSVP to ${e.name}`,
    detail: "Say whether you will attend",
    href: `/rsvp/${e.id}`,
    due: e.startDate,
  }));
}

/** Events not yet started where `email` leads a track and has people in their org still to decide. */
async function leaderTodos(email: string, today: string): Promise<InboxTodo[]> {
  const mine = await db
    .selectDistinct({ id: events.id })
    .from(eventTrackLeaders)
    .innerJoin(eventTracks, eq(eventTracks.id, eventTrackLeaders.trackId))
    .innerJoin(events, eq(events.id, eventTracks.eventId))
    .where(and(eq(eventTrackLeaders.email, email), eq(events.status, "active"), gt(events.startDate, today)))
    .limit(PAGE_SIZE);
  const summaries = await Promise.all(mine.map((e) => leaderSummary(e.id, email)));
  return summaries.flatMap((s) =>
    s && s.pending > 0
      ? [
          {
            kind: "leader-choice" as const,
            id: s.eventId,
            title: `Choose attendance for ${s.eventName}`,
            detail: `${s.pending} ${s.pending === 1 ? "person" : "people"} in your org still to decide`,
            href: `/leader-choice/${s.eventId}`,
            due: s.startDate,
          },
        ]
      : [],
  );
}

/** The Diagnostic tests `email` has yet to finish, if they are a Participant: the first sitting, and the retake after Intermediate. */
async function diagnosticTodos(email: string): Promise<InboxTodo[]> {
  const { due } = await dueParticipants(email);
  return due.map((mine) => {
    const left = [...mine.status.started, ...mine.status.notStarted];
    const names = left.map((k) => SUBJECTS[k].name).join(", ");
    return {
      kind: "diagnostic" as const,
      id: mine.form === "C" ? "diagnostic-retake" : "diagnostic",
      title: mine.form === "C" ? "Retake your Diagnostic tests" : "Finish your Diagnostic tests",
      detail: `${left.length} still to take: ${names}`,
      href: "/diagnostic",
      due: null,
    };
  });
}

/** Registration forms, daily surveys and superlatives `email` has not answered. */
async function formTodos(email: string): Promise<InboxTodo[]> {
  const forms = await listMyForms(email);
  return forms
    .filter((f) => !f.completedAt)
    .map((f) => ({ kind: f.kind, id: f.id, title: f.title, detail: f.detail, href: f.href, due: null }));
}

/** What `email` has yet to do: dated items first, soonest first, then the rest as each source gave them. At most a page from each source. */
export async function listMyTodos(email: string | null): Promise<InboxTodo[]> {
  if (!email) return [];
  const me = email.toLowerCase();
  const today = easternDay();
  const lists = await Promise.all([rsvpTodos(me, today), leaderTodos(me, today), formTodos(me), diagnosticTodos(me)]);
  return lists.flat().sort((a, b) => (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31"));
}
