// Guia de primeiros passos. Compartilha o escopo global com renderer.ts.

const guide = $<HTMLDialogElement>('guide');
const guideSteps = [...guide.querySelectorAll<HTMLElement>('.step')];
let guideStep = 0;

function showGuideStep(index: number): void {
  guideStep = index;
  guideSteps.forEach((step, i) => (step.hidden = i !== index));
  $('guide-count').textContent = `Passo ${index + 1} de ${guideSteps.length}`;
  $('guide-back').hidden = index === 0;
  $('guide-next').textContent = index === guideSteps.length - 1 ? 'Começar' : 'Próximo';
}

function openGuide(): void {
  showGuideStep(0);
  if (!guide.open) guide.showModal();
  $('guide-next').focus();
}

$('help').addEventListener('click', openGuide);
$('guide-close').addEventListener('click', () => guide.close());
$('guide-back').addEventListener('click', () => showGuideStep(guideStep - 1));
$('guide-next').addEventListener('click', () => {
  if (guideStep === guideSteps.length - 1) guide.close();
  else showGuideStep(guideStep + 1);
});
$('guide-vbcable').addEventListener('click', () => void api.openVbCablePage());
$('guide-freesound').addEventListener('click', () => void api.freesoundOpenKeyPage());

// Fechar de qualquer forma (botão ou Esc) impede que o guia volte sozinho.
guide.addEventListener('close', async () => render(await api.updateSettings({ guideSeen: true })));

void api.getState().then(({ config }) => {
  if (!config.settings.guideSeen) openGuide();
});
