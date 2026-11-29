'use client'

import { useId, useState } from 'react'
import type { CardioSessionView, CardioViewRow, CardioViewSection } from '@/types/cardio-plan'
import { CardioIntensityBar } from './CardioIntensityBar'
import { cardioIcon, sportToneClass } from './cardio-icons'

// Lo que ve el atleta de una sesión de cardio. Es el mismo componente en la
// ficha del atleta, la vista previa del editor («Así lo verá cuando guardes»),
// el Progreso del coach y la vista de solo lectura del editor antiguo.
//
// Solo pinta `view` (buildCardioSessionView): no calcula nada ni tiene textos
// propios, salvo las cabeceras fijas. Estilos y tokens propios (`.nt-cv` en
// src/styles/nt-premium.css): no depende del armazón del atleta ni del coach, y
// `theme` fuerza claro u oscuro con `data-theme`. Diseño §5.

export interface CardioPlanViewProps {
    view: CardioSessionView
    /** `full`: ficha y vista previa. `compact`: más denso, para paneles estrechos. */
    variant?: 'full' | 'compact'
    /** Fuerza el tema del componente; sin él sigue al de la página. */
    theme?: 'light' | 'dark'
    /** Muestra el nombre de la sesión (la ficha ya lo lleva en su cabecera). */
    showTitle?: boolean
    className?: string
}

export function CardioPlanView({ view, variant = 'full', theme, showTitle = true, className }: CardioPlanViewProps) {
    const Icon = cardioIcon(view.category.icon)

    return (
        <article
            className={['nt-cv', className].filter(Boolean).join(' ')}
            data-variant={variant}
            data-theme={theme}
            aria-label={showTitle ? undefined : view.title}
        >
            <header className="nt-cv-head">
                <span className={`nt-cv-icon ${sportToneClass(view.category.tone)}`} aria-hidden>
                    <Icon />
                </span>
                <div className="nt-cv-head-text">
                    <p className="nt-cv-cat">{view.category.label}</p>
                    {showTitle && <h3 className="nt-cv-title">{view.title}</h3>}
                    {view.metricsText && <p className="nt-cv-metrics">{view.metricsText}</p>}
                </div>
            </header>

            <CardioIntensityBar chart={view.chart} />

            {view.message && <Message text={view.message} long={view.messageLong} />}

            {view.freeText && <p className="nt-cv-free">{view.freeText}</p>}

            {view.sections.length > 0 && (
                <ol className="nt-cv-sections">
                    {view.sections.map((section, index) => (
                        <Section key={section.id} section={section} number={index + 1} />
                    ))}
                </ol>
            )}

            {view.notes && (
                <section className="nt-cv-notes">
                    <h4 className="nt-cv-label">Notas del entrenador</h4>
                    <p className="nt-cv-notes-text">{view.notes}</p>
                </section>
            )}
        </article>
    )
}

function Message({ text, long }: { text: string; long: boolean }) {
    const [open, setOpen] = useState(false)
    const id = useId()
    const folded = long && !open
    return (
        <section className="nt-cv-message">
            <h4 className="nt-cv-label">Indicaciones</h4>
            <p id={id} className="nt-cv-message-text" data-folded={folded ? 'true' : undefined}>{text}</p>
            {long && (
                <button type="button" className="nt-cv-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
                    {open ? 'Ver menos' : 'Ver todas las indicaciones'}
                </button>
            )}
        </section>
    )
}

function Section({ section, number }: { section: CardioViewSection; number: number }) {
    return (
        <li className="nt-cv-section" data-kind={section.kind}>
            <div className="nt-cv-sec-head">
                <span className="nt-cv-num" aria-hidden>{number}</span>
                <h4 className="nt-cv-sec-title">{section.title}</h4>
                {section.totalText && <span className="nt-cv-sec-total">{section.totalText}</span>}
            </div>
            {section.note && <p className="nt-cv-note">{section.note}</p>}
            <Rows rows={section.rows} />
        </li>
    )
}

// «Entre series: descanso 3 min», igual que las líneas del MCP (cardioViewToLines).
function stepLine(label: string | null, main: string) {
    if (!label) return main
    return /^(Descanso|Recupera)\b/.test(main) ? main.charAt(0).toLowerCase() + main.slice(1) : main
}

function Rows({ rows }: { rows: CardioViewRow[] }) {
    return (
        <ul className="nt-cv-rows">
            {rows.map(row => row.kind === 'repeat' ? (
                <li key={row.id} className="nt-cv-repeat">
                    <p className="nt-cv-rep-head">{row.header}</p>
                    <Rows rows={row.rows} />
                    {row.footer && <p className="nt-cv-rep-foot">{row.footer}</p>}
                    {row.note && <p className="nt-cv-note">{row.note}</p>}
                </li>
            ) : (
                <li key={row.id} className="nt-cv-step" data-tone={row.tone} data-level={row.level}>
                    <p className="nt-cv-main">
                        {row.label && <span className="nt-cv-step-label">{row.label}: </span>}
                        {stepLine(row.label, row.main)}
                    </p>
                    {row.targets.map((target, index) => (
                        <p key={index} className="nt-cv-target">{target}</p>
                    ))}
                    {row.note && <p className="nt-cv-note">{row.note}</p>}
                </li>
            ))}
        </ul>
    )
}
