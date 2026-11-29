-- Prueba de 20261129200000_strength_week_adjustments.sql (NXT-192) con un
-- cliente temporal y el rol authenticated. Termina con ROLLBACK explícito.
begin;
do $tests$
declare
  v_coach uuid;
  v_user uuid;
  v_client uuid := gen_random_uuid();
  v_program uuid := gen_random_uuid();
  v_season uuid := gen_random_uuid();
  v_monday date := (date_trunc('week', current_date) + interval '7 days')::date;
  v_weeks date[];
  v_assertions integer := 0;
begin
  select coach_id, user_id into v_coach, v_user from public.coach_memberships
    where status = 'active' and role = 'owner' order by created_at limit 1;
  if v_coach is null then raise exception 'Se necesita un entrenador para verificar RLS.'; end if;
  insert into public.clients (id, coach_id, user_id, full_name, status)
    values (v_client, v_coach, v_user, 'Strength adjustments rollback test', 'active');
  insert into public.training_programs (id, coach_id, client_id, name, weeks, status, effective_from)
    values (v_program, v_coach, v_client, 'Fuerza test', 4, 'draft', v_monday);
  insert into public.season_plans (id, coach_id, client_id, name, start_date, end_date, disciplines, status)
    values (v_season, v_coach, v_client, 'Temporada test', v_monday, v_monday + 27, array['run', 'strength'], 'active');
  insert into public.season_weeks (season_plan_id, week_start, week_type) values
    (v_season, v_monday, 'carga'), (v_season, v_monday + 7, 'descarga'), (v_season, v_monday + 14, 'carga'), (v_season, v_monday + 21, 'descarga');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  execute 'set local role authenticated';

  -- 1. El entrenador guarda y cambia el ajuste de una semana (una fila por programa y semana).
  insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta, note)
    values (v_coach, v_client, v_program, 2, 'percent', 60, 1, 'Descarga');
  insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta)
    values (v_coach, v_client, v_program, 2, 'delta', -1, 0.5)
    on conflict (program_id, week_index) do update set sets_mode = excluded.sets_mode, sets_value = excluded.sets_value, rir_delta = excluded.rir_delta;
  if (select count(*) from public.strength_week_adjustments where program_id = v_program) <> 1
    or not exists (select 1 from public.strength_week_adjustments where program_id = v_program and sets_mode = 'delta' and sets_value = -1 and rir_delta = 0.5) then
    raise exception 'El ajuste no se guardó o no se cambió bien.';
  end if;
  v_assertions := v_assertions + 1;

  -- 2. Valores no válidos.
  begin
    insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta)
      values (v_coach, v_client, v_program, 3, 'percent', 5, 0);
    raise exception 'Se aceptó un 5 %%.';
  exception when check_violation then null;
  end;
  begin
    insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta)
      values (v_coach, v_client, v_program, 3, 'delta', 1.5, 0);
    raise exception 'Se aceptó media serie.';
  exception when check_violation then null;
  end;
  begin
    insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta)
      values (v_coach, v_client, v_program, 3, 'same', null, 0.3);
    raise exception 'Se aceptó un RIR que no va en medios.';
  exception when check_violation then null;
  end;
  begin
    insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta)
      values (v_coach, v_client, v_program, 3, 'same', null, 0);
    raise exception 'Se aceptó un ajuste que no cambia nada.';
  exception when check_violation then null;
  end;
  v_assertions := v_assertions + 1;

  -- 3. Un programa de otro cliente no vale (RLS).
  begin
    insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta)
      select v_coach, v_client, p.id, 1, 'percent', 50, 0 from public.training_programs p
      where p.coach_id = v_coach and p.client_id <> v_client limit 1;
    if found then raise exception 'Se aceptó el programa de otro cliente.'; end if;
  exception when insufficient_privilege then null;
  end;
  v_assertions := v_assertions + 1;

  -- 4. El atleta solo sabe qué semanas son de descarga.
  select array_agg(d order by d) into v_weeks from public.athlete_deload_weeks(v_monday, v_monday + 27) d;
  if v_weeks is distinct from array[v_monday + 7, v_monday + 21] then
    raise exception 'Semanas de descarga mal: %', v_weeks;
  end if;
  select array_agg(d) into v_weeks from public.athlete_deload_weeks(v_monday + 14, v_monday + 20) d;
  if v_weeks is not null then raise exception 'Devolvió semanas fuera del rango: %', v_weeks; end if;
  v_assertions := v_assertions + 1;

  -- 5. El atleta lee sus ajustes sin la nota (no tiene acceso a la tabla).
  if not exists (select 1 from public.athlete_week_adjustments(v_program) where week_index = 2 and sets_mode = 'delta' and sets_value = -1 and rir_delta = 0.5) then
    raise exception 'El atleta no ve su ajuste.';
  end if;
  if exists (select 1 from pg_policy where polrelid = 'public.strength_week_adjustments'::regclass and polname = 'strength_week_adjustments_client_select') then
    raise exception 'El atleta tiene acceso directo a la tabla (y a la nota).';
  end if;
  if exists (select 1 from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name
      where r.routine_schema = 'public' and r.routine_name = 'athlete_week_adjustments' and p.parameter_name = 'note') then
    raise exception 'athlete_week_adjustments devuelve la nota.';
  end if;
  v_assertions := v_assertions + 1;

  -- 6. Quitar el ajuste es borrar la fila.
  delete from public.strength_week_adjustments where program_id = v_program and week_index = 2;
  if exists (select 1 from public.strength_week_adjustments where program_id = v_program) then
    raise exception 'No se quitó el ajuste.';
  end if;
  v_assertions := v_assertions + 1;

  execute 'reset role';
  if has_function_privilege('anon', 'public.athlete_deload_weeks(date, date)', 'execute')
    or has_function_privilege('anon', 'public.athlete_week_adjustments(uuid)', 'execute') then
    raise exception 'anon puede leer la temporada o los ajustes.';
  end if;
  if v_assertions <> 6 then raise exception 'No se han completado las 6 verificaciones.'; end if;
end;
$tests$;
rollback;
select 6 as assertions_completed_before_rollback,
  not exists(select 1 from public.clients where full_name = 'Strength adjustments rollback test') as temporary_data_rolled_back;
