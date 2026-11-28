// Banco de pruebas de la vista de cardio del atleta, sin Supabase ni Next.
// Pinta los ficheros de scripts/fixtures/cardio con los componentes reales
// (CardioPlanView, la ficha CardioSessionDetail, PlanningDayCard, el resumen
// semanal y el calendario). Lo construye y lo recorre scripts/cardio-view-browser.mjs.
//
// Parámetros de la página (?view=…&theme=…&fixture=…):
//   view=gallery  todas las tarjetas y vistas (por defecto)
//   view=detail   la ficha del atleta abierta con `fixture`
//   view=week     resumen semanal, semana y lista de /running
//   view=compare  el componente con `data-theme` forzado dentro y fuera del armazón del atleta
//   theme=light|dark  tema de la página (clase `dark` en <html>)
//   forced=light|dark tema forzado del componente en view=compare
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { CalendarItem } from '../src/data/client-schedule'
import type { CardioViewRow } from '../src/types/cardio-plan'
import { toCardioCalendarItem } from '../src/data/client-schedule-cardio'
import { buildCardioSessionView } from '../src/lib/cardio/session-view'
import { CardioPlanView } from '../src/components/cardio/CardioPlanView'
import { CardioSessionDetail } from '../src/components/planning/CardioSessionDetail'
import { PlanningDayCard } from '../src/components/planning/PlanningDayCard'
import { WeeklySummary } from '../src/components/planning/WeeklySummary'
import { PlanWeekStrip } from '../src/components/planning/PlanCalendar'
import { RunningDayCard } from '../src/components/running/RunningDayCard'
import v2Examples from './fixtures/cardio/v2-examples.json'
import v1Rows from './fixtures/cardio/v1-rows.json'
import textRows from './fixtures/cardio/text-rows.json'

type Row = Record<string, unknown>
type Fixture = { key: string; row: Row }

const TODAY = '2026-12-01'
const GROUPS: Array<[string, Fixture[]]> = [['v2', v2Examples as Fixture[]], ['v1', v1Rows as Fixture[]], ['texto', textRows as Fixture[]]]
const FIXTURES = GROUPS.flatMap(([group, list]) => list.map(fixture => ({ id: `${group}:${fixture.key}`, row: fixture.row })))

const params = new URLSearchParams(window.location.search)
const pageTheme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.classList.toggle('dark', pageTheme === 'dark')
document.documentElement.style.colorScheme = pageTheme

function itemFor(id: string, row: Row, extra: Row = {}): CalendarItem {
    return toCardioCalendarItem({ ...row, ...extra, id, scheduled_date: String(extra.scheduled_date ?? row.scheduled_date) })
}

// Textos que la vista tiene que enseñar: el navegador comprueba que están todos en la página.
function rowTexts(rows: CardioViewRow[]): Array<string | null> {
    return rows.flatMap(row => row.kind === 'repeat'
        ? [row.header, row.footer, row.note, ...rowTexts(row.rows)]
        : [row.label, row.main.replace(/^(Descanso|Recupera)/, (word: string) => row.label ? word.toLowerCase() : word), ...row.targets, row.note])
}
function expectedTexts() {
    return Object.fromEntries(FIXTURES.map(({ id, row }) => {
        const view = buildCardioSessionView(itemFor(id, row).plan_input)
        const pieces = [
            view.category.label, view.metricsText, view.message, view.freeText, view.notes,
            ...view.sections.flatMap(section => [section.title, section.totalText, section.note, ...rowTexts(section.rows)]),
        ]
        return [id, pieces.filter(Boolean).flatMap(text => String(text).split('\n')).map(text => text.trim()).filter(Boolean)]
    }))
}
;(window as unknown as { __cardioExpected: unknown }).__cardioExpected = expectedTexts()

function Gallery() {
    return (
        <div className="grid gap-6 lg:grid-cols-3">
            {FIXTURES.map(({ id, row }) => {
                const item = itemFor(id, row)
                const view = buildCardioSessionView(item.plan_input)
                return (
                    <section key={id} data-fixture={id} className="min-w-0 space-y-2">
                        <p className="font-mono text-[11px] text-muted-foreground">{id}</p>
                        <PlanningDayCard item={item} today={TODAY} onClick={() => {}} />
                        <CardioPlanView view={view} />
                        <div data-compact>
                            <CardioPlanView view={view} variant="compact" />
                        </div>
                    </section>
                )
            })}
        </div>
    )
}

function Detail() {
    const id = params.get('fixture') ?? 'v2:umbral-3x3'
    const fixture = FIXTURES.find(entry => entry.id === id) ?? FIXTURES[0]
    const completed = params.get('completed') === '1'
    const [item] = useState(() => itemFor(fixture.id, fixture.row, completed
        ? { is_completed: true, actual_distance_km: 1.5, actual_duration_min: 32, rpe: 6 }
        : {}))
    const [saved, setSaved] = useState<string>('')
    return (
        <>
            <output aria-label="Registro guardado" className="block break-all text-xs">{saved}</output>
            <CardioSessionDetail item={item} open onOpenChange={() => {}} onSave={async (_, data) => { setSaved(JSON.stringify(data)) }} />
        </>
    )
}

function Week() {
    const picks = ['v1:umbral-3x3', 'v2:hyrox-simulacion', 'v1:natacion-6x100', 'v1:bici-fondo', 'texto:otro-bici', 'v1:rodaje-suave', 'v2:emom-estaciones']
    const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
    const items = picks.map((id, index) => {
        const fixture = FIXTURES.find(entry => entry.id === id)!
        const done = index < 2
        return itemFor(id, { ...fixture.row, scheduled_date: days[index] }, done
            ? { is_completed: true, actual_distance_km: index === 0 ? 12.4 : 8.1, actual_duration_min: index === 0 ? 68 : 95, avg_heart_rate: 152 }
            : {})
    })
    const byDate = new Map<string, CalendarItem[]>()
    for (const item of items) byDate.set(item.date, [...(byDate.get(item.date) ?? []), item])
    return (
        <div className="space-y-4">
            <WeeklySummary items={items} />
            <PlanWeekStrip weekStart={new Date('2026-11-30T12:00:00')} itemsByDate={byDate} selectedDate={TODAY} today={TODAY} onSelect={() => {}} />
            <div className="space-y-2">
                {items.map(item => <PlanningDayCard key={`p-${item.id}`} item={item} today={TODAY} onClick={() => {}} />)}
            </div>
            <div className="space-y-2">
                {items.map(item => <RunningDayCard key={`r-${item.id}`} item={item} onClick={() => {}} />)}
            </div>
        </div>
    )
}

function Compare() {
    const id = params.get('fixture') ?? 'v2:umbral-3x3'
    const fixture = FIXTURES.find(entry => entry.id === id) ?? FIXTURES[0]
    const forced = params.get('forced') === 'dark' ? 'dark' : 'light'
    const view = buildCardioSessionView(itemFor(fixture.id, fixture.row).plan_input)
    return (
        // Uno al lado del otro y en píxeles enteros: así las dos capturas se pueden comparar byte a byte
        <div className="flex items-start gap-6">
            <div data-compare="outside" style={{ width: 343 }}>
                <CardioPlanView view={view} theme={forced} />
            </div>
            <div className="app-mobile-shell bg-background">
                <main className="app-mobile-main">
                    <div className="bg-card rounded-2xl border">
                        <div data-compare="inside" style={{ width: 343 }}>
                            <CardioPlanView view={view} theme={forced} />
                        </div>
                    </div>
                </main>
            </div>
        </div>
    )
}

function Preview() {
    const view = params.get('view') ?? 'gallery'
    // Como en la app del atleta: el armazón activa los tokens de nt-premium.css
    if (view === 'compare') return <main className="p-4"><Compare /></main>
    return (
        <div className="app-mobile-shell min-h-screen bg-background text-foreground">
            <main className="app-mobile-main mx-auto max-w-6xl p-4">
                {view === 'detail' ? <Detail /> : view === 'week' ? <Week /> : <Gallery />}
            </main>
        </div>
    )
}

createRoot(document.getElementById('root')!).render(<Preview />)
