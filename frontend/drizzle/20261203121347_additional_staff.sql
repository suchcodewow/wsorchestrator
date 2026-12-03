-- One Additional Staff table for every schedule: who is named on a bootcamp's
-- or an event's Additional Staff, and at which level, in place of
-- bootcamp_judges and event_access.
--
--   * additional_staff            one row per person per bootcamp or event:
--                                 exactly one of bootcamp_id and event_id is
--                                 set; level is view, edit or, on an event
--                                 alone, admin
--   * bootcamp_judges' rows       copied with their ids, so a staff id an API
--                                 caller holds still names the same person
--   * event_access's rows         copied, each given an id
--   * bootcamp_judges and
--     event_access                left in place, no longer read or written,
--                                 until this copy has been checked in
--                                 production; a later migration drops them
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — table created and both copied in
--   * already migrated — the table exists; only rows not yet copied are copied

begin;

do $$
begin
  if to_regclass('public.bootcamps') is null or to_regclass('public.events') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists additional_staff (
    id uuid primary key default gen_random_uuid(),
    bootcamp_id uuid references bootcamps (id) on delete cascade,
    event_id uuid references events (id) on delete cascade,
    email text not null,
    level text not null default 'view',
    added_by text references users (id) on delete set null,
    added_at timestamptz not null default now(),
    constraint additional_staff_owner_check check (num_nonnulls(bootcamp_id, event_id) = 1),
    constraint additional_staff_level_check check (level in ('view', 'edit', 'admin') and (level <> 'admin' or event_id is not null))
  );
  create unique index if not exists additional_staff_bootcamp_email_idx on additional_staff (bootcamp_id, email);
  create unique index if not exists additional_staff_event_email_idx on additional_staff (event_id, email);
  create index if not exists additional_staff_email_idx on additional_staff (email);

  if to_regclass('public.bootcamp_judges') is not null then
    insert into additional_staff (id, bootcamp_id, email, level, added_by, added_at)
    select id, bootcamp_id, lower(email), level, added_by, added_at from bootcamp_judges
    on conflict do nothing;
  end if;
  if to_regclass('public.event_access') is not null then
    insert into additional_staff (event_id, email, level, added_by, added_at)
    select event_id, lower(email), level, added_by, added_at from event_access
    on conflict do nothing;
  end if;
end $$;

commit;
