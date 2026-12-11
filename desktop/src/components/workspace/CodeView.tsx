import React, { useMemo } from "react";
import { Highlight, themes, type Language } from "prism-react-renderer";
import { DiffLine } from "../shared/DiffBlock";

/** Linguagem do Prism pela extensão do arquivo. */
const EXT_LANG: Record<string, Language> = {
  ts: "tsx", tsx: "tsx", js: "jsx", jsx: "jsx", mjs: "jsx", cjs: "jsx",
  json: "json", md: "markdown", py: "python", rs: "rust", go: "go",
  css: "css", scss: "css", html: "markup", xml: "markup", svg: "markup",
  sql: "sql", yml: "yaml", yaml: "yaml", sh: "bash", bash: "bash",
  c: "c", h: "c", cpp: "cpp", hpp: "cpp", java: "java", kt: "kotlin",
  swift: "swift", rb: "ruby", php: "php", toml: "toml", graphql: "graphql",
};

export function languageFor(path: string): Language | null {
  const ext = path.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() || "";
  return EXT_LANG[ext] ?? null;
}

export interface NumberedLine extends DiffLine {
  oldNo?: number;
  newNo?: number;
}

/** Numeração antiga/nova pelos cabeçalhos `@@ -a,b +c,d @@` (sem cabeçalho, começa em 1). */
export function numberDiffLines(lines: DiffLine[]): NumberedLine[] {
  let oldNo = 1;
  let newNo = 1;
  return lines.map((l) => {
    if (l.kind === "hunk") {
      const m = l.text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
      if (m) {
        oldNo = Number(m[1]) || 1;
        newNo = Number(m[2]) || 1;
      }
      return l;
    }
    if (l.kind === "add") return { ...l, newNo: newNo++ };
    if (l.kind === "del") return { ...l, oldNo: oldNo++ };
    return { ...l, oldNo: oldNo++, newNo: newNo++ };
  });
}

const ROW: Record<DiffLine["kind"], string> = {
  add: "bg-emerald-400/[0.08]",
  del: "bg-rose-400/[0.08]",
  ctx: "",
  hunk: "bg-sky-400/[0.05] text-sky-300/70",
};
const SIGN: Record<DiffLine["kind"], string> = { add: "+", del: "−", ctx: " ", hunk: " " };

const theme = {
  ...themes.vsDark,
  plain: { ...themes.vsDark.plain, backgroundColor: "transparent", color: "#D4D4D8" },
};

/**
 * Código com realce de sintaxe e números de linha. Em diff, mostra as duas colunas
 * de número (antes/depois), o sinal e o fundo da linha; em arquivo, só o número.
 */
export const CodeView: React.FC<{
  path: string;
  /** Diff (linhas com tipo). */
  diff?: DiffLine[];
  /** Arquivo inteiro. */
  text?: string;
  maxLines?: number;
}> = ({ path, diff, text, maxLines = 2000 }) => {
  const rows: NumberedLine[] = useMemo(() => {
    const all = diff
      ? numberDiffLines(diff)
      : (text ?? "").split(/\r?\n/).map((t, i) => ({ kind: "ctx" as const, text: t, newNo: i + 1 }));
    return all.length > maxLines ? all.slice(0, maxLines) : all;
  }, [diff, text, maxLines]);
  const truncated = (diff?.length ?? (text ?? "").split("\n").length) > rows.length;
  const lang = languageFor(path);
  const code = rows.map((r) => (r.kind === "hunk" ? "" : r.text)).join("\n");

  const gutter = (n?: number) => (
    <td className="w-[1%] pl-2 pr-1.5 text-right select-none text-[var(--text-dim)] tabular-nums align-top">{n ?? ""}</td>
  );

  const body = (tokensFor: (i: number) => React.ReactNode) => (
    <table className="w-full border-collapse font-mono text-[11.5px] leading-[1.6]">
      <tbody>
        {rows.map((r, i) =>
          r.kind === "hunk" ? (
            <tr key={i} className={ROW.hunk}>
              <td colSpan={diff ? 4 : 2} className="px-2 py-0.5 text-[10.5px]">
                {r.text}
              </td>
            </tr>
          ) : (
            <tr key={i} className={ROW[r.kind]}>
              {diff && gutter(r.oldNo)}
              {gutter(r.newNo)}
              {diff && (
                <td
                  className={`w-3 select-none align-top ${
                    r.kind === "add" ? "text-emerald-300" : r.kind === "del" ? "text-rose-300" : "text-transparent"
                  }`}
                >
                  {SIGN[r.kind]}
                </td>
              )}
              <td className="pl-1.5 pr-3 whitespace-pre-wrap break-all selectable">{tokensFor(i)}</td>
            </tr>
          )
        )}
      </tbody>
    </table>
  );

  return (
    <div className="overflow-auto">
      {lang ? (
        <Highlight code={code} language={lang} theme={theme}>
          {({ tokens, getTokenProps }) =>
            body((i) =>
              (tokens[i] || []).map((tok, k) => {
                const { key: _k, ...props } = getTokenProps({ token: tok }) as any;
                return <span key={k} {...props} />;
              })
            )
          }
        </Highlight>
      ) : (
        body((i) => <span className="text-[#D4D4D8]">{rows[i].text || " "}</span>)
      )}
      {truncated && <p className="px-3 py-1.5 label-mono text-[var(--text-dim)] border-t border-[var(--hairline)]">arquivo cortado para exibição</p>}
    </div>
  );
};
