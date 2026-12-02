-- One sessions table for every schedule: schedule_sessions now holds an event's
-- sessions as well as a bootcamp's, so the Events schedule uses the Training
-- scheduler.
--
--   * bootcamp_id                 now nullable; exactly one of it and event_id is set
--   * event_id, event_track_id    an event session's event and track; its `track`
--                                 is the event track's id as text
--   * audience 'general'          an event session for the roster's general group
--   * event_sessions              copied in, with a presenter kept at the top of
--                                 the description, and left in place unread
--
-- A bootcamp row is unchanged: it keeps its bootcamp_id and one of the four
-- fixed tracks, which the new track check still requires of it.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns, checks and index created, event sessions copied
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.schedule_sessions') is null or to_regclass('public.events') is null
     or to_regclass('public.event_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table schedule_sessions alter column bootcamp_id drop not null;
  alter table schedule_sessions add column if not exists event_id uuid;
  alter table schedule_sessions add column if not exists event_track_id uuid;
  if not exists (select 1 from pg_constraint where conname = 'schedule_sessions_event_id_events_id_fk') then
    alter table schedule_sessions add constraint schedule_sessions_event_id_events_id_fk
      foreign key (event_id) references events (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'schedule_sessions_event_track_id_event_tracks_id_fk') then
    alter table schedule_sessions add constraint schedule_sessions_event_track_id_event_tracks_id_fk
      foreign key (event_track_id) references event_tracks (id) on delete cascade;
  end if;

  alter table schedule_sessions drop constraint if exists schedule_sessions_track_check;
  alter table schedule_sessions add constraint schedule_sessions_track_check check (
    (bootcamp_id is not null and event_id is null and event_track_id is null and track in ('btc', 'int', 'btc_se', 'int_se'))
    or (bootcamp_id is null and event_id is not null and event_track_id is not null and track = event_track_id::text)
  );
  alter table schedule_sessions drop constraint if exists schedule_sessions_audience_check;
  alter table schedule_sessions add constraint schedule_sessions_audience_check
    check (audience in ('both', 'sales', 'engineers') or (event_id is not null and audience = 'general'));

  create index if not exists schedule_sessions_event_idx on schedule_sessions (event_id, track, day, start_minute);

  if to_regclass('public.event_sessions') is not null then
    insert into schedule_sessions (id, event_id, event_track_id, track, day, start_minute, minutes, lane, kind, audience,
                                   name, description, emoji, color, room_id, created_by, created_at, updated_at)
    select es.id, es.event_id, es.track_id, es.track_id::text, es.day, es.start_minute, es.minutes, es.lane, 'main', 'both',
           es.name,
           case when btrim(es.presenter) = '' then es.description
                when btrim(es.description) = '' then 'Presenter: ' || btrim(es.presenter)
                else 'Presenter: ' || btrim(es.presenter) || E'\n\n' || es.description end,
           es.emoji, es.color, es.room_id, es.created_by, es.created_at, es.updated_at
      from event_sessions es
     on conflict (id) do nothing;
  end if;
end $$;

commit;
