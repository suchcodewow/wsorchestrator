-- A history for each person on an event's roster: every change to their place
-- on it, when, by whom and why, newest first in the roster's accordion.
--
--   * event_roster_changes                   one change to one person on one roster
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the table and its indexes added
--   * already migrated — nothing changes

begin;

do $$
begin
  if to_regclass('public.event_roster') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists event_roster_changes (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references events(id) on delete cascade,
    roster_id uuid,
    email text,
    at timestamptz not null default now(),
    actor_id text references users(id) on delete set null,
    cause text not null,
    summary text not null,
    note text not null default '',
    detail jsonb not null default '{}'::jsonb,
    constraint event_roster_changes_cause_check check (cause in ('hand', 'refresh', 'leader', 'event', 'rules', 'sync', 'hibob'))
  );
  create index if not exists event_roster_changes_email_idx on event_roster_changes (event_id, email, at);
  create index if not exists event_roster_changes_roster_idx on event_roster_changes (event_id, roster_id, at);
end $$;

commit;
