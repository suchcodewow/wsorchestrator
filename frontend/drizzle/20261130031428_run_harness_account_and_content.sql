-- workshop_runs: which Harness account a run deploys into, and which org
-- content goes into its organization.
--
--   * harness_token_id / harness_account_id   a saved token from My Harness tokens,
--                                             null for this deployment's own account
--   * site_org_secrets / my_org_secrets       which org secrets are applied
--   * site_templates / template_source_ids    the site's template sources, and which
--                                             of the organizer's own are copied
--
-- The defaults are what a run did before these columns: the site's secrets and
-- templates, none of the organizer's, into the site's account.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — columns created
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.workshop_runs') is null or to_regclass('public.harness_tokens') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table workshop_runs add column if not exists harness_token_id uuid;
  if not exists (select 1 from pg_constraint where conname = 'workshop_runs_harness_token_id_harness_tokens_id_fk') then
    alter table workshop_runs
      add constraint workshop_runs_harness_token_id_harness_tokens_id_fk
      foreign key (harness_token_id) references harness_tokens (id) on delete set null;
  end if;
  alter table workshop_runs add column if not exists harness_account_id text;
  alter table workshop_runs add column if not exists site_org_secrets boolean not null default true;
  alter table workshop_runs add column if not exists my_org_secrets boolean not null default false;
  alter table workshop_runs add column if not exists site_templates boolean not null default true;
  alter table workshop_runs add column if not exists template_source_ids uuid[] not null default '{}';
end $$;

commit;
