"use client";

/**
 * An event's Google meetings: the switch, off until turned on; whether Google
 * emails guests about the invites, silent unless turned on; each track's
 * meeting title and description, and the time its first day starts and its
 * last day ends; Preview, a dry run of Sync now; Sync now,
 * which makes a timed meeting on the GTM calendar for each day of each track
 * and invites everyone attending it; and every sync and preview.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Eye, Loader2, RefreshCw, User, XCircle } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, useRowLink } from "@/components/data-table";
import { PillSwitch } from "@/components/pill-switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { FloatingField, FloatingSelect, FloatingTextarea } from "@/components/ui/floating-field";
import type { EventMeetingRunSummary, EventMeetingsSettings } from "@/lib/events/meetings";
import { MEETING_DESCRIPTION_MAX, MEETING_TIME_CHOICES, MEETING_TITLE_MAX } from "@/lib/events/meetings-values";
import { formatWhen } from "@/lib/format-values";
import type { EventMeetingRunSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";

const ERRORS: Record<string, string> = {
  invalid: "That was not saved: check the title and description's length.",
  invalid_times: "That leaves a day with no time: the first day must start before 5:00 PM and the last day end after 7:00 AM.",
  unknown_track: "A track changed — reload the page.",
  off: "Turn Meetings on for this event first.",
  not_configured: "Google is not configured on this deployment.",
  not_connected: "No Google account is connected — connect one on Admin Settings → External Connectors.",
  revoked: "Google no longer accepts the connected account. Connect it again.",
  already_running: "A sync of this event is already running.",
  google_error: "Google refused the sync.",
  forbidden: "Your access changed — reload the page.",
  not_found: "This event no longer exists.",
};

const message = (body: { error?: string; detail?: string } | null, status: number) => {
  const text = ERRORS[body?.error ?? ""] ?? `Something went wrong (${status}).`;
  return body?.detail ? `${text} ${body.detail}` : text;
};

type Run = Omit<EventMeetingRunSummary, "startedAt" | "finishedAt"> & { startedAt: string; finishedAt: string | null };

export function RunResult({ run }: { run: Run }) {
  if (run.status === "running") {
    return (
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        Running
      </span>
    );
  }
  if (run.status === "failed") {
    return (
      <span className="flex items-start gap-1.5 text-destructive">
        <XCircle className="mt-0.5 size-3.5 shrink-0" />
        <span className="wrap-break-word">{run.error ?? "Failed"}</span>
      </span>
    );
  }
  const verb = run.dryRun ? "would be " : "";
  return (
    <span className="flex items-center gap-1.5">
      {run.failures > 0 ? (
        <AlertTriangle className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      ) : (
        <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      )}
      {run.created} {verb}made, {run.invited} {verb}invited, {run.removed} {verb}removed
      {run.failures > 0 && `, ${run.failures} failed`}
    </span>
  );
}

function TrackFields({
  track,
  canManage,
  busy,
  onSave,
  onSaveTimes,
}: {
  track: EventMeetingsSettings["tracks"][number];
  canManage: boolean;
  busy: boolean;
  onSave: (title: string, description: string) => void;
  onSaveTimes: (times: { firstDayStart?: string; lastDayEnd?: string }) => void;
}) {
  const [title, setTitle] = useState(track.title || track.name);
  const [description, setDescription] = useState(track.description);
  // A title left as the track's name is kept blank, so it follows a renamed track.
  const savedTitle = track.title || track.name;
  const changed = title.trim() !== savedTitle || description.trim() !== track.description;
  return (
    <form
      className="space-y-3 px-5 py-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        const t = title.trim();
        onSave(t === track.name ? "" : t, description.trim());
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium">{track.name}</span>
        <div className="flex flex-wrap items-center gap-3">
          <FloatingSelect
            id={`meeting-first-start-${track.id}`}
            label="First day start"
            wrapperClassName="w-44"
            value={track.firstDayStart}
            disabled={!canManage || busy}
            onChange={(e) => onSaveTimes({ firstDayStart: e.target.value })}
          >
            {MEETING_TIME_CHOICES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </FloatingSelect>
          <span className="text-sm tabular-nums text-muted-foreground">
            {track.firstDay === track.lastDay ? track.firstDay : `${track.firstDay} to ${track.lastDay}`}
          </span>
          <FloatingSelect
            id={`meeting-last-end-${track.id}`}
            label="Last day end"
            wrapperClassName="w-44"
            value={track.lastDayEnd}
            disabled={!canManage || busy}
            onChange={(e) => onSaveTimes({ lastDayEnd: e.target.value })}
          >
            {MEETING_TIME_CHOICES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </FloatingSelect>
        </div>
      </div>
      <FloatingField
        id={`meeting-title-${track.id}`}
        label="Title"
        value={title}
        disabled={!canManage}
        maxLength={MEETING_TITLE_MAX}
        onChange={(e) => setTitle(e.target.value)}
      />
      <FloatingTextarea
        id={`meeting-description-${track.id}`}
        label="Description"
        value={description}
        disabled={!canManage}
        rows={3}
        maxLength={MEETING_DESCRIPTION_MAX}
        onChange={(e) => setDescription(e.target.value)}
      />
      {canManage && changed && (
        <div className="flex justify-end">
          <Button type="submit" size="sm" variant="outline" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            Save
          </Button>
        </div>
      )}
    </form>
  );
}

export function EventMeetingsView({
  eventId,
  settings,
  canManage,
  query,
  page,
}: {
  eventId: string;
  settings: EventMeetingsSettings;
  canManage: boolean;
  query: ListQuery<EventMeetingRunSort>;
  page: Page<Run>;
}) {
  const router = useRouter();
  const rowLink = useRowLink();
  const sortProps = { sort: query.sort, dir: query.dir };
  const [busy, setBusy] = useState<"switch" | "tracks" | "sync" | "preview" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runHref = (id: string) => `/events/${eventId}/meetings/${id}`;

  async function save(patch: Record<string, unknown>, what: "switch" | "tracks") {
    setBusy(what);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/meetings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) setError(message(body, res.status));
      else router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  async function sync(preview: boolean) {
    if (
      !preview &&
      settings.live &&
      !(await confirmDialog({
        title: "Sync Meetings now?",
        description: settings.sendUpdates
          ? "A timed Google meeting is made on the GTM calendar for each day of each track still to come, and everyone attending is invited. Google emails them."
          : "A timed Google meeting is made on the GTM calendar for each day of each track still to come, and everyone attending is invited. Google sends no email.",
        confirmLabel: "Sync",
      }))
    ) {
      return;
    }
    setBusy(preview ? "preview" : "sync");
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/meetings/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preview ? { preview: true } : {}),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(message(body, res.status));
        router.refresh();
      } else {
        router.push(runHref(body.runId));
      }
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const syncing = busy === "sync" || busy === "preview" || settings.running;
  const disabled = !canManage || busy !== null;

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      {error && (
        <motion.p
          variants={riseChild}
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm text-destructive"
        >
          {error}
        </motion.p>
      )}

      <motion.div variants={riseChild} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <span className="text-sm font-medium">Google Meetings</span>
          <PillSwitch
            label={settings.enabled ? "Enabled" : "Disabled"}
            on={settings.enabled}
            disabled={disabled}
            title={canManage ? undefined : "Edit on this event turns it on or off"}
            onChange={(on) => void save({ enabled: on }, "switch")}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <span className="text-sm font-medium">Meeting update emails</span>
          <PillSwitch
            label={settings.sendUpdates ? "Send" : "Silent"}
            on={settings.sendUpdates}
            disabled={disabled}
            title={canManage ? undefined : "Edit on this event turns it on or off"}
            onChange={(on) => void save({ sendUpdates: on }, "switch")}
          />
        </div>
        {settings.tracks.map((track) => (
          <TrackFields
            key={`${track.id}:${track.title}:${track.description}`}
            track={track}
            canManage={canManage}
            busy={busy !== null}
            onSave={(title, description) => void save({ tracks: [{ id: track.id, title, description }] }, "tracks")}
            onSaveTimes={(times) => void save({ tracks: [{ id: track.id, ...times }] }, "tracks")}
          />
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <span className="text-sm text-muted-foreground">
            {settings.live ? "Google Meetings sync is live" : "Google Meetings sync is in dry run"}
          </span>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={syncing}
                title="A dry run: see what Sync now would make and invite, without doing any of it"
                onClick={() => void sync(true)}
              >
                {busy === "preview" ? <Loader2 className="animate-spin" /> : <Eye />}
                Preview
              </Button>
              <Button
                variant="brand"
                size="sm"
                disabled={syncing || !settings.enabled}
                title={!settings.enabled ? "Enable Google Meetings first" : undefined}
                onClick={() => void sync(false)}
              >
                {busy === "sync" || (settings.running && busy === null) ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                {busy === "sync" ? "Syncing…" : "Sync now"}
              </Button>
            </div>
          )}
        </div>
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="startedAt" {...sortProps}>
                  Started
                </SortHeader>
                <SortHeader column="triggeredBy" {...sortProps}>
                  Triggered by
                </SortHeader>
                <SortHeader column="status" {...sortProps}>
                  Result
                </SortHeader>
                <PlainHeader className="w-24" />
              </tr>
            </thead>
            <tbody>
              {page.rows.map((run) => (
                <tr key={run.id} className={`${LINK_ROW} align-top`} onClick={rowLink(runHref(run.id))}>
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums">
                    <Link href={runHref(run.id)} className="group-hover:underline">
                      {formatWhen(run.startedAt)}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <User className="size-3.5" />
                      {run.trigger === "schedule" ? "Schedule" : (run.triggeredBy ?? "Someone since removed")}
                    </span>
                  </td>
                  <td className="px-5 py-2.5">
                    <RunResult run={run} />
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-right">{run.dryRun && <Badge variant="secondary">Dry run</Badge>}</td>
                </tr>
              ))}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">
                    No syncs yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="syncs" />
        </div>
      </motion.div>
    </motion.div>
  );
}
