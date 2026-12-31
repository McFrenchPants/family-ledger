-- Regression tests: the scheduled health check function
-- (20261230120000_db_health_check_function.sql).
--
-- Guards the two rules that matter: the Worker's anon key can call it, and it
-- can never become a privileged or writing entry point for anonymous callers.
--
-- Run with: npm run test:db  (wraps `npx supabase test db --local`)

begin;

create extension if not exists pgtap with schema extensions;
set local search_path to extensions, public, pg_catalog;

select plan(2);

select ok(
  (
    select not p.prosecdef and p.provolatile = 's'
    from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('public.db_health_check()')
  ),
  'db_health_check runs as its caller and is read-only (STABLE)'
);

set local role anon;

select is(
  public.db_health_check(),
  now(),
  'anon can call db_health_check and gets the database clock'
);

reset role;

select * from finish();

rollback;
