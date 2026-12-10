-- The Mindtickle modules a Diagnostic placement assigns, for the Automation
-- tab under Diagnostic Settings. One row per (subject, track, level, module).
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the table created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists iris_automation_modules (
    id uuid primary key default gen_random_uuid(),
    subject text not null,
    track text not null,
    level integer not null,
    series_id text not null,
    module_id text not null,
    series_name text not null,
    module_name text not null,
    added_by text
      constraint iris_automation_modules_added_by_users_id_fk references users (id) on delete set null,
    added_at timestamptz not null default now(),
    constraint iris_automation_modules_track_check check (track in ('AE', 'SE', 'SDR')),
    constraint iris_automation_modules_level_check check (level between 1 and 3)
  );
  create unique index if not exists iris_automation_modules_cell_module_idx
    on iris_automation_modules (subject, track, level, series_id, module_id);
end $$;

commit;
