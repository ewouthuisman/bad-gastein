-- usePlaces and useNavData subscribe to these tables, but they were never added to the
-- realtime publication, so new places and admin piste corrections only showed up after a reload.
alter publication supabase_realtime add table public.places, public.nav_overrides;
