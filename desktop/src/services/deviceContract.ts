/**
 * Contrato único das ferramentas que agem no PC (shared/tools/device-tools.json).
 *
 * O mesmo arquivo define o que o LLM recebe (tools/registry.py) e o risco de cada ação
 * (brain/agent/governance.py). Aqui o Desktop o usa para anunciar o que sabe executar e
 * para validar os argumentos antes de agir. Plano: docs/plans/2026-12-10-executor-unico.md (E1).
 */
import contract from "../../../shared/tools/device-tools.json";

export type DesktopSupport = "full" | "partial" | "missing";

interface JsonSchemaProperty {
  type?: string;
  enum?: unknown[];
  description?: string;
}

export interface DeviceToolContract {
  name: string;
  friendly_name: string;
  risk: "low" | "medium" | "high" | "critical";
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, JsonSchemaProperty>;
    required?: string[];
  };
  desktop: DesktopSupport;
  desktop_notes?: string;
}

// O JSON é validado no Python (tools/device_contract.py) e nos testes de cobertura.
const CONTRACT = contract as unknown as { version: number; tools: DeviceToolContract[] };
export const DEVICE_TOOLS: DeviceToolContract[] = CONTRACT.tools;

/**
 * Anunciado junto com as capacidades: diz à nuvem que esta lista segue o contrato e
 * pode ser usada para recusar ferramentas. Hosts antigos (lista escrita à mão, sem
 * este marcador) não são filtrados — a lista deles omitia ferramentas que executavam.
 */
export const DEVICE_CONTRACT_CAPABILITY = `device-contract:v${CONTRACT.version}`;

const BY_NAME = new Map(DEVICE_TOOLS.map((tool) => [tool.name, tool]));

export function getDeviceTool(name: string): DeviceToolContract | undefined {
  return BY_NAME.get(name);
}

/** Ferramentas do contrato que este Desktop executa (completa ou parcialmente). */
export function supportedDeviceTools(): string[] {
  return DEVICE_TOOLS.filter((tool) => tool.desktop !== "missing").map((tool) => tool.name);
}

function matchesType(value: unknown, type?: string): boolean {
  switch (type) {
    case undefined:
      return true;
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    default:
      return true;
  }
}

/**
 * Confere os argumentos contra o contrato. Devolve a mensagem de erro, ou null se estiver ok.
 * Ferramentas fora do contrato (nomes internos do Desktop) não são validadas aqui.
 */
export function validateDeviceToolArgs(name: string, args: Record<string, unknown>): string | null {
  const tool = BY_NAME.get(name);
  if (!tool) return null;
  if (tool.desktop === "missing") {
    return `Erro: a ferramenta '${name}' ainda não está disponível no Charlie Desktop.`;
  }
  const { properties = {}, required = [] } = tool.parameters;
  for (const key of required) {
    const value = args?.[key];
    if (value === undefined || value === null || value === "") {
      return `Erro: o parâmetro obrigatório '${key}' de '${name}' não foi informado.`;
    }
  }
  for (const [key, value] of Object.entries(args || {})) {
    const spec = properties[key];
    if (!spec || value === undefined || value === null) continue;
    // Números às vezes chegam como texto ("50"): aceita se converter sem perda.
    const coerced = (spec.type === "integer" || spec.type === "number") && typeof value === "string" && value.trim() !== ""
      ? Number(value)
      : value;
    if (!matchesType(coerced, spec.type)) {
      return `Erro: o parâmetro '${key}' de '${name}' deveria ser ${spec.type}.`;
    }
    if (spec.enum && !spec.enum.includes(coerced)) {
      return `Erro: o parâmetro '${key}' de '${name}' aceita só: ${spec.enum.join(", ")}.`;
    }
  }
  return null;
}
