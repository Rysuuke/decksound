// Abas, "Adicionar sons" e busca no Freesound. Compartilha o escopo global com renderer.ts.

const keyForm = $<HTMLFormElement>('key-form');
const searchPanel = $<HTMLDivElement>('search-panel');
const resultList = $<HTMLUListElement>('results');
const moreButton = $<HTMLButtonElement>('more');
const targetCategory = $<HTMLSelectElement>('target-category');

let lastSearch = { query: '', onlyFree: true, page: 1 };
let searchCount = 0;
let previewAudio: HTMLAudioElement | null = null;
let previewButton: HTMLButtonElement | null = null;

function errorText(error: unknown): string {
  return String(error).replace(/^.*?Error: (Error invoking remote method '[^']+': Error: )?/, '');
}

/** Para a audição de prévia, inclusive uma que ainda está carregando. */
function stopPreview(): void {
  if (previewAudio) {
    previewAudio.pause();
    previewAudio.removeAttribute('src');
    previewAudio.load(); // interrompe o download
    previewAudio = null;
  }
  if (previewButton) previewButton.textContent = 'Ouvir';
  previewButton = null;
}

// A prévia toca enquanto baixa, só onde você ouve, nunca no microfone virtual.
async function togglePreview(url: string, control: HTMLButtonElement): Promise<void> {
  const wasPlaying = previewButton === control;
  stopPreview();
  if (wasPlaying) return;
  const audio = new Audio();
  previewAudio = audio;
  previewButton = control;
  control.textContent = 'Carregando...';
  audio.onplaying = () => {
    if (previewAudio === audio) control.textContent = 'Parar';
  };
  audio.onended = () => {
    if (previewAudio === audio) stopPreview();
  };
  try {
    await audio.setSinkId(state.config.settings.monitorDeviceId);
    if (previewAudio !== audio) return;
    audio.src = url;
    await audio.play();
  } catch (error) {
    if (previewAudio !== audio) return;
    stopPreview();
    showStatus(`Não foi possível ouvir a prévia. ${errorText(error)}`);
  }
}

function createResult(result: FreesoundResult): HTMLLIElement {
  const listen = button('Ouvir', '', () => void togglePreview(result.previewUrl, listen));

  const info = document.createElement('div');
  info.className = 'info';
  const details = document.createElement('small');
  const seconds = Math.max(1, Math.round(result.duration));
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  details.textContent = `${time} · por ${result.author} · ${result.license}`;
  info.append(result.name, details);

  // Tamanho estimado pela taxa do MP3: cerca de 64 kbps (leve) e 128 kbps (alta).
  const addButtons = [false, true].map((highQuality) => {
    const megabytes = (result.duration * (highQuality ? 16_000 : 8_000)) / 1e6;
    const size = Math.max(0.1, megabytes).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    const label = `+ ${highQuality ? 'Alta' : 'Leve'} (≈${size} MB)`;
    const add = button(label, 'primary', async () => {
      addButtons.forEach((b) => (b.disabled = true));
      add.textContent = 'Baixando...';
      try {
        render(await api.freesoundAdd(result.id, targetCategory.value, highQuality));
        add.textContent = 'Adicionado';
      } catch (error) {
        addButtons.forEach((b) => (b.disabled = false));
        add.textContent = label;
        showStatus(errorText(error));
      }
    });
    return add;
  });

  const item = document.createElement('li');
  item.append(listen, info, ...addButtons);
  return item;
}

async function runSearch(append: boolean): Promise<void> {
  const mine = ++searchCount;
  const { query, onlyFree, page } = lastSearch;
  moreButton.hidden = true;
  if (!append) {
    stopPreview();
    resultList.replaceChildren();
  }
  showStatus('Buscando...');
  try {
    const { results, hasMore } = await api.freesoundSearch(query, page, onlyFree);
    if (mine !== searchCount) return; // chegou depois de uma busca mais nova
    resultList.append(...results.map(createResult));
    moreButton.hidden = !hasMore;
    showStatus(resultList.children.length ? '' : 'Nada encontrado. Tente outro termo em inglês.');
  } catch (error) {
    if (mine === searchCount) showStatus(errorText(error));
  }
}

function fillTargetCategory(): void {
  const selected = targetCategory.value || activeCategory;
  targetCategory.replaceChildren(new Option('Sem categoria', ''));
  for (const { id, name } of state.config.categories) targetCategory.add(new Option(name, id));
  targetCategory.value = state.config.categories.some((c) => c.id === selected) ? selected : '';
}

/** Mostra a busca ou o aviso de chave, e atualiza a situação da chave nas configurações. */
async function refreshKey(): Promise<void> {
  const hasKey = await api.freesoundHasKey();
  searchPanel.hidden = !hasKey;
  $('no-key').hidden = hasKey;
  $('remove-key').hidden = !hasKey;
  $('key-status').textContent = hasKey ? 'Chave salva. Para trocar, cole a nova.' : 'Nenhuma chave cadastrada.';
}

const VIEWS = { sounds: 'view-sounds', search: 'view-search', settings: 'view-settings' } as const;

async function showView(view: keyof typeof VIEWS): Promise<void> {
  for (const [name, tab] of Object.entries(VIEWS)) {
    $(`${name}-view`).hidden = name !== view;
    $(tab).classList.toggle('active', name === view);
  }
  if (view !== 'search') stopPreview();
  if (view === 'sounds') {
    render(state);
    return;
  }
  showStatus('');
  if (view === 'search') fillTargetCategory();
  await refreshKey();
}

for (const [name, tab] of Object.entries(VIEWS)) {
  $(tab).addEventListener('click', () => void showView(name as keyof typeof VIEWS));
}
$('go-settings').addEventListener('click', () => void showView('settings'));
$('stop').addEventListener('click', stopPreview);
$('key-page').addEventListener('click', () => void api.freesoundOpenKeyPage());
$('remove-key').addEventListener('click', async () => {
  if (!confirm('Remover a chave do Freesound deste computador?')) return;
  await api.freesoundRemoveKey();
  await refreshKey();
});

$('add-local').addEventListener('click', async () => {
  const before = state.config.sounds.length;
  render(await api.addSounds(targetCategory.value));
  const added = state.config.sounds.length - before;
  if (added) showStatus(added === 1 ? '1 som adicionado.' : `${added} sons adicionados.`);
});

keyForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>('key');
  showStatus('Conferindo a chave...');
  try {
    await api.freesoundSaveKey(input.value);
    input.value = '';
    await refreshKey();
    showStatus('Chave salva.');
  } catch (error) {
    showStatus(errorText(error));
  }
});

$('search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const query = $<HTMLInputElement>('query').value.trim();
  if (!query) return;
  lastSearch = { query, onlyFree: $<HTMLInputElement>('only-free').checked, page: 1 };
  void runSearch(false);
});

moreButton.addEventListener('click', () => {
  lastSearch.page++;
  void runSearch(true);
});
