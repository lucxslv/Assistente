/**
 * Charlie Renderer Registry
 *
 * Mapeamento estrito e seguro de tipos de blocos autorizados para seus
 * respectivos componentes de apresentação React.
 */

import React, { Component, ErrorInfo, ReactNode } from 'react';
import { RichBlock } from './protocol';
import { RichMarkdown } from './components/RichMarkdown';
import { RichTabs } from './components/RichTabs';
import { RichCodeBlock } from './components/RichCodeBlock';
import { RichTable } from './components/RichTable';
import { RichCallout } from './components/RichCallout';
import { RichMetricCard } from './components/RichMetricCard';
import { RichChart } from './components/RichChart';
import { RichDivider } from './components/RichDivider';
import { RichUnknown } from './components/RichUnknown';

// ============================================================================
// 1. Error Boundary por Bloco Individual (Isolamento de Falha)
// ============================================================================

interface BlockErrorBoundaryProps {
  blockType: string;
  children: ReactNode;
  fallbackContent?: string;
}

interface BlockErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

class BlockErrorBoundary extends Component<BlockErrorBoundaryProps, BlockErrorBoundaryState> {
  public override state: BlockErrorBoundaryState = {
    hasError: false,
  };

  public static getDerivedStateFromError(error: Error): BlockErrorBoundaryState {
    return { hasError: true, error };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`[BlockErrorBoundary] Erro ao renderizar bloco '${this.props.blockType}':`, error, errorInfo);
  }

  public override render() {
    if (this.state.hasError) {
      return (
        <div className="my-2.5 p-3 rounded-xl border border-rose-500/25 bg-rose-500/10 text-xs text-rose-300 font-mono">
          <div className="font-semibold mb-1">
            ⚠ Falha ao renderizar bloco do tipo <code>{this.props.blockType}</code>
          </div>
          {this.props.fallbackContent && (
            <div className="text-[#9CA3AF] whitespace-pre-wrap font-sans mt-1">
              {this.props.fallbackContent}
            </div>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}

// ============================================================================
// 2. Registro Estrito de Componentes Autorizados
// ============================================================================

export type BlockRendererComponent<T extends RichBlock = RichBlock> = React.FC<T>;

export const RENDERER_REGISTRY: Record<RichBlock['type'], React.FC<any>> = {
  markdown: RichMarkdown,
  tabs: RichTabs,
  code: RichCodeBlock,
  table: RichTable,
  callout: RichCallout,
  metric: RichMetricCard,
  chart: RichChart,
  divider: RichDivider,
  unknown: RichUnknown,
};

/**
 * Renderiza um único bloco rico resolvido a partir do registry seguro,
 * com isolamento estrito de falhas por ErrorBoundary.
 */
export function renderRichBlock(block: RichBlock, key: string | number): React.ReactElement {
  const ComponentToRender = RENDERER_REGISTRY[block.type] || RichUnknown;

  return (
    <BlockErrorBoundary
      key={key}
      blockType={block.type}
      fallbackContent={block.type === 'markdown' ? block.content : undefined}
    >
      <ComponentToRender {...(block as any)} />
    </BlockErrorBoundary>
  );
}
