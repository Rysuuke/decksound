// Janela para enquadrar uma imagem: arrastar posiciona, o controle aproxima ou afasta.

const cropDialog = $<HTMLDialogElement>('crop');
const cropCanvas = $<HTMLCanvasElement>('crop-canvas');
const cropZoom = $<HTMLInputElement>('crop-zoom');

let cropImage = new Image();
let cropX = 0; // deslocamento do centro da imagem em relação ao centro do quadro
let cropY = 0;

/** Escala em que a imagem cobre o quadro inteiro (zoom 100%). */
const coverScale = () => Math.max(cropCanvas.width / cropImage.width, cropCanvas.height / cropImage.height);

function drawCrop(): void {
  const scale = coverScale() * (Number(cropZoom.value) / 100);
  const width = cropImage.width * scale;
  const height = cropImage.height * scale;
  // A imagem não sai do quadro: se for maior, cobre; se for menor, fica dentro.
  const limitX = Math.abs(width - cropCanvas.width) / 2;
  const limitY = Math.abs(height - cropCanvas.height) / 2;
  cropX = Math.min(limitX, Math.max(-limitX, cropX));
  cropY = Math.min(limitY, Math.max(-limitY, cropY));

  const context = cropCanvas.getContext('2d')!;
  context.fillStyle = '#1c1c1a';
  context.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(cropImage, (cropCanvas.width - width) / 2 + cropX, (cropCanvas.height - height) / 2 + cropY, width, height);
}

/** Devolve a imagem enquadrada (JPEG no tamanho pedido) ou null se cancelado. */
async function cropPicture(source: string, width: number, height: number): Promise<string | null> {
  cropImage = new Image();
  cropImage.src = source;
  await cropImage.decode();
  cropCanvas.width = width;
  cropCanvas.height = height;
  cropCanvas.classList.toggle('wide', width > height);
  // Dá para afastar até a imagem inteira aparecer.
  const contain = Math.min(width / cropImage.width, height / cropImage.height);
  cropZoom.min = String(Math.floor((contain / coverScale()) * 100));
  cropZoom.value = '100';
  cropX = 0;
  cropY = 0;
  drawCrop();

  cropDialog.returnValue = '';
  cropDialog.showModal();
  await new Promise((resolve) => cropDialog.addEventListener('close', resolve, { once: true }));
  return cropDialog.returnValue === 'ok' ? cropCanvas.toDataURL('image/jpeg', 0.85) : null;
}

cropZoom.addEventListener('input', drawCrop);
cropCanvas.addEventListener('pointerdown', (event) => cropCanvas.setPointerCapture(event.pointerId));
cropCanvas.addEventListener('pointermove', (event) => {
  if (!cropCanvas.hasPointerCapture(event.pointerId)) return;
  const ratio = cropCanvas.width / cropCanvas.getBoundingClientRect().width;
  cropX += event.movementX * ratio;
  cropY += event.movementY * ratio;
  drawCrop();
});
cropCanvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  cropZoom.value = String(Number(cropZoom.value) - Math.sign(event.deltaY) * 8);
  drawCrop();
});
