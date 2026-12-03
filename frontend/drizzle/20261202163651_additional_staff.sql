-- Additional Staff: a bootcamp's guest judges become its Additional Staff, at
-- View or Edit, as an event's people are; and an event session's comments can
-- tag its people.
--
--   * bootcamp_judges.level    'view' (every judge until now) or 'edit'
--   * mentions.event_id        an event session comment's mention; bootcamp_id
--                              is now nullable, and exactly one of the two is set
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns and checks created; every judge stays at View
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.bootcamp_judges') is null or to_regclass('public.mentions') is null
     or to_regclass('public.events') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table bootcamp_judges add column if not exists level text not null default 'view';
  alter table bootcamp_judges drop constraint if exists bootcamp_judges_level_check;
  alter table bootcamp_judges add constraint bootcamp_judges_level_check check (level in ('view', 'edit'));

  alter table mentions alter column bootcamp_id drop not null;
  alter table mentions add column if not exists event_id uuid;
  if not exists (select 1 from pg_constraint where conname = 'mentions_event_id_events_id_fk') then
    alter table mentions add constraint mentions_event_id_events_id_fk
      foreign key (event_id) references events (id) on delete cascade;
  end if;
  alter table mentions drop constraint if exists mentions_one_schedule_check;
  alter table mentions add constraint mentions_one_schedule_check
    check (num_nonnulls(bootcamp_id, event_id) = 1 and (event_id is null or comment_id is not null));
end $$;

commit;
