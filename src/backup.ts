// Exportar e importar sons, fotos e categorias em um único arquivo (.decksound, um zip).
import { app } from 'electron';
import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from 'fflate';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

const FORMAT = 1;
const MAX_BYTES = 1024 * 1024 * 1024; // o arquivo inteiro passa pela memória
const AUDIO = ['.mp3', '.wav', '.ogg'];

type SavedSound = Omit<Sound, 'id' | 'path'> & { file: string };

interface Manifest {
  format: number;
  categories: Category[];
  sounds: SavedSound[];
}

export async function exportTo(file: string, config: Config): Promise<{ exported: number; missing: string[] }> {
  const entries: Zippable = {};
  const manifest: Manifest = { format: FORMAT, categories: config.categories, sounds: [] };
  const missing: string[] = [];
  let total = 0;
  for (const { id, path: source, ...sound } of config.sounds) {
    let bytes: Buffer;
    try {
      bytes = await readFile(source);
    } catch {
      missing.push(sound.name);
      continue;
    }
    total += bytes.length;
    if (total > MAX_BYTES) throw new Error('Os sons passam de 1 GB, o limite do backup.');
    const entry = `sounds/${manifest.sounds.length}${path.extname(source).toLowerCase()}`;
    entries[entry] = [bytes, { level: 0 }]; // áudio já é comprimido
    manifest.sounds.push({ ...sound, file: entry });
  }
  entries['manifest.json'] = strToU8(JSON.stringify(manifest));
  await writeFile(`${file}.tmp`, zipSync(entries));
  await rename(`${file}.tmp`, file);
  return { exported: manifest.sounds.length, missing };
}

// O arquivo importado é tratado como não confiável: cada campo é conferido.
const text = (value: unknown, max = 500) => (typeof value === 'string' ? value.slice(0, max) : '');

function safeHotkey(value: unknown): string {
  const accelerator = text(value, 40);
  const valid = /^((Ctrl\+)?(Alt\+)?(Shift\+)?)([A-Z0-9]|F\d{1,2}|num\w+|Space|Insert|Delete|Home|End|PageUp|PageDown|Up|Down|Left|Right)$/;
  if (!valid.test(accelerator)) return '';
  // Tecla comum sozinha tomaria a tecla de todos os programas.
  return /^(F\d|num)/.test(accelerator) || /(Ctrl|Alt)\+/.test(accelerator) ? accelerator : '';
}

const safeImage = (value: unknown, maxLength = 200_000) =>
  typeof value === 'string' && value.length < maxLength && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value)
    ? value
    : undefined;

async function sameContent(file: string, bytes: Uint8Array): Promise<boolean> {
  try {
    if ((await stat(file)).size !== bytes.length) return false;
    return (await readFile(file)).equals(bytes);
  } catch {
    return false;
  }
}

/** Acrescenta ao que já existe: nada é apagado, e sons repetidos são ignorados. */
export async function importFrom(file: string, config: Config): Promise<{ added: number; skipped: number }> {
  if ((await stat(file)).size > MAX_BYTES) throw new Error('O arquivo passa de 1 GB.');
  const bytes = await readFile(file);
  const invalid = new Error('Este arquivo não é um backup do DeckSound.');
  let total = 0;
  let entries: ReturnType<typeof unzipSync>;
  let manifest: Manifest;
  try {
    entries = unzipSync(bytes, { filter: (entry) => (total += entry.originalSize) <= MAX_BYTES });
    manifest = JSON.parse(strFromU8(entries['manifest.json']));
  } catch {
    throw invalid;
  }
  if (total > MAX_BYTES) throw new Error('O conteúdo passa de 1 GB.');
  if (manifest.format !== FORMAT || !Array.isArray(manifest.sounds) || !Array.isArray(manifest.categories)) throw invalid;

  // Categorias com o mesmo nome são reaproveitadas.
  const categoryIds = new Map<string, string>();
  const groupIds = new Map<string, { board: string; id: string }>();
  for (const category of manifest.categories) {
    const name = text(category?.name, 80).trim();
    if (!name) continue;
    let existing = config.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (!existing) config.categories.push((existing = { id: randomUUID(), name }));
    existing.image ??= safeImage(category.image, 800_000);
    categoryIds.set(text(category.id), existing.id);
    for (const group of Array.isArray(category.groups) ? category.groups : []) {
      const groupName = text(group?.name, 80).trim();
      if (!groupName) continue;
      let current = existing.groups?.find((g) => g.name.toLowerCase() === groupName.toLowerCase());
      if (!current) (existing.groups ??= []).push((current = { id: randomUUID(), name: groupName }));
      groupIds.set(text(group.id), { board: existing.id, id: current.id });
    }
  }

  const soundsDir = path.join(app.getPath('userData'), 'sounds');
  await mkdir(soundsDir, { recursive: true });
  let added = 0;
  let skipped = 0;
  for (const saved of manifest.sounds) {
    const bytes = entries[text(saved?.file)];
    // O nome de dentro do zip só serve para achar o conteúdo; o destino é gerado aqui.
    const extension = path.extname(text(saved?.file)).toLowerCase();
    const name = text(saved?.name, 120).trim();
    if (!bytes || !name || !AUDIO.includes(extension)) {
      skipped++;
      continue;
    }
    let repeated = false;
    for (const sound of config.sounds) {
      if (sound.name === name && (await sameContent(sound.path, bytes))) repeated = true;
    }
    if (repeated) {
      skipped++;
      continue;
    }
    const id = randomUUID();
    const destination = path.join(soundsDir, `${id}${extension}`);
    await writeFile(destination, bytes);
    const hotkey = safeHotkey(saved.hotkey);
    const hotkeyFree = hotkey !== config.settings.stopHotkey && !config.sounds.some((s) => s.hotkey === hotkey);
    config.sounds.push({
      id,
      name,
      path: destination,
      volume: Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : 1,
      hotkey: hotkeyFree ? hotkey : '',
      loop: saved.loop === true,
      categoryId: categoryIds.get(text(saved.categoryId)) ?? '',
      // A categoria só vale dentro da própria mesa.
      groupId:
        groupIds.get(text(saved.groupId))?.board === categoryIds.get(text(saved.categoryId))
          ? (groupIds.get(text(saved.groupId))?.id ?? '')
          : '',
      credit: text(saved.credit) || undefined,
      image: safeImage(saved.image),
    });
    added++;
  }
  return { added, skipped };
}
