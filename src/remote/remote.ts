// Página aberta no celular: mostra os botões do PC e manda tocar.

interface Library {
  categories: Array<{ id: string; name: string; groups?: Array<{ id: string; name: string }> }>;
  sounds: Array<{ id: string; name: string; image?: string; categoryId: string; groupId?: string; loop: boolean }>;
}

const $ = (id: string) => document.getElementById(id)!;

// O código vem no endereço lido do QR code e fica guardado para as próximas visitas.
const token = location.hash.slice(1) || localStorage.getItem('token') || '';
if (token) localStorage.setItem('token', token);

let library: Library = { categories: [], sounds: [] };
let version = -1;
let playing = new Set<string>();
let category = '';
let group = '';

async function call(url: string, method = 'GET'): Promise<Response> {
  const response = await fetch(url, { method, headers: { 'X-Token': token }, signal: AbortSignal.timeout(4000) });
  if (response.status === 401) throw new Error('Acesso expirado. Leia o QR code de novo no PC.');
  if (!response.ok) throw new Error('O PC recusou o comando.');
  return response;
}

function paintPlaying(): void {
  for (const card of $('grid').querySelectorAll<HTMLElement>('.card')) {
    const active = playing.has(card.dataset.id!);
    card.classList.toggle('playing', active);
    card.querySelector<HTMLButtonElement>('.stop')!.disabled = !active;
  }
  $('stop-all').hidden = playing.size === 0;
}

function render(): void {
  if (category && !library.categories.some((c) => c.id === category)) category = '';

  const tabs = [{ id: '', name: 'Todos' }, ...library.categories].map(({ id, name }) => {
    const tab = document.createElement('button');
    tab.textContent = name;
    tab.className = id === category ? 'active' : '';
    tab.onclick = () => {
      category = id;
      group = '';
      render();
    };
    return tab;
  });
  $('tabs').replaceChildren(...(library.categories.length ? tabs : []));

  const groups = library.categories.find((c) => c.id === category)?.groups ?? [];
  if (!groups.some((g) => g.id === group)) group = '';
  $('groups').hidden = !groups.length;
  $('groups').replaceChildren(
    ...[{ id: '', name: 'Todas' }, ...groups].map(({ id, name }) => {
      const chip = document.createElement('button');
      chip.textContent = name;
      chip.className = id === group ? 'active' : '';
      chip.onclick = () => {
        group = id;
        render();
      };
      return chip;
    }),
  );

  const pads = library.sounds
    .filter((s) => (!category || s.categoryId === category) && (!group || s.groupId === group))
    .map((sound) => {
      const pad = document.createElement('button');
      pad.className = 'pad';
      if (sound.image) {
        const image = document.createElement('img');
        image.src = sound.image;
        image.alt = '';
        pad.append(image);
      }
      const name = document.createElement('span');
      name.textContent = sound.name;
      pad.append(name);
      pad.onclick = () => {
        navigator.vibrate?.(15);
        // Tocando em um som que já toca, ele para.
        void send(`/api/${playing.has(sound.id) ? 'stop' : 'play'}?id=${encodeURIComponent(sound.id)}`);
      };

      const loop = document.createElement('button');
      loop.textContent = '∞';
      loop.className = 'loop';
      loop.setAttribute('aria-label', `Repetir ${sound.name}`);
      loop.setAttribute('aria-pressed', String(sound.loop));
      loop.onclick = () => void send(`/api/loop?id=${encodeURIComponent(sound.id)}&on=${sound.loop ? 0 : 1}`);

      const stop = document.createElement('button');
      stop.textContent = '■';
      stop.className = 'stop';
      stop.setAttribute('aria-label', `Parar ${sound.name}`);
      stop.onclick = () => void send(`/api/stop?id=${encodeURIComponent(sound.id)}`);

      const controls = document.createElement('div');
      controls.className = 'controls';
      controls.append(loop, stop);

      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.id = sound.id;
      card.append(pad, controls);
      return card;
    });
  $('grid').replaceChildren(...pads);
  paintPlaying();
}

async function refresh(): Promise<void> {
  const status: { version: number; playing: string[] } = await (await call('/api/status')).json();
  if (status.version !== version) {
    library = await (await call('/api/library')).json();
    version = status.version;
    render();
  }
  playing = new Set(status.playing);
  paintPlaying();
  $('message').textContent = library.sounds.length ? '' : 'Nenhum som no DeckSound do PC.';
}

function showError(error: unknown): void {
  const known = error instanceof Error && error.name === 'Error';
  $('message').textContent = known ? (error as Error).message : 'Sem conexão com o PC. O DeckSound está aberto?';
}

async function send(url: string): Promise<void> {
  try {
    await call(url, 'POST');
    setTimeout(() => void refresh().catch(showError), 150);
  } catch (error) {
    showError(error);
  }
}

$('stop-all').onclick = () => void send('/api/stop-all');

// Consulta o PC uma vez por segundo enquanto a tela estiver visível.
async function poll(): Promise<void> {
  if (!document.hidden) await refresh().catch(showError);
  setTimeout(() => void poll(), 1000);
}

if (token) void poll();
else $('message').textContent = 'Leia o QR code que aparece no DeckSound do PC.';
