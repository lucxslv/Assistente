import React from 'react';
import { RichContentRenderer } from '../rich-content/RichContentRenderer';

export interface MarkdownRendererProps {
  content: string;
  className?: string;
  codeBlockProps?: Record<string, unknown>;
  isStreaming?: boolean;
}

/**
 * MarkdownRenderer (Retrocompatibilidade e Gateway para RichContentRenderer)
 */
export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  className,
  isStreaming,
}) => {
  return (
    <RichContentRenderer
      content={content}
      className={className}
      isStreaming={isStreaming}
    />
  );
};
