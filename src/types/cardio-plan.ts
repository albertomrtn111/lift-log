// Tipos del plan de cardio por pasos (v2), de su lectura y de su vista.
//
// La fuente única son los JSDoc de `src/lib/cardio/*.js`, que son JS puro
// porque también los importa el MCP (Deno). Aquí solo se reexportan para que
// los componentes y las acciones de servidor los usen con `@/types/cardio-plan`.
// Diseño: docs/cardio-builder/diseno.md §3.2 (contrato) y §5.3 (vista).

import type { CardioRepeat, CardioStep } from '@/lib/cardio/plan-model'

export type {
    CardioCategory,
    CardioSessionTypeDef,
    CardioSport,
    CardioSportDef,
} from '@/lib/cardio/taxonomy'

export type {
    CardioPlanContext,
    CardioTarget,
    CardioTargetType,
} from '@/lib/cardio/plan-targets'

export type {
    CardioDurationType,
    CardioPlanInput,
    CardioPlanRead,
    CardioPlanSource,
    CardioPlanV2,
    CardioRepeat,
    CardioSection,
    CardioStep,
    CardioStepOccurrence,
    CardioStepType,
} from '@/lib/cardio/plan-model'

export type {
    CardioEstimateBasis,
    CardioPlanEstimate,
    CardioSessionMetrics,
    CardioTotalChoice,
    CardioTotals,
    CardioTotalStatus,
} from '@/lib/cardio/plan-totals'

export type {
    CardioRepeatRow,
    CardioSessionView,
    CardioStepRow,
    CardioStepTone,
    CardioViewRow,
    CardioViewSection,
    CardioViewTotal,
} from '@/lib/cardio/session-view'

/** Un elemento de un bloque de sesión: un paso o una repetición. */
export type CardioPlanItem = CardioStep | CardioRepeat
