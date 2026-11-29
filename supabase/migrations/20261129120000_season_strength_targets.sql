-- Plan de temporada con fuerza, fase 1 (NXT-190, propuesta NXT-188).
--
-- NO APLICAR TODAVÍA. Alberto decidió (2026-11-29) desplegar la temporada con
-- fuerza entera al final de sus cuatro fases (NXT-190 a NXT-193). Mientras el
-- interruptor src/lib/season/strength-flag.js esté apagado, el código de main
-- no usa nada de esta migración y se puede desplegar sin ella. Se aplica en el
-- despliegue final, con permiso de Alberto, justo antes de encender el interruptor.
--
-- La fuerza deja de medirse solo en sesiones: cada semana puede pedir además
-- series y un RIR medio. Solo se guarda el objetivo; lo programado y lo hecho
-- se calculan en src/lib/season/strength.js (web y MCP).
--
--   * season_week_targets.target_sets: series de la semana (todas las de fuerza).
--   * season_week_targets.target_rir: RIR medio de 0 a 10, en medios (1,5).
--     Las dos solo se rellenan en la fila de fuerza; target_sessions no cambia.
--   * season_phases.strength_focus: enfoque de fuerza del bloque (opcional).
--
-- Las funciones del MCP aceptan lo nuevo y lo de antes:
--   * targets: {discipline, value}. Para la fuerza, value puede ser un número
--     (sesiones, como hasta ahora; conserva series y RIR) o un objeto
--     {sessions?, sets?, rir?} en el que una clave omitida se conserva y null la
--     borra. value null borra el objetivo entero de la disciplina.
--   * phases: strength_focus opcional.
--
-- Sin tablas nuevas, sin tocar las tablas de fuerza y sin migrar datos. Los
-- permisos son los de la temporada (RLS de season_week_targets y season_phases).

alter table public.season_week_targets
    add column if not exists target_sets smallint
        constraint season_week_targets_target_sets_check check (target_sets between 0 and 1000),
    add column if not exists target_rir numeric(3, 1)
        constraint season_week_targets_target_rir_check check (target_rir between 0 and 10 and target_rir * 2 = trunc(target_rir * 2));

comment on column public.season_week_targets.target_sets is
    'Solo fuerza: series de trabajo de la semana (todos los ejercicios). Lo programado y lo hecho se calculan en la app.';
comment on column public.season_week_targets.target_rir is
    'Solo fuerza: RIR medio objetivo de la semana, de 0 a 10 en medios.';

alter table public.season_phases
    add column if not exists strength_focus text
        constraint season_phases_strength_focus_check
        check (strength_focus in ('hipertrofia', 'fuerza', 'potencia', 'pico', 'mantenimiento', 'recuperacion'));

comment on column public.season_phases.strength_focus is
    'Enfoque de fuerza del bloque (opcional): hipertrofia, fuerza, potencia, pico, mantenimiento o recuperacion.';

-- Inserta, cambia o borra objetivos de una semana.
-- targets: [{discipline, value}]; ver la cabecera para la fuerza.
create or replace function public.nexttrain_season_apply_targets(
  p_season public.season_plans, p_week_id uuid, p_targets jsonb
) returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_target jsonb;
  v_discipline text;
  v_raw jsonb;
  v_value numeric;
  v_columns jsonb;
  v_sessions integer;
  v_sets integer;
  v_rir numeric;
  v_current public.season_week_targets%rowtype;
  v_changed integer := 0;
begin
  if p_targets is null or jsonb_typeof(p_targets) <> 'array' then return 0; end if;
  for v_target in select * from jsonb_array_elements(p_targets) loop
    v_discipline := v_target->>'discipline';
    v_raw := v_target->'value';
    if v_discipline is null or not (v_discipline = any (p_season.disciplines)) then
      raise exception 'La disciplina % no está en la temporada.', coalesce(v_discipline, '(vacía)') using errcode = 'P0001';
    end if;

    if v_raw is null or jsonb_typeof(v_raw) = 'null' then
      delete from public.season_week_targets where season_week_id = p_week_id and discipline = v_discipline;

    elsif jsonb_typeof(v_raw) = 'object' then
      -- Solo la fuerza tiene varias medidas: {sessions?, sets?, rir?}
      if v_discipline <> 'strength' then
        raise exception 'Solo la fuerza admite sesiones, series y RIR; % va con un número.', v_discipline using errcode = 'P0001';
      end if;
      if exists (select 1 from jsonb_object_keys(v_raw) k where k not in ('sessions', 'sets', 'rir')) then
        raise exception 'La fuerza admite sessions, sets y rir.' using errcode = 'P0001';
      end if;
      select * into v_current from public.season_week_targets where season_week_id = p_week_id and discipline = 'strength';
      v_sessions := v_current.target_sessions;
      v_sets := v_current.target_sets;
      v_rir := v_current.target_rir;
      if v_raw ? 'sessions' then
        v_sessions := case when jsonb_typeof(v_raw->'sessions') = 'null' then null else round((v_raw->>'sessions')::numeric)::integer end;
        if v_sessions is not null and v_sessions not between 0 and 100 then
          raise exception 'Sesiones de fuerza fuera de rango (0 a 100).' using errcode = 'P0001';
        end if;
      end if;
      if v_raw ? 'sets' then
        v_sets := case when jsonb_typeof(v_raw->'sets') = 'null' then null else round((v_raw->>'sets')::numeric)::integer end;
        if v_sets is not null and v_sets not between 0 and 1000 then
          raise exception 'Series de fuerza fuera de rango (0 a 1000).' using errcode = 'P0001';
        end if;
      end if;
      if v_raw ? 'rir' then
        v_rir := case when jsonb_typeof(v_raw->'rir') = 'null' then null else (v_raw->>'rir')::numeric end;
        if v_rir is not null and (v_rir < 0 or v_rir > 10 or v_rir * 2 <> trunc(v_rir * 2)) then
          raise exception 'El RIR va de 0 a 10 en medios (por ejemplo 1.5).' using errcode = 'P0001';
        end if;
      end if;
      if v_sessions is null and v_sets is null and v_rir is null then
        delete from public.season_week_targets where season_week_id = p_week_id and discipline = 'strength';
      else
        insert into public.season_week_targets (season_week_id, discipline, target_minutes, target_km, target_sessions, target_sets, target_rir)
        values (p_week_id, 'strength', null, null, v_sessions, v_sets, v_rir)
        on conflict (season_week_id, discipline) do update set
          target_sessions = excluded.target_sessions, target_sets = excluded.target_sets, target_rir = excluded.target_rir;
      end if;

    else
      v_value := (v_raw#>>'{}')::numeric;
      if v_value < 0 or v_value > 100000 then
        raise exception 'Objetivo fuera de rango para %.', v_discipline using errcode = 'P0001';
      end if;
      v_columns := public.nexttrain_season_target_columns(v_discipline, p_season.primary_unit, v_value);
      if v_discipline = 'strength' then
        -- Un número es sesiones, como hasta ahora; series y RIR se conservan.
        insert into public.season_week_targets (season_week_id, discipline, target_sessions)
        values (p_week_id, 'strength', (v_columns->>'target_sessions')::integer)
        on conflict (season_week_id, discipline) do update set target_sessions = excluded.target_sessions;
      else
        insert into public.season_week_targets (season_week_id, discipline, target_minutes, target_km, target_sessions)
        values (p_week_id, v_discipline,
          (v_columns->>'target_minutes')::integer, (v_columns->>'target_km')::numeric, (v_columns->>'target_sessions')::integer)
        on conflict (season_week_id, discipline) do update set
          target_minutes = excluded.target_minutes, target_km = excluded.target_km, target_sessions = excluded.target_sessions;
      end if;
    end if;
    v_changed := v_changed + 1;
  end loop;
  return v_changed;
end;
$function$;

-- Sustituye todas las fases. phases: [{name, phase_type, start_date, end_date, focus, strength_focus?}]
create or replace function public.nexttrain_season_replace_phases(p_season public.season_plans, p_phases jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_phase jsonb;
  v_index integer := 0;
  v_strength_focus text;
begin
  delete from public.season_phases where season_plan_id = p_season.id;
  if p_phases is null or jsonb_typeof(p_phases) <> 'array' then return 0; end if;
  for v_phase in select * from jsonb_array_elements(p_phases) loop
    v_index := v_index + 1;
    if nullif(btrim(v_phase->>'name'), '') is null then
      raise exception 'Cada fase necesita un nombre.' using errcode = 'P0001';
    end if;
    if v_phase->>'phase_type' not in ('base', 'construccion', 'especifico', 'taper', 'competicion', 'transicion') then
      raise exception 'Tipo de fase no válido: %.', v_phase->>'phase_type' using errcode = 'P0001';
    end if;
    v_strength_focus := nullif(btrim(v_phase->>'strength_focus'), '');
    if v_strength_focus is not null and v_strength_focus not in ('hipertrofia', 'fuerza', 'potencia', 'pico', 'mantenimiento', 'recuperacion') then
      raise exception 'Enfoque de fuerza no válido: %.', v_strength_focus using errcode = 'P0001';
    end if;
    if (v_phase->>'start_date')::date > (v_phase->>'end_date')::date
      or (v_phase->>'start_date')::date < p_season.start_date or (v_phase->>'end_date')::date > p_season.end_date then
      raise exception 'La fase «%» debe estar dentro de la temporada (% a %).',
        v_phase->>'name', p_season.start_date, p_season.end_date using errcode = 'P0001';
    end if;
    insert into public.season_phases (season_plan_id, name, phase_type, start_date, end_date, focus, strength_focus, sort_order)
    values (p_season.id, btrim(v_phase->>'name'), v_phase->>'phase_type', (v_phase->>'start_date')::date,
      (v_phase->>'end_date')::date, nullif(btrim(v_phase->>'focus'), ''), v_strength_focus, v_index);
  end loop;
  if exists (
    select 1 from public.season_phases a join public.season_phases b
      on a.season_plan_id = b.season_plan_id and a.id < b.id
      and a.start_date <= b.end_date and b.start_date <= a.end_date
    where a.season_plan_id = p_season.id
  ) then
    raise exception 'Las fases no pueden solaparse.' using errcode = 'P0001';
  end if;
  return v_index;
end;
$function$;

-- create or replace conserva los permisos; se repiten por si la función no existía.
revoke all on function public.nexttrain_season_apply_targets(public.season_plans, uuid, jsonb) from public, anon;
revoke all on function public.nexttrain_season_replace_phases(public.season_plans, jsonb) from public, anon;
grant execute on function public.nexttrain_season_apply_targets(public.season_plans, uuid, jsonb) to authenticated;
grant execute on function public.nexttrain_season_replace_phases(public.season_plans, jsonb) to authenticated;
