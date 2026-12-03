import React, { useMemo } from 'react';
import { ChartBlockData, ChartDataPoint } from '../protocol';

const PALETTE = [
  '#8B7CFF', // Charlie Purple
  '#38BDF8', // Sky/Cyan
  '#10B981', // Emerald
  '#F59E0B', // Amber
  '#F43F5E', // Rose
  '#A855F7', // Violet
  '#06B6D4', // Cyan dark
  '#EC4899', // Pink
];

export const RichChart: React.FC<ChartBlockData> = ({
  chartType = 'bar',
  data = [],
  title,
  xLabel,
  yLabel,
  height = 220,
}) => {
  if (!data || data.length === 0) {
    return (
      <div className="my-3 p-4 rounded-xl border border-white/[0.08] bg-[#13151A] text-xs text-[#6B7280] text-center font-mono">
        Sem dados para visualização gráfica
      </div>
    );
  }

  const { maxVal, minVal, totalVal } = useMemo(() => {
    let max = -Infinity;
    let min = Infinity;
    let sum = 0;
    for (const d of data) {
      if (d.value > max) max = d.value;
      if (d.value < min) min = d.value;
      sum += Math.max(0, d.value);
    }
    return {
      maxVal: max === -Infinity ? 100 : max,
      minVal: min === Infinity ? 0 : Math.min(0, min),
      totalVal: sum > 0 ? sum : 1,
    };
  }, [data]);

  return (
    <div
      className="my-4 rounded-2xl border border-white/[0.08] bg-[#111216] p-4 sm:p-5 text-left max-w-full overflow-hidden shadow-sm transition-all"
      role="region"
      aria-label={title || `Gráfico do tipo ${chartType}`}
    >
      {title && (
        <div className="mb-3.5 flex items-center justify-between">
          <h4 className="text-[13.5px] font-semibold text-[#F3F4F6] font-sans truncate">
            {title}
          </h4>
          <span className="text-[10px] font-mono uppercase text-[#6B7280] tracking-wider px-2 py-0.5 rounded bg-white/[0.04]">
            {chartType}
          </span>
        </div>
      )}

      {/* RENDERIZAÇÃO: BARRAS */}
      {chartType === 'bar' && (
        <div className="space-y-2.5 my-1">
          {data.map((d: ChartDataPoint, idx: number) => {
            const pct = Math.max(0, Math.min(100, maxVal > 0 ? (d.value / maxVal) * 100 : 0));
            const barColor = d.color || PALETTE[idx % PALETTE.length];
            return (
              <div key={idx} className="group text-xs font-mono">
                <div className="flex items-center justify-between mb-1 gap-2">
                  <span className="text-[#D1D5DB] truncate font-sans text-[12px]">{d.label}</span>
                  <span className="font-semibold text-white shrink-0">{d.value.toLocaleString()}</span>
                </div>
                <div className="h-2.5 w-full bg-white/[0.06] rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500 ease-out"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: barColor,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* RENDERIZAÇÃO: LINHA / ÁREA (SVG VETORIAL) */}
      {(chartType === 'line' || chartType === 'area') && (
        <div className="relative w-full" style={{ height: `${height}px` }}>
          {(() => {
            const svgWidth = 500;
            const svgHeight = height;
            const padding = { top: 20, right: 20, bottom: 30, left: 40 };
            const innerWidth = svgWidth - padding.left - padding.right;
            const innerHeight = svgHeight - padding.top - padding.bottom;

            const range = maxVal - minVal || 1;
            const stepX = data.length > 1 ? innerWidth / (data.length - 1) : innerWidth;

            const points = data.map((d, i) => {
              const x = padding.left + i * stepX;
              const y = padding.top + innerHeight - ((d.value - minVal) / range) * innerHeight;
              return { x, y, ...d };
            });

            const pathD = points.reduce((acc, p, i) => `${acc} ${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`, '');
            const areaD = `${pathD} L ${points[points.length - 1].x} ${padding.top + innerHeight} L ${points[0].x} ${padding.top + innerHeight} Z`;

            return (
              <svg viewBox={`0 0 ${svgWidth} ${svgHeight}`} className="w-full h-full overflow-visible">
                <defs>
                  <linearGradient id="chartAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8B7CFF" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#8B7CFF" stopOpacity="0.0" />
                  </linearGradient>
                </defs>

                {/* Gridlines */}
                {[0, 0.5, 1].map((ratio, i) => {
                  const y = padding.top + innerHeight * (1 - ratio);
                  const val = minVal + range * ratio;
                  return (
                    <g key={i}>
                      <line
                        x1={padding.left}
                        y1={y}
                        x2={svgWidth - padding.right}
                        y2={y}
                        stroke="rgba(255,255,255,0.06)"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={padding.left - 6}
                        y={y + 3}
                        fill="#6B7280"
                        fontSize="9"
                        textAnchor="end"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {Math.round(val)}
                      </text>
                    </g>
                  );
                })}

                {/* Área preenchida */}
                {chartType === 'area' && <path d={areaD} fill="url(#chartAreaGrad)" />}

                {/* Linha */}
                <path d={pathD} fill="none" stroke="#8B7CFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

                {/* Pontos com destaque */}
                {points.map((p, i) => (
                  <circle
                    key={i}
                    cx={p.x}
                    cy={p.y}
                    r="4"
                    fill="#111216"
                    stroke="#8B7CFF"
                    strokeWidth="2"
                    className="hover:scale-125 transition-transform"
                  >
                    <title>{`${p.label}: ${p.value}`}</title>
                  </circle>
                ))}

                {/* Labels de X */}
                {points.map((p, i) => {
                  if (data.length > 8 && i % 2 !== 0 && i !== data.length - 1) return null;
                  return (
                    <text
                      key={i}
                      x={p.x}
                      y={svgHeight - 10}
                      fill="#9CA3AF"
                      fontSize="9.5"
                      textAnchor="middle"
                      fontFamily="Inter, sans-serif"
                    >
                      {p.label.length > 8 ? `${p.label.slice(0, 7)}…` : p.label}
                    </text>
                  );
                })}
              </svg>
            );
          })()}
        </div>
      )}

      {/* RENDERIZAÇÃO: PIE / DONUT */}
      {chartType === 'pie' && (
        <div className="flex flex-col sm:flex-row items-center gap-6 py-2">
          <div className="relative w-36 h-36 shrink-0">
            {(() => {
              const radius = 54;
              const strokeWidth = 24;
              const circumference = 2 * Math.PI * radius;
              let accumulatedPct = 0;

              return (
                <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                  {data.map((d, i) => {
                    const pct = Math.max(0, d.value / totalVal);
                    const strokeDasharray = `${pct * circumference} ${circumference}`;
                    const strokeDashoffset = -accumulatedPct * circumference;
                    accumulatedPct += pct;
                    const color = d.color || PALETTE[i % PALETTE.length];

                    return (
                      <circle
                        key={i}
                        cx="70"
                        cy="70"
                        r={radius}
                        fill="transparent"
                        stroke={color}
                        strokeWidth={strokeWidth}
                        strokeDasharray={strokeDasharray}
                        strokeDashoffset={strokeDashoffset}
                        className="transition-all hover:opacity-85"
                      >
                        <title>{`${d.label}: ${d.value} (${Math.round(pct * 100)}%)`}</title>
                      </circle>
                    );
                  })}
                </svg>
              );
            })()}
          </div>

          {/* Legenda Lateral */}
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono w-full">
            {data.map((d, i) => {
              const color = d.color || PALETTE[i % PALETTE.length];
              const pct = Math.round((d.value / totalVal) * 100);
              return (
                <div key={i} className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: color }} />
                  <span className="text-[#D1D5DB] truncate font-sans">{d.label}</span>
                  <span className="text-[#9CA3AF] ml-auto shrink-0 font-medium">{pct}%</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(xLabel || yLabel) && (
        <div className="mt-3 pt-2 border-t border-white/[0.04] flex justify-between text-[10px] font-mono text-[#6B7280]">
          {xLabel && <span>Eixo X: {xLabel}</span>}
          {yLabel && <span>Eixo Y: {yLabel}</span>}
        </div>
      )}
    </div>
  );
};
