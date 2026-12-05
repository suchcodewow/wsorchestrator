-- An event's Slack tab gets Daily RSVP Reminders: while it is on, everyone on
-- the roster, required or optional, who has not answered the RSVP is sent a
-- Slack message each day with a link to it. It can only be on while the
-- event's Slack is.
--
--   * events.slack_rsvp_reminders    the switch; off until turned on
--   * events.slack_rsvp_reminded_on  the day (America/New_York) it last sent

begin;

alter table events add column if not exists slack_rsvp_reminders boolean not null default false;
alter table events add column if not exists slack_rsvp_reminded_on date;

-- Slack off takes the reminders with it.
update events set slack_rsvp_reminders = false where slack_rsvp_reminders and not slack_enabled;

alter table events drop constraint if exists events_slack_reminders_check;
alter table events add constraint events_slack_reminders_check check (not slack_rsvp_reminders or slack_enabled);

commit;
