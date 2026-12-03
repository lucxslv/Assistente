/**
 * Charlie Content Normalizer
 *
 * Converte qualquer resposta do modelo (Markdown puro, JSON estruturado ou
 * formato Híbrido com blocos delimitados) em uma lista de blocos RichBlock
 * validados pelo protocolo v1.
 */

import {
  RichBlock,
  RichDocument,
  validateRichBlock,
  PROTOCOL_LIMITS,
} from './protocol';

// Expressão regular para identificar blocos embutidos em formato Markdown
// Suporta:
// ```charlie:<tipo> ... ```
// ```charlie-block:<tipo> ... ```
// ```json:charlie-block ... ```
const CHARLIE_FENCE_REGEX =
  /(?:^|\n)```(?:charlie(?:-block)?:([a-zA-Z0-9_-]+)|json:charlie-block)\s*\n([\s\S]*?)(?:```|$)/g;

/**
 * Normaliza qualquer entrada (string de chat, streaming parcial ou objeto JSON)
 * em uma lista ordenada de blocos ricos.
 */
export function normalizeRichContent(input: unknown, isStreaming = false): RichBlock[] {
  if (input === null || input === undefined) {
    return [];
  }

  // 1. Objeto estruturado com version e blocks
  if (typeof input === 'object' && !Array.isArray(input)) {
    const doc = input as Partial<RichDocument>;
    if (Array.isArray(doc.blocks)) {
      return doc.blocks
        .slice(0, PROTOCOL_LIMITS.maxDocumentBlocks)
        .map((b) => validateRichBlock(b));
    }
  }

  // 2. Array direto de blocos
  if (Array.isArray(input)) {
    return input
      .slice(0, PROTOCOL_LIMITS.maxDocumentBlocks)
      .map((b) => validateRichBlock(b));
  }

  // Se não for string, converte para string
  const rawText = typeof input === 'string' ? input : String(input);
  const trimmed = rawText.trim();

  if (!trimmed) {
    return [];
  }

  // 3. Verifica se o texto é um documento JSON completo
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'object' && parsed !== null) {
        if (Array.isArray(parsed)) {
          return parsed
            .slice(0, PROTOCOL_LIMITS.maxDocumentBlocks)
            .map((b) => validateRichBlock(b));
        }
        if (Array.isArray(parsed.blocks)) {
          return parsed.blocks
            .slice(0, PROTOCOL_LIMITS.maxDocumentBlocks)
            .map((b: unknown) => validateRichBlock(b));
        }
        if (typeof parsed.type === 'string') {
          return [validateRichBlock(parsed)];
        }
      }
    } catch {
      // Não é JSON estrito completo, continua para o parser híbrido
    }
  }

  // 4. Parser Híbrido: Extrai blocos intercalados entre texto Markdown comum
  const blocks: RichBlock[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  CHARLIE_FENCE_REGEX.lastIndex = 0;

  while ((match = CHARLIE_FENCE_REGEX.exec(rawText)) !== null) {
    const matchStart = match.index;
    const matchLength = match[0].length;
    const blockType = (match[1] || '').trim().toLowerCase();
    const rawPayload = match[2];

    // Texto Markdown que antecede o bloco
    const precedingMarkdown = rawText.slice(lastIndex, matchStart).trim();
    if (precedingMarkdown) {
      blocks.push({
        type: 'markdown',
        content: precedingMarkdown,
      });
    }

    // Se o bloco foi capturado até o fim da string sem fechar com ```
    const isUnclosed = !match[0].endsWith('```');

    if (isUnclosed && isStreaming) {
      // Durante o streaming, se o bloco estruturado ainda estiver incompleto:
      // Mantém como markdown parcial para evitar quebrar a tela com JSON incompleto
      blocks.push({
        type: 'markdown',
        content: match[0].trim(),
      });
    } else {
      // Bloco fechado: tenta parsear como JSON
      try {
        const parsedPayload = JSON.parse(rawPayload.trim());
        if (typeof parsedPayload === 'object' && parsedPayload !== null) {
          // Se o payload já contiver 'type', usa ele; senão, usa o tipo inferido da tag
          const resolvedBlock = {
            type: parsedPayload.type || blockType || 'unknown',
            ...parsedPayload,
          };
          blocks.push(validateRichBlock(resolvedBlock));
        } else {
          // Payload primitivo ou inválido
          blocks.push({
            type: 'unknown',
            originalType: blockType || 'raw',
            raw: rawPayload,
            error: 'Conteúdo do bloco não é um objeto JSON válido',
          });
        }
      } catch (err: any) {
        // Falha no parse do bloco específico: não destrói o resto da mensagem!
        // Faz fallback suave exibindo como bloco de código informativo
        blocks.push({
          type: 'code',
          language: blockType || 'json',
          code: rawPayload.trim(),
          title: `Bloco ${blockType || 'estruturado'} (conteúdo textual)`,
        });
      }
    }

    lastIndex = matchStart + matchLength;
  }

  // Texto Markdown remanescente após o último bloco
  const remainingText = rawText.slice(lastIndex).trim();
  if (remainingText) {
    blocks.push({
      type: 'markdown',
      content: remainingText,
    });
  }

  // Se nenhum bloco foi extraído, a mensagem inteira é Markdown padrão
  if (blocks.length === 0) {
    return [
      {
        type: 'markdown',
        content: rawText,
      },
    ];
  }

  return blocks.slice(0, PROTOCOL_LIMITS.maxDocumentBlocks);
}
