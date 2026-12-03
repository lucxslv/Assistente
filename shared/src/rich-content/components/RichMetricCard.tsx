import React from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { MetricBlockData, MetricStatus, MetricDirection } from '../protocol';

const STATUS_BORDER_CONFIG: Record<MetricStatus, string> = {
  normal: 'border-white/[0.08] hover:border-white/[0.14]',
  success: 'border-emerald-500/30 hover:border-emerald-500/50',
  warning: 'border-amber-500/30 hover:border-amber-500/50',
  danger: 'border-rose-500/30 hover:border-rose-500/50',
};

const STATUS_TEXT_CONFIG: Record<MetricStatus, string> = {
  normal: 'text-white',
  success: 'text-emerald-300',
  warning: 'text-amber-300',
  danger: 'text-rose-300',
};

const DIRECTION_CONFIG: Record<MetricDirection, { icon: React.FC<{ className?: string }>; color: string }> = {
  up: { icon: TrendingUp, color: 'text-emerald-400' },
  down: { icon: TrendingDown, color: 'text-rose-400' },
  neutral: { icon: Minus, color: 'text-zinc-400' },
};

export const RichMetricCard: React.FC<MetricBlockData> = ({
  label,
  value,
  unit,
  change,
  status = 'normal',
  description,
}) => {
  const borderClass = STATUS_BORDER_CONFIG[status] || STATUS_BORDER_CONFIG.normal;
  const valueColorClass = STATUS_TEXT_CONFIG[status] || STATUS_TEXT_CONFIG.normal;

  return (
    <div
      className={`my-3 rounded-2xl bg-[#13151A] border p-4 sm:p-5 text-left transition-all shadow-sm max-w-sm min-w-[220px] ${borderClass}`}
      role="region"
      aria-label={`Métrica ${label}`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-[11px] font-mono uppercase tracking-wider text-[#9CA3AF] truncate font-medium">
          {label}
        </span>
        {status !== 'normal' && (
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              status === 'success'
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                : status === 'warning'
                ? 'bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.5)]'
                : 'bg-rose-400 shadow-[0_0_8px_rgba(244,63,94,0.5)]'
            }`}
            aria-hidden="true"
          />
        )}
      </div>

      <div className="flex items-baseline gap-2 mb-1.5 flex-wrap">
        <span className={`text-2xl sm:text-3xl font-mono font-bold tracking-tight select-text ${valueColorClass}`}>
          {value}
        </span>
        {unit && (
          <span className="text-sm font-mono text-[#9CA3AF] font-normal select-none">
            {unit}
          </span>
        )}
      </div>

      {change && (
        <div className="flex items-center gap-1.5 text-xs font-mono mt-2 pt-2 border-t border-white/[0.04]">
          {(() => {
            const dirConfig = DIRECTION_CONFIG[change.direction] || DIRECTION_CONFIG.neutral;
            const Icon = dirConfig.icon;
            return (
              <>
                <Icon className={`w-3.5 h-3.5 shrink-0 ${dirConfig.color}`} />
                <span className={`font-medium ${dirConfig.color}`}>{change.value}</span>
                {change.period && (
                  <span className="text-[#6B7280] text-[11px] truncate">
                    vs {change.period}
                  </span>
                )}
              </>
            );
          })()}
        </div>
      )}

      {description && (
        <p className="mt-2 text-xs text-[#9CA3AF] leading-relaxed line-clamp-2 select-text font-sans">
          {description}
        </p>
      )}
    </div>
  );
};
