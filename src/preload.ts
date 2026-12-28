import { contextBridge, ipcRenderer } from 'electron';

const api: SoundboardApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  addSounds: (categoryId) => ipcRenderer.invoke('sounds:add', categoryId),
  addCategory: (name) => ipcRenderer.invoke('categories:add', name),
  renameCategory: (id, name) => ipcRenderer.invoke('categories:rename', id, name),
  removeCategory: (id) => ipcRenderer.invoke('categories:remove', id),
  updateSound: (id, patch) => ipcRenderer.invoke('sounds:update', id, patch),
  removeSound: (id) => ipcRenderer.invoke('sounds:remove', id),
  chooseImage: (id) => ipcRenderer.invoke('sounds:choose-image', id),
  removeImage: (id) => ipcRenderer.invoke('sounds:remove-image', id),
  moveSound: (id, targetId) => ipcRenderer.invoke('sounds:move', id, targetId),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  readSound: (id) => ipcRenderer.invoke('sounds:read', id),
  suspendHotkeys: (suspended) => ipcRenderer.invoke('hotkeys:suspend', suspended),
  freesoundHasKey: () => ipcRenderer.invoke('freesound:has-key'),
  freesoundSaveKey: (key) => ipcRenderer.invoke('freesound:save-key', key),
  freesoundSearch: (query, page, onlyFree) => ipcRenderer.invoke('freesound:search', query, page, onlyFree),
  freesoundAdd: (id, categoryId, highQuality) => ipcRenderer.invoke('freesound:add', id, categoryId, highQuality),
  freesoundOpenKeyPage: () => ipcRenderer.invoke('freesound:open-key-page'),
  openVbCablePage: () => ipcRenderer.invoke('app:open-vbcable-page'),
  freesoundRemoveKey: () => ipcRenderer.invoke('freesound:remove-key'),
  setStartWithWindows: (enabled) => ipcRenderer.invoke('app:start-with-windows', enabled),
  onPlay: (callback) => ipcRenderer.on('play', (_event, id: string) => callback(id)),
  onStop: (callback) => ipcRenderer.on('stop', () => callback()),
};

contextBridge.exposeInMainWorld('soundboard', api);
