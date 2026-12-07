-- Leader Choice on an event's tracks. Beside each track's Required, Optional
-- and Ignored rule groups, a list of people who manage someone; each decides,
-- on that track, for everyone in their org, and is reminded daily on Slack
-- while anyone there is still undecided.
--
--   * event_track_leaders                    a track's leaders, by email
--   * event_leader_choices                   one leader's choice for one person on one track
--   * events.slack_leader_reminders          the daily leader reminders' switch
--   * events.slack_leader_reminded_on        the day they last went out
--   * event_roster.source                    may now be 'leader'
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — tables, columns and constraints added
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists event_track_leaders (
    track_id uuid not null references event_tracks(id) on delete cascade,
    email text not null,
    added_by text references users(id) on delete set null,
    added_at timestamptz not null default now(),
    primary key (track_id, email)
  );
  create index if not exists event_track_leaders_email_idx on event_track_leaders (email);

  create table if not exists event_leader_choices (
    event_id uuid not null references events(id) on delete cascade,
    track_id uuid not null references event_tracks(id) on delete cascade,
    email text not null,
    choice text not null,
    leader_email text not null,
    decided_by text references users(id) on delete set null,
    decided_at timestamptz not null default now(),
    primary key (track_id, email),
    constraint event_leader_choices_choice_check check (choice in ('required', 'optional', 'no'))
  );
  create index if not exists event_leader_choices_event_idx on event_leader_choices (event_id, email);

  alter table events add column if not exists slack_leader_reminders boolean not null default false;
  alter table events add column if not exists slack_leader_reminded_on date;
  if not exists (select 1 from pg_constraint where conname = 'events_slack_leader_reminders_check') then
    alter table events add constraint events_slack_leader_reminders_check check (not slack_leader_reminders or slack_enabled);
  end if;

  alter table event_roster drop constraint if exists event_roster_source_check;
  alter table event_roster add constraint event_roster_source_check check (source in ('rule', 'added', 'leader'));
end $$;

commit;
