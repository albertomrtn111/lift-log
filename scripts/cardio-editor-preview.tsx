// Banco de pruebas del editor de cardio por pasos, sin Supabase ni Next. Pinta
// el diálogo real (CardioSessionEditorDialog) con los ficheros de
// scripts/fixtures/cardio y guarda en memoria lo que devolvería `onSave`,
// preparado como lo hará el servidor (`prepareCardioPlan`). Lo construye y lo
// recorre scripts/cardio-editor-browser.mjs. No escribe nada en ningún sitio.
//
// Parámetros (?…):
//   fixture=v1:umbral-3x3   abre esa fila para editarla (sin él, sesión nueva)
//   context=1               el atleta tiene umbrales (zonas y ritmo suave)
//   theme=light|dark        tema de la página
//   mode=text               último modo usado por el entrenador (sesiones nuevas)
//   view=athlete            ficha del atleta de la última fila guardada (para comparar con la vista previa)
//   forced=light|dark       tema del componente en view=athlete
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CardioSessionEditorDialog, type CardioEditorPayload } from '../src/components/coach/workspace/CardioSessionEditorDialog'
import { PhoneFrame } from '../src/components/coach/cardio-editor/AthletePreview'
import { cardioPlanInput } from '../src/lib/cardio/plan-model'
import { prepareCardioPlan } from '../src/lib/cardio/plan-write'
import { buildCardioSessionView } from '../src/lib/cardio/session-view'
import v2Examples from './fixtures/cardio/v2-examples.json'
import v1Rows from './fixtures/cardio/v1-rows.json'
import textRows from './fixtures/cardio/text-rows.json'

type Row = Record<string, unknown>
type Fixture = { key: string; row: Row }

const GROUPS: Array<[string, Fixture[]]> = [['v2', v2Examples as Fixture[]], ['v1', v1Rows as Fixture[]], ['texto', textRows as Fixture[]]]
const FIXTURES = GROUPS.flatMap(([group, list]) => list.map(fixture => ({ id: `${group}:${fixture.key}`, row: fixture.row })))
const CONTEXT = { zones: { hr: [135, 149, 158, 167], pace: [345, 315, 290, 270] }, easy_pace_s_per_km: 330, captured_at: '2026-11-28' }
// Catálogo de ejercicios de prueba (ids inventados), como el que lee la web en solo lectura
const EXERCISES = [
    { id: 'cat-skierg', name: 'SkiErg', primary_group: 'Cardio' },
    { id: 'cat-remo', name: 'Remoergómetro', primary_group: 'Cardio', aliases: ['remo ergometro', 'rower'] },
    { id: 'cat-empuje', name: 'Empuje de trineo', primary_group: 'Cuádriceps' },
    { id: 'cat-arrastre', name: 'Arrastre de trineo', primary_group: 'Espalda' },
    { id: 'cat-granjero', name: 'Paseo del granjero', primary_group: 'Espalda', aliases: ['farmers walk'] },
    { id: 'cat-sentadilla', name: 'Sentadilla trasera', primary_group: 'Cuádriceps' },
    { id: 'cat-remo-barra', name: 'Remo con barra', primary_group: 'Espalda' },
]
const TEMPLATES = [{ id: 'tpl-umbral', name: 'Umbral 3 × 3 km (plantilla)', structure: (v2Examples as Fixture[])[0].row.structure }]

const params = new URLSearchParams(window.location.search)
const pageTheme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.classList.toggle('dark', pageTheme === 'dark')
document.documentElement.style.colorScheme = pageTheme
if (params.get('mode')) {
    try { window.localStorage.setItem('nt-cardio-editor-mode', params.get('mode')!) } catch { /* sin almacenamiento */ }
}

const fixture = FIXTURES.find(entry => entry.id === params.get('fixture')) ?? null
const context = params.get('context') === '1' ? CONTEXT : null

type Win = typeof window & { __cardioSaved?: { payload: CardioEditorPayload; row: Row }; __cardioSaves?: number }

function Editor() {
    const [open, setOpen] = useState(true)
    const [saved, setSaved] = useState<string>('')
    const initial = fixture ? cardioPlanInput({ ...fixture.row, updated_at: '2026-11-28T09:00:00Z' }) : null
    return (
        <div className="coach-shell min-h-screen bg-background p-4 text-foreground">
            <p className="text-sm text-muted-foreground">Banco de pruebas del editor de cardio. No guarda nada.</p>
            <button type="button" className="mt-2 min-h-11 rounded-lg border px-3" onClick={() => setOpen(true)}>Abrir el editor</button>
            <output aria-label="Sesión guardada" className="mt-2 block break-all font-mono text-[11px]">{saved || 'Sin guardar'}</output>
            <CardioSessionEditorDialog
                open={open}
                initial={initial}
                date={(fixture?.row.scheduled_date as string | undefined) ?? '2026-12-04'}
                context={context}
                templates={TEMPLATES}
                onClose={() => setOpen(false)}
                onUseLegacyEditor={() => setOpen(false)}
                exercises={EXERCISES}
                onSave={async payload => {
                    // Lo que hará el servidor: preparar el borrador con la fila anterior y los umbrales
                    const prepared = prepareCardioPlan(payload.draft, { previous: initial, context })
                    const notes = payload.coachNotes || null
                    const row = { ...(initial ?? {}), ...prepared.columns, name: payload.name, coach_notes: notes, notes, scheduled_date: initial?.scheduled_date ?? '2026-12-04' }
                    const win = window as Win
                    win.__cardioSaved = { payload, row }
                    win.__cardioSaves = (win.__cardioSaves ?? 0) + 1
                    try { window.localStorage.setItem('cardio-saved-row', JSON.stringify(row)) } catch { /* nada */ }
                    setSaved(JSON.stringify(payload))
                    setOpen(false)
                }}
            />
        </div>
    )
}

// Ficha del atleta de la última fila guardada, con el mismo marco de 375 px que la vista previa.
function Athlete() {
    let row: Row | null = null
    try { row = JSON.parse(window.localStorage.getItem('cardio-saved-row') ?? 'null') } catch { row = null }
    if (!row) return <p>No hay ninguna sesión guardada.</p>
    const view = buildCardioSessionView(cardioPlanInput(row, { audience: 'athlete' }))
    const forced = params.get('forced') === 'dark' ? 'dark' : 'light'
    return (
        // Con el armazón del atleta, como en su app (la letra del cuerpo depende de él)
        <div className="app-mobile-shell p-4" data-athlete-view>
            <PhoneFrame view={view} theme={forced} />
        </div>
    )
}

createRoot(document.getElementById('root')!).render(params.get('view') === 'athlete' ? <Athlete /> : <Editor />)
