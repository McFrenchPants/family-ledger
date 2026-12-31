-- Family Ledger: a dedicated read-only health check function.
--
-- Called every six hours by the `family-ledger-db-health-check` Cloudflare
-- Worker (workers/db-health-check) so that Supabase Free sees regular
-- database activity and is less likely to pause the project in a quiet week.
--
-- Security reasoning:
--   * It reads no table at all -- only the database clock -- so it cannot
--     expose or change household or ledger data, whoever calls it.
--   * STABLE makes PostgREST run it in a READ ONLY transaction.
--   * SECURITY INVOKER: it runs with the caller's own (anon) privileges.
--   * EXECUTE is granted to anon only, because the Worker holds nothing
--     stronger than the public anon key. Signed-in people have no use for it.
--     The explicit revokes are needed because Supabase's default privileges
--     grant EXECUTE on new functions separately from PUBLIC.

create or replace function public.db_health_check()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select pg_catalog.now();
$$;

comment on function public.db_health_check() is
  'Returns the database clock and touches no table. Called with the anon key by the scheduled family-ledger-db-health-check Cloudflare Worker to prove the database answers and to register activity on the Supabase Free project.';

revoke execute on function public.db_health_check() from public, anon, authenticated;
grant execute on function public.db_health_check() to anon;
