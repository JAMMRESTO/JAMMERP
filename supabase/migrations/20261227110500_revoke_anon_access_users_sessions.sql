-- These tables contain employee PINs and active session metadata.
-- The production frontend authenticates with Supabase Auth before loading staff
-- records, so anonymous API access is not required. Remove the legacy anon
-- policies that relied on a global "any active session" check.

DROP POLICY IF EXISTS anon_select_users ON public.users;
DROP POLICY IF EXISTS anon_insert_users ON public.users;
DROP POLICY IF EXISTS anon_update_users ON public.users;
DROP POLICY IF EXISTS anon_delete_users ON public.users;

DROP POLICY IF EXISTS anon_select_sessions ON public.sessions;
DROP POLICY IF EXISTS anon_insert_sessions ON public.sessions;
DROP POLICY IF EXISTS anon_update_sessions ON public.sessions;
DROP POLICY IF EXISTS anon_delete_sessions ON public.sessions;

REVOKE ALL ON TABLE public.users FROM anon;
REVOKE ALL ON TABLE public.sessions FROM anon;
