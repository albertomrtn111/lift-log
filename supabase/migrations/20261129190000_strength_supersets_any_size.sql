-- Superseries de cualquier tamaño (NXT-195).
--
-- Hasta ahora un bloque admitía como mucho 4 ejercicios. El entrenador puede encadenar
-- los que quiera en circuito (A1, A2, A3, A4, A5…). La comprobación sigue quitando la
-- clave a los ejercicios que se quedan solos y rechazando bloques partidos en el día;
-- solo desaparece el tope de 4. No toca datos: los bloques que ya hay siguen igual.

comment on column public.training_exercises.superset_key is
  'Clave del bloque de superserie dentro del día. Ejercicios seguidos del mismo día con la misma clave forman el bloque (2 o más). Null = ejercicio suelto.';

create or replace function public.nexttrain_check_strength_supersets(p_program_id uuid)
returns void
language plpgsql
set search_path to ''
as $function$
declare
  v_problem text;
begin
  with groups as (
    select e.day_id, e.superset_key, count(*) as n
    from public.training_exercises e
    where e.program_id = p_program_id and e.superset_key is not null
    group by e.day_id, e.superset_key
  )
  update public.training_exercises e set superset_key = null
  from groups g
  where e.program_id = p_program_id and e.day_id = g.day_id and e.superset_key = g.superset_key and g.n = 1;

  with ranked as (
    select e.day_id, e.superset_key, e.exercise_name,
      row_number() over (partition by e.day_id order by e.order_index, e.created_at, e.id) as pos
    from public.training_exercises e
    where e.program_id = p_program_id
  ), groups as (
    select r.day_id, r.superset_key, count(*) as n, max(r.pos) - min(r.pos) + 1 as span,
      string_agg(r.exercise_name, ', ' order by r.pos) as names
    from ranked r
    where r.superset_key is not null
    group by r.day_id, r.superset_key
  )
  select 'Los ejercicios de una superserie tienen que ir seguidos en el día: ' || g.names || '.'
    into v_problem
  from groups g
  where g.span <> g.n
  limit 1;

  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
end;
$function$;

revoke all on function public.nexttrain_check_strength_supersets(uuid) from public, anon;
grant execute on function public.nexttrain_check_strength_supersets(uuid) to authenticated;
