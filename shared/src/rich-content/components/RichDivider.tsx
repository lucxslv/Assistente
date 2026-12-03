import React from 'react';
import { DividerBlockData } from '../protocol';

export const RichDivider: React.FC<DividerBlockData> = ({ style = 'solid' }) => {
  const borderClass =
    style === 'dashed'
      ? 'border-dashed border-white/[0.14]'
      : style === 'subtle'
      ? 'border-white/[0.04]'
      : 'border-white/[0.08]';

  return (
    <div className="my-5 w-full select-none" role="separator" aria-orientation="horizontal">
      <hr className={`border-t ${borderClass}`} />
    </div>
  );
};
