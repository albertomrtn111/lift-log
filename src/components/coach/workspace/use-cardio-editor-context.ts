'use client'

import { useEffect, useState } from 'react'
import { getCardioEditorContext } from '@/app/(coach)/coach/workspace/planning-actions'
import type { CardioPlanContext } from '@/types/cardio-plan'

/**
 * Umbrales del atleta para la vista previa del editor por pasos (diseño §5.1).
 * El editor crea su estado al abrirse, así que se abre cuando `ready` es true.
 * Si no se pueden leer, `context` queda en `undefined` y el editor usa el
 * contexto guardado en la fila; el servidor vuelve a leerlo al guardar.
 */
export function useCardioEditorContext(clientId: string | null | undefined, sport: string, enabled: boolean) {
    const [state, setState] = useState<{ key: string; context: CardioPlanContext | null | undefined } | null>(null)
    const key = `${clientId ?? ''}:${sport}`

    useEffect(() => {
        if (!enabled || !clientId) return
        let cancelled = false
        getCardioEditorContext(clientId, sport)
            .then(context => { if (!cancelled) setState({ key, context: context as CardioPlanContext | null }) })
            .catch(() => { if (!cancelled) setState({ key, context: undefined }) })
        return () => { cancelled = true }
    }, [clientId, sport, enabled, key])

    const ready = !enabled || !clientId || state?.key === key
    return { ready, context: state?.key === key ? state.context : undefined }
}
