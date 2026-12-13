import React, { useId } from 'react'

export interface ChartSeries {
  label: string
  data: number[]
  color: string
  dashed?: boolean
}

interface TelemetryChartProps {
  title: string
  subtitle?: string
  unit?: string
  minY?: number
  maxY?: number
  series: ChartSeries[]
  threshold?: { value: number; label: string }
  height?: number
}

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  title,
  subtitle,
  unit = '',
  minY = 0,
  maxY = 100,
  series,
  threshold,
  height = 115,
}) => {
  const gradId = useId()
  const W = 360
  const H = 108
  const padX = 8
  const padY = 10

  const spanY = Math.max(0.001, maxY - minY)
  const toY = (v: number) => {
    const clamped = Math.max(minY, Math.min(maxY, v))
    return H - padY - ((clamped - minY) / spanY) * (H - padY * 2)
  }

  const buildPath = (pts: number[]) => {
    if (pts.length === 0) return { line: '', area: '', lastX: padX, lastY: H - padY }
    if (pts.length === 1) {
      const y = toY(pts[0])
      return {
        line: `M ${padX} ${y} L ${W - padX} ${y}`,
        area: `M ${padX} ${H - padY} L ${padX} ${y} L ${W - padX} ${y} L ${W - padX} ${H - padY} Z`,
        lastX: W - padX,
        lastY: y,
      }
    }

    const coords = pts.map((v, i) => {
      const x = padX + (i / (pts.length - 1)) * (W - padX * 2)
      const y = toY(v)
      return { x, y }
    })

    const line = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
    const area = `${line} L ${coords[coords.length - 1].x.toFixed(1)} ${(H - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(H - padY).toFixed(1)} Z`

    return {
      line,
      area,
      lastX: coords[coords.length - 1].x,
      lastY: coords[coords.length - 1].y,
    }
  }

  const primary = series[0]

  return (
    <div className="gs-panel-inset gs-chart-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
        <div>
          <p className="gs-eyebrow">{title}</p>
          {subtitle && (
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>{subtitle}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }} className="gs-mono">
          {series.map((s) => {
            const val = s.data.length ? s.data[s.data.length - 1] : null
            return (
              <span key={s.label} style={{ fontSize: 12, fontWeight: 700, color: s.color }}>
                {s.label}: {val !== null ? `${val.toFixed(val % 1 === 0 ? 0 : 1)}${unit}` : '—'}
              </span>
            )
          })}
        </div>
      </div>

      <div style={{ background: '#070708', borderRadius: 6, border: '1px solid #222228', padding: '4px 2px' }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height, display: 'block' }} role="img" aria-label={title}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={primary?.color || '#ffffff'} stopOpacity="0.25" />
              <stop offset="100%" stopColor={primary?.color || '#ffffff'} stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = padY + frac * (H - padY * 2)
            return (
              <line
                key={frac}
                x1={padX}
                y1={y}
                x2={W - padX}
                y2={y}
                stroke="rgba(255,255,255,0.06)"
                strokeWidth="1"
              />
            )
          })}

          {threshold && threshold.value >= minY && threshold.value <= maxY && (
            <>
              <line
                x1={padX}
                y1={toY(threshold.value)}
                x2={W - padX}
                y2={toY(threshold.value)}
                stroke="rgba(255,255,255,0.35)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
              <text
                x={W - padX - 4}
                y={toY(threshold.value) - 4}
                textAnchor="end"
                fill="#a1a1aa"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
              >
                {threshold.label}
              </text>
            </>
          )}

          {series.map((s, idx) => {
            const path = buildPath(s.data)
            return (
              <g key={s.label}>
                {idx === 0 && path.area && <path d={path.area} fill={`url(#${gradId})`} />}
                {path.line && (
                  <path
                    d={path.line}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={idx === 0 ? 2.2 : 1.6}
                    strokeDasharray={s.dashed ? '4 3' : undefined}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                <circle cx={path.lastX} cy={path.lastY} r={idx === 0 ? 3.4 : 2.6} fill={s.color} />
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
