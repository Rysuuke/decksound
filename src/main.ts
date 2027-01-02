import { app, BrowserWindow, dialog, globalShortcut, ipcMain, session, shell, Menu, nativeImage, Tray } from 'electron';
import * as freesound from './freesound';
import * as remote from './remote';
import * as backup from './backup';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';

const configPath = () => path.join(app.getPath('userData'), 'config.json');

let win: BrowserWindow | null = null;
let config: Config;
let failedHotkeys: string[] = [];

function defaultConfig(): Config {
  return {
    sounds: [],
    categories: [],
    settings: { monitorDeviceId: '', virtualDeviceId: '', micDeviceId: '', stopHotkey: '', monitorVolume: 1, virtualVolume: 1, closeToTray: false, guideSeen: false, remoteEnabled: false },
  };
}

function loadConfig(): Config {
  const file = configPath();
  if (!existsSync(file)) return defaultConfig();
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(data.sounds)) throw new Error('formato inválido');
    return {
      // Configurações da versão anterior não têm loop nem categorias.
      sounds: data.sounds.map((s: Sound) => ({ ...s, loop: s.loop ?? false, categoryId: s.categoryId ?? '' })),
      categories: data.categories ?? [],
      settings: { ...defaultConfig().settings, ...data.settings },
    };
  } catch (error) {
    // Guarda o arquivo com problema para não sobrescrever a lista de sons do usuário.
    const backup = `${file}.corrompido-${Date.now()}`;
    renameSync(file, backup);
    dialog.showErrorBox('Configuração inválida', `O arquivo foi preservado em:\n${backup}\n\n${error}`);
    return defaultConfig();
  }
}

function saveConfig(): void {
  const file = configPath();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(config, null, 2));
  renameSync(`${file}.tmp`, file);
}

function registerHotkeys(): void {
  globalShortcut.unregisterAll();
  failedHotkeys = [];

  const register = (accelerator: string, action: () => void) => {
    if (!accelerator) return;
    try {
      if (!globalShortcut.register(accelerator, action)) failedHotkeys.push(accelerator);
    } catch {
      failedHotkeys.push(accelerator);
    }
  };

  register(config.settings.stopHotkey, () => win?.webContents.send('stop'));
  for (const sound of config.sounds) {
    register(sound.hotkey, () => win?.webContents.send('play', sound.id));
  }
}

const state = (): AppState => ({
  config,
  failedHotkeys,
  // Fora do app instalado, o Windows registraria o electron.exe de desenvolvimento.
  startWithWindows: app.isPackaged ? app.getLoginItemSettings().openAtLogin : null,
});

let tray: Tray | null = null;
let quitting = false;

function showWindow(): void {
  if (win?.isMinimized()) win.restore();
  win?.show();
  win?.focus();
}

/** O mesmo ícone do app, reduzido para a bandeja. */
const trayImage = () =>
  nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png')).resize({ width: 32, height: 32 });

function updateTray(): void {
  if (!config.settings.closeToTray) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (tray) return;
  tray = new Tray(trayImage());
  tray.setToolTip('DeckSound');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir', click: showWindow },
      { label: 'Parar tudo', click: () => win?.webContents.send('stop') },
      { type: 'separator' },
      { label: 'Sair', click: () => app.quit() },
    ]),
  );
  tray.on('click', showWindow);
}

/** Aceita só o JPEG gerado pela janela de ajuste. */
const isPicture = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string' && value.length < maxLength && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value);

/** O destino de um som pode ser uma mesa ou uma categoria dentro dela. */
function locate(target: string): { categoryId: string; groupId: string } {
  for (const board of config.categories) {
    if (board.id === target) return { categoryId: board.id, groupId: '' };
    if (board.groups?.some((g) => g.id === target)) return { categoryId: board.id, groupId: target };
  }
  return { categoryId: '', groupId: '' };
}

// Estado consultado pelo celular.
let libraryVersion = Date.now();
let playingIds: string[] = [];

const remoteHost: remote.RemoteHost = {
  version: () => libraryVersion,
  playing: () => playingIds,
  // Sem caminhos de arquivo: o celular só precisa do que aparece no botão.
  library: () => ({
    categories: config.categories.map(({ id, name, groups }) => ({ id, name, groups })), // sem as capas
    sounds: config.sounds.map(({ id, name, image, categoryId, groupId, loop }) => ({ id, name, image, categoryId, groupId, loop })),
  }),
  play: (id) => win?.webContents.send('play', id),
  stop: (id) => win?.webContents.send('stop-one', id),
  stopAll: () => win?.webContents.send('stop'),
  setLoop: (id, loop) => {
    const sound = config.sounds.find((s) => s.id === id);
    if (!sound) return;
    sound.loop = loop;
    commit();
    win?.webContents.send('loop-changed', id, loop);
  },
};

function commit(): AppState {
  libraryVersion++;
  saveConfig();
  registerHotkeys();
  return state();
}

/** Um atalho pertence a uma única ação: remove o atalho de quem o usava antes. */
function releaseHotkey(accelerator: string): void {
  if (!accelerator) return;
  if (config.settings.stopHotkey === accelerator) config.settings.stopHotkey = '';
  for (const sound of config.sounds) {
    if (sound.hotkey === accelerator) sound.hotkey = '';
  }
}

function setupIpc(): void {
  ipcMain.handle('state:get', () => state());

  ipcMain.on('playing:changed', (_event, ids: unknown) => {
    if (Array.isArray(ids)) playingIds = ids.filter((id) => typeof id === 'string');
  });
  const BACKUP_FILTERS = [{ name: 'Backup do DeckSound', extensions: ['decksound'] }];
  const plural = (n: number) => (n === 1 ? '1 som' : `${n} sons`);

  ipcMain.handle('backup:export', async (): Promise<BackupResult> => {
    const date = new Date().toISOString().slice(0, 10);
    const target = await dialog.showSaveDialog(win!, {
      title: 'Exportar backup',
      defaultPath: path.join(app.getPath('documents'), `DeckSound-${date}.decksound`),
      filters: BACKUP_FILTERS,
    });
    if (!target.filePath) return { state: state(), message: '' };
    try {
      const { exported, missing } = await backup.exportTo(target.filePath, config);
      const warning = missing.length ? ` Ficaram de fora (arquivo não encontrado): ${missing.join(', ')}.` : '';
      return { state: state(), message: `Backup salvo com ${plural(exported)}.${warning}` };
    } catch (error) {
      return { state: state(), message: `Não foi possível exportar. ${(error as Error).message}` };
    }
  });

  ipcMain.handle('backup:import', async (): Promise<BackupResult> => {
    const source = await dialog.showOpenDialog(win!, {
      title: 'Importar backup',
      properties: ['openFile'],
      filters: BACKUP_FILTERS,
    });
    if (!source.filePaths[0]) return { state: state(), message: '' };
    try {
      const { added, skipped } = await backup.importFrom(source.filePaths[0], config);
      const ignored = skipped ? ` Ignorados (repetidos ou inválidos): ${skipped}.` : '';
      return { state: commit(), message: `Importado: ${plural(added)}.${ignored}` };
    } catch (error) {
      return { state: commit(), message: `Não foi possível importar. ${(error as Error).message}` };
    }
  });

  ipcMain.handle('remote:info', () => remote.info(config.settings.remoteEnabled));
  ipcMain.handle('remote:set-enabled', async (_event, enabled: boolean) => {
    config.settings.remoteEnabled = enabled === true;
    saveConfig();
    if (config.settings.remoteEnabled) await remote.start(remoteHost);
    else remote.stop();
    return remote.info(config.settings.remoteEnabled);
  });
  ipcMain.handle('remote:reset', () => {
    remote.resetToken();
    return remote.info(config.settings.remoteEnabled);
  });

  ipcMain.handle('categories:add', (_event, name: string) => {
    if (name.trim()) config.categories.push({ id: randomUUID(), name: name.trim() });
    return commit();
  });

  ipcMain.handle('categories:rename', (_event, id: string, name: string) => {
    const category = config.categories.find((c) => c.id === id);
    if (category && name.trim()) category.name = name.trim();
    return commit();
  });

  // Excluir uma categoria mantém os sons, que ficam sem categoria.
  ipcMain.handle('categories:remove', (_event, id: string) => {
    config.categories = config.categories.filter((c) => c.id !== id);
    for (const sound of config.sounds) {
      if (sound.categoryId === id) Object.assign(sound, { categoryId: '', groupId: '' });
    }
    return commit();
  });

  ipcMain.handle('sounds:add', async (_event, categoryId: string) => {
    const result = await dialog.showOpenDialog(win!, {
      title: 'Adicionar sons',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Áudio', extensions: ['mp3', 'wav', 'ogg'] }],
    });
    for (const file of result.filePaths) {
      config.sounds.push({
        id: randomUUID(),
        name: path.parse(file).name,
        path: file,
        volume: 1,
        hotkey: '',
        loop: false,
        ...locate(categoryId),
      });
    }
    return commit();
  });

  ipcMain.handle('app:start-with-windows', (_event, enabled: boolean) => {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: enabled === true });
    return state();
  });
  ipcMain.handle('app:open-vbcable-page', () => shell.openExternal('https://vb-audio.com/Cable/'));
  ipcMain.handle('freesound:remove-key', () => freesound.removeKey());
  ipcMain.handle('freesound:has-key', () => freesound.hasKey());
  ipcMain.handle('freesound:save-key', (_event, key: string) => freesound.saveKey(key));
  ipcMain.handle('freesound:search', (_event, query: string, page: number, onlyFree: boolean) =>
    freesound.search(query, page, onlyFree),
  );
  ipcMain.handle('freesound:open-key-page', () => shell.openExternal('https://freesound.org/apiv2/apply'));
  ipcMain.handle('freesound:add', async (_event, id: number, categoryId: string, highQuality: boolean) => {
    const downloaded = await freesound.download(id, highQuality);
    config.sounds.push({
      id: randomUUID(),
      ...downloaded,
      volume: 1,
      hotkey: '',
      loop: false,
      ...locate(categoryId),
    });
    return commit();
  });

  ipcMain.handle('sounds:update', (_event, id: string, patch: Partial<Sound>) => {
    const sound = config.sounds.find((s) => s.id === id);
    if (!sound) return state();
    if (typeof patch.name === 'string' && patch.name.trim()) sound.name = patch.name.trim();
    if (Number.isFinite(patch.volume)) sound.volume = Math.min(1, Math.max(0, patch.volume!));
    if (typeof patch.loop === 'boolean') sound.loop = patch.loop;
    if (typeof patch.categoryId === 'string') Object.assign(sound, locate(patch.categoryId));
    if (typeof patch.hotkey === 'string') {
      releaseHotkey(patch.hotkey);
      sound.hotkey = patch.hotkey;
    }
    return commit();
  });

  // O som arrastado assume a posição do som onde foi solto.
  ipcMain.handle('sounds:move', (_event, id: string, targetId: string) => {
    const from = config.sounds.findIndex((s) => s.id === id);
    const to = config.sounds.findIndex((s) => s.id === targetId);
    if (from < 0 || to < 0 || from === to) return state();
    config.sounds.splice(to, 0, ...config.sounds.splice(from, 1));
    return commit();
  });

  // Devolve a imagem escolhida para a janela de ajuste, já reduzida.
  ipcMain.handle('images:pick', async () => {
    const result = await dialog.showOpenDialog(win!, {
      title: 'Escolher imagem',
      properties: ['openFile'],
      filters: [{ name: 'Imagem', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (!result.filePaths[0]) return null;
    let image = nativeImage.createFromPath(result.filePaths[0]);
    if (image.isEmpty()) {
      dialog.showErrorBox('Imagem inválida', 'Não foi possível ler essa imagem. Use um arquivo PNG ou JPG.');
      return null;
    }
    const { width, height } = image.getSize();
    if (Math.max(width, height) > 2000) {
      image = image.resize(width > height ? { width: 2000, quality: 'best' } : { height: 2000, quality: 'best' });
    }
    return image.toDataURL();
  });

  ipcMain.handle('sounds:set-image', (_event, id: string, image: unknown) => {
    const sound = config.sounds.find((s) => s.id === id);
    if (!sound || !isPicture(image, 200_000)) return state();
    sound.image = image;
    return commit();
  });

  ipcMain.handle('categories:set-image', (_event, id: string, image: unknown) => {
    const board = config.categories.find((c) => c.id === id);
    if (!board || !isPicture(image, 800_000)) return state();
    board.image = image;
    return commit();
  });

  ipcMain.handle('groups:add', (_event, boardId: string, name: string) => {
    const board = config.categories.find((c) => c.id === boardId);
    if (board && name.trim()) (board.groups ??= []).push({ id: randomUUID(), name: name.trim() });
    return commit();
  });

  ipcMain.handle('groups:rename', (_event, id: string, name: string) => {
    const group = config.categories.flatMap((c) => c.groups ?? []).find((g) => g.id === id);
    if (group && name.trim()) group.name = name.trim();
    return commit();
  });

  // Excluir uma categoria mantém os sons na mesa.
  ipcMain.handle('groups:remove', (_event, id: string) => {
    for (const board of config.categories) board.groups = board.groups?.filter((g) => g.id !== id);
    for (const sound of config.sounds) if (sound.groupId === id) sound.groupId = '';
    return commit();
  });

  ipcMain.handle('categories:remove-image', (_event, id: string) => {
    const category = config.categories.find((c) => c.id === id);
    if (category) delete category.image;
    return commit();
  });

  ipcMain.handle('sounds:remove-image', (_event, id: string) => {
    const sound = config.sounds.find((s) => s.id === id);
    if (sound) delete sound.image;
    return commit();
  });

  ipcMain.handle('sounds:remove', (_event, id: string) => {
    config.sounds = config.sounds.filter((s) => s.id !== id);
    return commit();
  });

  // Recebe o id, nunca um caminho: a interface só lê arquivos que o usuário adicionou.
  ipcMain.handle('sounds:read', (_event, id: string) => {
    const sound = config.sounds.find((s) => s.id === id);
    if (!sound) throw new Error('Som não encontrado');
    return readFile(sound.path);
  });

  ipcMain.handle('settings:update', (_event, patch: Partial<Settings>) => {
    for (const key of ['monitorDeviceId', 'virtualDeviceId', 'micDeviceId'] as const) {
      if (typeof patch[key] === 'string') config.settings[key] = patch[key];
    }
    for (const key of ['monitorVolume', 'virtualVolume'] as const) {
      if (Number.isFinite(patch[key])) config.settings[key] = Math.min(1, Math.max(0, patch[key]!));
    }
    if (typeof patch.guideSeen === 'boolean') config.settings.guideSeen = patch.guideSeen;
    if (typeof patch.closeToTray === 'boolean') {
      config.settings.closeToTray = patch.closeToTray;
      updateTray();
    }
    if (typeof patch.stopHotkey === 'string') {
      releaseHotkey(patch.stopHotkey);
      config.settings.stopHotkey = patch.stopHotkey;
    }
    return commit();
  });

  // Durante a captura de um atalho, os atalhos globais não podem interceptar as teclas.
  ipcMain.handle('hotkeys:suspend', (_event, suspended: boolean) => {
    if (suspended) globalShortcut.unregisterAll();
    else registerHotkeys();
    return state();
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 900,
    height: 650,
    minWidth: 560,
    minHeight: 400,
    autoHideMenuBar: true,
    backgroundColor: '#121211',
    show: false, // aparece só com a tela desenhada, sem o intervalo preto
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false, // o áudio precisa responder com a janela minimizada
    },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('close', (event) => {
    if (quitting || !config.settings.closeToTray) return;
    event.preventDefault();
    win?.hide();
  });
  win.on('closed', () => (win = null));
  win.once('ready-to-show', () => win?.show());
  win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
}

// Uma segunda instância disputaria os atalhos e o arquivo de configuração.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => (quitting = true));

  app.whenReady().then(() => {
    const allowed = ['media', 'speaker-selection'];
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(allowed.includes(permission)),
    );
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.includes(permission));

    config = loadConfig();
    setupIpc();
    createWindow();
    registerHotkeys();
    updateTray();
    if (config.settings.remoteEnabled) void remote.start(remoteHost);
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
