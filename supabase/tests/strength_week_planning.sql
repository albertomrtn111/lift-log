-- Prueba de 20261129220000_strength_week_planning.sql (NXT-196) con un cliente
-- temporal y el rol authenticated. Termina con ROLLBACK explícito.
begin;
do $tests$
declare
  v_coach uuid;
  v_user uuid;
  v_client uuid := gen_random_uuid();
  v_program uuid := gen_random_uuid();
  v_other_program uuid := gen_random_uuid();
  v_day uuid := gen_random_uuid();
  v_exercise uuid := gen_random_uuid();
  v_other_exercise uuid := gen_random_uuid();
  v_other_day uuid := gen_random_uuid();
  v_assertions integer := 0;
  v_row record;
begin
  select coach_id, user_id into v_coach, v_user from public.coach_memberships
    where status = 'active' and role = 'owner' order by created_at limit 1;
  if v_coach is null then raise exception 'Se necesita un entrenador para verificar RLS.'; end if;
  insert into public.clients (id, coach_id, user_id, full_name, status)
    values (v_client, v_coach, v_user, 'Week planning rollback test', 'active');
  insert into public.training_programs (id, coach_id, client_id, name, weeks, status, effective_from) values
    (v_program, v_coach, v_client, 'Fuerza test', 4, 'draft', current_date),
    (v_other_program, v_coach, v_client, 'Otro test', 4, 'draft', current_date);
  insert into public.training_days (id, coach_id, program_id, name, order_index) values
    (v_day, v_coach, v_program, 'Día A', 1), (v_other_day, v_coach, v_other_program, 'Día B', 1);
  insert into public.training_exercises (id, coach_id, program_id, day_id, exercise_name, order_index, sets, reps, rir) values
    (v_exercise, v_coach, v_program, v_day, 'Sentadilla', 1, 5, '5', 2),
    (v_other_exercise, v_coach, v_other_program, v_other_day, 'Press', 1, 4, '6', 2);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  execute 'set local role authenticated';

  -- 1. Descarga marcada: el atleta la lee con is_deload, sin la nota del entrenador.
  insert into public.strength_week_adjustments (coach_id, client_id, program_id, week_index, sets_mode, sets_value, rir_delta, is_deload, note)
    values (v_coach, v_client, v_program, 3, 'percent', 60, 1, true, 'solo coach');
  select * into v_row from public.athlete_week_adjustments(v_program) where week_index = 3;
  if v_row.is_deload is distinct from true or v_row.sets_value <> 60 then raise exception 'El atleta no ve la descarga.'; end if;
  v_assertions := v_assertions + 1;

  -- 2. Notas de la semana (sin día) y de un día: una por programa, semana y día.
  insert into public.strength_week_notes (coach_id, client_id, program_id, day_id, week_index, note) values
    (v_coach, v_client, v_program, null, 3, 'Semana suave'),
    (v_coach, v_client, v_program, v_day, 3, 'Calienta bien');
  begin
    insert into public.strength_week_notes (coach_id, client_id, program_id, day_id, week_index, note)
      values (v_coach, v_client, v_program, null, 3, 'Otra');
    raise exception 'Se aceptaron dos notas de la misma semana.';
  exception when unique_violation then null;
  end;
  begin
    insert into public.strength_week_notes (coach_id, client_id, program_id, day_id, week_index, note)
      values (v_coach, v_client, v_program, v_other_day, 3, 'Día de otro programa');
    raise exception 'Se aceptó una nota con un día de otro programa.';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.strength_week_notes (coach_id, client_id, program_id, day_id, week_index, note)
      values (v_coach, v_client, v_program, v_day, 2, '   ');
    raise exception 'Se aceptó una nota vacía.';
  exception when check_violation then null;
  end;
  v_assertions := v_assertions + 1;

  -- 3. Un ejercicio en una semana: un cambio por ejercicio y semana, con límites.
  insert into public.strength_exercise_week_overrides (coach_id, client_id, program_id, exercise_id, week_index, sets, rir, note)
    values (v_coach, v_client, v_program, v_exercise, 3, 3, 1.5, 'Sin cinturón');
  insert into public.strength_exercise_week_overrides (coach_id, client_id, program_id, exercise_id, week_index, reps)
    values (v_coach, v_client, v_program, v_exercise, 3, '3')
    on conflict (exercise_id, week_index) do update set reps = excluded.reps;
  if (select count(*) from public.strength_exercise_week_overrides where exercise_id = v_exercise) <> 1
    or not exists (select 1 from public.strength_exercise_week_overrides where exercise_id = v_exercise and sets = 3 and reps = '3' and rir = 1.5) then
    raise exception 'El cambio del ejercicio no se guardó o no se cambió bien.';
  end if;
  begin
    insert into public.strength_exercise_week_overrides (coach_id, client_id, program_id, exercise_id, week_index)
      values (v_coach, v_client, v_program, v_exercise, 2);
    raise exception 'Se aceptó un cambio vacío.';
  exception when check_violation then null;
  end;
  begin
    insert into public.strength_exercise_week_overrides (coach_id, client_id, program_id, exercise_id, week_index, rir)
      values (v_coach, v_client, v_program, v_exercise, 2, 1.3);
    raise exception 'Se aceptó un RIR que no va en medios.';
  exception when check_violation then null;
  end;
  begin
    insert into public.strength_exercise_week_overrides (coach_id, client_id, program_id, exercise_id, week_index, sets)
      values (v_coach, v_client, v_program, v_other_exercise, 2, 2);
    raise exception 'Se aceptó un ejercicio de otro programa.';
  exception when insufficient_privilege then null;
  end;
  v_assertions := v_assertions + 1;

  -- 4. El atleta (activo) lee sus notas y cambios.
  if (select count(*) from public.strength_week_notes where program_id = v_program) <> 2
    or (select count(*) from public.strength_exercise_week_overrides where program_id = v_program) <> 1 then
    raise exception 'No se leen las notas o los cambios.';
  end if;
  v_assertions := v_assertions + 1;

  -- 5. Borrar el ejercicio borra su cambio; borrar el día, su nota.
  execute 'reset role';
  delete from public.training_exercises where id = v_exercise;
  delete from public.training_days where id = v_day;
  if exists (select 1 from public.strength_exercise_week_overrides where exercise_id = v_exercise)
    or exists (select 1 from public.strength_week_notes where day_id = v_day) then
    raise exception 'Quedaron filas sueltas al borrar el ejercicio o el día.';
  end if;
  v_assertions := v_assertions + 1;

  raise notice 'strength_week_planning: % verificaciones correctas', v_assertions;
end
$tests$;
rollback;
