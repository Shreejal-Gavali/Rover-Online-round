import React, { useId } from "react";

export interface ChartSeries {
  label: string;
  data: number[];
  color: string;
}

interface TelemetryChartProps {
  title: string;
  unit?: string;
  minY?: number;
  maxY?: number;
  series: ChartSeries[];
  height?: number;
}

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  title,
  unit = "",
  minY = 0,
  maxY = 100,
  series,
  height = 84,
}) => {
  const gradId = useId();
  const W = 320;
  const H = 90;
  const padX = 6;
  const padY = 8;

  const spanY = Math.max(1, maxY - minY);
  const toY = (v: number) => {
    const clamped = Math.max(minY, Math.min(maxY, v));
    return H - padY - ((clamped - minY) / spanY) * (H - padY * 2);
  };

  const buildPath = (pts: number[]) => {
    if (pts.length === 0) return { line: "", area: "", lastX: padX, lastY: H - padY };
    if (pts.length === 1) {
      const y = toY(pts[0]);
      return {
        line: `M ${padX} ${y} L ${W - padX} ${y}`,
        area: `M ${padX} ${H - padY} L ${padX} ${y} L ${W - padX} ${y} L ${W - padX} ${H - padY} Z`,
        lastX: W - padX,
        lastY: y,
      };
    }

    const coords = pts.map((v, i) => {
      const x = padX + (i / (pts.length - 1)) * (W - padX * 2);
      const y = toY(v);
      return { x, y };
    });

    const line = coords.map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ");
    const area = `${line} L ${coords[coords.length - 1].x.toFixed(1)} ${(H - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(H - padY).toFixed(1)} Z`;

    return {
      line,
      area,
      lastX: coords[coords.length - 1].x,
      lastY: coords[coords.length - 1].y,
    };
  };

  const primary = series[0];
  const latestVal = primary?.data.length ? primary.data[primary.data.length - 1] : 0;

  return (
    <div className="cs-chart-card">
      <div className="cs-chart-head">
        <span className="cs-chart-title">{title}</span>
        <div className="cs-chart-legend font-mono">
          {series.map((s) => {
            const val = s.data.length ? s.data[s.data.length - 1] : 0;
            return (
              <span key={s.label} className="cs-chart-stat" style={{ color: s.color }}>
                {s.label}: {Math.round(val)}
                {unit}
              </span>
            );
          })}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: "100%", height, display: "block" }}
        role="img"
        aria-label={`${title} graph (${latestVal}${unit})`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primary?.color || "#ffffff"} stopOpacity="0.26" />
            <stop offset="100%" stopColor={primary?.color || "#ffffff"} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Reference gridlines */}
        {[0.25, 0.5, 0.75].map((frac) => {
          const y = padY + frac * (H - padY * 2);
          return (
            <line
              key={frac}
              x1={padX}
              y1={y}
              x2={W - padX}
              y2={y}
              stroke="rgba(255,255,255,0.07)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          );
        })}

        {series.map((s, idx) => {
          const path = buildPath(s.data);
          return (
            <g key={s.label}>
              {idx === 0 && path.area && <path d={path.area} fill={`url(#${gradId})`} />}
              {path.line && (
                <path
                  d={path.line}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={idx === 0 ? 2.1 : 1.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              <circle cx={path.lastX} cy={path.lastY} r={idx === 0 ? 3.2 : 2.4} fill={s.color} />
            </g>
          );
        })}
      </svg>
    </div>
  );
};
