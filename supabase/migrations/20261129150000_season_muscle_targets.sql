-- Plan de temporada con fuerza, fase 2 (NXT-191, propuesta NXT-188 §7).
--
-- YA APLICADA en producción el 2026-11-29 con permiso de Alberto (versión
-- remota 20261129185900). Mientras el interruptor src/lib/season/strength-flag.js
-- esté apagado, el código no usa esta tabla.
--
-- Series objetivo por grupo muscular y semana: un número por semana, como el
-- total de series (decisión 3). Solo el grupo principal de cada ejercicio
-- (decisión 11) y solo los grupos que cuentan para el volumen. Lo programado y
-- lo hecho por grupo se calculan en la app (src/lib/season/strength.js y
-- muscle-groups.js), como el resto de la temporada.
--
-- MCP: los cambios de semanas aceptan muscle_targets: [{group, sets}], con
-- sets null para borrar el objetivo de ese grupo.

create table if not exists public.season_week_muscle_targets (
    id uuid primary key default gen_random_uuid(),
    season_week_id uuid not null references public.season_weeks(id) on delete cascade,
    muscle_group text not null references public.muscle_groups(name) on update cascade,
    target_sets smallint not null check (target_sets between 0 and 300),
    unique (season_week_id, muscle_group)
);

comment on table public.season_week_muscle_targets is
    'Series objetivo de una semana de la temporada para un grupo muscular (solo grupos que cuentan para el volumen).';

-- Solo grupos que cuentan para el volumen (no Piernas, Cuerpo completo, Cardio ni No aplica)
create or replace function public.season_muscle_target_group_check()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if not exists (select 1 from public.muscle_groups g where g.name = new.muscle_group and g.counts_for_volume) then
    raise exception 'El grupo % no admite objetivo de series por grupo.', new.muscle_group using errcode = 'P0001';
  end if;
  return new;
end;
$function$;

drop trigger if exists season_week_muscle_targets_group_check on public.season_week_muscle_targets;
create trigger season_week_muscle_targets_group_check
    before insert or update of muscle_group on public.season_week_muscle_targets
    for each row execute function public.season_muscle_target_group_check();

alter table public.season_week_muscle_targets enable row level security;
grant select, insert, update, delete on public.season_week_muscle_targets to authenticated;

-- Mismo permiso que los objetivos de la semana (season_week_targets_team_all)
drop policy if exists season_week_muscle_targets_team_all on public.season_week_muscle_targets;
create policy season_week_muscle_targets_team_all on public.season_week_muscle_targets
    for all to authenticated
    using (exists (
        select 1
        from public.season_weeks sw
        join public.season_plans sp on sp.id = sw.season_plan_id
        where sw.id = season_week_muscle_targets.season_week_id
          and sp.client_id in (select public.training_client_ids())
    ))
    with check (exists (
        select 1
        from public.season_weeks sw
        join public.season_plans sp on sp.id = sw.season_plan_id
        where sw.id = season_week_muscle_targets.season_week_id
          and sp.client_id in (select public.training_client_ids())
    ));

-- Objetivos por grupo de una semana. targets: [{group, sets}], sets null borra.
create or replace function public.nexttrain_season_apply_muscle_targets(
  p_season public.season_plans, p_week_id uuid, p_targets jsonb
) returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_target jsonb;
  v_group text;
  v_sets integer;
  v_changed integer := 0;
begin
  if p_targets is null or jsonb_typeof(p_targets) <> 'array' or jsonb_array_length(p_targets) = 0 then return 0; end if;
  if not ('strength' = any (p_season.disciplines)) then
    raise exception 'La temporada no tiene fuerza: no admite series por grupo.' using errcode = 'P0001';
  end if;
  for v_target in select * from jsonb_array_elements(p_targets) loop
    v_group := v_target->>'group';
    if v_group is null or not exists (select 1 from public.muscle_groups g where g.name = v_group and g.counts_for_volume) then
      raise exception 'Grupo muscular no válido para objetivo: %.', coalesce(v_group, '(vacío)') using errcode = 'P0001';
    end if;
    if v_target->'sets' is null or jsonb_typeof(v_target->'sets') = 'null' then
      delete from public.season_week_muscle_targets where season_week_id = p_week_id and muscle_group = v_group;
    else
      v_sets := round((v_target->>'sets')::numeric)::integer;
      if v_sets not between 0 and 300 then
        raise exception 'Series de % fuera de rango (0 a 300).', v_group using errcode = 'P0001';
      end if;
      insert into public.season_week_muscle_targets (season_week_id, muscle_group, target_sets)
      values (p_week_id, v_group, v_sets)
      on conflict (season_week_id, muscle_group) do update set target_sets = excluded.target_sets;
    end if;
    v_changed := v_changed + 1;
  end loop;
  return v_changed;
end;
$function$;

-- Cambios de semanas: [{week_start, week_type?, notes?, targets?, muscle_targets?}]. notes: clave presente con null la vacía.
create or replace function public.nexttrain_season_apply_week_changes(p_season public.season_plans, p_changes jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_change jsonb;
  v_week public.season_weeks%rowtype;
  v_count integer := 0;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' then return 0; end if;
  for v_change in select * from jsonb_array_elements(p_changes) loop
    select * into v_week from public.season_weeks
      where season_plan_id = p_season.id and week_start = (v_change->>'week_start')::date;
    if v_week.id is null then
      raise exception 'La semana del % no pertenece a la temporada.', v_change->>'week_start' using errcode = 'P0001';
    end if;
    if v_change ? 'week_type' and v_change->>'week_type' not in ('carga', 'descarga', 'test', 'competicion', 'transicion') then
      raise exception 'Tipo de semana no válido: %.', v_change->>'week_type' using errcode = 'P0001';
    end if;
    update public.season_weeks set
      week_type = case when v_change ? 'week_type' then v_change->>'week_type' else week_type end,
      notes = case when v_change ? 'notes' then nullif(btrim(v_change->>'notes'), '') else notes end
    where id = v_week.id;
    perform public.nexttrain_season_apply_targets(p_season, v_week.id, v_change->'targets');
    perform public.nexttrain_season_apply_muscle_targets(p_season, v_week.id, v_change->'muscle_targets');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.season_muscle_target_group_check() from public, anon;
revoke all on function public.nexttrain_season_apply_muscle_targets(public.season_plans, uuid, jsonb) from public, anon;
revoke all on function public.nexttrain_season_apply_week_changes(public.season_plans, jsonb) from public, anon;
grant execute on function public.nexttrain_season_apply_muscle_targets(public.season_plans, uuid, jsonb) to authenticated;
grant execute on function public.nexttrain_season_apply_week_changes(public.season_plans, jsonb) to authenticated;
