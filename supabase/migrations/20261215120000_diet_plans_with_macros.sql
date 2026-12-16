-- Dieta por opciones con o sin macros (Notion: «Dieta por opciones sin macros»).
-- Las dietas existentes quedan con macros: su comportamiento no cambia.
alter table public.diet_plans add column if not exists with_macros boolean not null default true;

comment on column public.diet_plans.with_macros is
    'false = dieta por opciones sin macros: texto libre (alimento + cantidad casera); el atleta no ve kcal ni macros';

-- Deshacer: alter table public.diet_plans drop column with_macros;
