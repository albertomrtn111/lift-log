import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getAthleteModules } from '@/data/athlete-modules'
import { athleteHome } from '@/lib/athlete/module-rules'
import { getClientId, getActiveClientProgram } from '@/data/client-schedule'
import { resolveRoutineInitialSelection } from '@/lib/training/routine-defaults'
import { getClientTimeZone } from '@/data/workspace-time-zone'
import { getExerciseHistory } from '@/data/exercise-reference'
import RoutinePageClient from './RoutinePageClient'
import { Dumbbell } from 'lucide-react'
import { ClientEmptyState } from '@/components/ui/client-empty-state'

export default async function RoutinePage(
    props: {
        searchParams: Promise<{ week?: string; dayId?: string; date?: string; programId?: string }>
    }
) {
    const searchParams = await props.searchParams
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) return null

    // Es la pantalla de entrada: quien solo va a sala no debe caer en una rutina vacía.
    const modules = await getAthleteModules()
    if (!modules.routine) redirect(athleteHome(modules))

    const clientId = await getClientId(user.id)

    if (!clientId) {
        return (
            <div className="flex flex-col items-center justify-center min-h-screen p-4 text-center">
                <h2 className="text-lg font-semibold mb-2">No hay perfil de cliente</h2>
                <p className="text-sm text-muted-foreground">
                    Tu cuenta no tiene un perfil de cliente asociado.
                    Contacta con tu entrenador.
                </p>
            </div>
        )
    }

    const [data, timeZone] = await Promise.all([
        getActiveClientProgram(clientId, searchParams.programId),
        getClientTimeZone(clientId),
    ])

    if (!data) {
        return (
            <div className="app-mobile-page min-h-screen">
                <header className="app-mobile-header border-b border-border/60">
                    <div className="px-4 pb-4 pt-4">
                        <div className="flex min-h-10 items-end pr-24">
                            <div>
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Fuerza</p>
                                <h1 className="text-2xl font-bold leading-tight tracking-tight text-foreground">Rutina</h1>
                            </div>
                        </div>
                    </div>
                </header>
                <div className="px-4 pt-6">
                    <ClientEmptyState
                        icon={Dumbbell}
                        title="Sin programa de fuerza"
                        description="Tu coach aún no te ha asignado un programa. Aparecerá aquí en cuanto lo haga."
                    />
                </div>
            </div>
        )
    }

    // «Última vez» y récord de cada ejercicio, de este programa o de otros. Llega con la
    // rutina para que las tarjetas no crezcan después; si tarda, sale sin ello.
    const exerciseHistory = await getExerciseHistory(
        clientId,
        data.exercises.map((exercise: { catalogExerciseId?: string | null }) => exercise.catalogExerciseId ?? '')
    )

    // «Hoy» es el día en la zona del espacio, no el del servidor (va en UTC).
    const defaultSelection = resolveRoutineInitialSelection({
        program: data.program,
        days: data.days,
        timeZone,
    })
    const parsedWeek = searchParams.week ? parseInt(searchParams.week) : null
    const initialWeek = parsedWeek && Number.isFinite(parsedWeek) ? parsedWeek : defaultSelection.week
    const initialDayId = searchParams.dayId || defaultSelection.dayId
    const initialSessionDate = searchParams.date || defaultSelection.sessionDate || undefined

    return (
        <RoutinePageClient
            clientId={clientId}
            program={data.program}
            days={data.days}
            columns={data.columns}
            exercises={data.exercises}
            initialCells={data.cells}
            initialSets={data.sets || []}
            initialWeek={initialWeek}
            initialDayId={initialDayId}
            initialSessionDate={initialSessionDate}
            exerciseHistory={exerciseHistory}
            timeZone={timeZone}
        />
    )
}
