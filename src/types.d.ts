interface Sound {
  id: string;
  name: string;
  path: string;
  volume: number; // 0 a 1
  hotkey: string; // accelerator do Electron, '' = sem atalho
  loop: boolean; // repete até ser parado
  categoryId: string; // mesa; '' = só em "Todos os sons"
  groupId?: string; // categoria dentro da mesa
  credit?: string; // autor e licença de sons baixados
  image?: string; // miniatura do botão, como data URL
}

interface FreesoundResult {
  id: number;
  name: string;
  author: string;
  license: string;
  duration: number; // segundos
  url: string;
  previewUrl: string; // MP3 leve, só para ouvir antes de adicionar
}

interface FreesoundPage {
  results: FreesoundResult[];
  hasMore: boolean;
}

interface Category {
  id: string;
  name: string;
  image?: string; // capa da mesa, como data URL
  groups?: Group[]; // categorias dentro da mesa
}

interface Group {
  id: string;
  name: string;
}

interface Settings {
  monitorDeviceId: string; // '' = saída padrão do Windows
  virtualDeviceId: string; // '' = não enviar para microfone virtual
  micDeviceId: string; // '' = não enviar a voz
  stopHotkey: string;
  monitorVolume: number; // 0 a 1
  virtualVolume: number; // 0 a 1, só os sons (a voz não muda)
  closeToTray: boolean;
  remoteEnabled: boolean; // controle pelo celular
  guideSeen: boolean; // o guia de primeiros passos já foi fechado
}

interface Config {
  sounds: Sound[];
  categories: Category[];
  settings: Settings;
}

interface AppState {
  config: Config;
  failedHotkeys: string[];
  startWithWindows: boolean | null; // null = indisponível fora do app instalado
}

interface RemoteInfo {
  enabled: boolean;
  error: string;
  addresses: Array<{ name: string; address: string; url: string; qr: string }>;
}

interface BackupResult {
  state: AppState;
  message: string; // '' = cancelado
}

interface SoundboardApi {
  exportBackup(): Promise<BackupResult>;
  importBackup(): Promise<BackupResult>;
  remoteInfo(): Promise<RemoteInfo>;
  setRemoteEnabled(enabled: boolean): Promise<RemoteInfo>;
  resetRemote(): Promise<RemoteInfo>;
  reportPlaying(ids: string[]): void;
  onStopOne(callback: (id: string) => void): void;
  onLoopChanged(callback: (id: string, loop: boolean) => void): void;
  getState(): Promise<AppState>;
  addSounds(categoryId: string): Promise<AppState>;
  updateSound(id: string, patch: Partial<Omit<Sound, 'id' | 'path'>>): Promise<AppState>;
  removeSound(id: string): Promise<AppState>;
  pickImage(): Promise<string | null>;
  setImage(id: string, image: string): Promise<AppState>;
  removeImage(id: string): Promise<AppState>;
  moveSound(id: string, targetId: string): Promise<AppState>;
  addCategory(name: string): Promise<AppState>;
  renameCategory(id: string, name: string): Promise<AppState>;
  removeCategory(id: string): Promise<AppState>;
  setCategoryImage(id: string, image: string): Promise<AppState>;
  addGroup(categoryId: string, name: string): Promise<AppState>;
  renameGroup(id: string, name: string): Promise<AppState>;
  removeGroup(id: string): Promise<AppState>;
  removeCategoryImage(id: string): Promise<AppState>;
  updateSettings(patch: Partial<Settings>): Promise<AppState>;
  readSound(id: string): Promise<Uint8Array>;
  suspendHotkeys(suspended: boolean): Promise<AppState>;
  freesoundHasKey(): Promise<boolean>;
  freesoundSaveKey(key: string): Promise<void>;
  freesoundSearch(query: string, page: number, onlyFree: boolean): Promise<FreesoundPage>;
  freesoundAdd(id: number, categoryId: string, highQuality: boolean): Promise<AppState>;
  freesoundOpenKeyPage(): Promise<void>;
  openVbCablePage(): Promise<void>;
  freesoundRemoveKey(): Promise<void>;
  setStartWithWindows(enabled: boolean): Promise<AppState>;
  onPlay(callback: (id: string) => void): void;
  onStop(callback: () => void): void;
}
