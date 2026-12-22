"use client";

/**
 * An event's Slack channels: the switch, off until turned on; the event's
 * channel and each track's, each named from the event's or track's own until
 * changed and each public, private or off; Preview, a dry run of Sync now;
 * Sync now, which creates the channel if it is missing and invites everyone on
 * the roster not yet in it; and every sync and preview, each opening on what
 * it did, and to whom.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Eye, Loader2, RefreshCw, Send, User } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, useRowLink } from "@/components/data-table";
import { PillSwitch } from "@/components/pill-switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmDialog, noticeDialog } from "@/components/ui/confirm";
import { FloatingField } from "@/components/ui/floating-field";
import type { EventSlackSettings } from "@/lib/events/slack";
import { CHANNEL_NAME, SLACK_CHANNEL_MODES, type SlackChannelMode } from "@/lib/events/slack-values";
import { cn } from "@/lib/utils";
import type { SlackSyncSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { formatWhen } from "@/lib/format-values";
import { RunResult, type SlackRun } from "@/app/(app)/scheduler/active/slack/slack-view";

const ERRORS: Record<string, string> = {
  unknown_track: "A track changed — reload the page.",
  invalid: "A channel name is lowercase letters, digits, hyphens and underscores, starting with a letter or digit.",
  off: "Turn Slack on for this event first.",
  not_configured: "Slack is not connected — add the app on Scheduler → Active bootcamp → Slack.",
  already_running: "A sync of this event is already running.",
  slack_error: "Slack refused the sync.",
  forbidden: "Your access changed — reload the page.",
  not_found: "This event no longer exists.",
};

const MODE_LABEL: Record<SlackChannelMode, string> = { public: "Public", private: "Private", off: "Off" };

/** Public, private or off, in the bordered pill the page's switches sit in. */
function ModeToggle({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: SlackChannelMode;
  disabled: boolean;
  onChange: (mode: SlackChannelMode) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border bg-card p-0.5 shadow-xs">
      {SLACK_CHANNEL_MODES.map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={value === mode}
          disabled={disabled}
          onClick={() => value !== mode && onChange(mode)}
          className={cn(
            "cursor-pointer rounded-md px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
            "disabled:cursor-not-allowed disabled:opacity-50",
            value === mode ? "bg-muted font-medium text-foreground" : "text-muted-foreground enabled:hover:text-foreground",
          )}
        >
          {MODE_LABEL[mode]}
        </button>
      ))}
    </div>
  );
}

type PatchBody = {
  enabled?: boolean;
  rsvpReminders?: boolean;
  leaderReminders?: boolean;
  channel?: string;
  channelMode?: SlackChannelMode;
  tracks?: { id: string; channel?: string; mode?: SlackChannelMode }[];
};

const message = (body: { error?: string; detail?: string } | null, status: number) => {
  const text = ERRORS[body?.error ?? ""] ?? `Something went wrong (${status}).`;
  return body?.detail ? `${text} ${body.detail}` : text;
};

export function EventSlackView({
  eventId,
  settings,
  canManage,
  query,
  page,
}: {
  eventId: string;
  settings: EventSlackSettings;
  canManage: boolean;
  query: ListQuery<SlackSyncSort>;
  page: Page<SlackRun>;
}) {
  const router = useRouter();
  const rowLink = useRowLink();
  const sortProps = { sort: query.sort, dir: query.dir };
  /** Each channel's name as typed, by "event" or the track's id. */
  const [typedNames, setTypedNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runsHref = (id: string) => `/events/${eventId}/slack/${id}`;
  const shown = settings.channel || settings.defaultChannel;
  // A channel row: what is set, what its name is made from, what is typed (the set name until edited) and whether that differs.
  const rows = [
    { key: "event", label: "Event channel", set: shown, base: settings.defaultChannel, mode: settings.channelMode },
    ...settings.tracks.map((t) => ({
      key: t.id,
      label: t.name,
      set: t.channel || t.defaultChannel,
      base: t.defaultChannel,
      mode: t.mode,
    })),
  ].map((r) => {
    const typed = (typedNames[r.key] ?? r.set).trim().toLowerCase();
    return { ...r, text: typedNames[r.key] ?? r.set, typed, changed: typed !== r.set };
  });
  const changed = rows.some((r) => r.changed);

  /** Saves one channel's name or mode; a name equal to the one made from its own is kept blank, so it follows a rename. */
  function saveChannel(key: string, change: { name?: string; mode?: SlackChannelMode }) {
    const base = rows.find((r) => r.key === key)!.base;
    const channel = change.name === undefined ? undefined : change.name === base ? "" : change.name;
    const done = () =>
      setTypedNames((n) => {
        const rest = { ...n };
        delete rest[key];
        return rest;
      });
    if (key === "event") {
      return save({ ...(channel !== undefined && { channel }), ...(change.mode && { channelMode: change.mode }) }, key, done);
    }
    return save({ tracks: [{ id: key, ...(channel !== undefined && { channel }), ...(change.mode && { mode: change.mode }) }] }, key, done);
  }

  async function save(patch: PatchBody, what: string, done?: () => void) {
    setBusy(what);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/slack`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) setError(message(body, res.status));
      else {
        done?.();
        router.refresh();
      }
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
        title: "Sync Slack now?",
        description: `${rows
          .filter((r) => r.mode !== "off")
          .map((r) => `#${r.set}`)
          .join(
            ", ",
          )} ${rows.filter((r) => r.mode !== "off").length === 1 ? "is" : "are"} created if Slack has no channel of that name, and everyone who belongs in each and is not in it is invited. No one is removed.`,
        confirmLabel: "Sync",
      }))
    ) {
      return;
    }
    setBusy(preview ? "preview" : "sync");
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/slack/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preview ? { preview: true } : {}),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(message(body, res.status));
        router.refresh();
      } else {
        router.push(runsHref(body.runId));
      }
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  /** Messages every leader still to decide now, or with `preview` only says whom it would. */
  async function remindLeaders(preview: boolean) {
    if (
      !preview &&
      settings.live &&
      !(await confirmDialog({
        title: "Remind leaders now?",
        description: "Val sends each leader with people still to decide a Slack message with a link to Leader Choice.",
        confirmLabel: "Remind",
      }))
    ) {
      return;
    }
    setBusy(preview ? "leaders-preview" : "leaders");
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/slack/leader-reminders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preview ? { preview: true } : {}),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(message(body, res.status));
        return;
      }
      const names = (body.leaders as { fullName: string; email: string; people: number }[]).map(
        (l) => `${l.fullName || l.email} (${l.people})`,
      );
      const dry = preview || body.dryRun;
      await noticeDialog({
        title: dry ? "Dry run: no one was messaged" : `${body.messaged} ${body.messaged === 1 ? "leader" : "leaders"} messaged`,
        description: [
          names.length > 0 ? `${dry ? "Would message" : "Messaged"}: ${names.join(", ")}.` : "No leader has anyone still to decide.",
          body.notInSlack > 0 && `${body.notInSlack} not in Slack.`,
          body.failed > 0 && `${body.failed} failed.`,
          body.note,
        ]
          .filter(Boolean)
          .join(" "),
      });
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const syncing = busy === "sync" || busy === "preview" || settings.running;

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
          <span className="text-sm font-medium">Slack</span>
          <PillSwitch
            label={settings.enabled ? "On" : "Off"}
            on={settings.enabled}
            disabled={!canManage || busy !== null}
            title={canManage ? undefined : "Edit on this event turns it on or off"}
            onChange={(on) => void save({ enabled: on }, "switch")}
          />
        </div>
        {settings.enabled && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
            <span className="text-sm font-medium">Daily RSVP Reminders</span>
            <PillSwitch
              label={settings.rsvpReminders ? "On" : "Off"}
              on={settings.rsvpReminders}
              disabled={!canManage || busy !== null}
              title={canManage ? undefined : "Edit on this event turns it on or off"}
              onChange={(on) => void save({ rsvpReminders: on }, "reminders")}
            />
          </div>
        )}
        {settings.enabled && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
            <span className="text-sm font-medium">Daily Leader Reminders</span>
            <div className="flex flex-wrap items-center gap-2">
              {canManage && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    title="A dry run: see which leaders Remind now would message, without sending anything"
                    onClick={() => void remindLeaders(true)}
                  >
                    {busy === "leaders-preview" ? <Loader2 className="animate-spin" /> : <Eye />}
                    Preview
                  </Button>
                  <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void remindLeaders(false)}>
                    {busy === "leaders" ? <Loader2 className="animate-spin" /> : <Send />}
                    Remind now
                  </Button>
                </>
              )}
              <PillSwitch
                label={settings.leaderReminders ? "On" : "Off"}
                on={settings.leaderReminders}
                disabled={!canManage || busy !== null}
                title={canManage ? undefined : "Edit on this event turns it on or off"}
                onChange={(on) => void save({ leaderReminders: on }, "reminders")}
              />
            </div>
          </div>
        )}
        {rows.map((r) => (
          <form
            key={r.key}
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!CHANNEL_NAME.test(r.typed)) return setError(ERRORS.invalid!);
              void saveChannel(r.key, { name: r.typed });
            }}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
              <span className="w-40 shrink-0 truncate text-sm font-medium" title={r.label}>
                {r.label}
              </span>
              <FloatingField
                id={`slack-channel-${r.key}`}
                label="Channel"
                wrapperClassName="max-w-sm min-w-0 flex-1"
                value={r.text}
                disabled={!canManage || r.mode === "off"}
                maxLength={80}
                onChange={(e) => setTypedNames((n) => ({ ...n, [r.key]: e.target.value }))}
                className="font-mono"
              />
              {canManage && r.changed && (
                <Button type="submit" size="sm" variant="outline" disabled={busy !== null}>
                  {busy === r.key && <Loader2 className="animate-spin" />}
                  Save
                </Button>
              )}
            </div>
            <ModeToggle
              label={`${r.label} channel`}
              value={r.mode}
              disabled={!canManage || busy !== null}
              onChange={(mode) => void saveChannel(r.key, { mode })}
            />
          </form>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <span className="text-sm text-muted-foreground">
            {!settings.connected ? "Slack is not connected" : settings.live ? "Slack sync is live" : "Slack sync is in dry run"}
          </span>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={syncing}
                title="A dry run: see what Sync now would create and invite, without doing any of it"
                onClick={() => void sync(true)}
              >
                {busy === "preview" ? <Loader2 className="animate-spin" /> : <Eye />}
                Preview
              </Button>
              <Button
                variant="brand"
                size="sm"
                disabled={syncing || !settings.enabled || changed || (settings.live && !settings.connected)}
                title={!settings.enabled ? "Turn Slack on first" : changed ? "Save the channel names first" : undefined}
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
                <tr key={run.id} className={`${LINK_ROW} align-top`} onClick={rowLink(runsHref(run.id))}>
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums">
                    <Link href={runsHref(run.id)} className="group-hover:underline">
                      {formatWhen(run.startedAt)}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <User className="size-3.5" />
                      {run.triggeredBy ?? "Someone since removed"}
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
