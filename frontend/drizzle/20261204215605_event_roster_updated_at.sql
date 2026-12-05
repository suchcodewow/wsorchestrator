-- When anything about someone on an event's roster last changed: being put
-- on it, by hand or the first time the rules find them in HiBob; being taken
-- off or put back; their space, tracks, notes or a guest's details; leaving
-- the company or coming back; and each RSVP they save. The roster sorts by it.
--
--   * event_roster.updated_at        set to the later of when they were put
--                                    on the roster and their latest RSVP
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — column added and filled
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_roster') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'event_roster' and column_name = 'updated_at') then
    alter table event_roster add column updated_at timestamptz not null default now();
    update event_roster r
       set updated_at = greatest(r.added_at, coalesce(
             (select max(v.submitted_at) from event_rsvp_responses v where v.event_id = r.event_id and v.email = r.email),
             r.added_at));
  end if;

  create index if not exists event_roster_updated_idx on event_roster (event_id, updated_at);
end $$;

commit;
