import React, { useState } from 'react';
import { HelpCircle, ChevronDown, ChevronRight } from 'lucide-react';
import { UnknownBlockData } from '../protocol';

export const RichUnknown: React.FC<UnknownBlockData> = ({
  originalType,
  raw,
  error,
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="my-2.5 rounded-xl border border-white/[0.06] bg-[#121318] p-3 text-left max-w-full">
      <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
          <span className="font-mono text-[11px]">
            Bloco não suportado: <code className="text-zinc-300">[{originalType}]</code>
          </span>
        </div>
        {raw !== undefined && (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1 text-[11px] text-[#6B7280] hover:text-white transition-colors cursor-pointer"
          >
            <span>{expanded ? 'Ocultar' : 'Detalhes'}</span>
            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
        )}
      </div>

      {error && <p className="mt-1 text-[11px] text-amber-400/70 font-sans">{error}</p>}

      {expanded && raw !== undefined && (
        <pre className="mt-2 p-2.5 rounded-lg bg-black/50 border border-white/[0.04] text-[10.5px] font-mono text-[#9CA3AF] overflow-x-auto whitespace-pre-wrap select-text">
          {typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2)}
        </pre>
      )}
    </div>
  );
};
