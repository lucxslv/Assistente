import React, { useMemo } from 'react';
import { normalizeRichContent } from './normalizer';
import { renderRichBlock } from './registry';
import { RichBlock } from './protocol';

export interface RichContentRendererProps {
  content: string | unknown;
  isStreaming?: boolean;
  className?: string;
}

export const RichContentRenderer: React.FC<RichContentRendererProps> = React.memo(
  ({ content, isStreaming = false, className = 'rich-content-root space-y-2' }) => {
    // Normalização com memoização baseada no conteúdo e no estado de streaming
    const blocks: RichBlock[] = useMemo(() => {
      return normalizeRichContent(content, isStreaming);
    }, [content, isStreaming]);

    if (blocks.length === 0) {
      return null;
    }

    return (
      <div className={className}>
        {blocks.map((block, idx) => renderRichBlock(block, idx))}
      </div>
    );
  }
);

RichContentRenderer.displayName = 'RichContentRenderer';
