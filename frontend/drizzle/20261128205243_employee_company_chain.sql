-- employee_company_chain: everyone's chain of managers to the top of the
-- company, not only to the Organization Leader as management_chain is, so an
-- Events rule can ask who reports up to anyone. The HiBob sync sets it from
-- now on; the backfill walks reports_to_email for everyone still active, and
-- stops before a loop as the sync does.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — column added and backfilled
--   * already migrated — the column is kept; only rows still null are filled

begin;

do $$
begin
  if to_regclass('public.employees') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table employees add column if not exists company_chain text;

  with recursive up (id, manager, chain, seen) as (
    select e.id, e.reports_to_email, ''::text, array[e.email]
      from employees e
     where e.active and e.company_chain is null
    union all
    select up.id, m.reports_to_email,
           case when up.chain = '' then up.manager else up.chain || ';' || up.manager end,
           up.seen || up.manager
      from up
      left join lateral (select reports_to_email from employees where email = up.manager and active limit 1) m on true
     where up.manager <> '' and not up.manager = any(up.seen)
  )
  update employees e
     set company_chain = last.chain
    from (select distinct on (id) id, chain from up order by id, cardinality(seen) desc) last
   where e.id = last.id;
end $$;

commit;
