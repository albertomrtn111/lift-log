import type { CardioEditorTemplate } from '@/components/coach/cardio-editor/editor-state'
import type { CardioPlanInput } from '@/types/cardio-plan'
import type { CardioStructure, TrainingTemplate } from '@/types/templates'
import { cardioPlanInput } from '@/lib/cardio/plan-model'
import { prepareCardioPlan, type CardioPlanDraft } from '@/lib/cardio/plan-write'

// Plantillas de cardio (`training_templates.structure`) con el mismo modelo que
// las sesiones: se leen con la vista común y se guardan con `prepareCardioPlan`
// (por pasos v2, bloques antiguos o texto libre). Una plantilla no es de ningún
// atleta, así que no lleva contexto de umbrales.

/** Plantilla como la fila que leen los editores y la vista (`cardioPlanInput`). */
export function cardioTemplateInput(template: Pick<TrainingTemplate, 'id' | 'name' | 'structure' | 'updated_at'>): CardioPlanInput {
    const structure = (template.structure ?? null) as Record<string, any> | null
    return cardioPlanInput({
        id: template.id,
        name: template.name,
        structure,
        planned_structure: structure?.mode === 'structured' ? structure : null,
        description: typeof structure?.description === 'string' ? structure.description : null,
        training_type: structure?.trainingType ?? null,
        notes: typeof structure?.notes === 'string' ? structure.notes : null,
        updated_at: template.updated_at ?? null,
    })
}

/** Plantillas de cardio para «Empezar desde…» del editor por pasos. */
export function toEditorTemplates(templates: TrainingTemplate[]): CardioEditorTemplate[] {
    return templates.map(template => {
        const structure = template.structure as Record<string, any> | null
        return {
            id: template.id,
            name: template.name,
            structure: template.structure,
            description: typeof structure?.description === 'string' ? structure.description : null,
            training_type: structure?.trainingType ?? null,
        }
    })
}

/**
 * `structure` que se guarda en la plantilla para un borrador de cualquiera de
 * los dos editores. Lanza el mismo error que al guardar una sesión.
 */
export function cardioTemplateStructure(draft: CardioPlanDraft, previous?: unknown): CardioStructure {
    const prepared = prepareCardioPlan(draft, { previous: previous ?? null, context: null })
    return prepared.columns.structure as CardioStructure
}
