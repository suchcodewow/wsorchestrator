/**
 * The Slack tab's Configuration: the app's install, whether Slack is in dry run or live,
 * the intake form's daily reminder, the active bootcamp's channels, and previewing and syncing now.
 */

import { activeCohortChannels, getSlackSyncLive, slackSyncInProgress } from "@/lib/cohorts/slack-sync";
import { getTeamNotificationsOn, teamNotificationsSentToday } from "@/lib/cohorts/team-notifications";
import { getIntakeRemindersOn, intakeRemindersSentToday, outstandingIntake } from "@/lib/logistics/intake-reminders";
import { envSlackToken } from "@/lib/slack";
import { getSlackInstallation, slackApp } from "@/lib/slack-app";
import { getValAssistantOn } from "@/lib/val/dispatch";
import { SlackSyncView } from "../slack-view";
import { activeTabGate } from "../../gate";

export default async function SlackConfigurationPage() {
  await activeTabGate("/scheduler/active/slack");
  const [running, live, active, installation, remindersOn, sentToday, { counts }, teamOn, teamSentToday, valOn] = await Promise.all([
    slackSyncInProgress(),
    getSlackSyncLive(),
    activeCohortChannels(),
    getSlackInstallation(),
    getIntakeRemindersOn(),
    intakeRemindersSentToday(),
    outstandingIntake(),
    getTeamNotificationsOn(),
    teamNotificationsSentToday(),
    getValAssistantOn(),
  ]);
  const envToken = Boolean(envSlackToken());

  return (
    <SlackSyncView
      configured={Boolean(installation?.readable) || envToken}
      connection={{
        appConfigured: Boolean(slackApp()),
        envToken,
        installation: installation && { ...installation, installedAt: installation.installedAt.toISOString() },
      }}
      live={live}
      active={active}
      reminders={{ on: remindersOn, sentToday, counts }}
      team={{ on: teamOn, sentToday: teamSentToday }}
      valAssistant={valOn}
      running={running}
    />
  );
}
