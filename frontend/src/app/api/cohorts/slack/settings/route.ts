/**
 * The cohort Slack sync's daily intake form reminder (`reminders`) and its
 * daily Team Notifications message (`teamNotifications`), and Val answering
 * questions in Slack (`valAssistant`), each of which starts off. Whether Slack is live or a dry run is read here too, but set
 * on PUT /api/settings/slack-mode.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { getSlackSyncLive } from "@/lib/cohorts/slack-sync";
import { getTeamNotificationsOn, setTeamNotificationsOn } from "@/lib/cohorts/team-notifications";
import { getIntakeRemindersOn, setIntakeRemindersOn } from "@/lib/logistics/intake-reminders";
import { canManageTrainingSettings } from "@/lib/roles";
import { getValAssistantOn, setValAssistantOn } from "@/lib/val/dispatch";

const bodySchema = z
  .object({ reminders: z.boolean().optional(), teamNotifications: z.boolean().optional(), valAssistant: z.boolean().optional() })
  .strict()
  .refine((b) => b.reminders !== undefined || b.teamNotifications !== undefined || b.valAssistant !== undefined);

async function read() {
  const [live, reminders, teamNotifications, valAssistant] = await Promise.all([
    getSlackSyncLive(),
    getIntakeRemindersOn(),
    getTeamNotificationsOn(),
    getValAssistantOn(),
  ]);
  return NextResponse.json({ live, reminders, teamNotifications, valAssistant });
}

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;
  return read();
}

export const PUT = audited(async function PUT(req: Request) {
  const { error, user } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const { reminders, teamNotifications, valAssistant } = parsed.data;
  const changed: string[] = [];
  if (reminders !== undefined) {
    await setIntakeRemindersOn(user.id, reminders);
    changed.push(`Daily reminder ${reminders ? "on" : "off"}`);
  }
  if (teamNotifications !== undefined) {
    await setTeamNotificationsOn(user.id, teamNotifications);
    changed.push(`Team Notifications ${teamNotifications ? "on" : "off"}`);
  }
  if (valAssistant !== undefined) {
    await setValAssistantOn(user.id, valAssistant);
    changed.push(`Val assistant ${valAssistant ? "on" : "off"}`);
  }
  noteAudit({ target: "slack_settings", targetLabel: changed.join(", ") });
  return read();
});
