-- is_admin() only answers "is the signed-in user an admin". Anonymous visitors
-- never need it (no policy for anon/public calls it), so close it to them.
revoke execute on function public.is_admin() from anon, public;
grant execute on function public.is_admin() to authenticated;
