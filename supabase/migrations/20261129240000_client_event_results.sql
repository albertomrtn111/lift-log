-- Resultado de un evento completado (NXT-198).
--
-- El entrenador marca una carrera o un test como completado y apunta la marca
-- (tiempo), el puesto y un comentario. Solo tiene sentido en eventos
-- completados: la web y el MCP los vacían si el evento vuelve a planificado o
-- se cancela. Los atletas no ven los eventos.

alter table public.client_events
    add column if not exists result_time_seconds integer
        check (result_time_seconds is null or (result_time_seconds > 0 and result_time_seconds < 7 * 86400)),
    add column if not exists result_position integer
        check (result_position is null or (result_position > 0 and result_position <= 1000000)),
    add column if not exists result_notes text
        check (result_notes is null or char_length(result_notes) <= 2000);

comment on column public.client_events.result_time_seconds is
    'Marca obtenida en segundos (tiempo final de la carrera o del test). Solo en eventos completados.';
comment on column public.client_events.result_position is
    'Puesto en la clasificación. Solo en eventos completados.';
comment on column public.client_events.result_notes is
    'Comentario del resultado: sensaciones, marca no temporal (distancia, vatios...), incidencias.';
