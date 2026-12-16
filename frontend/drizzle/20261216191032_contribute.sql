-- Contribute: capturing what changed in a live workshop, and keeping changes as My Content.
--
--   * workshop_snapshots                  a workshop's contents at its start and at its latest capture
--   * contribution_captures               one card per captured workshop, and its My Content card
--   * contribution_changes                each reviewable change on a capture, with its choice and recipe
--   * workshop_runs.my_content_capture_ids  the My Content cards ticked when a workshop was booked
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.workshop_runs') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  if not exists (select 1 from information_schema.columns where table_name = 'workshop_runs' and column_name = 'my_content_capture_ids') then
    alter table workshop_runs add column my_content_capture_ids uuid[] not null default '{}';
  end if;

  create table if not exists workshop_snapshots (
    id uuid primary key default gen_random_uuid(),
    run_id uuid not null references workshop_runs(id) on delete cascade,
    kind text not null,
    taken_at timestamptz not null default now(),
    items jsonb not null default '[]'::jsonb,
    gaps jsonb not null default '[]'::jsonb
  );
  create unique index if not exists workshop_snapshots_run_kind_idx on workshop_snapshots (run_id, kind);

  create table if not exists contribution_captures (
    id uuid primary key default gen_random_uuid(),
    run_id uuid references workshop_runs(id) on delete set null,
    user_id text not null references users(id) on delete cascade,
    workshop_name text not null,
    status text not null default 'queued',
    error text,
    baseline text,
    requested_at timestamptz not null default now(),
    captured_at timestamptz,
    my_content_name text,
    my_content_enabled boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create unique index if not exists contribution_captures_run_idx on contribution_captures (run_id) where run_id is not null;
  create index if not exists contribution_captures_user_idx on contribution_captures (user_id, updated_at);

  create table if not exists contribution_changes (
    id uuid primary key default gen_random_uuid(),
    capture_id uuid not null references contribution_captures(id) on delete cascade,
    source text not null,
    change_key text not null,
    change_type text not null,
    title text not null,
    summary text not null default '',
    official_parent jsonb,
    items jsonb not null default '[]'::jsonb,
    fingerprint text not null,
    choice text not null default 'ignore',
    present boolean not null default true,
    position integer not null default 0,
    recipe jsonb,
    recipe_status text,
    recipe_error text,
    choice_by text references users(id) on delete set null,
    choice_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create unique index if not exists contribution_changes_key_idx on contribution_changes (capture_id, change_key);
  create index if not exists contribution_changes_capture_idx on contribution_changes (capture_id, source, position);
  create index if not exists contribution_changes_choice_idx on contribution_changes (choice, choice_at);
end $$;

commit;
