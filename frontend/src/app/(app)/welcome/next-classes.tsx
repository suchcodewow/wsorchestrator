/**
 * "Next Classes": for Bootcamp and then Intermediate, a card summing up the
 * Google Meetings picked for the people heading to it, and a card with its
 * next class's dates, place and cohort.
 */

import Link from "next/link";
import { GraduationCap, School, Video, type LucideIcon } from "lucide-react";
import { MEETING_TRACK_LABELS } from "@/lib/evals/meeting-plan";
import type { NextClasses as NextClassesData } from "@/lib/next-classes";
import { cn } from "@/lib/utils";
import { LocalWhen } from "./local-when";
import { formatRange } from "./upcoming-sessions";

const STAGE_LABELS = { bootcamp: "Bootcamp", intermediate: "Intermediate" } as const;

export function NextClasses({
  classes,
  /** Where each card goes, or null where the viewer cannot open it. */
  meetingsHref,
  cohortHref,
}: {
  classes: NextClassesData;
  meetingsHref: string | null;
  cohortHref: string | null;
}) {
  return (
    <section aria-labelledby="welcome-next-classes">
      <div className="mb-6 flex items-center gap-3">
        <span className="size-1.5 rounded-full bg-brand" />
        <h2 id="welcome-next-classes" className="text-lg font-medium tracking-tight">
          Next Classes
        </h2>
        <span aria-hidden className="h-px flex-1 bg-linear-to-r from-border to-transparent" />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {(["bootcamp", "intermediate"] as const).map((stage) => {
          const { meetings, next } = classes[stage];
          const label = STAGE_LABELS[stage];
          return [
            <Card key={`${stage}-meetings`} Icon={Video} title={`${label} Google Meetings`} href={meetingsHref}>
              {meetings.length === 0 ? (
                <Empty>No {label} meetings picked.</Empty>
              ) : (
                meetings.map((m) => (
                  <li key={m.id} className="space-y-0.5 px-5 py-2.5">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate font-medium">{m.name}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{MEETING_TRACK_LABELS[m.track]}</span>
                    </span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {m.nextStartsAt ? (
                        <>
                          Next <LocalWhen iso={m.nextStartsAt.toISOString()} />
                        </>
                      ) : (
                        "None to come"
                      )}
                    </span>
                    <span className="block text-xs tabular-nums">
                      {m.invited} invited · {m.accepted} accepted · {m.attended} attended
                    </span>
                  </li>
                ))
              )}
            </Card>,
            <Card
              key={`${stage}-class`}
              Icon={stage === "bootcamp" ? School : GraduationCap}
              title={label}
              href={next?.active ? cohortHref : null}
            >
              {next ? (
                <>
                  <Row label="Dates" value={formatRange(next.startDate, next.endDate)} />
                  <Row label="Starts" value={startsLabel(next.startDate, next.endDate)} />
                  <Row label="Facility" value={next.facility ?? "—"} />
                  <Row label="Sales" value={next.attendees.sales} />
                  <Row label="Engineers" value={next.attendees.engineer} />
                  <Row label="Other" value={next.attendees.other} />
                  {next.attendees.undecided > 0 && <Row label="Undecided" value={next.attendees.undecided} />}
                  <Row label="Registered" value={`${next.registered} of ${total(next.attendees)}`} />
                </>
              ) : (
                <Empty>No {label} class is scheduled.</Empty>
              )}
            </Card>,
          ];
        })}
      </div>
    </section>
  );
}

function total(attendees: Record<string, number>): number {
  return Object.values(attendees).reduce((n, v) => n + v, 0);
}

/** "In 40 days", "Tomorrow", "Today", "Under way" or "Ended", counted in whole UTC days as the dates are. */
function startsLabel(start: string, end: string): string {
  const today = new Date().toISOString().slice(0, 10);
  if (today > end) return "Ended";
  if (today >= start) return today === start ? "Today" : "Under way";
  const days = Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days === 1 ? "Tomorrow" : `In ${days} days`;
}

function Card({ Icon, title, href, children }: { Icon: LucideIcon; title: string; href: string | null; children: React.ReactNode }) {
  const inner = (
    <>
      <div className="flex items-center gap-2.5 px-5 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand ring-1 ring-brand/15">
          <Icon className="size-4" />
        </span>
        <h3 className={cn("text-base font-medium", href && "group-hover:underline")}>{title}</h3>
      </div>
      <ul className="divide-y border-t text-sm">{children}</ul>
    </>
  );
  const className = "flex flex-col overflow-hidden rounded-2xl border bg-card text-left shadow-sm";
  if (!href) return <article className={className}>{inner}</article>;
  return (
    <Link href={href} className={cn(className, "group transition-colors hover:border-brand-border/70 hover:bg-accent/30")}>
      {inner}
    </Link>
  );
}

function Row({ label, value }: { label: string; value: number | string }) {
  return (
    <li className="flex items-center gap-2 px-5 py-2.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="ml-auto truncate font-medium tabular-nums">{value}</span>
    </li>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <li className="px-5 py-4 text-muted-foreground">{children}</li>;
}
