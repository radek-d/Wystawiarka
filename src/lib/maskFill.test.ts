import { describe, expect, it } from 'vitest';
import { fillMaskedArea } from './maskFill';

const img = (w: number, h: number, rgb: [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { width: w, height: h, data };
};
const maskOf = (w: number, h: number, on: number[]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (const i of on) data[i * 4 + 3] = 255;
  return { width: w, height: h, data };
};

describe('fillMaskedArea', () => {
  it('zamalowuje zaznaczony napis kolorem otaczającego tła', () => {
    const p = img(5, 5, [200, 100, 50]);
    p.data.set([0, 0, 0, 255], 12 * 4); // czarny piksel napisu w środku
    p.data.set([0, 0, 0, 255], 13 * 4);
    fillMaskedArea(p, maskOf(5, 5, [12, 13]));
    expect([...p.data.slice(12 * 4, 12 * 4 + 3)]).toEqual([200, 100, 50]);
    expect([...p.data.slice(13 * 4, 13 * 4 + 3)]).toEqual([200, 100, 50]);
  });

  it('miesza kolory sąsiadów i nie zmienia pikseli poza maską', () => {
    const p = img(3, 1, [0, 0, 0]);
    p.data.set([100, 100, 100, 255], 0);
    p.data.set([200, 200, 200, 255], 8);
    fillMaskedArea(p, maskOf(3, 1, [1]));
    expect([...p.data.slice(4, 7)]).toEqual([150, 150, 150]);
    expect([...p.data.slice(0, 3)]).toEqual([100, 100, 100]);
  });

  it('odmawia, gdy zaznaczono całe zdjęcie (brak tła do wypełnienia)', () => {
    expect(() => fillMaskedArea(img(2, 2, [1, 1, 1]), maskOf(2, 2, [0, 1, 2, 3]))).toThrow(/tła/);
  });
});
