// Seção "Celular" das configurações. Compartilha o escopo global com renderer.ts.

const remoteEnabled = $<HTMLInputElement>('remote-enabled');
const remoteAddress = $<HTMLSelectElement>('remote-address');
let remoteInfo: RemoteInfo = { enabled: false, error: '', addresses: [] };

function showRemoteAddress(): void {
  const current = remoteInfo.addresses[remoteAddress.selectedIndex];
  if (!current) return;
  $<HTMLImageElement>('remote-qr').src = current.qr;
  $('remote-url').textContent = current.url;
}

function showRemote(info: RemoteInfo): void {
  remoteInfo = info;
  remoteEnabled.checked = info.enabled;
  $('remote-error').textContent = info.error;
  $('remote-pairing').hidden = !info.addresses.length;
  remoteAddress.replaceChildren(...info.addresses.map((a) => new Option(`${a.address} (${a.name})`, a.address)));
  $('remote-network').hidden = info.addresses.length < 2;
  showRemoteAddress();
}

remoteEnabled.addEventListener('change', async () => showRemote(await api.setRemoteEnabled(remoteEnabled.checked)));
remoteAddress.addEventListener('change', showRemoteAddress);
$('remote-reset').addEventListener('click', async () => {
  if (await askConfirm('Desconectar os celulares? Será preciso ler o QR code novo.')) showRemote(await api.resetRemote());
});
$('view-settings').addEventListener('click', async () => showRemote(await api.remoteInfo()));
