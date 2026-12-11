import React, { useMemo } from "react";

type Line = { kind: "add" | "del" | "ctx" | "hunk"; text: string };

const MAX_LCS = 400;

/** Diff de linhas por LCS (entradas pequenas); acima do limite mostra removido + adicionado. */
function diffLines(before: string, after: string): Line[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length > MAX_LCS || b.length > MAX_LCS) {
    return [...a.map((t) => ({ kind: "del" as const, text: t })), ...b.map((t) => ({ kind: "add" as const, text: t }))];
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: Line[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "ctx", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: "del", text: a[i++] });
    else out.push({ kind: "add", text: b[j++] });
  }
  while (i < a.length) out.push({ kind: "del", text: a[i++] });
  while (j < b.length) out.push({ kind: "add", text: b[j++] });
  return out;
}

/** Diff unificado já pronto (patch), linha a linha. */
function parseUnified(patch: string): Line[] {
  return patch.split("\n").map((t) => {
    if (t.startsWith("@@")) return { kind: "hunk", text: t };
    if (t.startsWith("+") && !t.startsWith("+++")) return { kind: "add", text: t.slice(1) };
    if (t.startsWith("-") && !t.startsWith("---")) return { kind: "del", text: t.slice(1) };
    return { kind: "ctx", text: t.startsWith(" ") ? t.slice(1) : t };
  });
}

export const looksLikeUnifiedDiff = (s: unknown): s is string =>
  typeof s === "string" && /^(---|\+\+\+|@@)/m.test(s) && /^[+-]/m.test(s);

const STYLE: Record<Line["kind"], { row: string; sign: string }> = {
  add: { row: "bg-emerald-400/[0.07] text-emerald-100", sign: "+" },
  del: { row: "bg-rose-400/[0.07] text-rose-100/90", sign: "−" },
  ctx: { row: "text-[var(--text-muted)]", sign: " " },
  hunk: { row: "text-sky-300/70 bg-sky-400/[0.04]", sign: " " },
};

/**
 * Mudança de arquivo no estilo de revisão de código: linhas removidas/adicionadas,
 * contexto recolhido em diffs grandes.
 */
export const DiffBlock: React.FC<{ path?: string; before?: string; after?: string; patch?: string }> = ({
  path,
  before,
  after,
  patch,
}) => {
  const lines = useMemo(() => {
    if (patch) return parseUnified(patch);
    return diffLines(before ?? "", after ?? "");
  }, [before, after, patch]);

  const stats = useMemo(
    () => ({
      add: lines.filter((l) => l.kind === "add").length,
      del: lines.filter((l) => l.kind === "del").length,
    }),
    [lines]
  );

  // Em arquivos novos/grandes, limita o que aparece (o painel lateral mostra o resto)
  const visible = lines.length > 220 ? lines.slice(0, 220) : lines;

  return (
    <div className="rounded-[8px] border border-[var(--hairline)] overflow-hidden bg-[var(--ink-0)]">
      <div className="flex items-center gap-2 px-2.5 h-7 border-b border-[var(--hairline)] bg-white/[0.02]">
        <span className="font-mono text-[11px] text-[var(--text-secondary)] truncate">{path || "alteração"}</span>
        <span className="flex-1" />
        <span className="font-mono text-[10.5px] text-emerald-300/90 tabular-nums">+{stats.add}</span>
        <span className="font-mono text-[10.5px] text-rose-300/90 tabular-nums">−{stats.del}</span>
      </div>
      <div className="max-h-[320px] overflow-auto font-mono text-[11px] leading-[1.55]">
        <table className="w-full border-collapse">
          <tbody>
            {visible.map((l, i) => (
              <tr key={i} className={STYLE[l.kind].row}>
                <td className="w-5 pl-2 pr-1 select-none text-[var(--text-dim)] align-top">{STYLE[l.kind].sign}</td>
                <td className="pr-3 whitespace-pre-wrap break-all">{l.text || " "}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {visible.length < lines.length && (
          <div className="px-3 py-1.5 label-mono text-[var(--text-dim)] border-t border-[var(--hairline)]">
            +{lines.length - visible.length} linhas · veja no painel de revisão
          </div>
        )}
      </div>
    </div>
  );
};
