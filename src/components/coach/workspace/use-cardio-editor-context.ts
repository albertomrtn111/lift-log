'use client'

import { useEffect, useRef, useState } from 'react'
import { getCardioEditorContexts } from '@/app/(coach)/coach/workspace/planning-actions'
import type { CardioPlanContext } from '@/types/cardio-plan'

export type CardioEditorContexts = Record<string, CardioPlanContext | null>

/**
 * Umbrales del atleta de cada deporte para la vista previa del editor por
 * pasos (diseño §5.1). El editor elige los del deporte que tenga elegido, así
 * que cambiar de deporte dentro del editor no usa las zonas de otro.
 * El editor crea su estado al abrirse, así que se abre cuando `ready` es true.
 * Si no se pueden leer, `contexts` queda en `undefined` y el editor usa el
 * contexto guardado en la fila (solo para su deporte); el servidor vuelve a
 * leerlo al guardar.
 */
export function useCardioEditorContexts(clientId: string | null | undefined, enabled: boolean) {
    const [state, setState] = useState<{ key: string; contexts: CardioEditorContexts | undefined } | null>(null)
    const stateRef = useRef(state)
    stateRef.current = state
    const key = clientId ?? ''

    useEffect(() => {
        if (!enabled || !clientId) return
        // Una lectura por atleta mientras la página está abierta; si falló, se
        // vuelve a intentar la próxima vez que se abra el editor.
        const current = stateRef.current
        if (current?.key === key && current.contexts) return
        let cancelled = false
        getCardioEditorContexts(clientId)
            .then(contexts => { if (!cancelled) setState({ key, contexts: (contexts ?? undefined) as CardioEditorContexts | undefined }) })
            .catch(() => { if (!cancelled) setState({ key, contexts: undefined }) })
        return () => { cancelled = true }
    }, [clientId, enabled, key])

    const ready = !enabled || !clientId || state?.key === key
    return { ready, contexts: state?.key === key ? state.contexts : undefined }
}
