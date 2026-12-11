"use client";

/**
 * The active bootcamp's Google meetings: the switch, off until turned on; whether
 * Google emails guests about the invites, silent unless turned on; each class's
 * meeting title and description, and the time its first day starts and its last
 * day ends; Preview, a dry run of Sync now; and Sync now, which makes a timed
 * meeting on the Revenue Enablement calendar for each day of each class and
 * invites the cohort at that stage.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Eye, Loader2, RefreshCw, XCircle } from "lucide-react";
import { PillSwitch } from "@/components/pill-switch";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { FloatingField, FloatingSelect, FloatingTextarea } from "@/components/ui/floating-field";
import { MEETING_DESCRIPTION_MAX, MEETING_TIME_CHOICES, MEETING_TITLE_MAX } from "@/lib/events/meetings-values";
import { riseChild, staggerParent } from "@/lib/motion";
import type { BootcampMeetingRunSummary, BootcampMeetingsSettings } from "@/lib/scheduler/bootcamp-meetings";

const ERRORS: Record<string, string> = {
  invalid: "That was not saved: check the title and description's length.",
  invalid_times: "That leaves a day with no time: the first day must start before 5:00 PM and the last day end after 7:00 AM.",
  unknown_class: "A class changed — reload the page.",
  no_active_bootcamp: "No bootcamp is active.",
  off: "Turn Meetings on for this bootcamp first.",
  not_configured: "Google is not configured on this deployment.",
  not_connected: "No Google account is connected — connect one on Admin Settings → External Connectors.",
  revoked: "Google no longer accepts the connected account. Connect it again.",
  already_running: "A sync of this bootcamp is already running.",
  google_error: "Google refused the sync.",
  forbidden: "Your access changed — reload the page.",
};

const message = (body: { error?: string; detail?: string } | null, status: number) => {
  const text = ERRORS[body?.error ?? ""] ?? `Something went wrong (${status}).`;
  return body?.detail ? `${text} ${body.detail}` : text;
};

export type Run = Omit<BootcampMeetingRunSummary, "startedAt" | "finishedAt"> & { startedAt: string; finishedAt: string | null };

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

function ClassFields({
  cls,
  zone,
  canManage,
  busy,
  onSave,
  onSaveTimes,
}: {
  cls: BootcampMeetingsSettings["classes"][number];
  /** The IANA zone its hours are in: the bootcamp's facility's. */
  zone: string;
  canManage: boolean;
  busy: boolean;
  onSave: (title: string, description: string) => void;
  onSaveTimes: (times: { firstDayStart?: string; lastDayEnd?: string }) => void;
}) {
  const [title, setTitle] = useState(cls.title || cls.name);
  const [description, setDescription] = useState(cls.description);
  // A title left as the class's name is kept blank, so it follows a renamed class.
  const savedTitle = cls.title || cls.name;
  const changed = title.trim() !== savedTitle || description.trim() !== cls.description;
  return (
    <form
      className="space-y-3 px-5 py-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        const t = title.trim();
        onSave(t === cls.name ? "" : t, description.trim());
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium">{cls.name}</span>
        <div className="flex flex-wrap items-center gap-3">
          <FloatingSelect
            id={`meeting-first-start-${cls.class}`}
            label="First day start"
            wrapperClassName="w-44"
            value={cls.firstDayStart}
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
            {cls.firstDay === cls.lastDay ? cls.firstDay : `${cls.firstDay} to ${cls.lastDay}`}, {zone.replace(/_/g, " ")}
          </span>
          <FloatingSelect
            id={`meeting-last-end-${cls.class}`}
            label="Last day end"
            wrapperClassName="w-44"
            value={cls.lastDayEnd}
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
        id={`meeting-title-${cls.class}`}
        label="Title"
        value={title}
        disabled={!canManage}
        maxLength={MEETING_TITLE_MAX}
        onChange={(e) => setTitle(e.target.value)}
      />
      <FloatingTextarea
        id={`meeting-description-${cls.class}`}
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

export function BootcampMeetingsView({ settings }: { settings: BootcampMeetingsSettings }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"switch" | "classes" | "sync" | "preview" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(patch: Record<string, unknown>, what: "switch" | "classes") {
    setBusy(what);
    setError(null);
    try {
      const res = await fetch("/api/cohorts/meetings", {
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
          ? "A timed Google meeting is made on the Revenue Enablement calendar for each day of each class still to come, and the cohort at that stage is invited. Google emails them."
          : "A timed Google meeting is made on the Revenue Enablement calendar for each day of each class still to come, and the cohort at that stage is invited. Google sends no email.",
        confirmLabel: "Sync",
      }))
    ) {
      return;
    }
    setBusy(preview ? "preview" : "sync");
    setError(null);
    try {
      const res = await fetch("/api/cohorts/meetings/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preview ? { preview: true } : {}),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(message(body, res.status));
        router.refresh();
      } else if (body.runId) {
        router.push(`/scheduler/active/meetings/${body.runId}`);
      } else {
        router.refresh();
      }
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const syncing = busy === "sync" || busy === "preview" || settings.running;
  const disabled = busy !== null;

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
        <div className="flex flex-wrap items-center gap-3 px-5 py-2.5">
          <PillSwitch
            label={`Auto Sync Meetings ${settings.enabled ? "On" : "Off"}`}
            on={settings.enabled}
            disabled={disabled}
            onChange={(on) => void save({ enabled: on }, "switch")}
          />
          <PillSwitch
            label={`Meeting Update Email ${settings.sendUpdates ? "On" : "Off"}`}
            on={settings.sendUpdates}
            disabled={disabled}
            onChange={(on) => void save({ sendUpdates: on }, "switch")}
          />
          <PillSwitch
            label={`Instructor Sessions ${settings.sessions ? "On" : "Off"}`}
            on={settings.sessions}
            disabled={disabled}
            title="Also make a meeting for each session, inviting whoever leads or helps with it"
            onChange={(on) => void save({ sessions: on }, "switch")}
          />
          <div className="ml-auto flex flex-wrap gap-2">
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
              title={
                !settings.enabled
                  ? "Turn Auto Sync Meetings on first"
                  : settings.live
                    ? undefined
                    : "Google Meetings sync is in dry run, so this only logs what it would do"
              }
              onClick={() => void sync(false)}
            >
              {busy === "sync" || (settings.running && busy === null) ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {busy === "sync" ? "Syncing…" : "Sync now"}
            </Button>
          </div>
        </div>
        {settings.classes.map((cls) => (
          <ClassFields
            key={`${cls.class}:${cls.title}:${cls.description}`}
            cls={cls}
            zone={settings.timeZone}
            canManage
            busy={busy !== null}
            onSave={(title, description) => void save({ classes: [{ class: cls.class, title, description }] }, "classes")}
            onSaveTimes={(times) => void save({ classes: [{ class: cls.class, ...times }] }, "classes")}
          />
        ))}
      </motion.div>
    </motion.div>
  );
}
