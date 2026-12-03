import React from 'react';
import {
  Info,
  AlertTriangle,
  AlertCircle,
  Sparkles,
  Bookmark,
} from 'lucide-react';
import { CalloutBlockData } from '../protocol';

const VARIANT_CONFIG = {
  info: {
    icon: Info,
    borderColor: 'border-sky-500/30',
    bgColor: 'bg-sky-500/10',
    titleColor: 'text-sky-300',
    iconColor: 'text-sky-400',
    defaultTitle: 'Informação',
  },
  tip: {
    icon: Sparkles,
    borderColor: 'border-emerald-500/30',
    bgColor: 'bg-emerald-500/10',
    titleColor: 'text-emerald-300',
    iconColor: 'text-emerald-400',
    defaultTitle: 'Dica',
  },
  warning: {
    icon: AlertTriangle,
    borderColor: 'border-amber-500/30',
    bgColor: 'bg-amber-500/10',
    titleColor: 'text-amber-300',
    iconColor: 'text-amber-400',
    defaultTitle: 'Atenção',
  },
  danger: {
    icon: AlertCircle,
    borderColor: 'border-rose-500/30',
    bgColor: 'bg-rose-500/10',
    titleColor: 'text-rose-300',
    iconColor: 'text-rose-400',
    defaultTitle: 'Aviso Crítico',
  },
  note: {
    icon: Bookmark,
    borderColor: 'border-indigo-500/30',
    bgColor: 'bg-indigo-500/10',
    titleColor: 'text-indigo-300',
    iconColor: 'text-indigo-400',
    defaultTitle: 'Nota',
  },
} as const;

export const RichCallout: React.FC<CalloutBlockData> = ({
  variant = 'info',
  title,
  content,
}) => {
  const config = VARIANT_CONFIG[variant] || VARIANT_CONFIG.info;
  const IconComponent = config.icon;
  const displayTitle = title ?? config.defaultTitle;

  return (
    <div
      className={`my-3.5 rounded-xl border p-3.5 sm:p-4 text-left transition-all ${config.borderColor} ${config.bgColor}`}
      role="region"
      aria-label={displayTitle}
    >
      <div className="flex items-start gap-3">
        <div className={`mt-0.5 shrink-0 ${config.iconColor}`}>
          <IconComponent className="w-4 h-4 stroke-[2]" />
        </div>
        <div className="flex-1 min-w-0">
          {displayTitle && (
            <div className={`text-[13px] font-semibold tracking-tight mb-1 select-none ${config.titleColor}`}>
              {displayTitle}
            </div>
          )}
          <div className="text-[13.5px] leading-relaxed text-[#E5E7EB] font-sans break-words whitespace-pre-wrap select-text">
            {content}
          </div>
        </div>
      </div>
    </div>
  );
};
