import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  AtSign,
  ChevronRight,
  Copy,
  File as FileIcon,
  Folder,
  FolderOpen,
  FolderPen,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { panelActions, useWorkspace } from "../../state/workspaceStore";
import { deriveSessionContext } from "../shared/sessionContext";
import { useCopy } from "../shared/MessageParts";
import { executeSystemCommand, listLocalDirectory, LocalFileInfo, readLocalFile } from "../../services/deviceExecutor";
import { isTauriApp, psQuote } from "../../services/git";
import { CodeView } from "./CodeView";
import { IconAction, mentionFile, PanelBar, PanelNote, relativeTo, revealInFolder, splitPath } from "./panelKit";

/** Nomes que o app não mostra (o Rust também recusa abrir: credenciais e metadados). */
const HIDDEN = /^(\.git|\.env(\..*)?|\.ssh|\.aws|\.gnupg|id_rsa.*|id_ed25519.*|\$recycle\.bin|desktop\.ini|thumbs\.db)$/i;

const PREVIEW_MAX = 300_000;

/* ───────────────────────── escolher pasta ───────────────────────── */

const ProjectPicker: React.FC<{ current: string | null; onDone?: () => void }> = ({ current, onDone }) => {
  const [value, setValue] = useState(current || "");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const choose = async (path: string) => {
    const p = path.trim();
    if (!p) return;
    setChecking(true);
    setError(null);
    try {
      await listLocalDirectory(p);
      panelActions.setProjectDir(p);
      onDone?.();
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="p-3 space-y-2">
      <label className="block text-[11.5px] text-[var(--text-muted)]" htmlFor="project-dir">
        Pasta do projeto
      </label>
      <div className="flex items-center gap-1.5 h-8 px-2 rounded-[8px] bg-black/30 border border-[var(--hairline)] focus-within:border-white/[0.18]">
        <Folder className="w-3.5 h-3.5 text-[var(--text-dim)] shrink-0" />
        <input
          id="project-dir"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") choose(value);
            if (e.key === "Escape") onDone?.();
          }}
          placeholder="C:\Users\voce\projetos\app"
          spellCheck={false}
          className="flex-1 min-w-0 bg-transparent outline-none font-mono text-[11.5px] text-white placeholder:text-[var(--text-dim)]"
        />
        {checking && <Loader2 className="w-3 h-3 animate-spin text-[var(--text-dim)]" />}
      </div>
      {error && <p className="text-[11.5px] text-rose-300/90">{error}</p>}
      <div className="flex flex-wrap gap-1">
        {[
          { label: "Documentos", path: "documents" },
          { label: "Área de Trabalho", path: "desktop" },
          { label: "Downloads", path: "downloads" },
        ].map((q) => (
          <button
            key={q.path}
            type="button"
            onClick={() => choose(q.path)}
            className="h-6 px-2 rounded-[5px] text-[11px] text-[var(--text-muted)] border border-[var(--hairline)] hover:text-white hover:bg-white/[0.05] cursor-pointer"
          >
            {q.label}
          </button>
        ))}
      </div>
    </div>
  );
};

/* ───────────────────────── árvore ───────────────────────── */

interface TreeProps {
  root: string;
  path: string;
  depth: number;
  filter: string;
  onOpen: (f: LocalFileInfo) => void;
  version: number;
}

const DirChildren: React.FC<TreeProps> = ({ root, path, depth, filter, onOpen, version }) => {
  const [items, setItems] = useState<LocalFileInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listLocalDirectory(path)
      .then((r) => alive && setItems(r.filter((f) => !HIDDEN.test(f.name))))
      .catch((e) => alive && setError(String(e?.message || e)));
    return () => {
      alive = false;
    };
  }, [path, version]);

  if (error) return <p className="py-1 text-[11px] text-rose-300/80" style={{ paddingLeft: 12 + depth * 12 }}>{error}</p>;
  if (!items) return <Loader2 className="my-1 w-3 h-3 animate-spin text-[var(--text-dim)]" style={{ marginLeft: 12 + depth * 12 }} />;
  const shown = filter ? items.filter((f) => f.is_dir || f.name.toLowerCase().includes(filter)) : items;
  if (!shown.length && depth === 0) return <PanelNote>Pasta vazia.</PanelNote>;
  return (
    <ul role={depth === 0 ? "tree" : "group"}>
      {shown.map((f) => (
        <TreeNode key={f.path} item={f} root={root} depth={depth} filter={filter} onOpen={onOpen} version={version} />
      ))}
    </ul>
  );
};

const TreeNode: React.FC<{ item: LocalFileInfo; root: string; depth: number; filter: string; onOpen: (f: LocalFileInfo) => void; version: number }> = ({
  item,
  root,
  depth,
  filter,
  onOpen,
  version,
}) => {
  const [open, setOpen] = useState(false);
  const { copiedId, copy } = useCopy();
  const pad = 8 + depth * 12;
  return (
    <li role="treeitem" aria-expanded={item.is_dir ? open : undefined}>
      <div
        role="button"
        tabIndex={0}
        onClick={() => (item.is_dir ? setOpen((v) => !v) : onOpen(item))}
        onKeyDown={(e) => {
          if (e.key === "Enter") item.is_dir ? setOpen((v) => !v) : onOpen(item);
          if (e.key === "ArrowRight" && item.is_dir) setOpen(true);
          if (e.key === "ArrowLeft" && item.is_dir) setOpen(false);
        }}
        className="group flex items-center gap-1.5 h-7 pr-1 hover:bg-white/[0.04] cursor-pointer"
        style={{ paddingLeft: pad }}
        title={item.path}
      >
        {item.is_dir ? (
          <ChevronRight className={`w-3 h-3 text-[var(--text-dim)] shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        ) : (
          <span className="w-3 shrink-0" />
        )}
        {item.is_dir ? (
          open ? (
            <FolderOpen className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.8} />
          ) : (
            <Folder className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.8} />
          )
        ) : (
          <FileIcon className="w-3.5 h-3.5 text-[var(--text-dim)] shrink-0" strokeWidth={1.8} />
        )}
        <span className="text-[12px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] truncate flex-1">{item.name}</span>
        <span className="hidden group-hover:flex group-focus-within:flex items-center">
          <IconAction icon={AtSign} label="Citar no pedido" onClick={() => mentionFile(relativeTo(root, item.path))} />
          <IconAction icon={Copy} label="Copiar caminho" onClick={() => copy("p", item.path)} active={copiedId === "p"} />
        </span>
      </div>
      {item.is_dir && open && <DirChildren root={root} path={item.path} depth={depth + 1} filter={filter} onOpen={onOpen} version={version} />}
    </li>
  );
};

/* ───────────────────────── pré-visualização ───────────────────────── */

const FilePreview: React.FC<{ file: LocalFileInfo; root: string; onBack: () => void }> = ({ file, root, onBack }) => {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { copiedId, copy } = useCopy();

  useEffect(() => {
    let alive = true;
    readLocalFile(file.path, PREVIEW_MAX)
      .then((t) => alive && setText(t))
      .catch((e) => alive && setError(String(e?.message || e)));
    return () => {
      alive = false;
    };
  }, [file.path]);

  const rel = relativeTo(root, file.path);
  return (
    <div className="h-full flex flex-col">
      <PanelBar>
        <IconAction icon={ArrowLeft} label="Voltar à árvore" onClick={onBack} className="-ml-1.5" />
        <span className="font-mono text-[11px] text-[var(--text-secondary)] truncate flex-1" title={file.path}>
          {rel}
        </span>
        <IconAction icon={AtSign} label="Citar no pedido" onClick={() => mentionFile(rel)} />
        <IconAction icon={Copy} label="Copiar caminho" onClick={() => copy("p", file.path)} active={copiedId === "p"} />
        <IconAction icon={FolderOpen} label="Mostrar na pasta" onClick={() => revealInFolder(file.path)} />
      </PanelBar>
      <div className="flex-1 min-h-0 overflow-auto bg-[#0c0c0d]">
        {error ? (
          <PanelNote>{error}</PanelNote>
        ) : text === null ? (
          <Loader2 className="m-3 w-3.5 h-3.5 animate-spin text-[var(--text-dim)]" />
        ) : /\u0000/.test(text.slice(0, 2000)) ? (
          <PanelNote>Arquivo binário: sem pré-visualização.</PanelNote>
        ) : (
          <CodeView path={file.path} text={text} />
        )}
      </div>
    </div>
  );
};

/* ───────────────────────── busca em subpastas ───────────────────────── */

async function deepSearch(root: string, q: string): Promise<LocalFileInfo[]> {
  const pattern = `*${q.replace(/[*?\[\]]/g, "")}*`;
  const cmd =
    `Get-ChildItem -LiteralPath ${psQuote(root)} -Recurse -Depth 6 -File -Filter ${psQuote(pattern)} -ErrorAction SilentlyContinue ` +
    `| Where-Object { $_.FullName -notmatch '\\\\(node_modules|\\.git|target|dist|build|\\.venv|__pycache__)\\\\' } ` +
    `| Select-Object -First 80 -ExpandProperty FullName`;
  const r = await executeSystemCommand(cmd, undefined, 20);
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((p) => ({ name: splitPath(p).name, path: p, is_dir: false, size: 0 }));
}

/* ───────────────────────── painel ───────────────────────── */

export const FileExplorerPanel: React.FC = () => {
  const root = useWorkspace((s) => s.panel.projectDir);
  const messages = useWorkspace((s) => s.messages);
  const touched = useMemo(() => deriveSessionContext(messages).context.filter((c) => c.kind === "read" && c.path), [messages]);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LocalFileInfo[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [preview, setPreview] = useState<LocalFileInfo | null>(null);
  const [version, setVersion] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const desktop = isTauriApp();

  const runSearch = useCallback(async () => {
    if (!root || !query.trim()) return;
    setSearching(true);
    try {
      setResults(await deepSearch(root, query.trim()));
    } finally {
      setSearching(false);
    }
  }, [root, query]);

  useEffect(() => setResults(null), [query, root]);

  if (!desktop) return <PanelNote>O explorador de arquivos funciona no app desktop.</PanelNote>;
  if (!root || picking) return <ProjectPicker current={root} onDone={() => setPicking(false)} />;
  if (preview) return <FilePreview file={preview} root={root} onBack={() => setPreview(null)} />;

  const filter = query.trim().toLowerCase();
  return (
    <div className="h-full flex flex-col">
      <PanelBar>
        <Folder className="w-3.5 h-3.5 shrink-0" />
        <span className="text-[var(--text-secondary)] truncate flex-1" title={root}>
          {splitPath(root.replace(/[\\/]+$/, "")).name || root}
        </span>
        <IconAction icon={RefreshCw} label="Atualizar" onClick={() => setVersion((v) => v + 1)} />
        <IconAction icon={FolderPen} label="Trocar pasta do projeto" onClick={() => setPicking(true)} />
      </PanelBar>
      <div className="shrink-0 px-2 py-1.5 border-b border-[var(--hairline)]">
        <div className="flex items-center gap-1.5 h-7 px-2 rounded-[7px] bg-black/30 border border-[var(--hairline)] focus-within:border-white/[0.18]">
          <Search className="w-3.5 h-3.5 text-[var(--text-dim)] shrink-0" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") runSearch();
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Filtrar · Enter busca em subpastas"
            spellCheck={false}
            aria-label="Buscar arquivos"
            className="flex-1 min-w-0 bg-transparent outline-none text-[12px] text-white placeholder:text-[var(--text-dim)]"
          />
          {searching && <Loader2 className="w-3 h-3 animate-spin text-[var(--text-dim)]" />}
          {query && !searching && (
            <button type="button" aria-label="Limpar busca" onClick={() => setQuery("")} className="text-[var(--text-dim)] hover:text-white cursor-pointer">
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto py-1">
        {results ? (
          results.length ? (
            <ul>
              {results.map((f) => (
                <TreeNode key={f.path} item={{ ...f, name: relativeTo(root, f.path) }} root={root} depth={0} filter="" onOpen={setPreview} version={version} />
              ))}
            </ul>
          ) : (
            <PanelNote>Nada encontrado para “{query}”.</PanelNote>
          )
        ) : (
          <>
            {touched.length > 0 && !filter && (
              <section className="mb-1 pb-1 border-b border-[var(--hairline)]">
                <h3 className="px-3 pt-1 pb-0.5 label-mono text-[var(--text-dim)]">lidos nesta sessão</h3>
                <ul>
                  {touched.map((c) => (
                    <TreeNode
                      key={c.key}
                      item={{ name: relativeTo(root, c.path!), path: c.path!, is_dir: false, size: 0 }}
                      root={root}
                      depth={0}
                      filter=""
                      onOpen={setPreview}
                      version={version}
                    />
                  ))}
                </ul>
              </section>
            )}
            <DirChildren root={root} path={root} depth={0} filter={filter} onOpen={setPreview} version={version} />
          </>
        )}
      </div>
    </div>
  );
};
