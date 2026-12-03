import React from 'react';
import { TableBlockData, TableAlignment } from '../protocol';

function getAlignmentClass(align?: TableAlignment): string {
  switch (align) {
    case 'center':
      return 'text-center';
    case 'right':
      return 'text-right';
    default:
      return 'text-left';
  }
}

export const RichTable: React.FC<TableBlockData> = ({
  headers = [],
  rows = [],
  caption,
  alignments,
}) => {
  if (headers.length === 0 && rows.length === 0) {
    return null;
  }

  return (
    <div className="my-4 rounded-xl border border-white/[0.08] bg-[#0E0F12] overflow-hidden text-left max-w-full shadow-sm">
      {caption && (
        <div className="px-4 py-2 border-b border-white/[0.06] bg-[#13151A] text-xs font-medium text-[#9CA3AF] select-none font-sans">
          {caption}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-xs font-sans border-collapse">
          {headers.length > 0 && (
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#14161C] text-[#F3F4F6]">
                {headers.map((h, i) => (
                  <th
                    key={i}
                    className={`px-3.5 py-2.5 font-semibold text-[12px] whitespace-nowrap ${getAlignmentClass(
                      alignments?.[i]
                    )}`}
                    scope="col"
                  >
                    {h || `Coluna ${i + 1}`}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody className="divide-y divide-white/[0.04]">
            {rows.map((row, rIdx) => (
              <tr
                key={rIdx}
                className={`transition-colors hover:bg-white/[0.03] ${
                  rIdx % 2 === 1 ? 'bg-white/[0.01]' : ''
                }`}
              >
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className={`px-3.5 py-2.5 text-[#D1D5DB] leading-relaxed break-words select-text ${getAlignmentClass(
                      alignments?.[cIdx]
                    )}`}
                  >
                    {cell === null || cell === undefined || cell === '' ? (
                      <span className="text-[#4B5563] select-none">-</span>
                    ) : (
                      String(cell)
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
