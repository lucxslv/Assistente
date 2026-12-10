import { invoke } from "@tauri-apps/api/core";

/**
 * Música no próprio app, sem VLC nem yt-dlp instalados no PC.
 *
 * O comando Rust `download_music` usa o yt-dlp embutido no instalador para baixar o
 * áudio numa pasta temporária, e `read_music_file` devolve os bytes. Aqui eles viram um
 * Blob tocado por um <audio> do WebView, então pausar, retomar, parar e volume agem só
 * na música do Charlie (antes, pausar mandava a tecla de mídia global do Windows).
 */

interface MusicTrack {
  title: string;
  path: string;
  mime: string;
}

const VOLUME_KEY = "charlie_music_volume";

let player: HTMLAudioElement | null = null;
let objectUrl: string | null = null;
let currentTitle: string | null = null;

function storedVolume(): number {
  const raw = Number(localStorage.getItem(VOLUME_KEY) || "80");
  return Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 80;
}

function isPlaying(): boolean {
  return Boolean(player && currentTitle && !player.ended);
}

function release(): void {
  if (player) {
    player.pause();
    player.removeAttribute("src");
    player.load();
  }
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  currentTitle = null;
}

function errorMessage(err: unknown): string {
  return String((err as any)?.message || err || "erro desconhecido");
}

export async function playMusic(query: string): Promise<string> {
  const clean = query.trim();
  if (!clean) return "Erro: informe a música ou o artista que deseja ouvir.";

  let track: MusicTrack;
  let bytes: ArrayBuffer;
  try {
    track = await invoke<MusicTrack>("download_music", { query: clean });
    bytes = await invoke<ArrayBuffer>("read_music_file", { path: track.path });
  } catch (err) {
    return `Erro: ${errorMessage(err)}`;
  }

  release();
  player = player || new Audio();
  objectUrl = URL.createObjectURL(new Blob([bytes], { type: track.mime }));
  player.src = objectUrl;
  player.volume = storedVolume() / 100;
  try {
    await player.play();
  } catch (err) {
    release();
    return `Erro: não foi possível tocar o áudio (${errorMessage(err)}).`;
  }
  currentTitle = track.title;
  return `Tocando agora: ${track.title}`;
}

export async function pauseMusic(): Promise<string> {
  if (!isPlaying() || !player) return "Nenhuma música está tocando.";
  player.pause();
  return "Música pausada.";
}

export async function resumeMusic(): Promise<string> {
  if (!isPlaying() || !player) return "Nenhuma música está tocando.";
  try {
    await player.play();
  } catch (err) {
    return `Erro: não foi possível retomar a música (${errorMessage(err)}).`;
  }
  return "Música retomada.";
}

export async function stopMusic(): Promise<string> {
  if (!isPlaying()) return "Nenhuma música está tocando.";
  release();
  return "Música parada.";
}

export async function setMusicVolume(level: number): Promise<string> {
  const safe = Number.isFinite(level) ? Math.max(0, Math.min(100, Math.round(level))) : 80;
  localStorage.setItem(VOLUME_KEY, String(safe));
  if (player) player.volume = safe / 100;
  return `Volume da música ajustado para ${safe}%.`;
}
