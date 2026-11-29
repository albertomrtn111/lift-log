'use client'

import { cn } from '@/lib/utils'
import { memo, useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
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
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { CardioPlanItem, CardioSection, CardioSessionView } from '@/types/cardio-plan'
import { FieldErrors, SmallLabel, inputClass, linkButtonClass, textareaClass, useEditorEnv } from './editor-ui'
import { StepRow } from './StepRow'
import { RepeatCard } from './RepeatCard'

// Bloques de la sesión (Calentamiento, Parte principal y Vuelta a la calma)
// con sus pasos y repeticiones, y los botones para añadir.

const SECTION_TITLES: Record<string, string> = { warmup: 'Calentamiento', main: 'Parte principal', cooldown: 'Vuelta a la calma' }

function repeatDepth(item: CardioPlanItem): number {
    if (item.type !== 'repeat') return 0
    return 1 + Math.max(0, ...item.items.map(repeatDepth))
}

/** Marca de cada paso de un EMOM alternando: «Min 1», «Min 2»… (o «1.º», «2.º» si la ventana no es de un minuto). */
export function emomStepPrefix(index: number, intervalS: number | null | undefined): string {
    return intervalS === 60 ? `Min ${index + 1}` : `${index + 1}.º`
}

export function ItemList({ items, ownerId, sectionKind, depth, expandedId, errorsById, parentFormat = null, emomInterval = null }: {
    items: CardioPlanItem[]
    ownerId: string
    sectionKind: string
    depth: number
    expandedId: string | null
    errorsById: Map<string, string[]>
    parentFormat?: string | null
    /** Solo en un EMOM alternando: la ventana de cada paso, para marcar «Min 1», «Min 2»… */
    emomInterval?: number | null
}) {
    const inRepeat = depth > 0
    const wrapAllowed = parentFormat !== 'emom' && parentFormat !== 'amrap'
    return (
        <ul className={depth > 0 ? 'mt-2 space-y-1 border-l border-border/80 pl-2' : 'space-y-1.5'} data-owner={ownerId}>
            {items.map((item, index) => {
                const canWrap = wrapAllowed && depth + 1 + repeatDepth(item) <= 2
                return item.type === 'repeat' ? (
                    <RepeatCard
                        key={item.id}
                        repeat={item}
                        sectionKind={sectionKind}
                        depth={depth}
                        index={index}
                        length={items.length}
                        canWrap={canWrap}
                        expandedId={expandedId}
                        errors={errorsById.get(item.id)}
                        errorsById={errorsById}
                    />
                ) : (
                    <StepRow
                        key={item.id}
                        step={item}
                        sectionKind={sectionKind}
                        inRepeat={inRepeat}
                        index={index}
                        length={items.length}
                        canWrap={canWrap}
                        expanded={expandedId === item.id}
                        errors={errorsById.get(item.id)}
                        prefix={parentFormat === 'emom' && emomInterval !== null ? emomStepPrefix(index, emomInterval) : undefined}
                    />
                )
            })}
        </ul>
    )
}

const SectionBlock = memo(function SectionBlock({ section, title, totalText, canRemove, expandedId, errorsById }: {
    section: CardioSection
    title: string
    totalText: string | null
    canRemove: boolean
    expandedId: string | null
    errorsById: Map<string, string[]>
}) {
    const { dispatch, sport, domId } = useEditorEnv()
    const [renaming, setRenaming] = useState(false)
    const [showNote, setShowNote] = useState(Boolean(section.notes))
    const [confirmRemove, setConfirmRemove] = useState(false)
    const errors = errorsById.get(section.id)
    const remove = () => dispatch({ type: 'removeSection', id: section.id })
    // Un bloque con pasos no se quita de un toque: se pregunta antes
    const askRemove = () => (section.items.length ? setConfirmRemove(true) : remove())
    const patch = (value: Record<string, unknown>) => dispatch({ type: 'section', id: section.id, patch: value })
    return (
        <section id={domId(section.id)} tabIndex={-1} className="space-y-2 outline-none" aria-label={title}>
            <div className="flex min-h-10 items-center gap-2 border-b border-border/70 pb-1">
                {renaming ? (
                    <input
                        autoFocus
                        className={cn(inputClass, 'h-9 max-w-xs')}
                        value={section.title ?? ''}
                        placeholder="Parte principal"
                        aria-label="Nombre del bloque"
                        onChange={event => patch({ title: event.target.value || undefined })}
                        onBlur={() => setRenaming(false)}
                        onKeyDown={event => { if (event.key === 'Enter') setRenaming(false) }}
                    />
                ) : (
                    <h3 className="min-w-0 truncate font-mono text-[11.5px] font-semibold uppercase tracking-[0.1em]">{title}</h3>
                )}
                {totalText && <span className="ml-auto shrink-0 text-[13px] tabular-nums text-muted-foreground">{totalText}</span>}
                <div className={totalText ? '' : 'ml-auto'}>
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            className="inline-flex h-11 w-11 lg:h-9 lg:w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={`Más acciones de ${title}`}
                        >
                            <MoreHorizontal className="h-4 w-4" aria-hidden />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                            {section.kind === 'main' && <DropdownMenuItem onSelect={() => setRenaming(true)}>Cambiar el nombre</DropdownMenuItem>}
                            <DropdownMenuItem onSelect={() => setShowNote(true)}>Nota del bloque</DropdownMenuItem>
                            {canRemove && (
                                <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={askRemove}>
                                        Quitar el bloque
                                    </DropdownMenuItem>
                                </>
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>
            <FieldErrors id={`${domId(section.id)}-error`} messages={errors} />
            <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>¿Quitar «{title}»?</AlertDialogTitle>
                        <AlertDialogDescription>
                            {section.items.length === 1 ? 'Se quita también lo que tiene dentro' : `Se quitan también los ${section.items.length} pasos y repeticiones que tiene`}. Si no guardas, la sesión sigue como estaba.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Dejarlo</AlertDialogCancel>
                        <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={remove}>Quitar el bloque</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            {showNote && (
                <textarea
                    className={textareaClass}
                    value={section.notes ?? ''}
                    maxLength={800}
                    placeholder="Nota del bloque (se ve debajo del título, en gris)"
                    aria-label={`Nota de ${title}`}
                    onChange={event => patch({ notes: event.target.value || undefined })}
                />
            )}
            <ItemList items={section.items} ownerId={section.id} sectionKind={section.kind} depth={0} expandedId={expandedId} errorsById={errorsById} />
            <div className="flex flex-wrap gap-x-3">
                <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'addStep', ownerId: section.id, stepType: 'active' })}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />Añadir paso
                </button>
                {section.kind === 'main' && (
                    <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'addRepeat', ownerId: section.id })}>
                        <Plus className="h-3.5 w-3.5" aria-hidden />Repetición
                    </button>
                )}
                {sport === 'hybrid' && (
                    <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'addStep', ownerId: section.id, stepType: 'station' })}>
                        <Plus className="h-3.5 w-3.5" aria-hidden />Estación
                    </button>
                )}
            </div>
        </section>
    )
})

export function StepList({ sections, view, expandedId, errorsById }: {
    sections: CardioSection[]
    view: CardioSessionView
    expandedId: string | null
    errorsById: Map<string, string[]>
}) {
    const { dispatch } = useEditorEnv()
    const totals = new Map(view.sections.map(section => [section.id, section.totalText]))
    const hasWarmup = sections.some(section => section.kind === 'warmup')
    const hasCooldown = sections.some(section => section.kind === 'cooldown')
    const mains = sections.filter(section => section.kind === 'main').length

    if (!sections.length) {
        return (
            <div className="space-y-3 rounded-2xl border border-dashed border-border p-4">
                <p className="text-sm text-muted-foreground">Elige arriba el tipo de sesión para empezar con un esqueleto, o añade el primer paso.</p>
                <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'addSection', kind: 'main' })}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />Añadir paso
                </button>
            </div>
        )
    }

    return (
        <div className="space-y-5">
            {sections.map(section => (
                <SectionBlock
                    key={section.id}
                    section={section}
                    title={section.kind === 'main' ? section.title ?? SECTION_TITLES.main : SECTION_TITLES[section.kind]}
                    totalText={totals.get(section.id) ?? null}
                    canRemove={section.kind !== 'main' || mains > 1}
                    expandedId={expandedId}
                    errorsById={errorsById}
                />
            ))}
            <div className="space-y-1">
                <SmallLabel>Añadir bloque</SmallLabel>
                <div className="flex flex-wrap gap-x-3">
                    {!hasWarmup && (
                        <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'addSection', kind: 'warmup' })}>
                            <Plus className="h-3.5 w-3.5" aria-hidden />Calentamiento
                        </button>
                    )}
                    <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'addSection', kind: 'main' })}>
                        <Plus className="h-3.5 w-3.5" aria-hidden />Otro bloque
                    </button>
                    {!hasCooldown && (
                        <button type="button" className={linkButtonClass} onClick={() => dispatch({ type: 'addSection', kind: 'cooldown' })}>
                            <Plus className="h-3.5 w-3.5" aria-hidden />Vuelta a la calma
                        </button>
                    )}
                </div>
            </div>
        </div>
    )
}
