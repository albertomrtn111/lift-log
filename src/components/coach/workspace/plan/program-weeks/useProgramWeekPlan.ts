'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '@/hooks/use-toast'
import {
    getProgramWeekPlan,
    removeProgramWeekAdjustment,
    resetProgramWeek,
    saveExerciseWeekOverride,
    saveProgramWeekAdjustment,
    saveStrengthWeekNote,
    type ProgramWeekPlanRows,
} from '@/app/(coach)/coach/workspace/strength-week-planning-actions'
import { buildWeekPlan } from '@/lib/training/week-planning'
import type { WeekAdjustment } from '@/lib/training/week-adjustments'

const EMPTY: ProgramWeekPlanRows = { adjustments: [], notes: [], overrides: [] }

/** Lo de las semanas de un programa en el editor (NXT-196): lee, guarda y relee. */
export function useProgramWeekPlan(programId: string | null) {
    const { toast } = useToast()
    const [rows, setRows] = useState<ProgramWeekPlanRows>(EMPTY)
    const [loaded, setLoaded] = useState(false)
    const [busy, setBusy] = useState(false)

    const reload = useCallback(async () => {
        if (!programId) return
        const result = await getProgramWeekPlan(programId)
        if (result.success) {
            setRows(result.data)
            setLoaded(true)
        } else {
            toast({ title: 'No se pudieron leer las semanas', description: result.error, variant: 'destructive' })
        }
    }, [programId, toast])

    useEffect(() => { setRows(EMPTY); setLoaded(false); void reload() }, [reload])

    const run = useCallback(async (action: () => Promise<{ success: boolean; error?: string }>, errorTitle: string) => {
        setBusy(true)
        try {
            const result = await action()
            if (!result.success) {
                toast({ title: errorTitle, description: 'error' in result ? result.error : undefined, variant: 'destructive' })
                return false
            }
            await reload()
            return true
        } finally {
            setBusy(false)
        }
    }, [reload, toast])

    const plan = useMemo(() => buildWeekPlan(rows), [rows])

    return {
        plan,
        loaded,
        busy,
        saveAdjustment: (week: number, adjustment: WeekAdjustment) => programId
            ? run(() => saveProgramWeekAdjustment({
                programId,
                weekIndex: week,
                setsMode: adjustment.setsMode,
                setsValue: adjustment.setsValue,
                rirDelta: adjustment.rirDelta,
                isDeload: Boolean(adjustment.isDeload),
            }), 'No se pudo ajustar la semana')
            : Promise.resolve(false),
        removeAdjustment: (week: number) => programId
            ? run(() => removeProgramWeekAdjustment({ programId, weekIndex: week }), 'No se pudo quitar el ajuste')
            : Promise.resolve(false),
        resetWeek: (week: number) => programId
            ? run(() => resetProgramWeek({ programId, weekIndex: week }), 'No se pudo volver a la plantilla')
            : Promise.resolve(false),
        saveNote: (week: number, dayId: string | null, note: string) => programId
            ? run(() => saveStrengthWeekNote({ programId, weekIndex: week, dayId, note: note.trim() || null }), 'No se pudo guardar la nota')
            : Promise.resolve(false),
        saveOverride: (week: number, exerciseId: string, fields: { sets: string | number | null; reps: string | null; rir: string | number | null; note: string | null }) => programId
            ? run(() => saveExerciseWeekOverride({ programId, exerciseId, weekIndex: week, ...fields }), 'No se pudo guardar el cambio de la semana')
            : Promise.resolve(false),
    }
}

export type ProgramWeekPlan = ReturnType<typeof useProgramWeekPlan>
