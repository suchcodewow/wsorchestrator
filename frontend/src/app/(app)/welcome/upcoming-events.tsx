/**
 * "Upcoming Events": every event and bootcamp not yet over, soonest first,
 * with its dates, whether the viewer is invited, and on an event, their
 * Leader Choice or their team's details. Shown to everyone.
 */

import Link from "next/link";
import { CalendarDays, ListChecks, MailCheck, Users } from "lucide-react";
import type { UpcomingEvent } from "@/lib/upcoming-events";

const RANGE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** Two `YYYY-MM-DD` days as "Nov 9 – 12, 2026", or one as "Nov 9, 2026". */
export function formatRange(start: string, end: string): string {
  const from = new Date(`${start}T00:00:00Z`);
  return start === end ? RANGE.format(from) : RANGE.formatRange(from, new Date(`${end}T00:00:00Z`));
}

const PILL = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

function Invited({ item }: { item: UpcomingEvent }) {
  if (!item.invited) return <span />;
  const body = (
    <>
      <MailCheck className="size-3.5" />
      You&apos;re Invited
    </>
  );
  return item.rsvpHref ? (
    <Link href={item.rsvpHref} className={`${PILL} bg-brand/10 text-brand ring-1 ring-brand/20 hover:bg-brand/15`}>
      {body}
    </Link>
  ) : (
    <span className={`${PILL} bg-brand/10 text-brand ring-1 ring-brand/20`}>{body}</span>
  );
}

function Team({ item }: { item: UpcomingEvent }) {
  if (!item.team) return <span />;
  const leader = item.team.kind === "leader-choice";
  return (
    <Link
      href={item.team.href}
      className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-foreground hover:underline"
    >
      {leader ? <ListChecks className="size-3.5" /> : <Users className="size-3.5" />}
      {leader ? "Leader Choice" : "Team Details"}
    </Link>
  );
}

export function UpcomingEvents({ items }: { items: UpcomingEvent[] }) {
  return (
    <section aria-labelledby="welcome-upcoming" className="max-w-4xl overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex items-center gap-2.5 px-5 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand ring-1 ring-brand/15">
          <CalendarDays className="size-4" />
        </span>
        <h2 id="welcome-upcoming" className="text-base font-medium">
          Upcoming Events
        </h2>
      </div>
      {items.length === 0 ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground">No events are scheduled.</p>
      ) : (
        <ul className="divide-y border-t">
          {items.map((s) => (
            <li
              key={`${s.kind} ${s.id}`}
              className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-5 py-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)_8.5rem_7.5rem]"
            >
              <span className="font-medium tnum">{formatRange(s.startDate, s.endDate)}</span>
              <span className="min-w-0 text-muted-foreground max-sm:order-3 max-sm:col-span-2">{s.title}</span>
              <span className="max-sm:order-2 max-sm:justify-self-end">
                <Invited item={s} />
              </span>
              <span className="max-sm:order-4 max-sm:col-span-2">
                <Team item={s} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
