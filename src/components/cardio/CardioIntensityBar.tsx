import type { CardioSessionView } from '@/types/cardio-plan'

// Barra de intensidad de una sesión: un tramo por paso (o por pasos seguidos
// iguales), con el ancho de su tiempo y la altura y el color de su nivel. Solo
// pinta `view.chart`; los niveles y los tonos salen de `session-view.js`.
// Los colores son tokens de `.nt-cv` (nt-premium.css), así que funciona igual
// en la ficha del atleta, en la vista previa del editor y con `data-theme`.

interface CardioIntensityBarProps {
    chart: CardioSessionView['chart']
    className?: string
}

export function CardioIntensityBar({ chart, className }: CardioIntensityBarProps) {
    if (!chart.length) return null
    return (
        <div className={className ? `nt-cv-bar ${className}` : 'nt-cv-bar'} aria-hidden>
            {chart.map((segment, index) => (
                <span
                    key={index}
                    className="nt-cv-seg"
                    data-level={segment.level}
                    data-tone={segment.tone}
                    style={{ flexGrow: Math.max(1, segment.weight) }}
                />
            ))}
        </div>
    )
}
