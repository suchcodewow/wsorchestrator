"use client";

/**
 * An event's Slack channel: the switch, off until turned on; the channel's
 * name, made from the event's until changed; Preview, a dry run of Sync now;
 * Sync now, which creates the channel if it is missing and invites everyone on
 * the roster not yet in it; and every sync and preview, each opening on what
 * it did, and to whom.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Eye, Loader2, RefreshCw, User } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, useRowLink } from "@/components/data-table";
import { PillSwitch } from "@/components/pill-switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { FloatingField } from "@/components/ui/floating-field";
import type { EventSlackSettings } from "@/lib/events/slack";
import { CHANNEL_NAME } from "@/lib/events/slack-values";
import type { SlackSyncSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { formatWhen } from "@/lib/format-values";
import { RunResult, type SlackRun } from "@/app/(app)/scheduler/active/slack/slack-view";

const ERRORS: Record<string, string> = {
  invalid: "A channel name is lowercase letters, digits, hyphens and underscores, starting with a letter or digit.",
  off: "Turn Slack on for this event first.",
  not_configured: "Slack is not connected — add the app on Scheduler → Active bootcamp → Slack.",
  already_running: "A sync of this event is already running.",
  slack_error: "Slack refused the sync.",
  forbidden: "Your access changed — reload the page.",
  not_found: "This event no longer exists.",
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
  const [channel, setChannel] = useState(settings.channel || settings.defaultChannel);
  const [busy, setBusy] = useState<"switch" | "channel" | "reminders" | "sync" | "preview" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runsHref = (id: string) => `/events/${eventId}/slack/${id}`;
  const shown = settings.channel || settings.defaultChannel;
  const typed = channel.trim().toLowerCase();
  const changed = typed !== shown;

  async function save(
    patch: { enabled?: boolean; rsvpReminders?: boolean; leaderReminders?: boolean; channel?: string },
    what: "switch" | "channel" | "reminders",
  ) {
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
        title: "Sync Slack now?",
        description: `#${shown} is created if Slack has no channel of that name, and everyone on the roster not in it is invited. No one is removed.`,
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
            <PillSwitch
              label={settings.leaderReminders ? "On" : "Off"}
              on={settings.leaderReminders}
              disabled={!canManage || busy !== null}
              title={canManage ? undefined : "Edit on this event turns it on or off"}
              onChange={(on) => void save({ leaderReminders: on }, "reminders")}
            />
          </div>
        )}
        <form
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!CHANNEL_NAME.test(typed)) return setError(ERRORS.invalid!);
            // The event's own name's channel is kept as blank, so it follows a renamed event.
            void save({ channel: typed === settings.defaultChannel ? "" : typed }, "channel");
          }}
        >
          <FloatingField
            id="slack-channel"
            label="Channel"
            wrapperClassName="max-w-sm min-w-0 flex-1"
            value={channel}
            disabled={!canManage}
            maxLength={80}
            onChange={(e) => setChannel(e.target.value)}
            className="font-mono"
          />
          <div className="flex min-w-0 items-center justify-end gap-2">
            {canManage && changed && (
              <Button type="submit" size="sm" variant="outline" disabled={busy !== null}>
                {busy === "channel" && <Loader2 className="animate-spin" />}
                Save
              </Button>
            )}
          </div>
        </form>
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
                title={!settings.enabled ? "Turn Slack on first" : changed ? "Save the channel's name first" : undefined}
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
