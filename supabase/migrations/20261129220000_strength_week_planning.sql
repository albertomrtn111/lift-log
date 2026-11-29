-- Planificar el programa de fuerza por semanas (NXT-196).
--
-- Va después de 20261129200000_strength_week_adjustments.sql (NXT-192) y la
-- necesita. Se aplica con permiso de Alberto (2026-11-29). No toca datos: solo
-- añade una columna, dos tablas y redefine una función.
--
-- Orden de lo que ve el atleta en una semana (src/lib/training/week-planning.js):
--   plantilla (training_exercises) → ajuste de la semana (strength_week_adjustments,
--   la descarga) → lo concreto del ejercicio esa semana
--   (strength_exercise_week_overrides), que manda.
-- Nada de esto toca lo ya registrado por el atleta (training_exercise_sets).

-- 1. La descarga de la semana: el ajuste de NXT-192 sabe si es una descarga, para
--    que el atleta vea «Semana de descarga» aunque no tenga temporada.
alter table public.strength_week_adjustments
    add column if not exists is_deload boolean not null default false;

comment on column public.strength_week_adjustments.is_deload is
    'El entrenador marcó la semana como descarga: el atleta ve «Semana de descarga».';

-- El atleta lee sus ajustes sin la nota del entrenador, ahora con is_deload.
drop function if exists public.athlete_week_adjustments(uuid);
create function public.athlete_week_adjustments(p_program_id uuid)
returns table (week_index integer, sets_mode text, sets_value numeric, rir_delta numeric, is_deload boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select a.week_index, a.sets_mode, a.sets_value, a.rir_delta, a.is_deload
  from public.strength_week_adjustments a
  join public.clients c on c.id = a.client_id
  where a.program_id = p_program_id
    and (c.user_id = auth.uid() or c.auth_user_id = auth.uid())
    and c.status = 'active'
  order by a.week_index
$function$;

revoke all on function public.athlete_week_adjustments(uuid) from public, anon;
grant execute on function public.athlete_week_adjustments(uuid) to authenticated;

-- 2. Notas de una semana del programa, para el atleta: de la semana entera
--    (day_id vacío) o de un día de esa semana. Una por programa, semana y día.
create table if not exists public.strength_week_notes (
    id uuid primary key default gen_random_uuid(),
    coach_id uuid not null references public.coaches(id) on delete cascade,
    client_id uuid not null references public.clients(id) on delete cascade,
    program_id uuid not null references public.training_programs(id) on delete cascade,
    day_id uuid references public.training_days(id) on delete cascade,
    week_index integer not null check (week_index >= 1 and week_index <= 52),
    note text not null check (char_length(btrim(note)) between 1 and 500),
    created_by uuid references public.profiles(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

comment on table public.strength_week_notes is
    'Nota del entrenador para el atleta en una semana del programa de fuerza (de la semana o de un día). La ve el atleta.';

create unique index if not exists strength_week_notes_unique
    on public.strength_week_notes (program_id, week_index, day_id) nulls not distinct;
create index if not exists strength_week_notes_client_idx
    on public.strength_week_notes (client_id, program_id);

drop trigger if exists strength_week_notes_set_updated_at on public.strength_week_notes;
create trigger strength_week_notes_set_updated_at
    before update on public.strength_week_notes
    for each row execute function public.set_updated_at();

alter table public.strength_week_notes enable row level security;

drop policy if exists strength_week_notes_team_all on public.strength_week_notes;
create policy strength_week_notes_team_all on public.strength_week_notes
    for all to authenticated
    using (client_id in (select public.training_client_ids()))
    with check (
        client_id in (select public.training_client_ids())
        and exists (
            select 1 from public.training_programs p
            where p.id = strength_week_notes.program_id
              and p.client_id = strength_week_notes.client_id
              and p.coach_id = strength_week_notes.coach_id
        )
        and (
            strength_week_notes.day_id is null
            or exists (
                select 1 from public.training_days d
                where d.id = strength_week_notes.day_id
                  and d.program_id = strength_week_notes.program_id
            )
        )
    );

-- Atleta: solo lee las suyas.
drop policy if exists strength_week_notes_client_select on public.strength_week_notes;
create policy strength_week_notes_client_select on public.strength_week_notes
    for select to authenticated
    using (exists (
        select 1 from public.clients c
        where c.id = strength_week_notes.client_id
          and (c.user_id = auth.uid() or c.auth_user_id = auth.uid())
          and c.status = 'active'
    ));

revoke all on public.strength_week_notes from anon;
grant select, insert, update, delete on public.strength_week_notes to authenticated;

-- 3. Un ejercicio en una semana: series, reps, RIR y nota solo de esa semana.
--    Lo que queda vacío sale de la plantilla (y del ajuste de la semana).
create table if not exists public.strength_exercise_week_overrides (
    id uuid primary key default gen_random_uuid(),
    coach_id uuid not null references public.coaches(id) on delete cascade,
    client_id uuid not null references public.clients(id) on delete cascade,
    program_id uuid not null references public.training_programs(id) on delete cascade,
    exercise_id uuid not null references public.training_exercises(id) on delete cascade,
    week_index integer not null check (week_index >= 1 and week_index <= 52),
    sets integer check (sets is null or sets between 1 and 30),
    reps text check (reps is null or char_length(btrim(reps)) between 1 and 20),
    rir numeric(3, 1) check (rir is null or (rir between 0 and 10 and rir * 2 = trunc(rir * 2))),
    note text check (note is null or char_length(btrim(note)) between 1 and 300),
    created_by uuid references public.profiles(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint strength_exercise_week_overrides_unique unique (exercise_id, week_index),
    constraint strength_exercise_week_overrides_changes_something
        check (sets is not null or reps is not null or rir is not null or note is not null)
);

comment on table public.strength_exercise_week_overrides is
    'Series, reps, RIR o nota de un ejercicio solo en una semana del programa de fuerza. Manda sobre la plantilla y el ajuste de la semana; no toca lo registrado.';

create index if not exists strength_exercise_week_overrides_program_idx
    on public.strength_exercise_week_overrides (client_id, program_id);

drop trigger if exists strength_exercise_week_overrides_set_updated_at on public.strength_exercise_week_overrides;
create trigger strength_exercise_week_overrides_set_updated_at
    before update on public.strength_exercise_week_overrides
    for each row execute function public.set_updated_at();

alter table public.strength_exercise_week_overrides enable row level security;

drop policy if exists strength_exercise_week_overrides_team_all on public.strength_exercise_week_overrides;
create policy strength_exercise_week_overrides_team_all on public.strength_exercise_week_overrides
    for all to authenticated
    using (client_id in (select public.training_client_ids()))
    with check (
        client_id in (select public.training_client_ids())
        and exists (
            select 1
            from public.training_programs p
            join public.training_exercises e on e.program_id = p.id
            where p.id = strength_exercise_week_overrides.program_id
              and e.id = strength_exercise_week_overrides.exercise_id
              and p.client_id = strength_exercise_week_overrides.client_id
              and p.coach_id = strength_exercise_week_overrides.coach_id
        )
    );

drop policy if exists strength_exercise_week_overrides_client_select on public.strength_exercise_week_overrides;
create policy strength_exercise_week_overrides_client_select on public.strength_exercise_week_overrides
    for select to authenticated
    using (exists (
        select 1 from public.clients c
        where c.id = strength_exercise_week_overrides.client_id
          and (c.user_id = auth.uid() or c.auth_user_id = auth.uid())
          and c.status = 'active'
    ));

revoke all on public.strength_exercise_week_overrides from anon;
grant select, insert, update, delete on public.strength_exercise_week_overrides to authenticated;
