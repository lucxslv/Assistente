import React from 'react';
import { RichContentRenderer } from '../../../../shared/src/rich-content/RichContentRenderer';

interface MarkdownRendererProps {
  content: string;
  isStreaming?: boolean;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  isStreaming = false,
}) => {
  return <RichContentRenderer content={content} isStreaming={isStreaming} />;
};
