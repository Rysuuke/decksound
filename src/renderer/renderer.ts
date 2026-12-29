interface Window { soundboard: SoundboardApi }
interface AudioContext { setSinkId(sinkId: string): Promise<void> }

const api = window.soundboard;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const grid = $<HTMLElement>('grid');
const statusLine = $<HTMLParagraphElement>('status');
const monitorSelect = $<HTMLSelectElement>('monitor');
const virtualSelect = $<HTMLSelectElement>('virtual');
const micSelect = $<HTMLSelectElement>('mic');
const captureDialog = $<HTMLDialogElement>('capture');
const stopHotkeyButton = $<HTMLButtonElement>('stop-hotkey');

const categoryBar = $<HTMLElement>('categories');

let state: AppState;
let activeCategory = ''; // '' = aba "Todos"

// ---------- Áudio ----------

// Um contexto por dispositivo: o que você ouve e o que vai para o microfone virtual.
const monitorContext = new AudioContext();
let virtualContext: AudioContext | null = null;
// Volume geral dos sons em cada saída.
const monitorMaster = monitorContext.createGain();
monitorMaster.connect(monitorContext.destination);
let virtualMaster: GainNode | null = null;
let micStream: MediaStream | null = null;

const buffers = new Map<string, Promise<AudioBuffer>>();
const playing = new Map<string, AudioBufferSourceNode[]>();
const playingGains = new Map<string, GainNode[]>(); // para mudar o volume durante a reprodução
let stopCount = 0;

function loadBuffer(id: string): Promise<AudioBuffer> {
  let buffer = buffers.get(id);
  if (!buffer) {
    buffer = api.readSound(id).then((bytes) => monitorContext.decodeAudioData(new Uint8Array(bytes).buffer));
    buffer.catch(() => buffers.delete(id));
    buffers.set(id, buffer);
  }
  return buffer;
}

function setPlaying(id: string, active: boolean): void {
  grid.querySelector(`[data-id="${CSS.escape(id)}"]`)?.classList.toggle('playing', active);
  api.reportPlaying([...playing.keys()]);
  // "Parar tudo" só aparece enquanto há som tocando.
  $('stop').hidden = playing.size === 0;
  $('stop').textContent = playing.size > 1 ? `Parar tudo (${playing.size})` : 'Parar tudo';
}

function stopSound(id: string): void {
  for (const source of playing.get(id) ?? []) {
    source.onended = null;
    source.stop();
  }
  playing.delete(id);
  setPlaying(id, false);
}

function stopAll(): void {
  stopCount++;
  for (const id of [...playing.keys()]) stopSound(id);
}

async function play(id: string): Promise<void> {
  const sound = state.config.sounds.find((s) => s.id === id);
  if (!sound) return;
  const stopCountAtStart = stopCount;
  try {
    const buffer = await loadBuffer(id);
    if (stopCount !== stopCountAtStart) return; // "Parar tudo" durante o carregamento
    // Som em loop: acionar de novo para. Som normal: reinicia.
    const stopOnly = sound.loop && playing.has(id);
    stopSound(id);
    if (stopOnly) return;

    const contexts = [monitorContext, virtualContext].filter((c): c is AudioContext => c !== null);
    const gains: GainNode[] = [];
    const sources = contexts.map((context) => {
      void context.resume();
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = sound.loop;
      const gain = context.createGain();
      gain.gain.value = sound.volume;
      gains.push(gain);
      source.connect(gain).connect(context === monitorContext ? monitorMaster : virtualMaster!);
      source.start();
      return source;
    });
    sources[0].onended = () => {
      playing.delete(id);
      setPlaying(id, false);
    };
    playing.set(id, sources);
    playingGains.set(id, gains);
    setPlaying(id, true);
  } catch (error) {
    showStatus(`Não foi possível tocar "${sound.name}". O arquivo foi movido ou está corrompido? (${error})`);
  }
}

async function applyDevices(): Promise<void> {
  const { monitorDeviceId, virtualDeviceId, micDeviceId } = state.config.settings;
  stopAll();
  micStream?.getTracks().forEach((track) => track.stop());
  micStream = null;
  micAlert.hidden = true;
  await virtualContext?.close();
  virtualContext = null;

  try {
    await monitorContext.setSinkId(monitorDeviceId);
  } catch {
    showStatus('O dispositivo onde você ouve não está disponível.');
  }

  if (!virtualDeviceId) return;
  const context = new AudioContext();
  try {
    await context.setSinkId(virtualDeviceId);
  } catch {
    await context.close();
    showStatus('O microfone virtual escolhido não está disponível.');
    return;
  }
  virtualMaster = context.createGain();
  virtualMaster.gain.value = state.config.settings.virtualVolume;
  virtualMaster.connect(context.destination);
  virtualContext = context;

  await openMic();
}

const micAlert = $<HTMLDivElement>('mic-alert');

/** Liga o seu microfone ao cabo virtual, sem interromper os sons que estão tocando. */
async function openMic(): Promise<void> {
  micStream?.getTracks().forEach((track) => track.stop());
  micStream = null;
  micAlert.hidden = true;
  const context = virtualContext;
  const { micDeviceId } = state.config.settings;
  if (!context || !micDeviceId) return;

  // Um aparelho recém-conectado pode falhar na primeira tentativa.
  for (const delay of [0, 800, 2000]) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: micDeviceId }, echoCancellation: false, autoGainControl: false },
      });
      context.createMediaStreamSource(micStream).connect(context.destination);
      // O microfone pode cair depois de aberto (cabo solto, outro programa).
      micStream.getAudioTracks()[0].addEventListener('ended', () => (micAlert.hidden = false));
      return;
    } catch {
      // tenta de novo
    }
  }
  micAlert.hidden = false;
}

// Trocas de dispositivo em sequência não podem se sobrepor.
let deviceQueue = Promise.resolve();
function queueApplyDevices(): void {
  deviceQueue = deviceQueue.then(applyDevices).catch((error) => showStatus(String(error)));
}

function fillSelect(
  select: HTMLSelectElement,
  devices: MediaDeviceInfo[],
  emptyLabel: string,
  selected: string,
): void {
  select.replaceChildren(new Option(emptyLabel, ''));
  for (const device of devices) {
    select.add(new Option(device.label || 'Dispositivo sem nome', device.deviceId));
  }
  if (selected && !devices.some((d) => d.deviceId === selected)) {
    select.add(new Option('Dispositivo desconectado', selected));
  }
  select.value = selected;
}

async function refreshDevices(): Promise<void> {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.deviceId !== 'default' && d.deviceId !== 'communications',
  );
  const outputs = devices.filter((d) => d.kind === 'audiooutput');
  // A saída do cabo virtual como "seu microfone" criaria um loop de áudio.
  const inputs = devices.filter((d) => d.kind === 'audioinput' && !/cable output/i.test(d.label));
  const { settings } = state.config;
  fillSelect(monitorSelect, outputs, 'Padrão do Windows', settings.monitorDeviceId);
  fillSelect(virtualSelect, outputs, 'Desligado', settings.virtualDeviceId);
  fillSelect(micSelect, inputs, 'Não enviar minha voz', settings.micDeviceId);
}

// ---------- Atalhos ----------

const NAMED_KEYS: Record<string, string> = {
  Space: 'Space', Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End',
  PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
};

function toAccelerator(event: KeyboardEvent): string | null {
  const { code } = event;
  let key = NAMED_KEYS[code];
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^Numpad\d$/.test(code)) key = `num${code.slice(6)}`;
  else if (/^F\d{1,2}$/.test(code)) key = code;
  if (!key) return null;

  // Uma tecla comum sozinha deixaria de funcionar nos outros programas.
  const standalone = /^F\d/.test(key) || key.startsWith('num');
  if (!standalone && !event.ctrlKey && !event.altKey) return null;

  const modifiers = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift'];
  return [...modifiers.filter(Boolean), key].join('+');
}

/** Devolve o atalho escolhido, '' para remover ou null se cancelado. */
async function captureHotkey(): Promise<string | null> {
  await api.suspendHotkeys(true);
  captureDialog.returnValue = '';
  captureDialog.showModal();

  let result: string | null = null;
  const onKey = (event: KeyboardEvent) => {
    event.preventDefault();
    if (event.code === 'Escape') captureDialog.close();
    else if (event.code === 'Backspace') {
      result = '';
      captureDialog.close();
    } else {
      const accelerator = toAccelerator(event);
      if (accelerator) {
        result = accelerator;
        captureDialog.close();
      }
    }
  };
  window.addEventListener('keydown', onKey, true);
  await new Promise((resolve) => captureDialog.addEventListener('close', resolve, { once: true }));
  window.removeEventListener('keydown', onKey, true);

  render(await api.suspendHotkeys(false));
  return result;
}

// ---------- Interface ----------

function showStatus(message: string): void {
  statusLine.textContent = message;
}

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.textContent = label;
  element.className = className;
  element.addEventListener('click', onClick);
  return element;
}

const ICONS = {

  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  chevron: 'M6 9l6 6 6-6',
  stop: 'M6 6h12v12H6z',
  loop: 'M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
};

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(namespace, 'path');
  shape.setAttribute('d', ICONS[name]);
  svg.append(shape);
  return svg;
}

function iconButton(name: keyof typeof ICONS, title: string, className: string, onClick: () => void) {
  const element = button('', className, onClick);
  element.append(icon(name));
  element.title = title;
  element.setAttribute('aria-label', title);
  return element;
}

// Cores para diferenciar as categorias nos botões.
const TAG_COLORS = ['#4fb3a5', '#e06c75', '#9cbf5a', '#c78bd6', '#6fa8dc', '#d9b44a'];

function categoryColor(id: string): string | undefined {
  const index = state.config.categories.findIndex((c) => c.id === id);
  return index < 0 ? undefined : TAG_COLORS[index % TAG_COLORS.length];
}

const expanded = new Set<string>(); // cartões com os ajustes abertos
const DRAG_TYPE = 'application/x-soundboard-sound';

/** Permite soltar um botão de som sobre o elemento. */
function acceptSounds(target: HTMLElement, onDrop: (id: string) => Promise<AppState>): void {
  target.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    target.classList.add('drop');
  });
  target.addEventListener('dragleave', () => target.classList.remove('drop'));
  target.addEventListener('drop', async (event) => {
    target.classList.remove('drop');
    const id = event.dataTransfer?.getData(DRAG_TYPE);
    if (!id) return;
    event.preventDefault();
    render(await onDrop(id));
  });
}

function createControls(sound: Sound, card: HTMLElement): HTMLElement {
  const volume = document.createElement('input');
  volume.type = 'range';
  volume.min = '0';
  volume.max = '100';
  volume.value = String(Math.round(sound.volume * 100));
  volume.title = 'Volume';
  // Ouve a mudança enquanto arrasta; salva ao soltar.
  volume.addEventListener('input', () => {
    for (const gain of playingGains.get(sound.id) ?? []) gain.gain.value = Number(volume.value) / 100;
  });
  volume.addEventListener('change', async () => {
    render(await api.updateSound(sound.id, { volume: Number(volume.value) / 100 }));
  });

  const loop = iconButton('loop', 'Tocar sem parar', '', async () => {
    const enabled = !sound.loop;
    // Vale também para o que já está tocando: desligar deixa o som terminar.
    for (const source of playing.get(sound.id) ?? []) source.loop = enabled;
    render(await api.updateSound(sound.id, { loop: enabled }));
  });
  loop.setAttribute('aria-pressed', String(sound.loop));

  const rename = iconButton('edit', 'Renomear', '', () => {
    editText(card.querySelector('.play')!, sound.name, (name) => api.updateSound(sound.id, { name }));
  });

  const remove = iconButton('trash', 'Remover', '', async () => {
    if (!confirm(`Remover "${sound.name}"? O arquivo de áudio não será apagado.`)) return;
    stopSound(sound.id);
    buffers.delete(sound.id);
    expanded.delete(sound.id);
    render(await api.removeSound(sound.id));
  });

  const row = document.createElement('div');
  row.className = 'row';
  row.append(loop, rename, remove);

  const hotkey = button(sound.hotkey || 'Definir atalho', 'hotkey', async () => {
    const accelerator = await captureHotkey();
    if (accelerator !== null) render(await api.updateSound(sound.id, { hotkey: accelerator }));
  });

  const controls = document.createElement('div');
  controls.className = 'controls';
  const photo = button(sound.image ? 'Trocar foto' : 'Adicionar foto', 'photo', async () => {
    render(await api.chooseImage(sound.id));
  });
  photo.prepend(icon('image'));

  controls.append(volume, row, hotkey, photo);
  if (sound.image) {
    controls.append(button('Remover foto', 'photo quiet', async () => render(await api.removeImage(sound.id))));
  }

  if (state.config.categories.length) {
    const category = document.createElement('select');
    category.title = 'Categoria';
    category.add(new Option('Sem categoria', ''));
    for (const { id, name } of state.config.categories) category.add(new Option(name, id));
    category.value = sound.categoryId;
    category.addEventListener('change', async () => {
      render(await api.updateSound(sound.id, { categoryId: category.value }));
    });
    controls.append(category);
  }
  return controls;
}

function createCard(sound: Sound): HTMLElement {
  const card = document.createElement('div');
  card.className = playing.has(sound.id) ? 'card playing' : 'card';
  card.dataset.id = sound.id;
  const color = categoryColor(sound.categoryId);
  if (color) card.style.setProperty('--tag', color);

  const playButton = button('', 'play', () => void play(sound.id));
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = sound.name;
  if (sound.image) {
    const picture = document.createElement('img');
    picture.src = sound.image;
    picture.alt = '';
    picture.draggable = false; // o arrasto é o do botão
    playButton.append(picture);
    card.classList.add('with-image');
  }
  playButton.append(name);
  playButton.title = sound.credit ? `${sound.name}\n${sound.credit}` : sound.name;
  playButton.draggable = true;
  playButton.addEventListener('dragstart', (event) => event.dataTransfer?.setData(DRAG_TYPE, sound.id));

  const badge = document.createElement('span');
  badge.className = 'badge';
  if (sound.loop) badge.append(icon('loop'));
  badge.append(sound.hotkey);

  const toggle = iconButton('chevron', 'Ajustes do som', 'corner toggle', () => {
    if (!expanded.delete(sound.id)) expanded.add(sound.id);
    render(state);
  });
  toggle.setAttribute('aria-expanded', String(expanded.has(sound.id)));

  const stop = iconButton('stop', 'Parar este som', 'corner stop', () => stopSound(sound.id));

  const pad = document.createElement('div');
  pad.className = 'pad';
  pad.append(playButton, badge, toggle, stop);
  card.append(pad);
  if (expanded.has(sound.id)) card.append(createControls(sound, card));

  acceptSounds(card, (dragged) => api.moveSound(dragged, sound.id));
  return card;
}

/** Troca um elemento por um campo de texto (o Electron não tem window.prompt). */
function editText(target: Element, value: string, save: (text: string) => Promise<AppState>): void {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value;
  let cancelled = false;
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') cancelled = true;
    if (event.key === 'Escape' || event.key === 'Enter') input.blur();
  });
  input.addEventListener('blur', async () => {
    render(cancelled ? state : await save(input.value));
  });
  target.replaceWith(input);
  input.focus();
  input.select();
}

// Não recria as abas: o segundo clique do duplo clique precisa cair no mesmo elemento.
function selectCategory(id: string): void {
  activeCategory = id;
  for (const tab of categoryBar.querySelectorAll<HTMLElement>('.tab')) {
    tab.classList.toggle('active', tab.dataset.category === id);
  }
  renderGrid();
}

/** Pergunta com os botões Confirmar e Cancelar. Esc também cancela. */
function askConfirm(message: string): Promise<boolean> {
  const dialog = $<HTMLDialogElement>('confirm');
  $('confirm-message').textContent = message;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}

function createTab({ id, name }: Category): HTMLElement {
  const tab = document.createElement('span');
  tab.className = id === activeCategory ? 'tab active' : 'tab';
  tab.dataset.category = id;
  const label = button(name, 'label', () => selectCategory(id));
  tab.append(label);
  if (!id) return tab; // "Todos" não pode ser renomeada nem excluída

  const color = categoryColor(id);
  if (color) tab.style.setProperty('--tag', color);
  // Arrastar um som até a aba muda a categoria dele.
  acceptSounds(tab, (dragged) => api.updateSound(dragged, { categoryId: id }));

  const rename = () => editText(tab, name, (text) => api.renameCategory(id, text));
  label.title = 'Clique duplo ou F2 para renomear';
  label.addEventListener('dblclick', rename);
  label.addEventListener('keydown', (event) => {
    if (event.key === 'F2') rename();
  });

  const remove = button('×', 'remove', async () => {
    if (!(await askConfirm(`Excluir a categoria "${name}"? Os sons continuam em "Todos".`))) return;
    if (activeCategory === id) activeCategory = '';
    render(await api.removeCategory(id));
  });
  remove.title = `Excluir a categoria ${name}`;
  remove.setAttribute('aria-label', remove.title);
  tab.append(remove);
  return tab;
}

function renderCategories(): void {
  const { categories } = state.config;
  const tabs = [{ id: '', name: 'Todos' }, ...categories].map(createTab);

  const add = button('+ Categoria', 'manage', () => {
    editText(add, '', async (name) => {
      const next = await api.addCategory(name);
      // Abre a categoria recém-criada.
      if (next.config.categories.length > categories.length) {
        activeCategory = next.config.categories.at(-1)!.id;
      }
      return next;
    });
  });
  categoryBar.replaceChildren(...tabs, add);
}

function renderGrid(): void {
  const visible = state.config.sounds.filter((s) => !activeCategory || s.categoryId === activeCategory);
  grid.replaceChildren(...visible.map(createCard));
  showStatus(
    state.failedHotkeys.length
      ? `Atalhos em uso por outro programa: ${state.failedHotkeys.join(', ')}`
      : visible.length || $('sounds-view').hidden ? '' : 'Nenhum som aqui. Use a aba "Adicionar sons".',
  );
}

function render(next: AppState): void {
  state = next;
  renderCategories();
  renderGrid();
  stopHotkeyButton.textContent = state.config.settings.stopHotkey || 'Definir atalho';
  syncSettings();
}

const monitorVolume = $<HTMLInputElement>('monitor-volume');
const virtualVolume = $<HTMLInputElement>('virtual-volume');
const closeToTray = $<HTMLInputElement>('close-to-tray');
const startWithWindows = $<HTMLInputElement>('start-with-windows');

/** Reflete a configuração salva nos controles e no volume geral. */
function syncSettings(): void {
  const { settings } = state.config;
  monitorVolume.value = String(Math.round(settings.monitorVolume * 100));
  virtualVolume.value = String(Math.round(settings.virtualVolume * 100));
  monitorMaster.gain.value = settings.monitorVolume;
  if (virtualMaster) virtualMaster.gain.value = settings.virtualVolume;
  closeToTray.checked = settings.closeToTray;
  startWithWindows.checked = state.startWithWindows === true;
  startWithWindows.disabled = state.startWithWindows === null;
  $('startup-hint').hidden = state.startWithWindows !== null;
}

function setupSettings(): void {
  // O volume muda enquanto o controle é arrastado e é salvo ao soltar.
  monitorVolume.addEventListener('input', () => (monitorMaster.gain.value = Number(monitorVolume.value) / 100));
  virtualVolume.addEventListener('input', () => {
    if (virtualMaster) virtualMaster.gain.value = Number(virtualVolume.value) / 100;
  });
  monitorVolume.addEventListener('change', async () => {
    render(await api.updateSettings({ monitorVolume: Number(monitorVolume.value) / 100 }));
  });
  virtualVolume.addEventListener('change', async () => {
    render(await api.updateSettings({ virtualVolume: Number(virtualVolume.value) / 100 }));
  });
  closeToTray.addEventListener('change', async () => {
    render(await api.updateSettings({ closeToTray: closeToTray.checked }));
  });
  startWithWindows.addEventListener('change', async () => {
    render(await api.setStartWithWindows(startWithWindows.checked));
  });
}

async function init(): Promise<void> {
  render(await api.getState());

  $('stop').addEventListener('click', stopAll);
  setupSettings();
  stopHotkeyButton.addEventListener('click', async () => {
    const accelerator = await captureHotkey();
    if (accelerator !== null) render(await api.updateSettings({ stopHotkey: accelerator }));
  });

  const selects = [
    [monitorSelect, 'monitorDeviceId'],
    [virtualSelect, 'virtualDeviceId'],
    [micSelect, 'micDeviceId'],
  ] as const;
  for (const [select, key] of selects) {
    select.addEventListener('change', async () => {
      render(await api.updateSettings({ [key]: select.value }));
      queueApplyDevices();
    });
  }

  api.onPlay((id) => void play(id));
  api.onStop(stopAll);
  api.onStopOne(stopSound);

  $('mic-retry').addEventListener('click', () => {
    deviceQueue = deviceQueue.then(openMic).catch((error) => showStatus(String(error)));
  });
  for (const [id, run] of [['backup-export', api.exportBackup], ['backup-import', api.importBackup]] as const) {
    const control = $<HTMLButtonElement>(id);
    control.addEventListener('click', async () => {
      control.disabled = true;
      const result = await run();
      control.disabled = false;
      render(result.state);
      $('backup-message').textContent = result.message;
    });
  }
  // Repetição marcada pelo celular: vale também para o som que já está tocando.
  api.onLoopChanged(async (id, loop) => {
    for (const source of playing.get(id) ?? []) source.loop = loop;
    render(await api.getState());
  });
  api.reportPlaying([]);

  // Sem uma permissão de áudio ativa, o navegador pode ocultar os nomes dos dispositivos.
  try {
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    probe.getTracks().forEach((track) => track.stop());
  } catch {
    // Sem microfone: a saída de áudio continua funcionando.
  }
  await refreshDevices();
  queueApplyDevices();
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    await refreshDevices();
    queueApplyDevices();
  });
}
void init();
