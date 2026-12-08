"use client";

/** What the RSVPs add up to, question by question, and everyone's latest answers in a table as wide as the window. */

import { motion } from "framer-motion";
import { Lock, TriangleAlert } from "lucide-react";
import { HEADER_ROW, Pager, PlainHeader, SortHeader, TableSearch, useListParams } from "@/components/data-table";
import { WideView } from "@/components/wide-view";
import type { EventQuestion } from "@/db/schema";
import type { QuestionSummary, RsvpRow, RsvpSummary } from "@/lib/events/rsvp";
import type { EventRsvpSort } from "@/lib/list-specs";
import { DIETARY_KEYS, DIETARY_OTHER, HAS_OPTIONS, isDietaryQuestion, type IntakeAnswers } from "@/lib/logistics/intake-values";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { formatDays } from "../../../format";
import { formatWhen } from "@/lib/format-values";

const SHOWN: { id: "yes" | "no" | null; label: string }[] = [
  { id: null, label: "Everyone" },
  { id: "yes", label: "Coming" },
  { id: "no", label: "Not coming" },
];

export function ResponsesView({
  query,
  attending,
  summary,
  page,
  questions,
  hidesSensitive,
  hotel,
}: {
  query: ListQuery<EventRsvpSort>;
  attending: "yes" | "no" | null;
  summary: RsvpSummary;
  page: Page<RsvpRow>;
  questions: EventQuestion[];
  hidesSensitive: boolean;
  /** Whether Harness books a hotel for any track, so each RSVP shows its nights. */
  hotel: boolean;
}) {
  const { set } = useListParams();
  const sortProps = { sort: query.sort, dir: query.dir };
  const dietary = summary.questions.find((q) => isDietaryQuestion(q));
  const lists = summary.questions.filter((q) => !isDietaryQuestion(q) && HAS_OPTIONS.has(q.kind) && q.options.length > 0);

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild} className="divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm md:max-w-xl">
        <Row label="Invited" value={summary.invited.toLocaleString()} />
        <Row label="Answered" value={`${summary.responded.toLocaleString()} of ${summary.invited.toLocaleString()}`} />
        <Row label="Coming" value={summary.attending.toLocaleString()} />
        <Row label="Not coming" value={summary.declined.toLocaleString()} />
        {hidesSensitive && (
          <div className="flex items-center gap-1.5 px-5 py-2.5 text-muted-foreground">
            <Lock className="size-3.5" />
            Sensitive answers are for Admin only
          </div>
        )}
      </motion.div>

      {dietary && dietary.options.length > 0 && <DietaryCharts question={dietary} />}

      {lists.length > 0 && (
        <motion.div variants={riseChild} className="grid gap-4 md:grid-cols-2">
          {lists.map((q) => {
            const top = Math.max(1, ...q.options.map((o) => o.count));
            return (
              <section key={q.id} className="divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
                <div className="flex items-baseline justify-between gap-3 px-5 py-2.5">
                  <span className="font-medium">{q.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{q.answered.toLocaleString()} answered</span>
                </div>
                {q.options.map((o) => (
                  <div key={o.option} className="relative px-5 py-2">
                    <div aria-hidden className="absolute inset-y-0 left-0 bg-brand/10" style={{ width: `${(o.count / top) * 100}%` }} />
                    <div className="relative flex items-center justify-between gap-3">
                      <span className="truncate">{o.option}</span>
                      <span className="flex shrink-0 items-center gap-2 tabular-nums">
                        {o.critical ? (
                          <span className="text-xs font-medium text-destructive">{o.critical.toLocaleString()} critical</span>
                        ) : null}
                        {o.count.toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </motion.div>
      )}

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
        <TableSearch value={query.q} placeholder="Search by name or email" label="Search RSVPs" />
        <div role="tablist" aria-label="Show" className="inline-flex rounded-lg border bg-card p-0.5 shadow-xs">
          {SHOWN.map((s) => (
            <button
              key={s.label}
              role="tab"
              aria-selected={attending === s.id}
              onClick={() => set({ attending: s.id })}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm transition-colors",
                attending === s.id ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </motion.div>

      <WideView>
        <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: `${32 + questions.length * 12}rem` }}>
              <thead>
                <tr className={HEADER_ROW}>
                  <SortHeader column="name" {...sortProps}>
                    Name
                  </SortHeader>
                  <SortHeader column="attending" {...sortProps}>
                    Coming
                  </SortHeader>
                  {hotel && <PlainHeader>Hotel</PlainHeader>}
                  {questions.map((q) => (
                    <PlainHeader key={q.id} className="max-w-60">
                      <span className="inline-flex items-center gap-1">
                        {q.sensitive && <Lock className="size-3" />}
                        <span className="line-clamp-2">{q.title}</span>
                      </span>
                    </PlainHeader>
                  ))}
                  <SortHeader column="submittedAt" {...sortProps}>
                    Answered
                  </SortHeader>
                </tr>
              </thead>
              <tbody>
                {page.rows.map((r) => (
                  <tr key={r.email} className="border-b last:border-b-0">
                    <td className="px-5 py-2.5">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-muted-foreground">{r.email}</div>
                    </td>
                    <td className="max-w-72 px-5 py-2.5">
                      {r.attending ? "Yes" : "No"}
                      {!r.attending && r.declineReason && (
                        <div className="line-clamp-2 text-xs text-muted-foreground" title={r.declineReason}>
                          {r.declineReason}
                        </div>
                      )}
                    </td>
                    {hotel && (
                      <td className="px-5 py-2.5 whitespace-nowrap tabular-nums">
                        {r.hotelArrival && r.hotelDeparture ? (
                          formatDays(r.hotelArrival, r.hotelDeparture)
                        ) : (
                          <span className="text-muted-foreground">{r.local ? "Local" : "—"}</span>
                        )}
                      </td>
                    )}
                    {questions.map((q) => {
                      if (isDietaryQuestion(q)) {
                        const needs = dietaryNeeds(r.answers);
                        return (
                          <td key={q.id} className="max-w-60 px-5 py-2.5 align-top wrap-break-word">
                            {needs.length === 0 ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              needs.map((n, i) => (
                                <span key={n.label}>
                                  {i > 0 && ", "}
                                  {n.label}
                                  {n.critical && <span className="font-medium text-destructive"> (critical)</span>}
                                </span>
                              ))
                            )}
                          </td>
                        );
                      }
                      const a = r.answers[q.id];
                      return (
                        <td key={q.id} className="max-w-60 px-5 py-2.5 align-top wrap-break-word">
                          {a === undefined || (Array.isArray(a) && a.length === 0) ? (
                            <span className="text-muted-foreground">—</span>
                          ) : Array.isArray(a) ? (
                            a.join(", ")
                          ) : (
                            a
                          )}
                        </td>
                      );
                    })}
                    <td className="px-5 py-2.5 whitespace-nowrap text-muted-foreground">
                      {formatWhen(new Date(r.submittedAt).toISOString())}
                    </td>
                  </tr>
                ))}
                {page.rows.length === 0 && (
                  <tr>
                    <td colSpan={questions.length + (hotel ? 4 : 3)} className="px-5 py-8 text-center text-muted-foreground">
                      {query.q ? "No RSVP matches that search." : "No RSVPs yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="border-t empty:hidden">
            <Pager page={page} noun="RSVPs" />
          </div>
        </motion.div>
      </WideView>
    </motion.div>
  );
}

/** The dietary needs of those coming as Logistics shows them: what was marked critical, then what was not, most-checked first. */
function DietaryCharts({ question }: { question: QuestionSummary }) {
  const critical = question.options
    .filter((o) => (o.critical ?? 0) > 0)
    .map((o) => ({ item: o.option, count: o.critical! }))
    .sort((a, b) => b.count - a.count);
  const notCritical = question.options
    .filter((o) => o.count - (o.critical ?? 0) > 0)
    .map((o) => ({ item: o.option, count: o.count - (o.critical ?? 0) }))
    .sort((a, b) => b.count - a.count);
  return (
    <motion.div variants={riseChild} className="max-w-4xl space-y-6">
      <h2 className="text-xl font-medium tracking-tight">Dietary needs</h2>
      <DietaryCard title="Marked critical" items={critical} critical />
      <DietaryCard title="Not marked critical" items={notCritical} />
    </motion.div>
  );
}

function DietaryCard({ title, items, critical = false }: { title: string; items: { item: string; count: number }[]; critical?: boolean }) {
  const most = Math.max(1, ...items.map((c) => c.count));
  return (
    <section className="space-y-3 rounded-2xl border bg-card px-5 py-4 shadow-sm">
      <h3 className={cn("flex items-center gap-1.5 text-sm font-medium", critical && "text-destructive")}>
        {critical && <TriangleAlert className="size-4 shrink-0" aria-hidden />}
        {title}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {critical ? "No one has marked anything critical." : "No one has checked anything that is not critical."}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {items.map(({ item, count }) => (
            <li
              key={item}
              title={`${count.toLocaleString()} ${count === 1 ? "attendee" : "attendees"}: ${item}`}
              className="grid grid-cols-[11rem_1fr_2.5rem] items-center gap-3 rounded-md px-1 py-0.5 text-sm hover:bg-muted/40"
            >
              <span className="truncate">{item}</span>
              <span className="h-3 overflow-hidden rounded-r bg-muted/40">
                <span
                  className={cn("block h-full rounded-r", critical ? "bg-destructive" : "bg-brand")}
                  style={{ width: `max(4px, ${(count / most) * 100}%)` }}
                />
              </span>
              <span className="text-right font-medium tabular-nums">{count.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-2.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}

/** Someone's dietary needs as the table lists them: each one checked, "Other" as what they wrote, and which are critical. */
function dietaryNeeds(answers: IntakeAnswers): { label: string; critical: boolean }[] {
  const list = (key: string) => {
    const held = answers[key];
    return Array.isArray(held) ? held : [];
  };
  const critical = new Set(list(DIETARY_KEYS.critical));
  const other = answers[DIETARY_KEYS.other];
  return list(DIETARY_KEYS.restrictions).map((item) => ({
    label: item === DIETARY_OTHER && typeof other === "string" ? `Other: ${other}` : item,
    critical: critical.has(item),
  }));
}
