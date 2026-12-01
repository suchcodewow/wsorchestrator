-- Workday parallel sync: the Sales Bootcamp report pulled alongside HiBob,
-- stored and shown on Cohort Settings, and used for nothing else yet.
--
--   * table  workday_employees   Cohort Settings → Workday Employees
--   * table  workday_sync_runs   Cohort Settings → Workday
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — both tables created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.users') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists workday_employees (
    email text primary key,
    full_name text not null default '',
    title text not null default '',
    department text not null default '',
    location text not null default '',
    manager_email text not null default '',
    start_date date,
    active_effective_date date,
    worker_type text not null default '',
    employee_type text not null default '',
    management_chain text not null default '',
    raw jsonb not null,
    imported_at timestamptz not null default now(),
    active boolean not null default true
  );
  create index if not exists workday_employees_manager_idx on workday_employees (manager_email);

  create table if not exists workday_sync_runs (
    id uuid primary key default gen_random_uuid(),
    trigger text not null,
    triggered_by text constraint workday_sync_runs_triggered_by_users_id_fk references users (id) on delete set null,
    status text not null default 'running',
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    employee_count integer,
    skipped integer,
    error text
  );
  create index if not exists workday_sync_runs_started_at_idx on workday_sync_runs (started_at);
  create unique index if not exists workday_sync_runs_one_running_idx on workday_sync_runs (status) where status = 'running';
end $$;

commit;
