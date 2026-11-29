-- Plan de temporada con fuerza, fase 4 (NXT-193, propuesta NXT-188 §2.2, §2.4 y §7).
--
-- YA APLICADA en producción el 2026-11-29 con permiso de Alberto (versión
-- remota 20261129194727). Mientras el interruptor src/lib/season/strength-flag.js
-- esté apagado, ni la web ni el MCP la usan.
--
-- Levantamientos clave: de 1 a 3 ejercicios de la biblioteca por temporada,
-- cada uno con un e1RM objetivo en una semana (final de un bloque o semana de
-- test). Solo se guarda el objetivo; lo conseguido se calcula en la app con la
-- regla de Analítica (Epley, series de 1 a 12 repeticiones, solo series de la
-- app): src/lib/season/key-lifts.js.

create table if not exists public.season_key_lifts (
    id uuid primary key default gen_random_uuid(),
    season_plan_id uuid not null references public.season_plans(id) on delete cascade,
    -- La semana objetivo; si la temporada se acorta y la semana desaparece, el objetivo se va con ella
    season_week_id uuid not null references public.season_weeks(id) on delete cascade,
    catalog_exercise_id uuid not null references public.exercise_catalog(id) on delete cascade,
    target_e1rm numeric(6, 1) not null check (target_e1rm > 0 and target_e1rm <= 1000),
    note text check (note is null or char_length(note) <= 300),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (season_plan_id, catalog_exercise_id, season_week_id)
);

comment on table public.season_key_lifts is
    'Levantamientos clave de una temporada: e1RM objetivo de 1 a 3 ejercicios de la biblioteca en una semana. Lo conseguido se calcula en la app.';

create index if not exists season_key_lifts_plan_idx on public.season_key_lifts (season_plan_id);

-- La semana es de la misma temporada y como mucho hay 3 ejercicios distintos por temporada
create or replace function public.season_key_lifts_check()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if not exists (select 1 from public.season_weeks w where w.id = new.season_week_id and w.season_plan_id = new.season_plan_id) then
    raise exception 'La semana no es de esta temporada.' using errcode = 'P0001';
  end if;
  if (select count(distinct k.catalog_exercise_id) from public.season_key_lifts k
      where k.season_plan_id = new.season_plan_id and k.catalog_exercise_id <> new.catalog_exercise_id) >= 3 then
    raise exception 'Una temporada tiene como mucho 3 levantamientos clave.' using errcode = 'P0001';
  end if;
  return new;
end;
$function$;

drop trigger if exists season_key_lifts_check on public.season_key_lifts;
create trigger season_key_lifts_check
    before insert or update of season_plan_id, season_week_id, catalog_exercise_id on public.season_key_lifts
    for each row execute function public.season_key_lifts_check();

drop trigger if exists season_key_lifts_set_updated_at on public.season_key_lifts;
create trigger season_key_lifts_set_updated_at
    before update on public.season_key_lifts
    for each row execute function public.set_updated_at();

alter table public.season_key_lifts enable row level security;

-- Mismo permiso que el resto de la temporada (season_phases_team_all). El atleta no la ve.
drop policy if exists season_key_lifts_team_all on public.season_key_lifts;
create policy season_key_lifts_team_all on public.season_key_lifts
    for all to authenticated
    using (exists (
        select 1 from public.season_plans sp
        where sp.id = season_key_lifts.season_plan_id
          and sp.client_id in (select public.training_client_ids())
    ))
    with check (exists (
        select 1 from public.season_plans sp
        where sp.id = season_key_lifts.season_plan_id
          and sp.client_id in (select public.training_client_ids())
    ));

revoke all on public.season_key_lifts from anon;
grant select, insert, update, delete on public.season_key_lifts to authenticated;
revoke all on function public.season_key_lifts_check() from public, anon;

-- MCP: sustituye todos los levantamientos clave de una temporada en una sola
-- transacción. key_lifts: [{exercise_id, week_start, target_e1rm, note?}];
-- [] los quita todos. El disparador comprueba la semana y el máximo de 3.
create or replace function public.nexttrain_season_replace_key_lifts(
  p_coach_id uuid, p_client_id uuid, p_season_id uuid, p_key_lifts jsonb
) returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_lift jsonb;
  v_week uuid;
  v_count integer := 0;
begin
  perform public.nexttrain_require_coach_client(p_coach_id, p_client_id);
  if not exists (select 1 from public.season_plans sp where sp.id = p_season_id and sp.coach_id = p_coach_id and sp.client_id = p_client_id) then
    raise exception 'Temporada no encontrada en este cliente.' using errcode = 'P0001';
  end if;
  if p_key_lifts is null or jsonb_typeof(p_key_lifts) <> 'array' then
    raise exception 'key_lifts tiene que ser una lista.' using errcode = 'P0001';
  end if;
  delete from public.season_key_lifts where season_plan_id = p_season_id;
  for v_lift in select * from jsonb_array_elements(p_key_lifts) loop
    select w.id into v_week from public.season_weeks w
      where w.season_plan_id = p_season_id and w.week_start = (v_lift->>'week_start')::date;
    if v_week is null then
      raise exception 'La semana del % no es de la temporada.', v_lift->>'week_start' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.exercise_catalog e where e.id = (v_lift->>'exercise_id')::uuid) then
      raise exception 'Ejercicio no encontrado en la biblioteca.' using errcode = 'P0001';
    end if;
    insert into public.season_key_lifts (season_plan_id, season_week_id, catalog_exercise_id, target_e1rm, note)
    values (p_season_id, v_week, (v_lift->>'exercise_id')::uuid, round((v_lift->>'target_e1rm')::numeric, 1), nullif(btrim(v_lift->>'note'), ''));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.nexttrain_season_replace_key_lifts(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.nexttrain_season_replace_key_lifts(uuid, uuid, uuid, jsonb) to authenticated;
