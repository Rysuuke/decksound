import { app, net, safeStorage } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

const API = 'https://freesound.org/apiv2/search/';
const MAX_SECONDS = 600; // áudios muito longos ocupariam memória demais ao tocar

const keyPath = () => path.join(app.getPath('userData'), 'freesound.key');
const soundsDir = () => path.join(app.getPath('userData'), 'sounds');

// A interface só informa o id: as URLs vêm sempre das respostas da API.
const found = new Map<number, FreesoundResult & { downloadUrl: string }>();

/** Aceita apenas áudio servido por HTTPS pelo próprio Freesound. */
function audioUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !/(^|\.)freesound\.org$/.test(url.hostname)) {
    throw new Error('Endereço de áudio inesperado.');
  }
  return url.href;
}

interface ApiSound {
  id: number;
  name: string;
  username: string;
  license: string;
  duration: number;
  url: string;
  previews: Record<string, string>;
}

export const hasKey = () => existsSync(keyPath());

export const removeKey = () => rm(keyPath(), { force: true });

async function loadKey(): Promise<string> {
  if (!hasKey()) throw new Error('Informe a sua chave do Freesound.');
  return safeStorage.decryptString(await readFile(keyPath()));
}

async function request(key: string, params: Record<string, string>): Promise<{ results: ApiSound[]; next: string | null }> {
  const response = await net.fetch(`${API}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Token ${key}` },
  });
  if (response.status === 401 || response.status === 403) throw new Error('O Freesound recusou a chave.');
  if (response.status === 429) throw new Error('Limite de buscas do Freesound atingido. Tente mais tarde.');
  if (!response.ok) throw new Error(`O Freesound respondeu com erro ${response.status}.`);
  return (await response.json()) as { results: ApiSound[]; next: string | null };
}

export async function saveKey(key: string): Promise<void> {
  const trimmed = key.trim();
  if (!/^[A-Za-z0-9]+$/.test(trimmed)) throw new Error('A chave deve ter só letras e números.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('A criptografia do Windows não está disponível.');
  await request(trimmed, { query: 'rain', page_size: '1' }); // confirma que a chave funciona
  await writeFile(keyPath(), safeStorage.encryptString(trimmed));
}

function licenseName(license: string): string {
  if (/zero|Creative Commons 0/i.test(license)) return 'CC0 (uso livre)';
  if (/by-nc|NonCommercial/i.test(license)) return 'CC BY-NC (não comercial, com crédito)';
  if (/\/by\/|^Attribution$/i.test(license)) return 'CC BY (com crédito)';
  return license;
}

export async function search(query: string, page: number, onlyFree: boolean): Promise<FreesoundPage> {
  const filter = [`duration:[0 TO ${MAX_SECONDS}]`, onlyFree ? 'license:"Creative Commons 0"' : ''];
  const data = await request(await loadKey(), {
    query,
    page: String(page),
    page_size: '20',
    filter: filter.filter(Boolean).join(' '),
    fields: 'id,name,username,license,duration,url,previews',
  });
  const results = data.results.map((s) => {
    const result = {
      id: s.id,
      name: s.name,
      author: s.username,
      license: licenseName(s.license),
      duration: s.duration,
      url: s.url,
      previewUrl: audioUrl(s.previews['preview-lq-mp3']),
    };
    found.set(s.id, { ...result, downloadUrl: audioUrl(s.previews['preview-hq-mp3']) });
    return result;
  });
  return { results, hasMore: data.next !== null };
}

function getFound(id: number) {
  const sound = found.get(id);
  if (!sound) throw new Error('Faça a busca novamente.');
  return sound;
}

/** Baixa o MP3 na qualidade escolhida e devolve os dados para criar o som. */
export async function download(id: number, highQuality: boolean): Promise<{ name: string; path: string; credit: string }> {
  const sound = getFound(id);
  const suffix = highQuality ? '' : '-leve';
  const file = path.join(soundsDir(), `freesound-${Math.trunc(id)}${suffix}.mp3`);
  if (!existsSync(file)) {
    const response = await net.fetch(highQuality ? sound.downloadUrl : sound.previewUrl);
    if (!response.ok) throw new Error(`Não foi possível baixar o áudio (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await mkdir(soundsDir(), { recursive: true });
    await writeFile(`${file}.tmp`, bytes);
    await rename(`${file}.tmp`, file);
  }
  return {
    name: sound.name.replace(/\.(wav|mp3|ogg|aiff?|flac|m4a)$/i, ''),
    path: file,
    credit: `"${sound.name}" por ${sound.author} · ${sound.license} · ${sound.url}`,
  };
}
