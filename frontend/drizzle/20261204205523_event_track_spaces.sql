-- Rule groups belong to tracks, not to the event: each track has its own
-- Required, Optional and Ignored groups, and the event's roster is everyone
-- some track puts on it. Someone is required if any track requires them.
--
--   * event_track_groups             one row per rule group in one space of
--                                    one track
--   * from event_roster_groups       a track that named a rule group of its own
--                                    has it as Required, with the event's
--                                    Ignored groups; a track that named none
--                                    takes all of the event's groups, space for
--                                    space
--   * event_roster_groups            dropped
--   * event_tracks.rule_group_id     dropped, once copied
--
-- Nothing reads the old shape: the Events pages are not in use yet.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — table added, groups copied, the old table and column dropped
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_tracks') is null or to_regclass('public.event_rule_groups') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists event_track_groups (
    track_id uuid not null
      constraint event_track_groups_track_id_event_tracks_id_fk references event_tracks (id) on delete cascade,
    rule_group_id uuid not null
      constraint event_track_groups_rule_group_id_event_rule_groups_id_fk references event_rule_groups (id) on delete cascade,
    space text not null,
    constraint event_track_groups_track_id_rule_group_id_pk primary key (track_id, rule_group_id),
    constraint event_track_groups_space_check check (space in ('required', 'optional', 'ignored'))
  );
  create index if not exists event_track_groups_group_idx on event_track_groups (rule_group_id);

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'event_tracks' and column_name = 'rule_group_id') then
    -- A track's own group is Required on it.
    insert into event_track_groups (track_id, rule_group_id, space)
    select t.id, t.rule_group_id, 'required' from event_tracks t
     where t.rule_group_id is not null
    on conflict do nothing;

    if to_regclass('public.event_roster_groups') is not null then
      -- ...with the event's Ignored groups, still left off it.
      insert into event_track_groups (track_id, rule_group_id, space)
      select t.id, g.rule_group_id, 'ignored'
        from event_tracks t join event_roster_groups g on g.event_id = t.event_id and g.space = 'ignored'
       where t.rule_group_id is not null
      on conflict do nothing;
      -- A track with no group of its own takes the event's, space for space.
      insert into event_track_groups (track_id, rule_group_id, space)
      select t.id, g.rule_group_id, g.space
        from event_tracks t join event_roster_groups g on g.event_id = t.event_id
       where t.rule_group_id is null
      on conflict do nothing;
    end if;

    alter table event_tracks drop column rule_group_id;
  end if;

  drop table if exists event_roster_groups;
end $$;

commit;
