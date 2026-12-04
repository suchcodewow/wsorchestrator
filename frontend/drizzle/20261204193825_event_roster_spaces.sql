-- An event's roster follows rule groups in three spaces instead of one group:
-- Required, Optional and Ignored. Whom an Ignored group matches is left off,
-- whatever else matches them; of the rest, anyone a Required group matches is
-- required, and anyone only an Optional group matches is optional. Someone
-- added by hand is in the space picked for them, which the rules never change.
-- A required person who says they cannot attend gives a reason.
--
--   * event_roster_groups            one row per rule group in one space of
--                                    one event; the group an event followed
--                                    (events.rule_group_id) becomes Required
--   * events.rule_group_id           dropped once copied: nothing uses the
--                                    Events pages yet, so no old reader of it
--                                    is kept
--   * event_roster.attendance        'required' or 'optional'; everyone already
--                                    on a roster is required
--   * event_roster.attendance_pinned the space was picked by hand
--   * event_rsvp_responses
--       .decline_reason              why a required person cannot attend
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — table and columns added, each event's group copied,
--                        then events.rule_group_id dropped
--   * already migrated — nothing changes; a group already copied is kept

begin;

do $$
begin
  if to_regclass('public.events') is null or to_regclass('public.event_rule_groups') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  -- 20261204205523_event_track_spaces.sql moves the groups to tracks and drops
  -- this table; once it has run, there is nothing more here to do.
  if to_regclass('public.event_track_groups') is not null then
    raise notice 'groups are on tracks already — nothing to migrate';
    return;
  end if;

  create table if not exists event_roster_groups (
    event_id uuid not null
      constraint event_roster_groups_event_id_events_id_fk references events (id) on delete cascade,
    rule_group_id uuid not null
      constraint event_roster_groups_rule_group_id_event_rule_groups_id_fk references event_rule_groups (id) on delete cascade,
    space text not null,
    constraint event_roster_groups_event_id_rule_group_id_pk primary key (event_id, rule_group_id),
    constraint event_roster_groups_space_check check (space in ('required', 'optional', 'ignored'))
  );
  create index if not exists event_roster_groups_group_idx on event_roster_groups (rule_group_id);

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'events' and column_name = 'rule_group_id') then
    insert into event_roster_groups (event_id, rule_group_id, space)
    select e.id, e.rule_group_id, 'required' from events e
     where e.rule_group_id is not null
    on conflict do nothing;
    alter table events drop column rule_group_id;
  end if;

  alter table event_roster add column if not exists attendance text not null default 'required';
  alter table event_roster add column if not exists attendance_pinned boolean not null default false;
  alter table event_roster drop constraint if exists event_roster_attendance_check;
  alter table event_roster add constraint event_roster_attendance_check check (attendance in ('required', 'optional'));

  -- Someone added by hand keeps the space they are in.
  update event_roster set attendance_pinned = true where source = 'added' and not attendance_pinned;

  alter table event_rsvp_responses add column if not exists decline_reason text not null default '';
end $$;

commit;
