-- Libera as tabelas para usuarios logados (necessario em projetos novos do Supabase)
grant usage on schema public to authenticated;
grant select on public.vehicles to authenticated;
grant select, insert, update on public.trips to authenticated;
grant select, insert on public.trip_points to authenticated;
grant usage, select on all sequences in schema public to authenticated;
