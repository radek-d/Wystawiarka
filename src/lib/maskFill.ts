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
  const neighbors = (i: number) => {
    const x = i % width;
    const y = Math.floor(i / width);
    return [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, y > 0 ? i - width : -1, y + 1 < height ? i + width : -1];
  };
  for (let i = 0; i < total; i++) {
    if (pending[i] && neighbors(i).some((n) => n >= 0 && !pending[n])) {
      queue[tail++] = i;
      queued[i] = 1;
    }
  }
  while (head < tail) {
    const i = queue[head++];
    const adjacent = neighbors(i);
    let count = 0, red = 0, green = 0, blue = 0;
    for (const n of adjacent) {
      if (n < 0 || pending[n]) continue;
      red += data[n * 4]; green += data[n * 4 + 1]; blue += data[n * 4 + 2]; count++;
    }
    if (!count) continue;
    data[i * 4] = Math.round(red / count);
    data[i * 4 + 1] = Math.round(green / count);
    data[i * 4 + 2] = Math.round(blue / count);
    pending[i] = 0;
    for (const n of adjacent) {
      if (n >= 0 && pending[n] && !queued[n]) {
        queued[n] = 1;
        queue[tail++] = n;
      }
    }
  }
  if (pending.some(Boolean)) throw new Error('Pozostaw fragment tła poza zaznaczeniem.');
  return image;
}
