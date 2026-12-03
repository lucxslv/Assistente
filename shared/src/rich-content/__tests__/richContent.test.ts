/**
 * Testes Unitários e de Integração: Sistema de Conteúdo Rico do Charlie
 */

import { validateRichBlock, PROTOCOL_LIMITS } from '../protocol';
import { normalizeRichContent } from '../normalizer';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

console.log('--- [1] TESTES DO PROTOCOLO E SCHEMAS ---');

// 1. Bloco Markdown
const mdBlock = validateRichBlock({ type: 'markdown', content: 'Texto de teste' });
assert(mdBlock.type === 'markdown' && (mdBlock as any).content === 'Texto de teste', 'Markdown válido');

// 1b. Abas são validadas e limitadas ao contrato do cliente
const tabsBlock = validateRichBlock({
  type: 'tabs',
  defaultTab: 99,
  tabs: [
    { label: 'Resumo', content: '**Texto**' },
    { label: 'Detalhes', content: 'Conteúdo' },
  ],
});
assert(tabsBlock.type === 'tabs' && tabsBlock.tabs.length === 2, 'Abas válidas preservadas');
assert(tabsBlock.type === 'tabs' && tabsBlock.defaultTab === 1, 'Aba inicial limitada ao intervalo válido');

// 2. Limite de tamanho no Markdown
const hugeText = 'a'.repeat(PROTOCOL_LIMITS.maxMarkdownLength + 500);
const limitedMd = validateRichBlock({ type: 'markdown', content: hugeText });
assert(limitedMd.type === 'markdown' && (limitedMd as any).content.length === PROTOCOL_LIMITS.maxMarkdownLength, 'Limite de tamanho do markdown respeitado');

const invalidTabs = validateRichBlock({ type: 'tabs', tabs: [] });
assert(invalidTabs.type === 'unknown', 'Bloco de abas vazio rejeitado com fallback');

// 3. Bloco Callout
const callout = validateRichBlock({
  type: 'callout',
  variant: 'tip',
  title: 'Dica Prática',
  content: 'Lembre-se de salvar os arquivos.',
});
assert(callout.type === 'callout', 'Tipo callout válido');
assert((callout as any).variant === 'tip', 'Variante tip preservada');
assert((callout as any).title === 'Dica Prática', 'Título de callout preservado');

// 4. Callout com variante inválida faz fallback seguro para info
const fallbackCallout = validateRichBlock({
  type: 'callout',
  variant: 'super_ultra_danger',
  content: 'Alerta',
});
assert((fallbackCallout as any).variant === 'info', 'Fallback de variante desconhecida');

// 5. Bloco Métrica
const metric = validateRichBlock({
  type: 'metric',
  label: 'CPU',
  value: 45.2,
  unit: '%',
  change: { value: 2.1, direction: 'up', period: '1h' },
  status: 'warning',
});
assert(metric.type === 'metric', 'Métrica válida');
assert((metric as any).value === 45.2 && (metric as any).unit === '%', 'Valor e unidade corretos');
assert((metric as any).change.direction === 'up', 'Direção de mudança correta');

// 6. Bloco Gráfico
const chart = validateRichBlock({
  type: 'chart',
  chartType: 'bar',
  data: [
    { label: 'Jan', value: 100 },
    { label: 'Fev', value: 200 },
  ],
  title: 'Vendas Q1',
});
assert(chart.type === 'chart' && (chart as any).chartType === 'bar', 'Gráfico válido');
assert((chart as any).data.length === 2, 'Dados do gráfico preservados');

// 7. Bloco Desconhecido
const unknownBlock = validateRichBlock({ type: 'alien_future_component', foo: 'bar' });
assert(unknownBlock.type === 'unknown', 'Bloco desconhecido isolado como type unknown');
assert((unknownBlock as any).originalType === 'alien_future_component', 'Tipo original preservado');

console.log('✔ Todos os testes de protocolo passaram com sucesso!');

console.log('\n--- [2] TESTES DO NORMALIZADOR (NORMALIZER) ---');

// 1. Mensagem convencional Markdown
const plain = normalizeRichContent('Este é um parágrafo comum com **negrito** e _itálico_.');
assert(plain.length === 1 && plain[0].type === 'markdown', 'Mensagem pura convertida em bloco markdown único');

// 2. Documento JSON puro completo
const jsonDoc = JSON.stringify({
  version: 1,
  blocks: [
    { type: 'callout', variant: 'info', content: 'Mensagem informativa' },
    { type: 'metric', label: 'Memória', value: '16 GB' },
  ],
});
const fromJson = normalizeRichContent(jsonDoc);
assert(fromJson.length === 2, 'Dois blocos extraídos do JSON');
assert(fromJson[0].type === 'callout', 'Primeiro bloco é callout');
assert(fromJson[1].type === 'metric', 'Segundo bloco é métrica');

// 3. Formato Híbrido (Texto Markdown + Bloco Estruturado + Texto)
const hybridText = `
Olá! Aqui está o resumo do sistema:

\`\`\`charlie:metric
{
  "label": "Tempo de Resposta",
  "value": 128,
  "unit": "ms",
  "status": "success",
  "change": { "value": 15, "direction": "down" }
}
\`\`\`

Abaixo temos o detalhe dos alertas:

\`\`\`charlie:callout
{
  "variant": "warning",
  "title": "Aviso de Carga",
  "content": "A carga do servidor subiu nas últimas 2 horas."
}
\`\`\`

Tudo pronto para deploy!
`;

const hybridBlocks = normalizeRichContent(hybridText);
assert(hybridBlocks.length === 5, `Esperado 5 blocos híbridos, recebido: ${hybridBlocks.length}`);
assert(hybridBlocks[0].type === 'markdown', 'Bloco 1 é texto markdown introdutório');
assert(hybridBlocks[1].type === 'metric', 'Bloco 2 é métrica estruturada');
assert(hybridBlocks[2].type === 'markdown', 'Bloco 3 é texto intermediário');
assert(hybridBlocks[3].type === 'callout', 'Bloco 4 é callout estruturado');
assert(hybridBlocks[4].type === 'markdown', 'Bloco 5 é texto conclusivo');

// 4. Formato Híbrido com Gráfico
const hybridChart = `
Gráfico de tráfego:
\`\`\`charlie:chart
{
  "chartType": "line",
  "title": "Acessos Diários",
  "data": [
    { "label": "Seg", "value": 1200 },
    { "label": "Ter", "value": 1500 },
    { "label": "Qua", "value": 1800 }
  ]
}
\`\`\`
`;
const chartBlocks = normalizeRichContent(hybridChart);
assert(chartBlocks.some((b) => b.type === 'chart'), 'Gráfico extraído com sucesso do formato híbrido');

const hybridTabs = normalizeRichContent(`\`\`\`charlie:tabs
{"tabs":[{"label":"Resumo","content":"Texto **importante**"},{"label":"Detalhes","content":"Mais contexto"}]}
\`\`\``);
assert(hybridTabs.length === 1 && hybridTabs[0].type === 'tabs', 'Bloco de abas extraído do formato híbrido');

// 5. Teste de Streaming (bloco não fechado)
const unclosedStreaming = `
Gerando resposta...
\`\`\`charlie:metric
{
  "label": "Processando",
  "value": 85
`;
const streamBlocks = normalizeRichContent(unclosedStreaming, true);
assert(streamBlocks.length > 0, 'Streaming não quebrou com bloco aberto');
// Não deve quebrar nem lançar SyntaxError
assert(streamBlocks.every((b) => b.type !== 'unknown'), 'Bloco aberto em streaming tratado como markdown seguro');

// 6. Teste de JSON corrompido em bloco híbrido
const corruptPayload = `
\`\`\`charlie:metric
{ "label": INVAL_JSON, value: ??? }
\`\`\`
`;
const corruptBlocks = normalizeRichContent(corruptPayload, false);
assert(corruptBlocks.length === 1 && corruptBlocks[0].type === 'code', 'JSON corrompido vira fallback seguro de código');

console.log('✔ Todos os testes do normalizador passaram com sucesso!');
console.log('\n======================================================');
console.log('TODAS AS ASSERÇÕES DO SISTEMA DE CONTEÚDO RICO PASSARAM!');
console.log('======================================================\n');
