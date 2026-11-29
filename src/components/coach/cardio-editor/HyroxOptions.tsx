'use client'

import { useState } from 'react'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
    HYROX_CATEGORIES,
    HYROX_DIVISIONS,
    HYROX_DOUBLES_NOTICE,
    HYROX_LOADS_NOTICE,
    HYROX_MIXED_NOTICE,
} from '@/lib/cardio/plan-presets'
import type { CardioEditorHyrox } from './editor-state'
import { Chip, SmallLabel, useEditorEnv } from './editor-ui'

// División, categoría (y mitad, en la media simulación) del esqueleto de
// Hyrox cargado (diseño §1.1, «Constructor Hyrox»). Con el esqueleto sin
// tocar se vuelve a generar; si ya se ha tocado, solo cambian las cargas de
// las estaciones de Hyrox. Cambiar de mitad con pasos tocados pide confirmación.

export function HyroxOptions({ hyrox, presetKey, pristine }: { hyrox: CardioEditorHyrox; presetKey: string; pristine: boolean }) {
    const { dispatch } = useEditorEnv()
    const [pendingHalf, setPendingHalf] = useState<'first' | 'second' | null>(null)
    const half = presetKey === 'hyrox_half'
    const simulation = presetKey === 'hyrox_simulation' || half
    const notices = [
        HYROX_LOADS_NOTICE,
        ...(hyrox.division === 'doubles' && simulation ? [HYROX_DOUBLES_NOTICE] : []),
        ...(hyrox.category === 'mixed' ? [HYROX_MIXED_NOTICE] : []),
    ]
    const change = (patch: Partial<CardioEditorHyrox>) => dispatch({ type: 'hyrox', patch })
    const changeHalf = (next: 'first' | 'second') => {
        if (next === hyrox.half) return
        if (pristine) change({ half: next })
        else setPendingHalf(next)
    }

    return (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-3" aria-label="Opciones de Hyrox" data-hyrox-options>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <SmallLabel className="w-20 shrink-0">División</SmallLabel>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="División">
                    {HYROX_DIVISIONS.map(item => (
                        <Chip key={item.key} selected={hyrox.division === item.key} onClick={() => change({ division: item.key as CardioEditorHyrox['division'] })}>{item.label}</Chip>
                    ))}
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <SmallLabel className="w-20 shrink-0">Categoría</SmallLabel>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categoría">
                    {HYROX_CATEGORIES.map(item => (
                        <Chip key={item.key} selected={hyrox.category === item.key} onClick={() => change({ category: item.key as CardioEditorHyrox['category'] })}>
                            {item.label}
                        </Chip>
                    ))}
                </div>
            </div>
            {half && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <SmallLabel className="w-20 shrink-0">Estaciones</SmallLabel>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Qué mitad">
                        <Chip selected={hyrox.half === 'first'} onClick={() => changeHalf('first')}>De la 1 a la 4</Chip>
                        <Chip selected={hyrox.half === 'second'} onClick={() => changeHalf('second')}>De la 5 a la 8</Chip>
                    </div>
                </div>
            )}
            <div className="space-y-1 text-[12px] leading-snug text-muted-foreground">
                <p>Mixto solo existe en Dobles.{pristine ? '' : ' Al cambiar la división o la categoría solo cambian las cargas de las estaciones.'}</p>
                {notices.map(notice => <p key={notice}>{notice}</p>)}
            </div>

            <AlertDialog open={pendingHalf !== null} onOpenChange={open => { if (!open) setPendingHalf(null) }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Cambiar a las estaciones {pendingHalf === 'second' ? 'de la 5 a la 8' : 'de la 1 a la 4'}?</AlertDialogTitle>
                        <AlertDialogDescription>Se sustituirán los pasos que tienes ahora. Las indicaciones y las notas se quedan.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={() => { if (pendingHalf) dispatch({ type: 'hyrox', patch: { half: pendingHalf }, replace: true }); setPendingHalf(null) }}>
                            Sustituir
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    )
}
