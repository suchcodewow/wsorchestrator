"use client";

/**
 * The candidates in one table, under two rows of counters: one by stage
 * (bootcamp or intermediate) and one by track. A counter narrows the table to
 * its stage or track, at most one from each row, and counts within whatever
 * the other row has picked. The Deferred tab shows the same table for the
 * deferred, under the stage row alone, and the Current tab everyone else.
 * An administrator sets anyone's track from the Track column, and it holds
 * through every sync until they hand it back to the rules. A row opens to show the rest of what the sync knows about them.
 * No view shows a score: Cohorts is who is in them, and eVals and Reporting
 * are how they did. The Current tab's one exception is the participation
 * popup, while a bootcamp is active: anyone in eVals reads it, and someone
 * who can score, the active bootcamp's Additional Staff among them, moves its marks.
 * The Current tab's Attendance column, beside each name, holds an RSVP mark if
 * they saved their stage's registration form, then a mark for each picked
 * Google meeting that is for them, and an eVals administrator can override
 * what Zoom said.
 */

import { HEADER_ROW, Pager, PlainHeader, SortHeader, TableSearch } from "@/components/data-table";
import { ParticipationButton } from "@/components/participation/participation-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type {
  CandidateStage,
  CandidateTrack,
  CurrentCohortCounts,
  CurrentCohortFilter,
  CurrentCohortMember,
  CurrentTrack,
} from "@/lib/evals/current-cohort";
import type { MeetingInstance } from "@/lib/evals/google-meetings";
import type { MeetingLeavingReason, MeetingMark } from "@/lib/evals/meeting-plan";
import type { IntakeFormId, IntakeQuestion } from "@/db/schema";
import type { SetTrackResult, TrackChoice } from "@/lib/evals/tracks";
import type { IntakeOnFile } from "@/lib/logistics/intake";
import type { CurrentCohortSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import type { ActiveBootcamp } from "@/lib/scheduler/bootcamps";
import { cn } from "@/lib/utils";
import { confirmDialog } from "@/components/ui/confirm";
import { AddAttendeeDialog, registrationLinkMessage } from "./add-attendee-dialog";
import { motion } from "framer-motion";
import {
  CalendarCheck,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleMinus,
  CircleX,
  Copy,
  Check,
  Code,
  GraduationCap,
  Handshake,
  Loader2,
  MailQuestion,
  Pin,
  Printer,
  RotateCcw,
  UserPlus,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { formatDate, formatWhen } from "../../cohort-settings/format";
import { ReferenceRow, useReferenceRow } from "./reference-row";

const STAGE_COUNTERS: { stage: CandidateStage; label: string; Icon: LucideIcon }[] = [
  { stage: "bootcamp", label: "Bootcamp", Icon: Users },
  { stage: "intermediate", label: "Intermediate", Icon: GraduationCap },
];

/**
 * `warn` tints the one that holds people who still need something done, while
 * it holds anyone. `onlyWhenAny` hides one that is empty: Other, which only an
 * attendee added by hand is on, though it always counts toward each stage.
 */
const TRACK_COUNTERS: { track: CurrentTrack; label: string; Icon: LucideIcon; warn?: boolean; onlyWhenAny?: boolean }[] = [
  { track: "sales", label: "Sales", Icon: Handshake },
  { track: "engineer", label: "Engineer", Icon: Code },
  { track: "other", label: "Other", Icon: Users, onlyWhenAny: true },
  { track: "undecided", label: "Needs track selected", Icon: CircleHelp, warn: true },
];

const COLUMNS: { column: CurrentCohortSort; label: string }[] = [
  { column: "fullName", label: "Name" },
  { column: "track", label: "Track" },
  { column: "btcDate", label: "BTC date" },
];

/**
 * The tracks an administrator can give someone, each with the hint under it;
 * a list choice moves everyone with the title, so its hint says whose. No one
 * is set to Undecided by hand; "Let the rules decide" is the way back to it.
 */
const TRACK_OPTIONS: {
  choice: Exclude<TrackChoice, "automatic" | "undecided">;
  label: string;
  hint: (title?: string) => string | undefined;
}[] = [
  { choice: "sales", label: "Sales", hint: (t) => t && `All “${t}” will be automatically added to the Sales track` },
  { choice: "engineer", label: "Engineer", hint: (t) => t && `All “${t}” will be automatically added to the Engineer track` },
  { choice: "deferred", label: "Deferred", hint: () => "This person will be deferred until the next session" },
  { choice: "ignored", label: "Ignored", hint: (t) => t && `All “${t}” will be ignored going forward` },
  { choice: "exempt", label: "Exempt", hint: () => "Exempt this one person from Bootcamp" },
];

const CHOICE_LABELS: Record<Exclude<TrackChoice, "automatic"> | "other", string> = {
  ...(Object.fromEntries(TRACK_OPTIONS.map((o) => [o.choice, o.label])) as Record<(typeof TRACK_OPTIONS)[number]["choice"], string>),
  undecided: "Undecided",
  // Only someone added by hand has it, and the track menu does not offer it.
  other: "Other",
};

const ERRORS: Record<string, string> = {
  not_found: "That person is no longer in the org — reload the page.",
  forbidden: "Your own role changed — reload the page.",
};

/** undo is null when the change moved a title between lists, which Undo can't put back; the Automation tab can. */
type Change = { member: CurrentCohortMember; undo: TrackChoice | null; message: string };

/** Picks a stage or a track, or clears it when it is the one already picked; back to page 1 either way. */
function useFilterParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  function toggle(name: "stage" | "track" | "rsvp", value: string) {
    const next = new URLSearchParams(params.toString());
    if (next.get(name) === value) next.delete(name);
    else next.set(name, value);
    next.delete("page");
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  return { toggle, pending };
}

/** Where each person stands with each picked Google meeting that is for them, or that the next sync takes them off, by lowercased email. */
export type MemberMeetings = Record<
  string,
  {
    meetingId: string;
    name: string;
    mark: MeetingMark;
    marked: boolean | null;
    startsAt: string | null;
    endsAt: string | null;
    predicted: boolean;
    timezone: string | null;
    outOfHours: boolean;
    /** Every occurrence of a meeting that invites to all of them; null for one taken one at a time. */
    instances: { startsAt: string; endsAt: string; mark: MeetingInstance["mark"]; outOfHours: boolean }[] | null;
    /** What the next sync takes them off and why; null when it leaves their invites alone. */
    leaving: { why: MeetingLeavingReason; dryRun: boolean; occurrences: { startsAt: string; endsAt: string }[] } | null;
  }[]
>;

export function CurrentCohortView({
  tab,
  query,
  filter,
  page,
  counts,
  unanswered,
  deferral,
  activeBootcamp,
  canSetTrack,
  meetings = {},
  canMarkAttendance = false,
  canSeeParticipation = false,
  canMarkParticipation = false,
  canRegenerateParticipation = false,
  canPrintNameCards = false,
  intakes,
  intakeQuestions,
}: {
  /** Current shows everyone but the deferred, by stage and track; Deferred the deferred alone, by stage. */
  tab: "current" | "deferred";
  query: ListQuery<CurrentCohortSort>;
  filter: CurrentCohortFilter;
  page: Page<CurrentCohortMember>;
  /** Everyone in each stage on each track, whatever the search or filter. */
  counts: CurrentCohortCounts;
  /** The same, of only those who have not RSVP'd. */
  unanswered: CurrentCohortCounts;
  deferral: { days: number; bootcampStart: string | null };
  activeBootcamp: ActiveBootcamp | null;
  /** Whether the viewer may set anyone's track. */
  canSetTrack: boolean;
  /** The Current tab's meeting marks; none on the Deferred tab. */
  meetings?: MemberMeetings;
  /** Whether the viewer may say someone attended or missed a meeting, over what Zoom said. */
  canMarkAttendance?: boolean;
  /** Whether the viewer may open the participation popup; only with a bootcamp active. */
  canSeeParticipation?: boolean;
  /** Whether the popup's marks have arrows: someone who scores, Additional Staff among them. */
  canMarkParticipation?: boolean;
  /** Whether the popup offers AI comments. */
  canRegenerateParticipation?: boolean;
  /** Whether the viewer may open the name cards, which Additional Staff alone may not. */
  canPrintNameCards?: boolean;
  /** Each person on the page's latest answers to each registration form, by lowercased email. */
  intakes: Record<string, IntakeOnFile[]>;
  /** Both forms' questions as they stand now, to label those answers. */
  intakeQuestions: Record<IntakeFormId, IntakeQuestion[]>;
}) {
  const router = useRouter();
  const { toggle, pending } = useFilterParams();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // One search shows an extra row; reference-row.tsx says what it does and how to take it out.
  const reference = useReferenceRow(tab === "current" ? query.q : "");

  function toggleOpen(email: string) {
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(email)) next.add(email);
      return next;
    });
  }

  // No bootcamp candidate has a BTC date yet.
  const showBtcDate = filter.stage !== "bootcamp";
  const columns = showBtcDate ? COLUMNS : COLUMNS.filter((c) => c.column !== "btcDate");
  // The RSVP and meeting marks are the Current tab's; the Deferred tab has none.
  const showAttendance = tab === "current";
  const showParticipation = tab === "current" && canSeeParticipation && activeBootcamp !== null;
  const columnCount = columns.length + (showAttendance ? 1 : 0) + (showParticipation ? 1 : 0);
  // Each counter counts within the other picks; the Deferred tab has only the deferred to count.
  const picked = filter.unanswered ? unanswered : counts;
  const inTracks = (cells: CurrentCohortCounts, stage: CandidateStage) =>
    filter.track ? cells[stage][filter.track] : TRACK_COUNTERS.reduce((n, c) => n + cells[stage][c.track], 0);
  const stageCount = (stage: CandidateStage) => (tab === "deferred" ? counts[stage].deferred : inTracks(picked, stage));
  const trackCount = (track: CandidateTrack) =>
    filter.stage ? picked[filter.stage][track] : picked.bootcamp[track] + picked.intermediate[track];
  const unansweredCount = filter.stage
    ? inTracks(unanswered, filter.stage)
    : inTracks(unanswered, "bootcamp") + inTracks(unanswered, "intermediate");
  // A track that isn't this tab's takes them off it.
  const leavesTab = (track: CandidateTrack | "ignored" | "exempt") =>
    tab === "deferred" ? track !== "deferred" : track === "deferred" || track === "ignored" || track === "exempt";

  async function setTrack(member: CurrentCohortMember, choice: TrackChoice, undoing = false) {
    setBusy(member.email);
    setError(null);
    try {
      const res = await fetch("/api/cohorts/current/track", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: member.email, track: choice }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      if (undoing) {
        setChange(null);
      } else {
        const result = body as SetTrackResult;
        const now = (result.track ?? "undecided") as keyof typeof CHOICE_LABELS;
        const leaves = leavesTab(now);
        const moved = result.title;
        const others = result.retracked - (now === member.track ? 0 : 1);
        setChange({
          member,
          undo: moved ? null : member.overridden && member.track !== "other" ? member.track : "automatic",
          message:
            choice === "automatic"
              ? `${member.fullName} is back on the rules: ${CHOICE_LABELS[now]}.`
              : `${member.fullName} is now ${CHOICE_LABELS[now]}${leaves ? ", so they leave this tab" : ""}.` +
                (moved
                  ? ` “${moved.title}” is on the ${CHOICE_LABELS[moved.list]} titles now` +
                    (moved.from ? `, moved from ${CHOICE_LABELS[moved.from]}` : "") +
                    (others > 0 ? `, which moved ${others} more ${others === 1 ? "person" : "people"}.` : ".")
                  : ""),
        });
      }
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-3">
      <motion.div variants={riseChild}>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {tab === "deferred" ? (
            deferral.days <= 0 ? (
              "Deferral is off on Cohort Settings → Automation, so only those an administrator deferred are here."
            ) : deferral.bootcampStart ? (
              <>
                Deferred from the bootcamp on <span className="font-medium text-foreground">{formatDate(deferral.bootcampStart)}</span>:
                anyone who started fewer than {deferral.days} days before it or since, and anyone an administrator deferred.
              </>
            ) : (
              "No bootcamp is coming, so only those an administrator deferred are here."
            )
          ) : activeBootcamp ? (
            <>
              Active bootcamp: <span className="font-medium text-foreground">{formatDate(activeBootcamp.startDate)}</span>,{" "}
              {[
                activeBootcamp.btcDays !== null && `${activeBootcamp.btcDays} days of bootcamp`,
                activeBootcamp.intDays !== null &&
                  `${activeBootcamp.intDays} days of intermediate${activeBootcamp.intStartDay > 1 ? ` from day ${activeBootcamp.intStartDay}` : ""}`,
              ]
                .filter(Boolean)
                .join(", with ")}
              .
            </>
          ) : (
            <>
              No bootcamp is active.{" "}
              <Link href="/scheduler" className="underline underline-offset-2 hover:text-foreground">
                Scheduler
              </Link>
            </>
          )}
        </p>
      </motion.div>

      <motion.div variants={riseChild} role="group" aria-label="Stage" className={COUNTER_GRID}>
        {STAGE_COUNTERS.map(({ stage, label, Icon }) => (
          <Counter
            key={stage}
            label={label}
            Icon={Icon}
            count={stageCount(stage)}
            on={filter.stage === stage}
            disabled={pending}
            onClick={() => toggle("stage", stage)}
          />
        ))}
        {tab === "current" && (
          <Counter
            label="Undecided"
            Icon={MailQuestion}
            count={unansweredCount}
            on={filter.unanswered === true}
            disabled={pending}
            warn
            title="Has not RSVP'd: saved no answers to their stage's registration form"
            onClick={() => toggle("rsvp", "none")}
          />
        )}
      </motion.div>

      {tab === "current" && (
        <motion.div variants={riseChild} role="group" aria-label="Track" className={COUNTER_GRID}>
          {TRACK_COUNTERS.filter((c) => !c.onlyWhenAny || trackCount(c.track) > 0 || filter.track === c.track).map(
            ({ track, label, Icon, warn }) => (
              <Counter
                key={track}
                label={label}
                Icon={Icon}
                warn={warn}
                count={trackCount(track)}
                on={filter.track === track}
                disabled={pending}
                onClick={() => toggle("track", track)}
              />
            ),
          )}
        </motion.div>
      )}

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3 pt-2">
        <TableSearch
          value={query.q}
          placeholder={tab === "deferred" ? "Search by name, email or title" : "Search by name, email, title or track"}
          label={tab === "deferred" ? "Search the deferred" : "Search the candidates"}
          className="min-w-56 flex-1"
        />
        {tab === "current" && (
          <div className="flex flex-wrap items-center gap-2">
            {canSetTrack && (
              <Button variant="brand" onClick={() => setAdding(true)}>
                <UserPlus />
                Add attendee
              </Button>
            )}
            {canPrintNameCards && (
              <Button variant="secondary" asChild>
                <a href="/cohorts/name-cards" target="_blank" rel="noopener">
                  <Printer />
                  Print Name Cards
                </a>
              </Button>
            )}
          </div>
        )}
      </motion.div>

      {notice && !error && !change && (
        <motion.p variants={riseChild} role="status" className="text-sm text-muted-foreground">
          {notice}
        </motion.p>
      )}

      {canSetTrack && tab === "current" && (
        <AddAttendeeDialog
          open={adding}
          onClose={() => setAdding(false)}
          onAdded={(message) => {
            setChange(null);
            setError(null);
            setNotice(message);
          }}
        />
      )}

      {(change || error) && (
        <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3 text-sm">
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : (
            change && (
              <>
                <p role="status" className="text-muted-foreground">
                  {change.message}
                </p>
                {change.undo && (
                  <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setTrack(change.member, change.undo!, true)}>
                    {busy === change.member.email && <Loader2 className="animate-spin" />}
                    Undo
                  </Button>
                )}
              </>
            )
          )}
        </motion.div>
      )}

      <motion.div variants={riseChild} className="relative overflow-hidden rounded-2xl border bg-card shadow-sm">
        {tab === "current" && <CopyEmailsButton filter={filter} q={query.q} />}
        <div className="overflow-x-auto">
          <table className="w-full min-w-120 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                {columns.map((c) => (
                  <Fragment key={c.column}>
                    <SortHeader column={c.column} sort={query.sort} dir={query.dir}>
                      {c.label}
                    </SortHeader>
                    {c.column === "fullName" && showParticipation && <PlainHeader>Participation</PlainHeader>}
                    {c.column === "fullName" && showAttendance && <PlainHeader>Attendance</PlainHeader>}
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {reference.shown && <ReferenceRow participation={showParticipation} btcDate={showBtcDate} onClick={reference.play} />}
              {page.rows.map((m) => {
                const expanded = open.has(m.email);
                return (
                  <Fragment key={m.email}>
                    <tr
                      onClick={() => toggleOpen(m.email)}
                      className={cn(
                        "cursor-pointer border-b transition-colors hover:bg-muted/30",
                        expanded ? "border-b-0 bg-muted/30" : "last:border-b-0",
                      )}
                    >
                      <td className="px-5 py-2 font-medium">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={`person-${m.email}`}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            toggleOpen(m.email);
                          }}
                          className="-mx-1 flex cursor-pointer items-center gap-1.5 rounded-md px-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        >
                          <ChevronRight
                            className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")}
                          />
                          {m.fullName}
                          {m.added && (
                            <span
                              title="Added to the cohort by hand"
                              className="rounded-full border px-1.5 text-[10px] font-normal uppercase tracking-wider text-muted-foreground"
                            >
                              Added
                            </span>
                          )}
                        </button>
                      </td>
                      {showParticipation && (
                        <td className="px-5 py-1" onClick={(ev) => ev.stopPropagation()}>
                          {m.track !== "undecided" && (
                            <ParticipationButton
                              employeeId={m.id}
                              fullName={m.fullName}
                              canMark={canMarkParticipation}
                              canRegenerate={canRegenerateParticipation}
                              labelled
                            />
                          )}
                        </td>
                      )}
                      {showAttendance && (
                        <td className="px-5 py-1">
                          <MeetingMarks
                            member={m}
                            rsvp={(intakes[m.email.toLowerCase()] ?? []).find((i) => i.form === m.stage)}
                            meetings={meetings[m.email.trim().toLowerCase()] ?? []}
                            canMark={canMarkAttendance}
                            onError={setError}
                          />
                        </td>
                      )}
                      {/* React bubbles the menu's clicks through its portal, so they stop here rather than toggling the row. */}
                      <td className="px-5 py-1" onClick={(ev) => ev.stopPropagation()}>
                        {canSetTrack ? (
                          <TrackMenu member={m} busy={busy === m.email} disabled={busy !== null} onPick={(choice) => setTrack(m, choice)} />
                        ) : (
                          <TrackLabel member={m} />
                        )}
                      </td>
                      {showBtcDate && (
                        <td className="whitespace-nowrap px-5 py-2 tabular-nums text-muted-foreground">{formatDate(m.btcDate)}</td>
                      )}
                    </tr>
                    {expanded && (
                      <tr id={`person-${m.email}`} className="border-b bg-muted/30 last:border-b-0">
                        <td colSpan={columnCount} className="px-5 pt-1 pb-4 pl-10">
                          <PersonDetails
                            member={m}
                            registered={(intakes[m.email.toLowerCase()] ?? []).some((i) => i.form === m.stage)}
                            canRemove={canSetTrack}
                            onNotice={(message) => {
                              setChange(null);
                              setError(null);
                              setNotice(message);
                            }}
                            onError={setError}
                          />
                          <Registrations stage={m.stage} intakes={intakes[m.email.toLowerCase()] ?? []} questions={intakeQuestions} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {page.rows.length === 0 && !reference.shown && (
                <tr>
                  <td colSpan={columnCount} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q || filter.stage || (tab === "current" && filter.track)
                      ? "No one matches."
                      : page.page > 1
                        ? "No one on this page."
                        : tab === "deferred"
                          ? "No one is deferred."
                          : "No candidates."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="people" />
        </div>
      </motion.div>
      {reference.overlay}
    </motion.div>
  );
}

/** Both rows share three columns, so Bootcamp and Intermediate line up with the three tracks below. */
const COUNTER_GRID = "grid grid-cols-2 gap-2 sm:grid-cols-3 lg:max-w-2xl";

function Counter({
  label,
  Icon,
  count,
  on,
  disabled,
  warn = false,
  title,
  onClick,
}: {
  label: string;
  Icon: LucideIcon;
  count: number;
  on: boolean;
  disabled: boolean;
  /** A warning tint on the border and text, for people who still need something done; none at a count of 0. */
  warn?: boolean;
  title?: string;
  onClick: () => void;
}) {
  const tinted = warn && count > 0;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-wait",
        on ? "bg-brand-subtle hover:border-brand-border" : "bg-card hover:border-border hover:bg-muted/40",
        tinted && "border-amber-500/50 text-amber-700 hover:border-amber-500/70 dark:border-amber-400/40 dark:text-amber-300",
      )}
    >
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", on ? "bg-background" : "bg-muted")}>
        <Icon className={cn("size-3.5", tinted ? "text-amber-600 dark:text-amber-400" : on ? "text-brand" : "text-muted-foreground")} />
      </span>
      <span className="min-w-0">
        <span className="block text-lg leading-tight font-medium tabular-nums">{count.toLocaleString()}</span>
        <span className={cn("block truncate text-xs", tinted ? "text-amber-700/90 dark:text-amber-300/90" : "text-muted-foreground")}>
          {label}
        </span>
      </span>
    </button>
  );
}

function TrackLabel({ member }: { member: CurrentCohortMember }) {
  const label = CHOICE_LABELS[member.track];
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      {member.overridden && member.track !== "deferred" && (
        <Pin className="size-3 text-muted-foreground" aria-label="Set by an administrator" />
      )}
    </span>
  );
}

/** Everything the row leaves out, from the last HiBob sync and the classes they attended. */
function PersonDetails({
  member: m,
  registered,
  canRemove,
  onNotice,
  onError,
}: {
  member: CurrentCohortMember;
  /** Whether they have answered their stage's registration form. */
  registered: boolean;
  /** Whether the viewer is a Training administrator: may take them off, or send them their link. */
  canRemove: boolean;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const router = useRouter();
  const [removing, setRemoving] = useState(false);
  const [sending, setSending] = useState(false);

  async function sendLink() {
    setSending(true);
    try {
      const res = await fetch("/api/cohorts/current/registration-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: m.email }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok || !out) return onError(`Could not send it (${res.status}).`);
      onNotice(registrationLinkMessage(out, m.fullName));
    } catch {
      onError("Could not reach the server.");
    } finally {
      setSending(false);
    }
  }

  async function remove() {
    const sure = await confirmDialog({
      title: `Take ${m.fullName} off the current cohort?`,
      description: "They were added by hand. Their track goes back to what the cohort's rules give them.",
      confirmLabel: "Take off",
      destructive: true,
    });
    if (!sure) return;
    setRemoving(true);
    try {
      const res = await fetch(`/api/cohorts/current/attendees?${new URLSearchParams({ email: m.email })}`, {
        method: "DELETE",
      });
      if (!res.ok && res.status !== 404) return onError(`Could not take them off (${res.status}).`);
      onNotice(`${m.fullName} was taken off the current cohort.`);
      router.refresh();
    } catch {
      onError("Could not reach the server.");
    } finally {
      setRemoving(false);
    }
  }

  return (
    <dl className="grid grid-cols-2 gap-x-8 gap-y-3 lg:grid-cols-4">
      <Field label="Email">{m.email}</Field>
      <Field label="Title">{m.title || "—"}</Field>
      <Field label="Department">{m.department || "—"}</Field>
      <Field label="Site">{m.site || "—"}</Field>
      <Field label="Manager">
        {m.reportsToName || m.reportsToEmail || "—"}
        {m.reportsToName && m.reportsToEmail && <span className="block text-xs text-muted-foreground">{m.reportsToEmail}</span>}
      </Field>
      <Field label="Started">{formatDate(m.startDate)}</Field>
      <Field label="In position since">{formatDate(m.activeEffectiveDate)}</Field>
      <Field label="Stage">{m.stage === "bootcamp" ? "Bootcamp" : "Intermediate"}</Field>
      <Field label="Track set by">{m.overridden ? "An administrator" : "The rules"}</Field>
      {canRemove && m.track !== "undecided" && m.track !== "deferred" && (
        <Field label="Registration">
          {registered ? (
            "Registered"
          ) : (
            <button
              type="button"
              disabled={sending}
              onClick={(ev) => {
                ev.stopPropagation();
                void sendLink();
              }}
              className="cursor-pointer text-brand underline-offset-2 hover:underline disabled:cursor-wait"
            >
              {sending ? "Sending…" : "Send registration link now"}
            </button>
          )}
        </Field>
      )}
      {m.added && (
        <Field label="In the cohort">
          Added by hand
          {canRemove && (
            <button
              type="button"
              disabled={removing}
              onClick={(ev) => {
                ev.stopPropagation();
                void remove();
              }}
              className="ml-2 cursor-pointer text-xs text-destructive underline-offset-2 hover:underline disabled:cursor-wait"
            >
              {removing ? "Taking off…" : "Take off the cohort"}
            </button>
          )}
        </Field>
      )}
    </dl>
  );
}

const FORM_NAMES: Record<IntakeFormId, string> = { bootcamp: "Bootcamp registration", intermediate: "Intermediate registration" };

/**
 * Everything they answered on their registration forms, under each question
 * as the form asks it now: the one for their stage first, then an earlier
 * one, as an intermediate who registered for bootcamp a cohort ago has.
 */
function Registrations({
  stage,
  intakes,
  questions,
}: {
  stage: IntakeFormId;
  intakes: IntakeOnFile[];
  questions: Record<IntakeFormId, IntakeQuestion[]>;
}) {
  const ordered = [...intakes].sort((a, b) => (a.form === stage ? -1 : b.form === stage ? 1 : 0));
  if (!ordered.some((i) => i.form === stage)) {
    ordered.unshift({ form: stage, submittedAt: "", answers: {} });
  }
  return (
    <div className="mt-4 space-y-4 border-t pt-4">
      {ordered.map((intake) => (
        <section key={intake.form} className="space-y-2">
          <h4 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {FORM_NAMES[intake.form]}
            {intake.submittedAt && <span className="normal-case tracking-normal"> · answered {formatWhen(intake.submittedAt)}</span>}
          </h4>
          {!intake.submittedAt ? (
            <p className="text-sm text-muted-foreground">Not filled in yet.</p>
          ) : (
            <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
              {questions[intake.form].map((q) => {
                const a = intake.answers[q.id];
                return (
                  <Field key={q.id} label={q.title}>
                    {a === undefined || (Array.isArray(a) && a.length === 0) ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <span className="whitespace-pre-line">{Array.isArray(a) ? a.join(", ") : a}</span>
                    )}
                  </Field>
                );
              })}
            </dl>
          )}
        </section>
      ))}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="wrap-break-word">{children}</dd>
    </div>
  );
}

function TrackMenu({
  member,
  busy,
  disabled,
  onPick,
}: {
  member: CurrentCohortMember;
  busy: boolean;
  disabled: boolean;
  onPick: (choice: TrackChoice) => void;
}) {
  // Someone added by hand is set on their own, so no choice moves their title's list.
  const title = member.added ? undefined : member.title?.trim() || undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Track for ${member.fullName}`}
        className="flex w-32 cursor-pointer items-center justify-between gap-1.5 rounded-md border border-transparent px-2 py-0.5 outline-none transition-colors hover:border-input hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-wait"
      >
        <TrackLabel member={member} />
        {busy ? (
          <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
        ) : (
          <ChevronDown className="size-3.5 text-muted-foreground" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {member.overridden ? "Set by an administrator" : "Set by the rules"}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={member.overridden ? member.track : ""} onValueChange={(v) => onPick(v as TrackChoice)}>
          {TRACK_OPTIONS.map((o) => {
            const hint = o.hint(title);
            return (
              <DropdownMenuRadioItem key={o.choice} value={o.choice}>
                <span className="grid gap-0.5">
                  <span>{o.label}</span>
                  {hint && <span className="max-w-64 text-xs text-muted-foreground">{hint}</span>}
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        {member.overridden && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onPick("automatic")}>Let the rules decide</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A white stroke on a solid disc, as the RSVP mark is: how an occurrence came out, where every other mark is an outline. */
function DiscIcon({ className, disc, stroke }: { className?: string; disc: string; stroke: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="12" className={disc} />
      <path d={stroke} fill="none" stroke="white" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AttendedIcon({ className }: { className?: string }) {
  return <DiscIcon className={className} disc="fill-emerald-600 dark:fill-emerald-500" stroke="M7 12.5 10.5 16 17 8.5" />;
}

function MissedIcon({ className }: { className?: string }) {
  return <DiscIcon className={className} disc="fill-red-600 dark:fill-red-500" stroke="M8.25 8.25 15.75 15.75M15.75 8.25 8.25 15.75" />;
}

type Mark = { Icon: React.ComponentType<{ className?: string }>; className: string; label: string };

const MARKS: Record<MeetingMark, Mark> = {
  leaving: { Icon: X, className: "stroke-3 text-red-600 dark:text-red-400", label: "The next sync takes them off" },
  attended: { Icon: AttendedIcon, className: "", label: "Attended" },
  accepted: { Icon: CalendarCheck, className: "text-muted-foreground", label: "Invited and accepted" },
  pending: { Icon: CalendarClock, className: "text-muted-foreground", label: "Invited, not accepted yet" },
  uninvited: { Icon: CircleDashed, className: "text-muted-foreground", label: "Not invited yet" },
  none_left: { Icon: CircleAlert, className: "text-red-600 dark:text-red-400", label: "None left before their bootcamp" },
  finished: { Icon: CircleMinus, className: "text-muted-foreground", label: "None left; nothing more is needed" },
};

const INSTANCE_MARKS: Record<MeetingInstance["mark"], Mark> = {
  leaving: MARKS.leaving,
  attended: MARKS.attended,
  missed: { Icon: MissedIcon, className: "", label: "Missed" },
  accepted: MARKS.accepted,
  pending: MARKS.pending,
  uninvited: { ...MARKS.uninvited, label: "Not invited yet; the next sync adds them to this one" },
};

const LEAVING_WHY: Record<MeetingLeavingReason, string> = {
  attended: "They already attended",
  not_for_them: "This meeting is no longer for them",
  extra: "They hold an invite they should not",
};

const OUTSIDE_HOURS = "Outside 9 to 5 where they are";

/** "Tue, Nov 10" and "7:00 AM – 8:00 AM CST" for an occurrence, read in `zone`. */
function inZone(zone: string, startsAt: string, endsAt: string): { day: string; time: string } {
  const start = new Date(startsAt);
  // Built by hand, with plain spaces: the server's ICU and the browser's space a range differently, which fails hydration.
  const format = (at: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }).format(at).replace(/\s/g, " ");
  const clock = { hour: "numeric", minute: "2-digit" } as const;
  return {
    day: format(start, { weekday: "short", month: "short", day: "numeric" }),
    time: `${format(start, clock)} – ${format(new Date(endsAt), { ...clock, timeZoneName: "short" })}`,
  };
}

/** "Tue, Nov 10, 7:00 AM – 8:00 AM CST" in the attendee's own time zone; the viewer's when the app has none for them, or one the runtime does not know. */
function occurrenceWhen(zone: string | null, startsAt: string, endsAt: string): string {
  if (!zone) return formatWhen(startsAt);
  try {
    const { day, time } = inZone(zone, startsAt, endsAt);
    return `${day}, ${time}`;
  } catch {
    return formatWhen(startsAt);
  }
}

/** An occurrence still to come that runs outside 9 to 5 where the attendee is. */
const OUT_OF_HOURS = "text-orange-600 dark:text-orange-400";

type MemberMeeting = MemberMeetings[string][number];

/** What taking someone off comes to: the next sync does it, unless the sync is in dry run, and then it is only logged. */
function leavingWords(leaving: NonNullable<MemberMeeting["leaving"]>): string {
  return leaving.dryRun ? "A live sync would take them off" : MARKS.leaving.label;
}

const DRY_RUN = "The sync is in dry run, so nothing changes yet";

function leavingWhy(m: MemberMeeting): string | null {
  if (!m.leaving) return null;
  return m.leaving.why === "attended" && m.marked === true ? "Marked complete by an administrator" : LEAVING_WHY[m.leaving.why];
}

/** What a meeting's own mark means, a line each: its meaning first, then the occurrence it is about. */
function meetingLines(m: MemberMeeting): string[] {
  const taken = m.leaving?.occurrences.map((x) => occurrenceWhen(m.timezone, x.startsAt, x.endsAt)) ?? [];
  const dryRun = m.leaving?.dryRun ? DRY_RUN : null;
  if (m.mark === "leaving" && m.leaving) return [leavingWords(m.leaving), leavingWhy(m), ...taken, dryRun].filter((line) => line !== null);
  const when = m.startsAt && m.endsAt ? occurrenceWhen(m.timezone, m.startsAt, m.endsAt) : null;
  return [
    m.marked !== null ? `${m.marked ? "Attended" : "Missed"}, marked by an administrator` : MARKS[m.mark].label,
    when && (m.predicted ? `The next sync invites them to ${when}` : when),
    !m.instances && m.outOfHours ? OUTSIDE_HOURS : null,
    m.leaving && `${leavingWords(m.leaving)} ${taken.join("; ")}`,
    dryRun,
  ].filter((line) => line !== null);
}

/** What one occurrence of a meeting that invites to all of them shows: its icon, orange outside 9 to 5, and the words for it. */
function instanceMark(m: MemberMeeting, x: NonNullable<MemberMeeting["instances"]>[number]) {
  const { Icon, className, label } = INSTANCE_MARKS[x.mark];
  const leaving = x.mark === "leaving" ? m.leaving : null;
  const outside = x.outOfHours && x.mark !== "leaving";
  return {
    lines: [
      leaving ? leavingWords(leaving) : label,
      leaving ? leavingWhy(m) : null,
      occurrenceWhen(m.timezone, x.startsAt, x.endsAt),
      outside ? OUTSIDE_HOURS : null,
      leaving?.dryRun ? DRY_RUN : null,
    ].filter((line) => line !== null),
    icon: <Icon className={cn("size-3.5", className, outside && OUT_OF_HOURS)} />,
  };
}

/** A white sealed envelope on a green disc: they saved their stage's registration form, so they RSVP'd to the session. */
function RsvpIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn("size-4", className)}>
      <circle cx="12" cy="12" r="12" className="fill-emerald-600 dark:fill-emerald-500" />
      <g fill="none" stroke="white" strokeWidth="1.6" strokeLinejoin="round">
        <rect x="5.5" y="7.25" width="13" height="9.5" rx="1.5" />
        <path d="M5.9 7.7 10.6 12.3M18.1 7.7 13.4 12.3" />
      </g>
      <circle cx="12" cy="12.9" r="2.1" fill="white" />
    </svg>
  );
}

/**
 * The Attendance cell: the RSVP mark first, when they saved their stage's
 * registration form, then an icon per meeting; for an eVals administrator,
 * each meeting's opens a menu that marks them complete (after a confirmation)
 * or missed over what Zoom said.
 */
function MeetingMarks({
  member,
  rsvp,
  meetings,
  canMark,
  onError,
}: {
  member: CurrentCohortMember;
  /** Their latest answers to the form for their stage, if they saved any. */
  rsvp: IntakeOnFile | undefined;
  meetings: MemberMeetings[string];
  canMark: boolean;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ meetingId: string; name: string } | null>(null);
  if (!rsvp && meetings.length === 0) return null;
  const rsvpDetail = rsvp && `RSVP'd to ${member.stage === "bootcamp" ? "Bootcamp" : "Intermediate"}, ${formatWhen(rsvp.submittedAt)}`;

  async function mark(meetingId: string, attended: boolean | null) {
    setBusy(meetingId);
    onError(null);
    try {
      const res = await fetch(`/api/evals/google-meetings/${meetingId}/attendance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: member.email, attended }),
      });
      if (!res.ok) {
        onError(res.status === 404 ? "That meeting was deleted — reload the page." : `Could not save the mark (${res.status}).`);
        return;
      }
      router.refresh();
    } catch {
      onError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    // A hoverable tip spans its neighbours, so sliding onto the next icon would
    // count as heading for the open tip and keep it rather than show the next.
    <TooltipProvider disableHoverableContent>
      {/* React bubbles the menu's clicks through its portal, so they stop here rather than toggling the row. */}
      <span className="flex flex-wrap items-center gap-0.5" onClick={(ev) => ev.stopPropagation()}>
        {rsvpDetail && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                aria-label={rsvpDetail}
                className="rounded-sm p-0.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <RsvpIcon />
              </span>
            </TooltipTrigger>
            <TooltipContent>{rsvpDetail}</TooltipContent>
          </Tooltip>
        )}
        {meetings.map((m) => {
          const { Icon, className } = MARKS[m.mark];
          const instances = m.instances ?? [];
          const size = instances.length > 0 ? "size-3.5" : "size-4";
          const spinner = <Loader2 className={cn(size, "animate-spin text-muted-foreground")} />;
          // Every mark of a meeting is a way to its one menu: the attendance an administrator overrides is the meeting's, not an occurrence's.
          const control = (key: string, lines: string[], icon: React.ReactElement) => {
            const spokenAs = `${m.name}: ${lines.join(", ")}`;
            const tip = (
              <TooltipContent>
                <span className="block font-medium">{m.name}</span>
                {lines.map((line, n) => (
                  <span key={line} className={cn("block", n > 0 && "text-muted-foreground")}>
                    {line}
                  </span>
                ))}
              </TooltipContent>
            );
            if (!canMark) {
              return (
                <Tooltip key={key}>
                  <TooltipTrigger asChild>
                    <span
                      tabIndex={0}
                      aria-label={spokenAs}
                      className="rounded-sm p-0.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {icon}
                    </span>
                  </TooltipTrigger>
                  {tip}
                </Tooltip>
              );
            }
            return (
              <DropdownMenu key={key}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={spokenAs}
                        disabled={busy !== null}
                        className="cursor-pointer rounded-sm p-0.5 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        {icon}
                      </button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  {tip}
                </Tooltip>
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuLabel className="font-normal">
                    <span className="font-medium">{m.name}</span>
                    <span className="block text-xs text-muted-foreground">{member.fullName}</span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={m.marked === true} onSelect={() => setConfirming({ meetingId: m.meetingId, name: m.name })}>
                    <CircleCheck />
                    Mark complete
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={m.marked === false} onSelect={() => void mark(m.meetingId, false)}>
                    <CircleX />
                    Mark missed
                  </DropdownMenuItem>
                  {m.marked !== null && (
                    <DropdownMenuItem onSelect={() => void mark(m.meetingId, null)}>
                      <RotateCcw />
                      Go by Zoom again
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          };
          const own = control(
            m.meetingId,
            meetingLines(m),
            busy === m.meetingId ? (
              spinner
            ) : (
              // A meeting that invites to every occurrence turns each of those orange, not its own mark.
              <Icon className={cn(size, className, !m.instances && m.mark !== "leaving" && m.outOfHours && OUT_OF_HOURS)} />
            ),
          );
          // A series that has run out needs nothing from anyone, so it shows nothing, unless an administrator's word is there to undo.
          if (instances.length === 0) return m.mark === "finished" && m.marked === null ? null : own;
          // The occurrences say how the series stands, in a pill so it reads as one. Its own mark would read as one more, so it shows only for an administrator's word, which no occurrence carries.
          return (
            <span key={m.meetingId} className="inline-flex items-center gap-0.5 rounded-full border px-1">
              {m.marked !== null && own}
              {instances.map((x, n) => {
                const shown = instanceMark(m, x);
                return control(x.startsAt, shown.lines, busy === m.meetingId && m.marked === null && n === 0 ? spinner : shown.icon);
              })}
            </span>
          );
        })}
        <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Mark {member.fullName} complete?</DialogTitle>
              <DialogDescription>
                {member.fullName} counts as having attended {confirming?.name}, whatever Zoom said or whether they have been invited. They
                are not invited to it, and any upcoming invite they hold is taken off at the next sync. You can undo this from the same
                menu.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  if (confirming) void mark(confirming.meetingId, true);
                  setConfirming(null);
                }}
              >
                Mark complete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </span>
    </TooltipProvider>
  );
}

/** Copies the email address of everyone the current filters and search match, across every page, not just the rows on screen. */
function CopyEmailsButton({ filter, q }: { filter: CurrentCohortFilter; q: string }) {
  const [state, setState] = useState<"idle" | "busy" | "copied" | "failed">("idle");
  const [count, setCount] = useState(0);

  async function copy() {
    setState("busy");
    const params = new URLSearchParams();
    if (filter.stage) params.set("stage", filter.stage);
    if (filter.track) params.set("track", filter.track);
    if (filter.unanswered) params.set("rsvp", "none");
    if (q) params.set("q", q);
    // Handed to the clipboard as a promise, so Safari still counts the write as the click's after the fetch.
    const text = fetch(`/api/cohorts/current/emails?${params}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { emails: string[] }) => {
        setCount(body.emails.length);
        return body.emails.join(", ");
      });
    try {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
      } catch {
        await navigator.clipboard.writeText(await text);
      }
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2_500);
  }

  const label =
    state === "copied"
      ? `Copied ${count} email ${count === 1 ? "address" : "addresses"}`
      : state === "failed"
        ? "Could not copy the emails"
        : "Copy the emails of everyone matching these filters";
  return (
    <TooltipProvider disableHoverableContent>
      <Tooltip open={state === "idle" ? undefined : true}>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            disabled={state === "busy"}
            onClick={copy}
            className="absolute top-1 right-2 z-10 size-7 text-muted-foreground hover:text-foreground"
          >
            {state === "busy" ? <Loader2 className="animate-spin" /> : state === "copied" ? <Check /> : <Copy />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
