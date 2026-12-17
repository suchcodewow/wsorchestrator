-- Required Teams on an event's tracks. Beside a track's Required, Optional and
-- Ignored rule groups, a list of people: each, and everyone who reports up to
-- them, is required on that track.
--
--   * event_track_teams   a track's teams, by the head's email
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — table added
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_tracks') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists event_track_teams (
    track_id uuid not null references event_tracks(id) on delete cascade,
    email text not null,
    added_by text references users(id) on delete set null,
    added_at timestamptz not null default now(),
    primary key (track_id, email)
  );
end $$;

commit;
