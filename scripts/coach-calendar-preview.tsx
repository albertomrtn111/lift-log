// Banco de pruebas del calendario del coach, sin Supabase ni Next. Pinta los
// ficheros de scripts/fixtures/cardio con la tarjeta real del coach
// (CoachCardioCardBody, con la fila de toCoachCardioItem, igual que
// getWeeklySchedule) y, al lado, la tarjeta real del atleta (PlanningDayCard con
// toCardioCalendarItem). Lo construye y lo recorre scripts/coach-calendar-browser.mjs.
//
// Parámetros de la página: theme=light|dark (clase `dark` en <html>).
import { createRoot } from 'react-dom/client'
import { toCoachCardioItem } from '../src/data/coach-schedule-cardio'
import { toCardioCalendarItem } from '../src/data/client-schedule-cardio'
import { buildCardioSessionView } from '../src/lib/cardio/session-view'
import { CoachCardioCardBody } from '../src/components/coach/workspace/CoachCardioCard'
import { PlanningDayCard } from '../src/components/planning/PlanningDayCard'
import v2Examples from './fixtures/cardio/v2-examples.json'
import v1Rows from './fixtures/cardio/v1-rows.json'
import textRows from './fixtures/cardio/text-rows.json'

type Row = Record<string, unknown>
type Fixture = { key: string; row: Row }

const TODAY = '2026-11-20'
const GROUPS: Array<[string, Fixture[]]> = [['v2', v2Examples as Fixture[]], ['v1', v1Rows as Fixture[]], ['texto', textRows as Fixture[]]]
// Las de Strava se guardan con source_provider; el resto, como las programa el coach
const FIXTURES = GROUPS.flatMap(([group, list]) => list.map(fixture => ({
    id: `${group}:${fixture.key}`,
    row: { ...fixture.row, id: `${group}-${fixture.key}`, client_id: 'cliente', is_completed: false, created_at: '2026-11-01T00:00:00Z' } as Row,
})))

const params = new URLSearchParams(window.location.search)
const pageTheme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.classList.toggle('dark', pageTheme === 'dark')
document.documentElement.style.colorScheme = pageTheme

function coachView(row: Row) {
    const item = toCoachCardioItem(row)
    return buildCardioSessionView(item.plan_input!)
}

// Lo que tiene que decir cada tarjeta, para comprobarlo en el navegador
;(window as unknown as { __coachExpected: unknown }).__coachExpected = Object.fromEntries(FIXTURES.map(({ id, row }) => {
    const view = coachView(row)
    return [id, { label: view.category.label, title: view.title, metrics: view.metricsText, main: view.mainSetText, tone: view.category.tone }]
}))

function Week() {
    return (
        <div className="space-y-8">
            <section aria-label="Semana del coach" className="coach-shell">
                <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Calendario del coach</h2>
                <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-7 xl:gap-4">
                    {FIXTURES.map(({ id, row }) => (
                        <div key={id} data-fixture={id} data-side="coach" className="min-w-0 space-y-1">
                            <p className="truncate font-mono text-[10px] text-muted-foreground">{id}</p>
                            <CoachCardioCardBody view={coachView(row)} />
                        </div>
                    ))}
                </div>
            </section>
            {/* Semana de 7 columnas real: con la barra lateral, cada tarjeta mide unos 96 px
                y lleva el menú «⋯» y la marca de completada, como en PlanningTab. */}
            <section aria-label="Semana estrecha" className="coach-shell">
                <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Semana estrecha (96 px)</h2>
                <div className="flex flex-wrap gap-3">
                    {FIXTURES.map(({ id, row }) => (
                        <div key={id} data-narrow={id} className="w-24 shrink-0">
                            <CoachCardioCardBody
                                view={coachView(row)}
                                completed
                                menu={<button type="button" className="h-7 w-7 rounded-full" aria-label="Opciones">⋯</button>}
                            />
                        </div>
                    ))}
                </div>
            </section>
            <section aria-label="Plan del atleta" className="app-mobile-shell max-w-md">
                <div className="app-mobile-main space-y-2">
                <h2 className="text-sm font-semibold text-muted-foreground">Plan del atleta</h2>
                {FIXTURES.map(({ id, row }) => (
                    <div key={id} data-fixture={id} data-side="athlete">
                        <PlanningDayCard item={toCardioCalendarItem(row as Parameters<typeof toCardioCalendarItem>[0])} today={TODAY} onClick={() => {}} />
                    </div>
                ))}
                </div>
            </section>
        </div>
    )
}

createRoot(document.getElementById('root')!).render(
    <main className="min-h-screen bg-background p-4 text-foreground lg:p-8">
        <Week />
    </main>
)
