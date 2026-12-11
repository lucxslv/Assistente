// Baixa o yt-dlp.exe fixado para src-tauri/binaries, onde o Tauri o embute no instalador
// (bundle.externalBin). Roda antes de `tauri dev` e `tauri build`; não baixa de novo se o
// arquivo certo já estiver lá. A versão e o SHA-256 ficam fixos: toda máquina e o CI
// empacotam exatamente o mesmo binário. Para atualizar, troque os dois valores abaixo
// (o SHA vem do SHA2-256SUMS da release em github.com/yt-dlp/yt-dlp).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "2026.12.06";
const SHA256 = "ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5";
const URL = `https://github.com/yt-dlp/yt-dlp/releases/download/${VERSION}/yt-dlp.exe`;

function targetTriple() {
  // O Tauri informa o alvo do build; fora dele, vale o host do rustc.
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  const info = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const host = info.match(/^host:\s*(\S+)/m);
  if (!host) throw new Error("Não foi possível descobrir o target do Rust (rustc -vV).");
  return host[1];
}

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

const triple = targetTriple();
if (!triple.includes("windows")) {
  console.log(`[yt-dlp] alvo ${triple} não é Windows; nada a baixar.`);
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(root, "src-tauri", "binaries", `yt-dlp-${triple}.exe`);

if (existsSync(dest) && sha256(readFileSync(dest)) === SHA256) {
  console.log(`[yt-dlp] ${VERSION} já está em ${dest}`);
  process.exit(0);
}

console.log(`[yt-dlp] baixando ${VERSION}...`);
const response = await fetch(URL);
if (!response.ok) throw new Error(`Falha ao baixar ${URL}: HTTP ${response.status}`);
const data = Buffer.from(await response.arrayBuffer());
const actual = sha256(data);
if (actual !== SHA256) {
  throw new Error(`SHA-256 do yt-dlp.exe não confere (esperado ${SHA256}, veio ${actual}).`);
}
mkdirSync(dirname(dest), { recursive: true });
writeFileSync(dest, data);
console.log(`[yt-dlp] ${VERSION} salvo em ${dest}`);
