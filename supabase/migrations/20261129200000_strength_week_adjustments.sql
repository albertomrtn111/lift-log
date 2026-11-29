-- Plan de temporada con fuerza, fase 3 (NXT-192, propuesta NXT-188 §4.7, §5 y §7).
--
-- YA APLICADA en producción el 2026-11-29 con permiso de Alberto (versión
-- remota 20261129191806). Mientras el interruptor src/lib/season/strength-flag.js
-- esté apagado, ni la web ni el MCP la usan.
--
-- 1. Ajuste de una semana del programa de fuerza (decisión 10: lo hace siempre
--    el entrenador; la app avisa, pero nunca lo aplica sola). Una fila = «en la
--    semana N del programa, las series de todos sus ejercicios van al X % o
--    suman/restan N por ejercicio, y el RIR suma N». Mismo patrón que
--    strength_day_week_skips: quitar el ajuste es borrar la fila. El cálculo está
--    en src/lib/training/week-adjustments.js (series redondeadas, nunca menos de
--    1; en una superserie, lo mismo para cada ejercicio). Lo ya registrado por el
--    atleta no cambia (NXT-124): esta tabla no toca training_exercise_sets.
--
-- 2. athlete_deload_weeks(): el atleta solo puede saber qué semanas de su
--    temporada activa son de descarga (decisión 9). Nada más de la temporada.
--
-- 3. athlete_week_adjustments(): el atleta lee sus ajustes sin la nota, que es
--    del entrenador. No tiene acceso directo a la tabla.

create table if not exists public.strength_week_adjustments (
    id uuid primary key default gen_random_uuid(),
    coach_id uuid not null references public.coaches(id) on delete cascade,
    client_id uuid not null references public.clients(id) on delete cascade,
    program_id uuid not null references public.training_programs(id) on delete cascade,
    week_index integer not null check (week_index >= 1 and week_index <= 52),
    -- same: series igual; percent: al sets_value % (10 a 300); delta: suma sets_value por ejercicio (-20 a 20)
    sets_mode text not null default 'same' check (sets_mode in ('same', 'percent', 'delta')),
    sets_value numeric(5, 1),
    rir_delta numeric(3, 1) not null default 0
        check (rir_delta between -5 and 5 and rir_delta * 2 = trunc(rir_delta * 2)),
    note text check (note is null or char_length(note) <= 300),
    created_by uuid references public.profiles(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint strength_week_adjustments_unique unique (program_id, week_index),
    constraint strength_week_adjustments_sets_check check (
        (sets_mode = 'same' and sets_value is null)
        or (sets_mode = 'percent' and sets_value between 10 and 300)
        or (sets_mode = 'delta' and sets_value between -20 and 20 and sets_value = trunc(sets_value))
    ),
    constraint strength_week_adjustments_changes_something check (sets_mode <> 'same' or rir_delta <> 0)
);

comment on table public.strength_week_adjustments is
    'Ajuste de una semana del programa de fuerza (series y RIR de todos sus ejercicios). Lo hace el entrenador; no toca las series registradas.';

create index if not exists strength_week_adjustments_client_idx
    on public.strength_week_adjustments (client_id, program_id);

drop trigger if exists strength_week_adjustments_set_updated_at on public.strength_week_adjustments;
create trigger strength_week_adjustments_set_updated_at
    before update on public.strength_week_adjustments
    for each row execute function public.set_updated_at();

alter table public.strength_week_adjustments enable row level security;

-- Equipo del espacio: lee y escribe los de sus atletas, con el programa de ese cliente y espacio.
drop policy if exists strength_week_adjustments_team_all on public.strength_week_adjustments;
create policy strength_week_adjustments_team_all on public.strength_week_adjustments
    for all to authenticated
    using (client_id in (select public.training_client_ids()))
    with check (
        client_id in (select public.training_client_ids())
        and exists (
            select 1 from public.training_programs p
            where p.id = strength_week_adjustments.program_id
              and p.client_id = strength_week_adjustments.client_id
              and p.coach_id = strength_week_adjustments.coach_id
        )
    );

-- Atleta: sin acceso a la tabla (la nota es del entrenador). Lee sus ajustes con
-- athlete_week_adjustments(), que no devuelve la nota.
drop policy if exists strength_week_adjustments_client_select on public.strength_week_adjustments;

revoke all on public.strength_week_adjustments from anon;
grant select, insert, update, delete on public.strength_week_adjustments to authenticated;

-- Lunes de las semanas de descarga de la temporada activa del atleta conectado
-- (solo si la temporada incluye fuerza), entre dos fechas. No da nada más: ni la
-- temporada, ni la fase, ni los objetivos.
create or replace function public.athlete_deload_weeks(p_from date, p_to date)
returns setof date
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct w.week_start
  from public.clients c
  join public.season_plans sp on sp.client_id = c.id and sp.status = 'active'
  join public.season_weeks w on w.season_plan_id = sp.id
  where (c.user_id = auth.uid() or c.auth_user_id = auth.uid())
    and c.status = 'active'
    and 'strength' = any (sp.disciplines)
    and w.week_type = 'descarga'
    and p_to - p_from <= 400
    and w.week_start between p_from - 6 and p_to
  order by w.week_start
$function$;

revoke all on function public.athlete_deload_weeks(date, date) from public, anon;
grant execute on function public.athlete_deload_weeks(date, date) to authenticated;

-- Ajustes de semana de un programa del atleta conectado, sin la nota del entrenador.
create or replace function public.athlete_week_adjustments(p_program_id uuid)
returns table (week_index integer, sets_mode text, sets_value numeric, rir_delta numeric)
language sql
stable
security definer
set search_path = ''
as $function$
  select a.week_index, a.sets_mode, a.sets_value, a.rir_delta
  from public.strength_week_adjustments a
  join public.clients c on c.id = a.client_id
  where a.program_id = p_program_id
    and (c.user_id = auth.uid() or c.auth_user_id = auth.uid())
    and c.status = 'active'
  order by a.week_index
$function$;

revoke all on function public.athlete_week_adjustments(uuid) from public, anon;
grant execute on function public.athlete_week_adjustments(uuid) to authenticated;
