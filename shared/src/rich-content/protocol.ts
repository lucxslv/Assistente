/**
 * Charlie Rich Content Protocol (v1)
 *
 * Contrato serializável e tipado para conteúdo rico, estruturado e híbrido
 * compartilhado entre o Desktop (Tauri) e o Web Chat.
 */

export const PROTOCOL_VERSION = 1;

// ============================================================================
// 1. Definições de Tipos dos Blocos (União Discriminada)
// ============================================================================

export interface MarkdownBlock {
  type: 'markdown';
  content: string;
}

export interface TabsBlockData {
  type: 'tabs';
  tabs: {
    label: string;
    content: string;
  }[];
  defaultTab?: number;
}

export interface CodeBlockData {
  type: 'code';
  code: string;
  language?: string;
  title?: string;
  showLineNumbers?: boolean;
}

export type TableAlignment = 'left' | 'center' | 'right';

export interface TableBlockData {
  type: 'table';
  headers: string[];
  rows: (string | number | null | undefined)[][];
  caption?: string;
  alignments?: TableAlignment[];
}

export type CalloutVariant = 'info' | 'warning' | 'tip' | 'danger' | 'note';

export interface CalloutBlockData {
  type: 'callout';
  variant: CalloutVariant;
  content: string;
  title?: string;
}

export type MetricStatus = 'normal' | 'success' | 'warning' | 'danger';
export type MetricDirection = 'up' | 'down' | 'neutral';

export interface MetricBlockData {
  type: 'metric';
  label: string;
  value: string | number;
  unit?: string;
  change?: {
    value: number | string;
    direction: MetricDirection;
    period?: string;
  };
  status?: MetricStatus;
  description?: string;
}

export type ChartType = 'bar' | 'line' | 'pie' | 'area';

export interface ChartDataPoint {
  label: string;
  value: number;
  category?: string;
  color?: string;
}

export interface ChartBlockData {
  type: 'chart';
  chartType: ChartType;
  data: ChartDataPoint[];
  title?: string;
  xLabel?: string;
  yLabel?: string;
  height?: number;
}

export interface DividerBlockData {
  type: 'divider';
  style?: 'solid' | 'dashed' | 'subtle';
}

export interface UnknownBlockData {
  type: 'unknown';
  originalType: string;
  raw?: unknown;
  error?: string;
}

export type RichBlock =
  | MarkdownBlock
  | TabsBlockData
  | CodeBlockData
  | TableBlockData
  | CalloutBlockData
  | MetricBlockData
  | ChartBlockData
  | DividerBlockData
  | UnknownBlockData;

export interface RichDocument {
  version: number;
  blocks: RichBlock[];
  meta?: Record<string, unknown>;
}

// ============================================================================
// 2. Limites de Segurança do Protocolo (Resource Bounds)
// ============================================================================

export const PROTOCOL_LIMITS = {
  maxDocumentBlocks: 50,
  maxMarkdownLength: 100_000,
  maxTabs: 8,
  maxTabLabelLength: 50,
  maxTabContentLength: 50_000,
  maxCodeLength: 50_000,
  maxTableRows: 100,
  maxTableColumns: 20,
  maxChartPoints: 60,
  maxMetricLabelLength: 100,
  maxCalloutContentLength: 5_000,
} as const;

// ============================================================================
// 3. Validador de Runtime Estrito e Resiliente
// ============================================================================

export interface ValidationResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export function validateRichBlock(raw: unknown): RichBlock {
  if (!raw || typeof raw !== 'object') {
    return {
      type: 'unknown',
      originalType: typeof raw,
      raw,
      error: 'Bloco precisa ser um objeto não nulo',
    };
  }

  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';

  switch (type) {
    case 'markdown': {
      const content = typeof obj.content === 'string' ? obj.content : String(obj.content || '');
      return {
        type: 'markdown',
        content: content.slice(0, PROTOCOL_LIMITS.maxMarkdownLength),
      };
    }

    case 'tabs': {
      const rawTabs = Array.isArray(obj.tabs) ? obj.tabs : [];
      const tabs = rawTabs
        .slice(0, PROTOCOL_LIMITS.maxTabs)
        .filter((tab): tab is Record<string, unknown> => !!tab && typeof tab === 'object')
        .map((tab, index) => ({
          label: (typeof tab.label === 'string' ? tab.label : `Aba ${index + 1}`)
            .slice(0, PROTOCOL_LIMITS.maxTabLabelLength),
          content: (typeof tab.content === 'string' ? tab.content : String(tab.content ?? ''))
            .slice(0, PROTOCOL_LIMITS.maxTabContentLength),
        }));

      if (tabs.length === 0) {
        return {
          type: 'unknown',
          originalType: 'tabs',
          raw,
          error: 'O bloco de abas precisa conter ao menos uma aba válida',
        };
      }

      const requestedDefault = typeof obj.defaultTab === 'number' && Number.isFinite(obj.defaultTab)
        ? Math.trunc(obj.defaultTab)
        : 0;

      return {
        type: 'tabs',
        tabs,
        defaultTab: Math.min(Math.max(0, requestedDefault), tabs.length - 1),
      };
    }

    case 'code': {
      const code = typeof obj.code === 'string' ? obj.code : String(obj.code || '');
      const language = typeof obj.language === 'string' ? obj.language.slice(0, 30) : undefined;
      const title = typeof obj.title === 'string' ? obj.title.slice(0, 100) : undefined;
      const showLineNumbers = typeof obj.showLineNumbers === 'boolean' ? obj.showLineNumbers : undefined;
      return {
        type: 'code',
        code: code.slice(0, PROTOCOL_LIMITS.maxCodeLength),
        language,
        title,
        showLineNumbers,
      };
    }

    case 'table': {
      const rawHeaders = Array.isArray(obj.headers) ? obj.headers : [];
      const headers = rawHeaders
        .slice(0, PROTOCOL_LIMITS.maxTableColumns)
        .map((h) => String(h ?? '').trim());

      const rawRows = Array.isArray(obj.rows) ? obj.rows : [];
      const rows = rawRows
        .slice(0, PROTOCOL_LIMITS.maxTableRows)
        .map((r) => (Array.isArray(r) ? r.slice(0, PROTOCOL_LIMITS.maxTableColumns) : []));

      const caption = typeof obj.caption === 'string' ? obj.caption.slice(0, 150) : undefined;
      const alignments = Array.isArray(obj.alignments)
        ? (obj.alignments
            .slice(0, PROTOCOL_LIMITS.maxTableColumns)
            .map((a) => (a === 'center' || a === 'right' ? a : 'left')) as TableAlignment[])
        : undefined;

      return {
        type: 'table',
        headers,
        rows,
        caption,
        alignments,
      };
    }

    case 'callout': {
      const validVariants: CalloutVariant[] = ['info', 'warning', 'tip', 'danger', 'note'];
      const rawVariant = typeof obj.variant === 'string' ? (obj.variant.toLowerCase() as CalloutVariant) : 'info';
      const variant = validVariants.includes(rawVariant) ? rawVariant : 'info';
      const content = typeof obj.content === 'string' ? obj.content.slice(0, PROTOCOL_LIMITS.maxCalloutContentLength) : '';
      const title = typeof obj.title === 'string' ? obj.title.slice(0, 100) : undefined;

      return {
        type: 'callout',
        variant,
        content,
        title,
      };
    }

    case 'metric': {
      const label = typeof obj.label === 'string' ? obj.label.slice(0, PROTOCOL_LIMITS.maxMetricLabelLength) : 'Métrica';
      const value = typeof obj.value === 'number' || typeof obj.value === 'string' ? obj.value : String(obj.value ?? '-');
      const unit = typeof obj.unit === 'string' ? obj.unit.slice(0, 20) : undefined;
      const description = typeof obj.description === 'string' ? obj.description.slice(0, 150) : undefined;

      let change: MetricBlockData['change'] = undefined;
      if (obj.change && typeof obj.change === 'object') {
        const c = obj.change as Record<string, unknown>;
        const rawDir = typeof c.direction === 'string' ? c.direction.toLowerCase() : 'neutral';
        const direction: MetricDirection = rawDir === 'up' || rawDir === 'down' ? rawDir : 'neutral';
        const val = typeof c.value === 'number' || typeof c.value === 'string' ? c.value : 0;
        const period = typeof c.period === 'string' ? c.period.slice(0, 40) : undefined;
        change = { value: val, direction, period };
      }

      const validStatuses: MetricStatus[] = ['normal', 'success', 'warning', 'danger'];
      const rawStatus = typeof obj.status === 'string' ? (obj.status.toLowerCase() as MetricStatus) : 'normal';
      const status = validStatuses.includes(rawStatus) ? rawStatus : 'normal';

      return {
        type: 'metric',
        label,
        value,
        unit,
        change,
        status,
        description,
      };
    }

    case 'chart': {
      const validTypes: ChartType[] = ['bar', 'line', 'pie', 'area'];
      const rawType = typeof obj.chartType === 'string' ? (obj.chartType.toLowerCase() as ChartType) : 'bar';
      const chartType = validTypes.includes(rawType) ? rawType : 'bar';

      const rawData = Array.isArray(obj.data) ? obj.data : [];
      const data: ChartDataPoint[] = rawData
        .slice(0, PROTOCOL_LIMITS.maxChartPoints)
        .filter((d) => d && typeof d === 'object')
        .map((d) => {
          const item = d as Record<string, unknown>;
          const label = String(item.label ?? '').slice(0, 50);
          const num = typeof item.value === 'number' ? item.value : parseFloat(String(item.value || '0'));
          const value = isNaN(num) ? 0 : num;
          const category = typeof item.category === 'string' ? item.category.slice(0, 30) : undefined;
          const color = typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color) ? item.color : undefined;
          return { label, value, category, color };
        });

      const title = typeof obj.title === 'string' ? obj.title.slice(0, 100) : undefined;
      const xLabel = typeof obj.xLabel === 'string' ? obj.xLabel.slice(0, 50) : undefined;
      const yLabel = typeof obj.yLabel === 'string' ? obj.yLabel.slice(0, 50) : undefined;
      const height = typeof obj.height === 'number' && obj.height >= 120 && obj.height <= 600 ? obj.height : undefined;

      return {
        type: 'chart',
        chartType,
        data,
        title,
        xLabel,
        yLabel,
        height,
      };
    }

    case 'divider': {
      const style = obj.style === 'dashed' || obj.style === 'subtle' ? obj.style : 'solid';
      return {
        type: 'divider',
        style,
      };
    }

    default: {
      return {
        type: 'unknown',
        originalType: type || 'unspecified',
        raw,
        error: `Tipo de bloco '${type || 'sem tipo'}' não reconhecido pelo protocolo`,
      };
    }
  }
}
