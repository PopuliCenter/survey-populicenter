/**
 * geometry.js — sumbu, geometri batang, kurung, penyebaran vertikal, label garis
 * (theme §8.2–§8.5).
 */
const {
  niceAxisMax, barChartGeometry, bracketBoxes, spreadVertically, planLineLabels, minBandHeight, estLegendWidth,
} = require('../../../../src/utils/report/theme/geometry');

describe('niceAxisMax', () => {
  test.each([[41.4, 45], [2, 10], [96, 100], [45, 45], [45.01, 50], [0, 10], [NaN, 10]])('%p → %p', (v, out) => {
    expect(niceAxisMax(v)).toBe(out);
  });
});

describe('barChartGeometry', () => {
  const region = { x: 0.9, y: 2.3, w: 9.0, h: 3.5 };
  const cats = ['Jauh meningkat', 'Sedikit meningkat', 'Sedikit menurun', 'Jauh menurun', 'Tidak tahu'];

  test('pecahan plotLayout dalam (0,1) dan bingkai di dalam slide', () => {
    for (const brackets of [false, true]) {
      const g = barChartGeometry({ region, categories: cats, seriesNames: ['A', 'B', 'C'], legendShown: true, brackets, catFontPt: 10 });
      for (const k of ['x', 'y', 'w', 'h']) {
        expect(g.plotLayout[k]).toBeGreaterThan(0);
        expect(g.plotLayout[k]).toBeLessThan(1);
      }
      expect(g.plotLayout.x + g.plotLayout.w).toBeLessThanOrEqual(1);
      expect(g.frame.x).toBeGreaterThanOrEqual(0);
      expect(g.frame.x + g.frame.w).toBeLessThanOrEqual(10.833);
      expect(g.plot.x).toBeCloseTo(Math.max(region.x + g.labelW + 0.05, 4.2), 6);
      expect(g.plot.w).toBe(brackets ? 3.0 : 3.6);
    }
  });

  test('legenda menambah ruang bawah; label panjang dibatasi 2,6 in', () => {
    const a = barChartGeometry({ region, categories: cats, legendShown: false });
    const b = barChartGeometry({ region, categories: cats, seriesNames: ['A', 'B'], legendShown: true });
    expect(b.plotLayout.h).toBeLessThan(a.plotLayout.h);
    const long = barChartGeometry({ region, categories: ['x'.repeat(200)] });
    expect(long.labelW).toBe(2.6);
  });

  test('panel (fill) memenuhi region', () => {
    const g = barChartGeometry({ region: { x: 0.5, y: 1.8, w: 4.85, h: 2.2 }, categories: ['Laki-laki', 'Perempuan'], fill: true, labelMax: 2.0 });
    expect(g.frame.x).toBeCloseTo(0.5, 6);
    expect(g.frame.x + g.frame.w).toBeCloseTo(0.5 + 4.85, 6);
  });

  test('minBandHeight', () => {
    expect(minBandHeight(1)).toBeCloseTo(0.18, 6);
    expect(minBandHeight(7)).toBeCloseTo(0.045 * 8.82, 6);
    expect(minBandHeight(1, 3, 10)).toBeCloseTo(0.5, 6);
  });

  test('estLegendWidth bertambah per seri', () => {
    expect(estLegendWidth(['Nov 26', 'Okt 26'], 9)).toBeGreaterThan(estLegendWidth(['Nov 26'], 9));
  });
});

describe('bracketBoxes', () => {
  test('y/h mengikuti pita kategori; x melewati batang terpanjang + 0,36', () => {
    const plot = { x: 4.2, y: 2.4, w: 3.0, h: 3.0 };
    const b = bracketBoxes({ plot, axisMax: 45, nCat: 5, from: 0, to: 1, maxValInGroup: 30 });
    const band = 0.6;
    expect(b.bracket.y).toBeCloseTo(2.4 + 0.12 * band, 6);
    expect(b.bracket.h).toBeCloseTo(band * 2 - 2 * 0.12 * band, 6);
    expect(b.bracket.x).toBeCloseTo(4.2 + 3.0 * (30 / 45) + 0.36, 6);
    expect(b.bracket.w).toBe(0.079);
    expect(b.sum.x).toBeCloseTo(b.bracket.x + 0.14, 6);
    expect(b.sum.y + b.sum.h / 2).toBeCloseTo(b.bracket.y + b.bracket.h / 2, 2);
  });
});

describe('spreadVertically', () => {
  test('tanpa tumpang tindih dan di dalam batas', () => {
    const ys = spreadVertically([{ y: 3.0, h: 0.2 }, { y: 3.05, h: 0.2 }, { y: 3.1, h: 0.2 }, { y: 6.0, h: 0.2 }], { minGap: 0.3, top: 2.0, bottom: 6.1 });
    const sorted = ys.slice().sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(0.3 - 1e-9);
    for (const y of ys) {
      expect(y - 0.1).toBeGreaterThanOrEqual(2.0 - 1e-9);
      expect(y + 0.1).toBeLessThanOrEqual(6.1 + 1e-9);
    }
    expect(spreadVertically([], { minGap: 0.3, top: 0, bottom: 1 })).toEqual([]);
  });

  test('urutan masukan dipertahankan', () => {
    const ys = spreadVertically([{ y: 5, h: 0 }, { y: 1, h: 0 }], { minGap: 0.5, top: 0, bottom: 10 });
    expect(ys).toEqual([5, 1]);
  });
});

describe('planLineLabels', () => {
  test('garis berjauhan sejajar → semua "t", titik terakhir "r"', () => {
    const r = planLineLabels({ values: [[80, 81, 82], [20, 21, 22]], axisMax: 100, plotH: 3, frameH: 3.5 });
    expect(r.pointPositions).toEqual([['t', 't', 'r'], ['t', 't', 'r']]);
    expect(r.lastDy).toEqual([0, 0]);
    expect(r.crowded).toBe(false);
  });

  test('garis bersilangan/berdekatan → label kedua ke bawah ("b")', () => {
    const r = planLineLabels({ values: [[50, 40, 52], [49, 60, 50]], axisMax: 70, plotH: 3, frameH: 3.5 });
    expect(r.pointPositions[0][0]).toBe('t');
    expect(r.pointPositions[1][0]).toBe('b');
    expect(r.pointPositions.map((row) => row[2])).toEqual(['r', 'r']);
    // titik terakhir berdekatan → disebar (dy ≠ 0 untuk minimal satu seri)
    expect(r.lastDy.some((d) => d !== 0)).toBe(true);
  });

  test('null dilewati; dimensi = seri × titik', () => {
    const r = planLineLabels({ values: [[null, 10, null], [5, null, 7]], axisMax: 20, plotH: 2, frameH: 2.5 });
    expect(r.pointPositions).toHaveLength(2);
    expect(r.pointPositions[0]).toHaveLength(3);
    expect(r.lastDy).toHaveLength(2);
  });
});
