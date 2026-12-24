"use client";

/**
 * An event's Custom jobs: each a prompt, a schedule, and the Google Sheets and
 * Slack channels it may use. Anyone who can open the event sees them and what
 * each last did; administrators add, edit, delete, test and run them, and undo
 * a run's changes to the Roster.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { AlertTriangle, History, Loader2, Plus, Trash2 } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, TableSearch, useRowLink } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmDialog, noticeDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FloatingField, FloatingSelect, FloatingTextarea } from "@/components/ui/floating-field";
import { PillSwitch } from "@/components/pill-switch";
import { useRequiredCheck } from "@/components/use-required-check";
import type { CustomJobDetail, CustomJobRow, CustomRunRow } from "@/lib/events/custom-jobs/jobs";
import { formatWhen } from "@/lib/format-values";
import type { EventCustomJobSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { timeZoneChoices } from "@/lib/timezones";

type JobRow = Omit<CustomJobRow, "lastStartedAt"> & { lastStartedAt: string | null };
type RunRow = Omit<CustomRunRow, "startedAt" | "finishedAt" | "undoneAt"> & {
  startedAt: string;
  finishedAt: string | null;
  undoneAt: string | null;
};

const ERRORS: Record<string, string> = {
  invalid: "Check the fields and try again.",
  forbidden: "Your access changed — reload the page.",
  not_found: "That job no longer exists — reload the page.",
  event_inactive: "The event is not active, so it cannot run for real. A test run still works.",
  already_running: "This job is already running.",
  not_configured: "The application has no Claude key set, so jobs cannot run.",
  nothing_to_undo: "There is no run left to undo.",
  limit: "An event can have at most 50 custom jobs.",
};

const SCHEDULES = [
  { label: "Every hour", cron: "0 * * * *" },
  { label: "Every day at 9:00", cron: "0 9 * * *" },
  { label: "Every weekday at 9:00", cron: "0 9 * * 1-5" },
  { label: "Every Monday at 9:00", cron: "0 9 * * 1" },
  { label: "Every 15 minutes", cron: "*/15 * * * *" },
];

const KIND_LABEL: Record<string, string> = {
  roster_add: "Added",
  roster_update: "Changed",
  roster_remove: "Removed",
  slack_post: "Slack post",
};

async function send<T = Record<string, unknown>>(
  url: string,
  method: string,
  body?: unknown,
): Promise<{ ok: boolean; data: T & { error?: string; message?: string } }> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  return { ok: res.ok, data };
}

function describeError(data: { error?: string; message?: string }): string {
  return data.message ?? ERRORS[data.error ?? ""] ?? "Something went wrong.";
}

function StatusBadge({ job }: { job: JobRow }) {
  if (job.lastStatus === "failed") {
    return (
      <Badge variant="destructive" title={job.lastDetail ?? undefined}>
        <AlertTriangle className="size-3" />
        Failed
      </Badge>
    );
  }
  if (!job.lastStatus) return <span className="text-muted-foreground">Not run yet</span>;
  return <span className="capitalize text-muted-foreground">{job.lastStatus}</span>;
}

export function EventCustomView({
  eventId,
  active,
  canManage,
  query,
  page,
}: {
  eventId: string;
  active: boolean;
  canManage: boolean;
  query: ListQuery<EventCustomJobSort>;
  page: Page<JobRow>;
}) {
  const rowLink = useRowLink();
  const sortProps = { sort: query.sort, dir: query.dir };
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [history, setHistory] = useState<JobRow | null>(null);
  const router = useRouter();

  return (
    <motion.div variants={staggerParent()} initial="hidden" animate="show" className="space-y-4">
      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <TableSearch value={query.q} placeholder="Search jobs" label="Search jobs" />
          {!active && <Badge variant="secondary">Paused: the event is not active</Badge>}
        </div>
        {canManage && (
          <Button variant="brand" size="sm" onClick={() => setEditing("new")}>
            <Plus />
            New job
          </Button>
        )}
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Job
                </SortHeader>
                <PlainHeader>Schedule</PlainHeader>
                <SortHeader column="lastRun" {...sortProps}>
                  Last run
                </SortHeader>
                <SortHeader column="status" {...sortProps}>
                  Result
                </SortHeader>
                <PlainHeader className="w-24" />
              </tr>
            </thead>
            <tbody>
              {page.rows.map((job) => (
                <tr
                  key={job.id}
                  className={`${LINK_ROW} align-top`}
                  onClick={rowLink(() => (canManage ? setEditing(job.id) : setHistory(job)))}
                >
                  <td className="px-5 py-2.5">
                    <span className="font-medium group-hover:underline">{job.name}</span>
                    {!job.enabled && (
                      <Badge variant="secondary" className="ml-2">
                        Off
                      </Badge>
                    )}
                    {job.lastStatus === "failed" && job.lastDetail && (
                      <p role="alert" className="mt-0.5 max-w-xl text-xs text-destructive">
                        {job.lastDetail}
                      </p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 font-mono text-xs text-muted-foreground">
                    {job.cron} · {job.timeZone}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums text-muted-foreground">{formatWhen(job.lastStartedAt)}</td>
                  <td className="px-5 py-2.5">
                    <StatusBadge job={job} />
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setHistory(job);
                      }}
                    >
                      <History />
                      Runs
                    </Button>
                  </td>
                </tr>
              ))}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q ? "No jobs match." : canManage ? "No custom jobs yet." : "No custom jobs on this event."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="jobs" />
        </div>
      </motion.div>

      {editing && (
        <JobDialog
          eventId={eventId}
          jobId={editing === "new" ? null : editing}
          canManage={canManage}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
      {history && (
        <RunsDialog
          eventId={eventId}
          job={history}
          active={active}
          canManage={canManage}
          onClose={() => {
            setHistory(null);
            router.refresh();
          }}
        />
      )}
    </motion.div>
  );
}

type SheetDraft = { name: string; url: string; note: string | null; ok: boolean | null };
type ChannelDraft = { name: string; channel: string; note: string | null; ok: boolean | null };

function JobDialog({
  eventId,
  jobId,
  canManage,
  onClose,
  onSaved,
}: {
  eventId: string;
  jobId: string | null;
  canManage: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const base = `/api/events/${eventId}/custom`;
  const [loaded, setLoaded] = useState(jobId === null);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [cron, setCron] = useState("0 9 * * *");
  const [timeZone, setTimeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [enabled, setEnabled] = useState(true);
  const [sheets, setSheets] = useState<SheetDraft[]>([]);
  const [channels, setChannels] = useState<ChannelDraft[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (jobId && loadedFor !== jobId) {
    setLoadedFor(jobId);
    void send<CustomJobDetail>(`${base}/${jobId}`, "GET").then(({ ok, data }) => {
      if (!ok) return setError(describeError(data));
      setName(data.name);
      setPrompt(data.prompt);
      setCron(data.cron);
      setTimeZone(data.timeZone);
      setEnabled(data.enabled);
      setSheets(data.sheetList.map((s) => ({ name: s.name, url: s.url, note: s.title, ok: true })));
      setChannels(data.channelList.map((c) => ({ name: c.name, channel: c.channelName, note: `#${c.channelName}`, ok: true })));
      setLoaded(true);
    });
  }

  const missing = new Set<string>();
  if (!name.trim()) missing.add("name");
  if (!prompt.trim()) missing.add("prompt");
  if (!cron.trim()) missing.add("cron");
  sheets.forEach((s, i) => (!s.name.trim() || !s.url.trim()) && missing.add(`sheet-${i}`));
  channels.forEach((c, i) => (!c.name.trim() || !c.channel.trim()) && missing.add(`channel-${i}`));
  const check = useRequiredCheck(missing);

  async function verify(kind: "sheet" | "channel", index: number) {
    const value = kind === "sheet" ? sheets[index]!.url : channels[index]!.channel;
    if (!value.trim()) return check.refuse();
    setBusy(`${kind}-${index}`);
    const { data } = await send<{ ok: boolean; title?: string; channelName?: string; message?: string }>(`${base}/check`, "POST", {
      kind,
      value,
    });
    setBusy(null);
    const note = data.ok
      ? kind === "sheet"
        ? `Opened “${data.title}”`
        : `Val is in #${data.channelName}`
      : (data.message ?? "Could not be checked.");
    if (kind === "sheet") setSheets((l) => l.map((s, i) => (i === index ? { ...s, note, ok: Boolean(data.ok) } : s)));
    else setChannels((l) => l.map((c, i) => (i === index ? { ...c, note, ok: Boolean(data.ok) } : c)));
  }

  async function save() {
    setBusy("save");
    setError(null);
    const body = {
      name,
      prompt,
      cron,
      timeZone,
      enabled,
      sheets: sheets.map((s) => ({ name: s.name, url: s.url })),
      channels: channels.map((c) => ({ name: c.name, channel: c.channel })),
    };
    const { ok, data } = await send(jobId ? `${base}/${jobId}` : base, jobId ? "PATCH" : "POST", body);
    setBusy(null);
    if (!ok) return setError(describeError(data));
    onSaved();
  }

  async function remove() {
    if (
      !(await confirmDialog({
        title: `Delete “${name}”?`,
        description: "Its run history goes with it, and changes it made can no longer be undone.",
        confirmLabel: "Delete",
        destructive: true,
      }))
    )
      return;
    setBusy("delete");
    const { ok, data } = await send(`${base}/${jobId}`, "DELETE");
    setBusy(null);
    if (!ok) return setError(describeError(data));
    onSaved();
  }

  const locked = !canManage;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{jobId ? name || "Custom job" : "New job"}</DialogTitle>
        </DialogHeader>
        {!loaded ? (
          <div className="flex justify-center py-10">
            <Loader2 className="animate-spin" />
          </div>
        ) : (
          <form onSubmit={check.submit(save)} className="flex min-h-0 flex-col gap-4">
            <DialogBody className="space-y-4">
              <FloatingField
                id="job-name"
                label="Name"
                required
                value={name}
                disabled={locked}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                {...check.flag("name")}
                wrapperClassName={check.shake("name")}
              />
              <FloatingTextarea
                id="job-prompt"
                label="What should it do? *"
                value={prompt}
                disabled={locked}
                rows={8}
                maxLength={20000}
                onChange={(e) => setPrompt(e.target.value)}
                {...check.flag("prompt")}
                wrapperClassName={check.shake("prompt")}
              />
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <FloatingField
                  id="job-cron"
                  label="Schedule (minute hour day month weekday)"
                  required
                  value={cron}
                  disabled={locked}
                  className="font-mono"
                  onChange={(e) => setCron(e.target.value)}
                  {...check.flag("cron")}
                  wrapperClassName={check.shake("cron")}
                />
                <FloatingSelect
                  id="job-zone"
                  label="Time zone"
                  value={timeZone}
                  disabled={locked}
                  onChange={(e) => setTimeZone(e.target.value)}
                >
                  {timeZoneChoices(undefined, timeZone).map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </FloatingSelect>
                <PillSwitch label="On" on={enabled} onChange={setEnabled} disabled={locked} />
              </div>
              {!locked && (
                <div className="flex flex-wrap gap-2">
                  {SCHEDULES.map((s) => (
                    <Button key={s.cron} type="button" variant="outline" size="sm" onClick={() => setCron(s.cron)}>
                      {s.label}
                    </Button>
                  ))}
                </div>
              )}

              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium">Google Sheets</h3>
                  {!locked && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSheets((l) => [...l, { name: "", url: "", note: null, ok: null }])}
                    >
                      <Plus />
                      Add sheet
                    </Button>
                  )}
                </div>
                {sheets.length === 0 && <p className="text-sm text-muted-foreground">None added.</p>}
                {sheets.map((s, i) => (
                  <div key={i} className="space-y-1">
                    <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto_auto]">
                      <FloatingField
                        id={`sheet-name-${i}`}
                        label="Name"
                        value={s.name}
                        disabled={locked}
                        onChange={(e) => setSheets((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                        {...check.flag(`sheet-${i}`)}
                        wrapperClassName={check.shake(`sheet-${i}`)}
                      />
                      <FloatingField
                        id={`sheet-url-${i}`}
                        label="URL"
                        value={s.url}
                        disabled={locked}
                        onChange={(e) =>
                          setSheets((l) => l.map((x, j) => (j === i ? { ...x, url: e.target.value, note: null, ok: null } : x)))
                        }
                        {...check.flag(`sheet-${i}`)}
                        wrapperClassName={check.shake(`sheet-${i}`)}
                      />
                      {!locked && (
                        <>
                          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void verify("sheet", i)}>
                            {busy === `sheet-${i}` && <Loader2 className="animate-spin" />}
                            Check
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Remove sheet"
                            onClick={() => setSheets((l) => l.filter((_, j) => j !== i))}
                          >
                            <Trash2 />
                          </Button>
                        </>
                      )}
                    </div>
                    {s.note && <p className={s.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{s.note}</p>}
                  </div>
                ))}
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium">Slack channels</h3>
                  {!locked && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setChannels((l) => [...l, { name: "", channel: "", note: null, ok: null }])}
                    >
                      <Plus />
                      Add channel
                    </Button>
                  )}
                </div>
                {channels.length === 0 && <p className="text-sm text-muted-foreground">None added.</p>}
                {channels.map((c, i) => (
                  <div key={i} className="space-y-1">
                    <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto_auto]">
                      <FloatingField
                        id={`channel-name-${i}`}
                        label="Name"
                        value={c.name}
                        disabled={locked}
                        onChange={(e) => setChannels((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                        {...check.flag(`channel-${i}`)}
                        wrapperClassName={check.shake(`channel-${i}`)}
                      />
                      <FloatingField
                        id={`channel-id-${i}`}
                        label="Channel name or ID"
                        value={c.channel}
                        disabled={locked}
                        onChange={(e) =>
                          setChannels((l) => l.map((x, j) => (j === i ? { ...x, channel: e.target.value, note: null, ok: null } : x)))
                        }
                        {...check.flag(`channel-${i}`)}
                        wrapperClassName={check.shake(`channel-${i}`)}
                      />
                      {!locked && (
                        <>
                          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void verify("channel", i)}>
                            {busy === `channel-${i}` && <Loader2 className="animate-spin" />}
                            Check
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Remove channel"
                            onClick={() => setChannels((l) => l.filter((_, j) => j !== i))}
                          >
                            <Trash2 />
                          </Button>
                        </>
                      )}
                    </div>
                    {c.note && <p className={c.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{c.note}</p>}
                  </div>
                ))}
              </section>
            </DialogBody>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              {jobId && canManage && (
                <Button type="button" variant="outline" className="sm:mr-auto" disabled={busy !== null} onClick={() => void remove()}>
                  <Trash2 />
                  Delete
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={onClose}>
                {canManage ? "Cancel" : "Close"}
              </Button>
              {canManage && (
                <Button type="submit" variant="brand" disabled={busy !== null}>
                  {busy === "save" && <Loader2 className="animate-spin" />}
                  Save
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RunsDialog({
  eventId,
  job,
  active,
  canManage,
  onClose,
}: {
  eventId: string;
  job: JobRow;
  active: boolean;
  canManage: boolean;
  onClose: () => void;
}) {
  const base = `/api/events/${eventId}/custom/${job.id}`;
  const [pageNo, setPageNo] = useState(1);
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState<"run" | "test" | "undo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const key = `${pageNo}:${tick}`;
  if (loadedKey !== key) {
    setLoadedKey(key);
    void send<{ runs: RunRow[]; hasMore: boolean }>(`${base}/runs?page=${pageNo}`, "GET").then(({ ok, data }) => {
      if (!ok) return setError(describeError(data));
      setRuns(data.runs);
      setHasMore(data.hasMore);
    });
  }

  // The newest real run that changed the Roster and has not been undone is the one Undo takes back.
  const undoable = pageNo === 1 ? runs?.find((r) => r.trigger !== "test" && r.status !== "running") : undefined;
  const canUndo = Boolean(
    undoable && !undoable.undoneAt && undoable.changes.some((c) => c.applied && c.kind !== "slack_post" && !c.undone),
  );

  async function run(trigger: "manual" | "test") {
    if (
      trigger === "manual" &&
      !(await confirmDialog({
        title: `Run “${job.name}” now?`,
        description: "It changes this event for real and posts to Slack when it is live.",
        confirmLabel: "Run now",
      }))
    )
      return;
    setBusy(trigger === "test" ? "test" : "run");
    setError(null);
    const { ok, data } = await send(`${base}/run`, "POST", { trigger });
    setBusy(null);
    if (!ok) setError(describeError(data));
    setPageNo(1);
    setTick((t) => t + 1);
  }

  async function undo() {
    if (
      !(await confirmDialog({
        title: "Undo the latest run?",
        description: "People it added are removed and ones it changed are put back. Slack messages it posted stay posted.",
        confirmLabel: "Undo",
        destructive: true,
      }))
    )
      return;
    setBusy("undo");
    setError(null);
    const { ok, data } = await send<{ summary?: string }>(`${base}/undo`, "POST");
    setBusy(null);
    if (!ok) setError(describeError(data));
    else await noticeDialog({ title: "Undone", description: data.summary ?? "The latest run was undone." });
    setTick((t) => t + 1);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{job.name}</DialogTitle>
        </DialogHeader>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => void run("test")}
              title="Records what it would change, and changes nothing"
            >
              {busy === "test" && <Loader2 className="animate-spin" />}
              Test run
            </Button>
            <Button
              variant="brand"
              size="sm"
              disabled={busy !== null || !active}
              title={active ? undefined : "The event is not active"}
              onClick={() => void run("manual")}
            >
              {busy === "run" && <Loader2 className="animate-spin" />}
              Run now
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null || !canUndo} onClick={() => void undo()}>
              {busy === "undo" && <Loader2 className="animate-spin" />}
              Undo latest run
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogBody className="space-y-2">
          {runs === null ? (
            <div className="flex justify-center py-10">
              <Loader2 className="animate-spin" />
            </div>
          ) : runs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No runs yet.</p>
          ) : (
            <div className="divide-y rounded-2xl border bg-card">
              {runs.map((r) => (
                <details key={r.id} className="group px-5 py-2.5">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="tabular-nums">{formatWhen(r.startedAt)}</span>
                    <Badge variant="secondary">
                      {r.trigger === "schedule" ? "Scheduled" : r.trigger === "manual" ? "Run now" : "Test"}
                    </Badge>
                    <span className={r.status === "failed" ? "text-destructive" : "capitalize text-muted-foreground"}>{r.status}</span>
                    {r.undoneAt && <Badge variant="outline">Undone</Badge>}
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.error ?? r.summary}</span>
                  </summary>
                  <div className="mt-2 space-y-1 text-sm">
                    {r.error && <p className="text-destructive">{r.error}</p>}
                    {r.summary && <p>{r.summary}</p>}
                    {r.undoNote && <p className="text-muted-foreground">{r.undoNote}</p>}
                    {r.changes.length > 0 && (
                      <ul className="divide-y rounded-lg border">
                        {r.changes.map((c) => (
                          <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                            <Badge variant="secondary">{KIND_LABEL[c.kind] ?? c.kind}</Badge>
                            <span className="min-w-0 flex-1">{c.label}</span>
                            {!c.applied && <span className="text-xs text-muted-foreground">not applied</span>}
                            {c.undone && <span className="text-xs text-muted-foreground">undone</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </details>
              ))}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          {pageNo > 1 && (
            <Button variant="ghost" size="sm" onClick={() => setPageNo((p) => p - 1)}>
              Newer
            </Button>
          )}
          {hasMore && (
            <Button variant="ghost" size="sm" onClick={() => setPageNo((p) => p + 1)}>
              Older
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
