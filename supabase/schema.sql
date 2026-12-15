-- ============================================================
-- Controle de Saída de Veículos — Schema do Supabase
-- Execute este arquivo no painel do Supabase:
--   Dashboard → SQL Editor → New query → cole o conteúdo → Run
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- Veículos ----------
create table if not exists public.vehicles (
  id uuid primary key default gen_random_uuid(),
  placa text not null unique,
  descricao text,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Viagens (retirada/devolução) ----------
create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles(id),
  user_id uuid not null default auth.uid() references auth.users(id),
  user_name text,
  started_at timestamptz not null default now(),
  start_km numeric(12,2) not null,
  start_lat double precision,
  start_lng double precision,
  start_photo_path text,
  ended_at timestamptz,
  end_km numeric(12,2),
  end_lat double precision,
  end_lng double precision,
  end_photo_path text,
  status text not null default 'aberta' check (status in ('aberta', 'encerrada'))
);

create index if not exists idx_trips_status on public.trips(status);
create index if not exists idx_trips_started_at on public.trips(started_at desc);

-- ---------- Pontos do trajeto GPS ----------
create table if not exists public.trip_points (
  id bigserial primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  speed double precision,
  recorded_at timestamptz not null default now()
);

create index if not exists idx_trip_points_trip on public.trip_points(trip_id, recorded_at);

-- ============================================================
-- Segurança (RLS) — apenas usuários logados acessam
-- ============================================================
alter table public.vehicles enable row level security;
alter table public.trips enable row level security;
alter table public.trip_points enable row level security;

drop policy if exists "veiculos_legiveis" on public.vehicles;
create policy "veiculos_legiveis" on public.vehicles
  for select to authenticated using (true);

drop policy if exists "viagens_visiveis" on public.trips;
create policy "viagens_visiveis" on public.trips
  for select to authenticated using (true);

drop policy if exists "criar_propria_viagem" on public.trips;
create policy "criar_propria_viagem" on public.trips
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "atualizar_viagens" on public.trips;
create policy "atualizar_viagens" on public.trips
  for update to authenticated using (true) with check (true);

drop policy if exists "pontos_visiveis" on public.trip_points;
create policy "pontos_visiveis" on public.trip_points
  for select to authenticated using (true);

drop policy if exists "inserir_pontos_propia_viagem" on public.trip_points;
create policy "inserir_pontos_propia_viagem" on public.trip_points
  for insert to authenticated
  with check (exists (
    select 1 from public.trips t where t.id = trip_id and t.user_id = auth.uid()
  ));

-- ============================================================
-- Storage: bucket das fotos (público para leitura)
-- ============================================================
insert into storage.buckets (id, name, public)
values ('fotos-viagens', 'fotos-viagens', true)
on conflict (id) do nothing;

drop policy if exists "ver_fotos_viagens" on storage.objects;
create policy "ver_fotos_viagens" on storage.objects
  for select to authenticated using (bucket_id = 'fotos-viagens');

drop policy if exists "enviar_fotos_viagens" on storage.objects;
create policy "enviar_fotos_viagens" on storage.objects
  for insert to authenticated with check (bucket_id = 'fotos-viagens');

-- ============================================================
-- Veículos iniciais (edite as placas conforme necessário)
-- ============================================================
insert into public.vehicles (placa, descricao) values
  ('ABC1234', 'Veículo 1'),
  ('DEF5678', 'Veículo 2')
on conflict (placa) do nothing;
-- Libera as tabelas para usuarios logados (necessario em projetos novos do Supabase)
grant usage on schema public to authenticated;
grant select on public.vehicles to authenticated;
grant select, insert, update on public.trips to authenticated;
grant select, insert on public.trip_points to authenticated;
grant usage, select on all sequences in schema public to authenticated;
