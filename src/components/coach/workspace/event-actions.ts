'use server'

import { revalidatePath } from 'next/cache'
import { requireActiveCoachId } from '@/lib/auth/require-coach'
import type { ClientEventPriority, ClientEventStatus, ClientEventType } from '@/data/workspace'
import { parseResultTime } from '@/lib/events/result'

type EventPayload = {
    coachId: string
    clientId: string
    title: string
    eventDate: string
    eventType: ClientEventType
    status: ClientEventStatus
    priority: ClientEventPriority
    location?: string
    target?: string
    notes?: string
} & EventResultPayload

/** NXT-198: resultado de un evento completado. La marca va escrita («3:28:15»). */
type EventResultPayload = {
    resultTime?: string
    resultPosition?: string
    resultNotes?: string
}

const EVENT_TYPES: ClientEventType[] = ['race', 'test', 'camp', 'other']
const EVENT_STATUSES: ClientEventStatus[] = ['planned', 'completed', 'cancelled']
const EVENT_PRIORITIES: ClientEventPriority[] = ['a', 'b', 'c']

function normalizeText(value?: string | null) {
    const trimmed = value?.trim()
    return trimmed ? trimmed : null
}

function isIsoDate(value: string) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function validateEventResult(status: ClientEventStatus, payload: EventResultPayload) {
    // Solo un evento completado tiene resultado: al volver a planificado o cancelarlo se vacía.
    if (status !== 'completed') {
        return {
            success: true as const,
            data: { result_time_seconds: null, result_position: null, result_notes: null },
        }
    }

    const time = parseResultTime(payload.resultTime)
    if (time === undefined) {
        return { success: false as const, error: 'Escribe la marca como 3:28:15 o 42:30.' }
    }

    const positionText = payload.resultPosition?.trim() ?? ''
    const position = positionText ? Number(positionText.replace(/^#|º$/g, '')) : null
    if (position !== null && (!Number.isInteger(position) || position < 1 || position > 1000000)) {
        return { success: false as const, error: 'El puesto tiene que ser un número entero.' }
    }

    const notes = normalizeText(payload.resultNotes)
    if (notes && notes.length > 2000) {
        return { success: false as const, error: 'El comentario del resultado es demasiado largo.' }
    }

    return {
        success: true as const,
        data: { result_time_seconds: time, result_position: position, result_notes: notes },
    }
}

function validateEventPayload(payload: EventPayload) {
    const title = payload.title.trim()
    if (!title) return { success: false as const, error: 'Añade un nombre para el evento.' }
    if (!isIsoDate(payload.eventDate)) return { success: false as const, error: 'Selecciona una fecha válida.' }
    if (!EVENT_TYPES.includes(payload.eventType)) return { success: false as const, error: 'Tipo de evento no válido.' }
    if (!EVENT_STATUSES.includes(payload.status)) return { success: false as const, error: 'Estado no válido.' }
    if (!EVENT_PRIORITIES.includes(payload.priority)) return { success: false as const, error: 'Prioridad no válida.' }

    const result = validateEventResult(payload.status, payload)
    if (!result.success) return result

    return {
        success: true as const,
        data: {
            title,
            event_date: payload.eventDate,
            event_type: payload.eventType,
            status: payload.status,
            priority: payload.priority,
            location: normalizeText(payload.location),
            target: normalizeText(payload.target),
            notes: normalizeText(payload.notes),
            ...result.data,
        },
    }
}

async function assertClientLinked(supabase: Awaited<ReturnType<typeof requireActiveCoachId>>['supabase'], coachId: string, clientId: string) {
    const { data, error } = await supabase
        .from('clients')
        .select('id')
        .eq('id', clientId)
        .eq('coach_id', coachId)
        .single()

    if (error || !data) {
        throw new Error('Cliente no encontrado para este coach.')
    }
}

export async function createClientEventAction(payload: EventPayload) {
    try {
        const { supabase, coachId, userId } = await requireActiveCoachId(payload.coachId)
        await assertClientLinked(supabase, coachId, payload.clientId)

        const validated = validateEventPayload(payload)
        if (!validated.success) return validated

        const { error } = await supabase
            .from('client_events')
            .insert({
                ...validated.data,
                coach_id: coachId,
                client_id: payload.clientId,
                created_by: userId,
            })

        if (error) {
            console.error('Error creating client event:', error)
            return { success: false as const, error: 'No se pudo crear el evento.' }
        }

        revalidatePath('/coach/clients')
        return { success: true as const }
    } catch (error) {
        return { success: false as const, error: error instanceof Error ? error.message : 'Error inesperado.' }
    }
}

export async function updateClientEventAction(eventId: string, payload: EventPayload) {
    try {
        const { supabase, coachId } = await requireActiveCoachId(payload.coachId)
        await assertClientLinked(supabase, coachId, payload.clientId)

        const validated = validateEventPayload(payload)
        if (!validated.success) return validated

        const { error } = await supabase
            .from('client_events')
            .update({
                ...validated.data,
                updated_at: new Date().toISOString(),
            })
            .eq('id', eventId)
            .eq('coach_id', coachId)
            .eq('client_id', payload.clientId)

        if (error) {
            console.error('Error updating client event:', error)
            return { success: false as const, error: 'No se pudo actualizar el evento.' }
        }

        revalidatePath('/coach/clients')
        return { success: true as const }
    } catch (error) {
        return { success: false as const, error: error instanceof Error ? error.message : 'Error inesperado.' }
    }
}

export async function deleteClientEventAction(coachIdFromClient: string, clientId: string, eventId: string) {
    try {
        const { supabase, coachId } = await requireActiveCoachId(coachIdFromClient)
        await assertClientLinked(supabase, coachId, clientId)

        const { error } = await supabase
            .from('client_events')
            .delete()
            .eq('id', eventId)
            .eq('coach_id', coachId)
            .eq('client_id', clientId)

        if (error) {
            console.error('Error deleting client event:', error)
            return { success: false as const, error: 'No se pudo eliminar el evento.' }
        }

        revalidatePath('/coach/clients')
        return { success: true as const }
    } catch (error) {
        return { success: false as const, error: error instanceof Error ? error.message : 'Error inesperado.' }
    }
}

/**
 * NXT-198: cambia solo el estado desde la tarjeta (completar con su resultado,
 * cancelar o volver a planificado) sin tocar el resto del evento.
 */
export async function setClientEventStatusAction(
    coachIdFromClient: string,
    clientId: string,
    eventId: string,
    status: ClientEventStatus,
    result: EventResultPayload = {},
) {
    try {
        const { supabase, coachId } = await requireActiveCoachId(coachIdFromClient)
        await assertClientLinked(supabase, coachId, clientId)

        if (!EVENT_STATUSES.includes(status)) return { success: false as const, error: 'Estado no válido.' }
        const validated = validateEventResult(status, result)
        if (!validated.success) return validated

        const { data, error } = await supabase
            .from('client_events')
            .update({
                status,
                ...validated.data,
                updated_at: new Date().toISOString(),
            })
            .eq('id', eventId)
            .eq('coach_id', coachId)
            .eq('client_id', clientId)
            .select('id')
            .maybeSingle()

        if (error || !data) {
            console.error('Error updating client event status:', error)
            return { success: false as const, error: 'No se pudo actualizar el evento.' }
        }

        revalidatePath('/coach/clients')
        return { success: true as const }
    } catch (error) {
        return { success: false as const, error: error instanceof Error ? error.message : 'Error inesperado.' }
    }
}
