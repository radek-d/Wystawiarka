import { expect, it } from 'vitest';
import { fillEmpty } from './autoQueueHelpers';

it('fillEmpty uzupełnia tylko puste pola szkicu', () => {
  expect(fillEmpty(
    { title: 'Wpisany ręcznie', description: '', bullets: [], autoQueue: { state: 'running' } },
    { title: 'Z Amazon', description: 'Opis', bullets: ['a'], brand: null, images: ['x'] },
  )).toEqual({ title: 'Wpisany ręcznie', description: 'Opis', bullets: ['a'], autoQueue: { state: 'running' }, images: ['x'] });
});
