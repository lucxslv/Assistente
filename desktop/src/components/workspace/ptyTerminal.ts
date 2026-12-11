import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriApp } from "../../services/git";
import { isPanelWindow, reportPanelWindowPty } from "../../services/panelWindow";

/**
 * Terminal interativo (PTY) do painel. Vive fora do React: trocar de ferramenta ou
 * fechar o painel não mata o shell; o elemento do xterm é só reanexado.
 */

interface PtyInfo {
  id: string;
  shell: string;
  cwd: string;
}

type Listener = () => void;

class PtyTerminal {
  term: Terminal | null = null;
  private fit = new FitAddon();
  private host: HTMLDivElement | null = null;
  private id: string | null = null;
  private unlisten: UnlistenFn[] = [];
  private listeners = new Set<Listener>();
  info: PtyInfo | null = null;
  exited = false;
  error: string | null = null;
  starting = false;

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  private ensureTerm() {
    if (this.term) return this.term;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Geist Mono", "JetBrains Mono", "Cascadia Mono", Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.25,
      scrollback: 5000,
      allowProposedApi: false,
      theme: {
        background: "#0f0f10",
        foreground: "#e4e4e7",
        cursor: "#f4f4f5",
        cursorAccent: "#0f0f10",
        selectionBackground: "rgba(255,255,255,0.18)",
        black: "#18181b",
        brightBlack: "#52525b",
      },
    });
    term.loadAddon(this.fit);
    term.onData((data) => {
      if (this.exited && data === "\r") {
        this.restart();
        return;
      }
      if (this.id) invoke("pty_write", { id: this.id, data }).catch(() => {});
    });
    term.onResize(({ cols, rows }) => {
      if (this.id) invoke("pty_resize", { id: this.id, cols, rows }).catch(() => {});
    });
    this.host = document.createElement("div");
    this.host.className = "h-full w-full";
    term.open(this.host);
    this.term = term;
    return term;
  }

  /** Coloca o terminal dentro do contêiner do painel e inicia o shell se preciso. */
  attach(container: HTMLElement, cwd: string | null) {
    this.ensureTerm();
    if (this.host && this.host.parentElement !== container) container.appendChild(this.host);
    this.fitNow();
    if (!this.id && !this.starting && !this.exited && !this.error) this.start(cwd);
  }

  fitNow() {
    try {
      this.fit.fit();
    } catch {
      /* contêiner sem tamanho ainda */
    }
  }

  focus() {
    this.term?.focus();
  }

  async start(cwd: string | null) {
    if (!isTauriApp()) {
      this.error = "O terminal interativo funciona no app desktop.";
      this.emit();
      return;
    }
    const term = this.ensureTerm();
    this.starting = true;
    this.error = null;
    this.exited = false;
    this.emit();
    try {
      if (!this.unlisten.length) {
        this.unlisten.push(
          await listen<{ id: string; data: string }>("pty://data", (e) => {
            if (e.payload.id === this.id) this.term?.write(e.payload.data);
          }),
          await listen<{ id: string; code: number | null }>("pty://exit", (e) => {
            if (e.payload.id !== this.id) return;
            this.id = null;
            this.exited = true;
            this.term?.write(`\r\n\x1b[90m[processo encerrado${e.payload.code != null ? ` · código ${e.payload.code}` : ""} — Enter para reiniciar]\x1b[0m\r\n`);
            this.emit();
          })
        );
      }
      this.fitNow();
      const info = await invoke<PtyInfo>("pty_spawn", { cwd, cols: term.cols, rows: term.rows });
      this.id = info.id;
      this.info = info;
      // Na janela própria do painel: a principal encerra este shell quando a janela fechar.
      if (isPanelWindow()) reportPanelWindowPty(info.id);
    } catch (e: any) {
      this.error = String(e?.message || e);
      term.write(`\x1b[31m${this.error}\x1b[0m\r\n`);
    } finally {
      this.starting = false;
      this.emit();
    }
  }

  async restart(cwd: string | null = this.info?.cwd ?? null) {
    if (this.id) await invoke("pty_kill", { id: this.id }).catch(() => {});
    this.id = null;
    this.exited = false;
    this.error = null;
    this.term?.reset();
    await this.start(cwd);
  }

  clear() {
    this.term?.clear();
  }

  /** Escreve texto no prompt (sem Enter), para o usuário revisar. */
  paste(text: string) {
    if (this.id) invoke("pty_write", { id: this.id, data: text }).catch(() => {});
    this.focus();
  }
}

export const ptyTerminal = new PtyTerminal();
