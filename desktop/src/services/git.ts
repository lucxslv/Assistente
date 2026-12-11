import { executeSystemCommand, readLocalFile } from "./deviceExecutor";

/**
 * Estado git da pasta do projeto, lido pelo shell do app desktop (execute_system_command).
 * As funções `parse*` são puras e testadas; `gitSnapshot`/`gitFileDiff` só rodam no Tauri.
 */

export type GitChangeKind = "M" | "A" | "D" | "R" | "?";

export interface GitFileChange {
  path: string;
  /** Caminho anterior, em renomeações. */
  from?: string;
  kind: GitChangeKind;
  add: number | null;
  del: number | null;
  binary: boolean;
}

export interface GitSnapshot {
  branch: string | null;
  ahead: number;
  behind: number;
  files: GitFileChange[];
}

/** Aspas simples do PowerShell: literal, só ' precisa ser dobrada. */
export const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

const git = (dir: string, args: string) => `git --no-pager -c core.quotepath=off -C ${psQuote(dir)} ${args}`;

/** `git status --porcelain=v1 -b`: branch e arquivos com o tipo de mudança. */
export function parseStatusPorcelain(out: string): Omit<GitSnapshot, "files"> & { files: Array<Omit<GitFileChange, "add" | "del" | "binary">> } {
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  const files: Array<Omit<GitFileChange, "add" | "del" | "binary">> = [];
  for (const raw of out.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (raw.startsWith("## ")) {
      const head = raw.slice(3);
      branch = head.startsWith("HEAD (no branch)")
        ? "HEAD destacado"
        : head.replace(/^(No commits yet on|Initial commit on) /, "").split("...")[0].split(" ")[0] || null;
      ahead = Number(head.match(/ahead (\d+)/)?.[1] || 0);
      behind = Number(head.match(/behind (\d+)/)?.[1] || 0);
      continue;
    }
    const x = raw[0];
    const y = raw[1];
    let path = raw.slice(3);
    let from: string | undefined;
    if (path.includes(" -> ")) [from, path] = path.split(" -> ");
    const code = x === "?" ? "?" : x === "R" || y === "R" ? "R" : x === "A" || y === "A" ? "A" : x === "D" || y === "D" ? "D" : "M";
    files.push({ path: path.replace(/^"|"$/g, ""), from, kind: code as GitChangeKind });
  }
  return { branch, ahead, behind, files };
}

/** `git diff --numstat HEAD`: linhas por arquivo ("-" em binários). */
export function parseNumstat(out: string): Map<string, { add: number | null; del: number | null; binary: boolean }> {
  const map = new Map<string, { add: number | null; del: number | null; binary: boolean }>();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(-|\d+)\t(-|\d+)\t(.+)$/);
    if (!m) continue;
    let path = m[3];
    // Renomeação: "dir/{a => b}/f" ou "a => b"
    const brace = path.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
    if (brace) path = `${brace[1]}${brace[3]}${brace[4]}`.replace(/\/\//g, "/");
    else if (path.includes(" => ")) path = path.split(" => ")[1];
    const binary = m[1] === "-";
    map.set(path, { add: binary ? null : Number(m[1]), del: binary ? null : Number(m[2]), binary });
  }
  return map;
}

export function isTauriApp() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function run(command: string) {
  const r = await executeSystemCommand(command, undefined, 20);
  if (r.blocked) throw new Error(r.stderr || "Comando bloqueado.");
  return r;
}

/** Branch e arquivos alterados. `null` quando a pasta não é um repositório git. */
export async function gitSnapshot(dir: string): Promise<GitSnapshot | null> {
  const status = await run(git(dir, "status --porcelain=v1 -b"));
  if (!status.success) {
    if (/not a git repository|não é um repositório/i.test(status.stderr)) return null;
    throw new Error(status.stderr.trim() || "git status falhou");
  }
  const parsed = parseStatusPorcelain(status.stdout);
  // Repositório sem commits: não há HEAD para comparar.
  const numstat = await run(git(dir, "diff --numstat HEAD"));
  const stats = numstat.success ? parseNumstat(numstat.stdout) : new Map();
  return {
    ...parsed,
    files: parsed.files.map((f) => {
      const s = stats.get(f.path);
      return { ...f, add: s?.add ?? null, del: s?.del ?? null, binary: s?.binary ?? false };
    }),
  };
}

/** Diff unificado de um arquivo contra o HEAD. Arquivo novo (não rastreado): tudo como adição. */
export async function gitFileDiff(dir: string, file: GitFileChange): Promise<string> {
  if (file.kind === "?") {
    const sep = dir.includes("\\") ? "\\" : "/";
    const content = await readLocalFile(`${dir.replace(/[\\/]+$/, "")}${sep}${file.path}`, 400_000);
    const lines = content.split(/\r?\n/);
    if (lines[lines.length - 1] === "") lines.pop();
    return `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join("\n")}`;
  }
  const paths = file.from ? `${psQuote(file.from)} ${psQuote(file.path)}` : psQuote(file.path);
  const r = await run(git(dir, `diff HEAD -M -- ${paths}`));
  if (!r.success) throw new Error(r.stderr.trim() || "git diff falhou");
  return r.stdout;
}
