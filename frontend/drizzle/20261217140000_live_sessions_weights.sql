-- evals_assessments.weight: how much an assessment counts in Live Sessions'
-- weighted score against the class's other assessments (1 = equal).
-- bootcamp_class_reviews.pg_points: a Bootcamp Sales rep's Pipeline Generation
-- points, which count as a share of the class's top.
--
-- Safe to run on any database:
--   * fresh/empty      — skipped entirely; db:push creates the schema outright
--   * before this      — the columns and their checks added
--   * already migrated — every step is a guarded no-op

begin;

do $$
begin
  if to_regclass('public.evals_assessments') is null or to_regclass('public.bootcamp_class_reviews') is null then
    raise notice 'fresh database — nothing to migrate';
    return;
  end if;

  alter table evals_assessments add column if not exists weight double precision not null default 1;
  if not exists (select 1 from pg_constraint where conname = 'evals_assessments_weight_check') then
    alter table evals_assessments add constraint evals_assessments_weight_check check (weight > 0 and weight <= 100);
  end if;

  alter table bootcamp_class_reviews add column if not exists pg_points double precision;
  if not exists (select 1 from pg_constraint where conname = 'bootcamp_class_reviews_pg_check') then
    alter table bootcamp_class_reviews
      add constraint bootcamp_class_reviews_pg_check check (pg_points between 0 and 10000);
  end if;
end $$;

commit;
