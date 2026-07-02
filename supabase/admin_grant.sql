-- GAMESLOP — admin grant protocol
-- ---------------------------------------------------------------
-- is_admin is intentionally NOT settable through the app/API (RLS +
-- column grants block it). Admin is granted ONLY here, in the Supabase
-- SQL Editor, which runs as a privileged role that bypasses those locks.
-- This is a feature: it makes privilege escalation impossible from the client.
--
-- Run whichever snippet you need. They're safe to re-run.

-- 1) Make yourself (or anyone) an admin by handle:
update public.profiles set is_admin = true where username = 'ljarvv';

-- 2) Grant by email (handy when you don't know someone's handle):
-- update public.profiles set is_admin = true
-- where id = (select id from auth.users where email = 'someone@example.com');

-- 3) Revoke admin:
-- update public.profiles set is_admin = false where username = 'some_handle';

-- 4) See who the admins are:
-- select username, display_name, is_admin from public.profiles where is_admin;
