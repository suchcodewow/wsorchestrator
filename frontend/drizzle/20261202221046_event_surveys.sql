-- Surveys and superlatives for events, in the tables bootcamps use: a daily
-- survey or a superlatives survey now belongs to a bootcamp or to an event.
--
--   * daily_surveys.bootcamp_id, stage, audience   now nullable; a bootcamp's
--                                                   survey keeps all three
--   * daily_surveys.event_id, event_track_id       an event's survey: one per
--                                                   track and day, sent to the
--                                                   roster on that track
--   * superlative_surveys.bootcamp_id              now nullable; exactly one of
--                                                   it and event_id is set
--   * superlative_surveys.event_id                 an event's, at most one each
--
-- A bootcamp's rows are unchanged, and the new owner checks require of them
-- what was required before.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns, checks and indexes created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.daily_surveys') is null or to_regclass('public.superlative_surveys') is null
     or to_regclass('public.events') is null or to_regclass('public.event_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table daily_surveys alter column bootcamp_id drop not null;
  alter table daily_surveys alter column stage drop not null;
  alter table daily_surveys alter column audience drop not null;
  alter table daily_surveys add column if not exists event_id uuid;
  alter table daily_surveys add column if not exists event_track_id uuid;
  if not exists (select 1 from pg_constraint where conname = 'daily_surveys_event_id_events_id_fk') then
    alter table daily_surveys add constraint daily_surveys_event_id_events_id_fk
      foreign key (event_id) references events (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'daily_surveys_event_track_id_event_tracks_id_fk') then
    alter table daily_surveys add constraint daily_surveys_event_track_id_event_tracks_id_fk
      foreign key (event_track_id) references event_tracks (id) on delete cascade;
  end if;
  alter table daily_surveys drop constraint if exists daily_surveys_owner_check;
  alter table daily_surveys add constraint daily_surveys_owner_check check (
    (bootcamp_id is not null and event_id is null and event_track_id is null and stage is not null and audience is not null)
    or (bootcamp_id is null and event_id is not null and event_track_id is not null and stage is null and audience is null)
  );
  create unique index if not exists daily_surveys_event_day_idx on daily_surveys (event_track_id, day);
  create index if not exists daily_surveys_event_idx on daily_surveys (event_id);

  alter table superlative_surveys alter column bootcamp_id drop not null;
  alter table superlative_surveys add column if not exists event_id uuid;
  if not exists (select 1 from pg_constraint where conname = 'superlative_surveys_event_id_events_id_fk') then
    alter table superlative_surveys add constraint superlative_surveys_event_id_events_id_fk
      foreign key (event_id) references events (id) on delete cascade;
  end if;
  alter table superlative_surveys drop constraint if exists superlative_surveys_owner_check;
  alter table superlative_surveys add constraint superlative_surveys_owner_check
    check ((bootcamp_id is null) <> (event_id is null));
  create unique index if not exists superlative_surveys_event_idx on superlative_surveys (event_id);
end $$;

commit;
