-- feature flag groups: named sets of Harness feature flags a workshop turns on
-- in the account it deploys into.
--
--   * table  feature_flag_groups            Orchestrator Settings → Flags (user_id null)
--                                           and My settings → Flags (user_id set)
--   * column workshop_runs.feature_flag_group_ids   the groups ticked when it was booked
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — table and column created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.users') is null or to_regclass('public.workshop_runs') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  create table if not exists feature_flag_groups (
    id uuid primary key default gen_random_uuid(),
    user_id text constraint feature_flag_groups_user_id_users_id_fk references users (id) on delete cascade,
    name text not null,
    description text not null default '',
    flags text[] not null default '{}',
    updated_by text constraint feature_flag_groups_updated_by_users_id_fk references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create unique index if not exists feature_flag_groups_name_idx on feature_flag_groups (lower(name)) where user_id is null;
  create unique index if not exists feature_flag_groups_user_name_idx on feature_flag_groups (user_id, lower(name)) where user_id is not null;

  alter table workshop_runs add column if not exists feature_flag_group_ids uuid[] not null default '{}';
end $$;

commit;
