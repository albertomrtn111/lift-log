-- Prueba de 20261129230000_season_key_lifts.sql (NXT-193) con un cliente
-- temporal y el rol authenticated. Termina con ROLLBACK explícito.
begin;
do $tests$
declare
  v_coach uuid;
  v_user uuid;
  v_client uuid := gen_random_uuid();
  v_monday date := (date_trunc('week', current_date) + interval '7 days')::date;
  v_season jsonb;
  v_exercises uuid[];
  v_count integer;
  v_assertions integer := 0;
begin
  select coach_id, user_id into v_coach, v_user from public.coach_memberships
    where status = 'active' and role = 'owner' order by created_at limit 1;
  if v_coach is null then raise exception 'Se necesita un entrenador para verificar RLS.'; end if;
  select array_agg(id) into v_exercises from (select id from public.exercise_catalog where is_active order by name limit 4) e;
  if cardinality(v_exercises) < 4 then raise exception 'Hacen falta 4 ejercicios en la biblioteca.'; end if;
  insert into public.clients (id, coach_id, user_id, full_name, status)
    values (v_client, v_coach, v_user, 'Key lifts rollback test', 'active');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  execute 'set local role authenticated';

  v_season := public.create_nexttrain_season_plan(v_coach, v_client, jsonb_build_object(
    'name', 'Temporada test', 'start_date', v_monday, 'weeks', 8, 'disciplines', jsonb_build_array('strength'), 'status', 'draft'));

  -- 1. Se guardan de una vez (sustituyendo la lista) y el objetivo se redondea a 0,1 kg.
  -- La llamada va aparte: una consulta no ve lo que inserta una función dentro de ella misma.
  v_count := public.nexttrain_season_replace_key_lifts(v_coach, v_client, (v_season->>'id')::uuid, jsonb_build_array(
      jsonb_build_object('exercise_id', v_exercises[1], 'week_start', v_monday + 21, 'target_e1rm', 140.04),
      jsonb_build_object('exercise_id', v_exercises[1], 'week_start', v_monday + 49, 'target_e1rm', 150),
      jsonb_build_object('exercise_id', v_exercises[2], 'week_start', v_monday + 49, 'target_e1rm', 100, 'note', 'Test')));
  if v_count <> 3
    or not exists (select 1 from public.season_key_lifts where season_plan_id = (v_season->>'id')::uuid and target_e1rm = 140.0) then
    raise exception 'No se guardaron bien.';
  end if;
  perform public.nexttrain_season_replace_key_lifts(v_coach, v_client, (v_season->>'id')::uuid, jsonb_build_array(
    jsonb_build_object('exercise_id', v_exercises[3], 'week_start', v_monday, 'target_e1rm', 80)));
  if (select count(*) from public.season_key_lifts where season_plan_id = (v_season->>'id')::uuid) <> 1 then
    raise exception 'La lista no se sustituyó.';
  end if;
  v_assertions := v_assertions + 1;

  -- 2. Como mucho 3 ejercicios distintos (la llamada entera se deshace).
  begin
    perform public.nexttrain_season_replace_key_lifts(v_coach, v_client, (v_season->>'id')::uuid, (
      select jsonb_agg(jsonb_build_object('exercise_id', id, 'week_start', v_monday, 'target_e1rm', 100)) from unnest(v_exercises) id));
    raise exception 'Se aceptaron 4 ejercicios.';
  exception when others then
    if sqlerrm not like 'Una temporada tiene como mucho 3%' then raise; end if;
  end;
  if (select count(*) from public.season_key_lifts where season_plan_id = (v_season->>'id')::uuid) <> 1 then
    raise exception 'Un fallo dejó la lista a medias.';
  end if;
  v_assertions := v_assertions + 1;

  -- 3. La semana tiene que ser de la temporada.
  begin
    perform public.nexttrain_season_replace_key_lifts(v_coach, v_client, (v_season->>'id')::uuid, jsonb_build_array(
      jsonb_build_object('exercise_id', v_exercises[1], 'week_start', v_monday + 70, 'target_e1rm', 100)));
    raise exception 'Se aceptó una semana fuera.';
  exception when others then
    if sqlerrm not like 'La semana del % no es de la temporada.' then raise; end if;
  end;
  v_assertions := v_assertions + 1;

  -- 4. Acortar la temporada borra los objetivos de las semanas que desaparecen.
  perform public.nexttrain_season_replace_key_lifts(v_coach, v_client, (v_season->>'id')::uuid, jsonb_build_array(
    jsonb_build_object('exercise_id', v_exercises[1], 'week_start', v_monday + 49, 'target_e1rm', 150)));
  perform public.update_nexttrain_season_plan(v_coach, v_client, (v_season->>'id')::uuid, jsonb_build_object(
    'expected_updated_at', (select updated_at from public.season_plans where id = (v_season->>'id')::uuid), 'weeks', 4));
  if exists (select 1 from public.season_key_lifts where season_plan_id = (v_season->>'id')::uuid) then
    raise exception 'Quedó un objetivo en una semana borrada.';
  end if;
  v_assertions := v_assertions + 1;

  -- 5. Un espacio ajeno no puede.
  begin
    perform public.nexttrain_season_replace_key_lifts(gen_random_uuid(), v_client, (v_season->>'id')::uuid, '[]'::jsonb);
    raise exception 'Se aceptó un espacio ajeno.';
  exception when insufficient_privilege then null;
  end;
  v_assertions := v_assertions + 1;

  execute 'reset role';
  if v_assertions <> 5 then raise exception 'No se han completado las 5 verificaciones.'; end if;
end;
$tests$;
rollback;
select 5 as assertions_completed_before_rollback,
  not exists(select 1 from public.clients where full_name = 'Key lifts rollback test') as temporary_data_rolled_back;
