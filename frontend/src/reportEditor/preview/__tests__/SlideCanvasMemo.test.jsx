/**
 * SlideCanvas dimemo berdasarkan slide.hash (+ lebar, kunci master): respons
 * pratinjau baru dengan slide yang sama tidak menggambar ulang slide itu.
 */
import { describe, test, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import deckRes from '../../__fixtures__/deck.json';
import SlideCanvas, { mastersKeyFor, slideCanvasPropsEqual } from '../SlideCanvas';

const counter = vi.hoisted(() => ({ n: 0 }));

vi.mock('../elements/TextEl', async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    default: (props) => {
      counter.n += 1;
      return mod.default(props);
    },
  };
});

vi.mock('../../api', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, getReportAssetBlob: vi.fn(() => new Promise(() => {})) };
});

const deck = deckRes.deck;
const slide = deck.slides.find((s) => s.key === 'methodology');
const key = mastersKeyFor(deck);

describe('memo SlideCanvas', () => {
  test('hash sama → tidak dirender ulang; lebar berubah → dirender ulang', () => {
    counter.n = 0;
    const { rerender } = render(<SlideCanvas slide={slide} theme={deck.theme} chrome={deck.chrome} mastersKey={key} width={300} />);
    const first = counter.n;
    expect(first).toBeGreaterThan(0);

    const copy = JSON.parse(JSON.stringify(slide)); // objek baru, hash sama
    rerender(<SlideCanvas slide={copy} theme={{ ...deck.theme }} chrome={{ ...deck.chrome }} mastersKey={key} width={300} />);
    expect(counter.n).toBe(first);

    rerender(<SlideCanvas slide={copy} theme={deck.theme} chrome={deck.chrome} mastersKey={key} width={360} />);
    expect(counter.n).toBeGreaterThan(first);
  });

  test('hash berbeda atau chrome berbeda → dirender ulang', () => {
    const base = { slide, width: 300, mastersKey: key, measureOverflow: false };
    expect(slideCanvasPropsEqual(base, { ...base, slide: { ...slide } })).toBe(true);
    expect(slideCanvasPropsEqual(base, { ...base, slide: { ...slide, hash: 'lain' } })).toBe(false);
    expect(slideCanvasPropsEqual(base, { ...base, mastersKey: mastersKeyFor({ ...deck, chrome: { ...deck.chrome, footerText: null } }) })).toBe(false);
    expect(slideCanvasPropsEqual(base, { ...base, measureOverflow: true })).toBe(false);
    // huruf web selesai dimuat → ukur ulang luapan
    expect(slideCanvasPropsEqual({ ...base, measureKey: 0 }, { ...base, measureKey: 1 })).toBe(false);
  });
});
