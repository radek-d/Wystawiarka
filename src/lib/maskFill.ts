// Usuwanie zaznaczonego fragmentu zdjęcia (np. napisu) — przeniesione z wtyczki GaleriaAmazon (manual-fill.js).
// Piksele pod maską wypełniane są od krawędzi do środka średnią kolorów sąsiadów spoza maski.
type Pixels = { width: number; height: number; data: Uint8ClampedArray };

export function fillMaskedArea<T extends Pixels>(image: T, mask: Pixels): T {
  const { width, height, data } = image;
  const total = width * height;
  const pending = new Uint8Array(total);
  const queued = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < total; i++) pending[i] = mask.data[i * 4 + 3] > 0 ? 1 : 0;

  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (!pending[i]) continue;
      if (
        (x > 0 && !pending[i - 1]) ||
        (x + 1 < width && !pending[i + 1]) ||
        (y > 0 && !pending[i - width]) ||
        (y + 1 < height && !pending[i + width])
      ) {
        queue[tail++] = i;
        queued[i] = 1;
      }
    }
  }

  while (head < tail) {
    const i = queue[head++];
    const x = i % width;
    const y = (i - x) / width;
    let count = 0, red = 0, green = 0, blue = 0;
    if (x > 0 && !pending[i - 1]) {
      const p = (i - 1) * 4;
      red += data[p]; green += data[p + 1]; blue += data[p + 2]; count++;
    }
    if (x + 1 < width && !pending[i + 1]) {
      const p = (i + 1) * 4;
      red += data[p]; green += data[p + 1]; blue += data[p + 2]; count++;
    }
    if (y > 0 && !pending[i - width]) {
      const p = (i - width) * 4;
      red += data[p]; green += data[p + 1]; blue += data[p + 2]; count++;
    }
    if (y + 1 < height && !pending[i + width]) {
      const p = (i + width) * 4;
      red += data[p]; green += data[p + 1]; blue += data[p + 2]; count++;
    }
    if (!count) continue;
    const dst = i * 4;
    data[dst] = Math.round(red / count);
    data[dst + 1] = Math.round(green / count);
    data[dst + 2] = Math.round(blue / count);
    pending[i] = 0;
    if (x > 0) {
      const n = i - 1;
      if (pending[n] && !queued[n]) { queued[n] = 1; queue[tail++] = n; }
    }
    if (x + 1 < width) {
      const n = i + 1;
      if (pending[n] && !queued[n]) { queued[n] = 1; queue[tail++] = n; }
    }
    if (y > 0) {
      const n = i - width;
      if (pending[n] && !queued[n]) { queued[n] = 1; queue[tail++] = n; }
    }
    if (y + 1 < height) {
      const n = i + width;
      if (pending[n] && !queued[n]) { queued[n] = 1; queue[tail++] = n; }
    }
  }
  if (pending.some(Boolean)) throw new Error('Pozostaw fragment tła poza zaznaczeniem.');
  return image;
}
