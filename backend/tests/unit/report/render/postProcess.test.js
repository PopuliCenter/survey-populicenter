/**
 * Post-processor PPTX (theme §11) pada XML sintetis tiruan keluaran pptxgenjs
 * 4.0.1 (tests/fixtures/report/xml). Transformasi string murni + driver JSZip
 * pada paket mini buatan tes (pptxgenjs tidak bisa jalan di VM Jest).
 */
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { SaxesParser } = require('saxes');
const {
  postProcessPptx, patchChartXml, patchSlideXml, normalizeParagraphs, countDuplicatePPr, dropEmptyPoints,
  planMediaDedupe, applyRelsRemap, chartPartsForSlide, seriesColor, seriesValues, findElement, pptxgenjsVersion, EMU_PER_IN,
} = require('../../../../src/utils/report/render/postProcess');

const XML_DIR = path.join(__dirname, '..', '..', '..', 'fixtures', 'report', 'xml');
const fx = (name) => fs.readFileSync(path.join(XML_DIR, name), 'utf8');

function wellFormed(xml) {
  const p = new SaxesParser();
  let err = null;
  p.on('error', (e) => { if (!err) err = e; });
  try { p.write(xml).close(); } catch (e) { if (!err) err = e; }
  return err ? String(err.message) : null;
}

const series = (xml) => xml.match(/<c:ser>[\s\S]*?<\/c:ser>/g);
const dLbls = (ser) => findElement(ser, 'c:dLbls').inner;

describe('findElement / pembacaan seri', () => {
  test('tidak tertukar antara <c:dLbls> dan <c:dLbl>', () => {
    const xml = '<x><c:dLbls><c:dLbl><c:idx val="0"/></c:dLbl><c:numFmt/></c:dLbls></x>';
    expect(findElement(xml, 'c:dLbl').inner).toBe('<c:idx val="0"/>');
    expect(findElement(xml, 'c:dLbls').inner).toMatch(/^<c:dLbl>/);
    expect(findElement(xml, 'c:numFmt')).toMatchObject({ inner: '' });
    expect(findElement(xml, 'c:none')).toBeNull();
  });

  test('warna seri & nilai cache', () => {
    const [s0, s1] = series(fx('bar-2ser.xml'));
    expect(seriesColor(s0)).toBe('404040');
    expect(seriesColor(s1)).toBe('FF9300');
    expect(seriesValues(s0)).toEqual([{ idx: 0, v: 9.5 }, { idx: 1, v: null }, { idx: 2, v: 40.5 }]);
  });
});

describe('patchChartXml — batang', () => {
  const plan = {
    kind: 'bar', series: [{ size: 6, bold: false, color: '000000' }, { size: 9, bold: true, color: '000000' }],
    boxed: false, pointPositions: null, lastPoint: null, hideBelow: null, blanks: 'gap', numFmt: '0.0',
  };
  const out = patchChartXml(fx('bar-2ser.xml'), plan);
  const [s0, s1] = series(out);

  test('(a) sz/b per seri hanya di seri itu; label tingkat grafik tidak disentuh', () => {
    expect(dLbls(s0)).toMatch(/<a:defRPr b="0" i="0" strike="noStrike" sz="600" u="none">/);
    expect(dLbls(s1)).toMatch(/<a:defRPr b="1" i="0" strike="noStrike" sz="900" u="none">/);
    const chartLevel = out.slice(out.lastIndexOf('</c:ser>'));
    expect(chartLevel).toMatch(/sz="700"/);
  });

  test('(f) titik kosong dibuang, ptCount tetap; (g) dispBlanksAs gap', () => {
    expect(out).not.toMatch(/<c:v><\/c:v>/);
    expect(seriesValues(s0)).toEqual([{ idx: 0, v: 9.5 }, { idx: 2, v: 40.5 }]);
    expect(findElement(s0, 'c:val').inner).toMatch(/<c:ptCount val="3"\/>/);
    expect(out).toMatch(/<c:dispBlanksAs val="gap"\/>/);
    expect(dropEmptyPoints('<c:ser>tanpa val</c:ser>')).toBe('<c:ser>tanpa val</c:ser>');
  });

  test('tanpa blanks → span dipertahankan; tanpa patch → XML sama', () => {
    expect(patchChartXml(fx('bar-2ser.xml'), { ...plan, blanks: null })).toMatch(/<c:dispBlanksAs val="span"\/>/);
    expect(patchChartXml(fx('bar-2ser.xml'), null)).toBe(fx('bar-2ser.xml'));
  });

  test('well-formed dan idempoten', () => {
    expect(wellFormed(out)).toBeNull();
    expect(patchChartXml(out, plan)).toBe(out);
  });

  test('<c:ser> tak tertutup → melempar (driver menangkap → PATCH_FAILED)', () => {
    expect(() => patchChartXml('<c:chart><c:ser><c:idx val="0"/></c:chart>', plan)).toThrow(/unterminated/);
  });
});

describe('patchChartXml — garis', () => {
  const plan = {
    kind: 'line',
    series: [{ size: 9, bold: false, color: '000000' }, { size: 9, bold: false, color: '000000' }],
    boxed: true,
    pointPositions: [['t', 'b', 'r'], ['b', 't', 'r']],
    lastPoint: { size: 11, bold: true, position: 'r', dy: [0, -0.05] },
    hideBelow: null,
    blanks: 'gap',
    numFmt: '0.0',
  };
  const out = patchChartXml(fx('line-2ser.xml'), plan);
  const [s0, s1] = series(out);

  test('(b) kotak label: isi putih + garis warna seri (2,25 pt)', () => {
    expect(dLbls(s0)).toMatch(/<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"\/><\/a:solidFill><a:ln w="28575"><a:solidFill><a:srgbClr val="00B0F0"\/>/);
    expect(dLbls(s1)).toMatch(/<a:ln w="28575"><a:solidFill><a:srgbClr val="C00000"\/>/);
    expect(dLbls(s0)).not.toMatch(/<c:spPr><a:solidFill><a:srgbClr val="00B0F0"\/><\/a:solidFill><\/c:spPr>/);
  });

  test('(c, d) dLbl disisipkan PERTAMA, urut idx naik, masing-masing dengan numFmt', () => {
    const d1 = dLbls(s1);
    expect(d1.startsWith('<c:dLbl>')).toBe(true);
    const idxs = [...d1.matchAll(/<c:dLbl><c:idx val="(\d+)"\/>/g)].map((m) => Number(m[1]));
    expect(idxs).toEqual([0, 2]);
    const labels = d1.match(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g);
    labels.forEach((l) => expect(l).toMatch(/<c:numFmt formatCode="0.0" sourceLinked="0"\/>/));
    expect(labels[0]).toMatch(/<c:dLblPos val="b"\/>/);
  });

  test('titik terakhir 11 pt tebal "r"; dy ≠ 0 → manualLayout tepat setelah idx', () => {
    const [last0] = dLbls(s0).match(/<c:dLbl><c:idx val="2"\/>[\s\S]*?<\/c:dLbl>/);
    expect(last0).toMatch(/sz="1100"/);
    expect(last0).toMatch(/b="1"/);
    expect(last0).toMatch(/<c:dLblPos val="r"\/>/);
    expect(last0).not.toMatch(/manualLayout/);
    const [last1] = dLbls(s1).match(/<c:dLbl><c:idx val="2"\/>[\s\S]*?<\/c:dLbl>/);
    expect(last1).toMatch(/^<c:dLbl><c:idx val="2"\/><c:layout><c:manualLayout><c:x val="0"\/><c:y val="-0.05"\/><\/c:manualLayout><\/c:layout><c:numFmt/);
  });

  test('titik kosong tidak mendapat dLbl (seri 0 titik 1)', () => {
    expect(dLbls(s0)).not.toMatch(/<c:idx val="1"\/>/);
  });

  test('well-formed dan idempoten', () => {
    expect(wellFormed(out)).toBeNull();
    expect(patchChartXml(out, plan)).toBe(out);
  });
});

describe('patchChartXml — matriks bertumpuk', () => {
  const plan = {
    kind: 'percentBar',
    series: [{ size: 9, bold: false, color: 'FFFFFF' }, { size: 9, bold: false, color: '000000' }, { size: 9, bold: false, color: 'FFFFFF' }],
    boxed: false, pointPositions: null, lastPoint: null, hideBelow: 3, blanks: 'gap', numFmt: '0.0',
  };
  const out = patchChartXml(fx('stacked-3ser.xml'), plan);
  const ss = series(out);

  test('(e) label nilai < 3,0 dihapus per titik', () => {
    expect(dLbls(ss[0])).toMatch(/^<c:dLbl><c:idx val="0"\/><c:delete val="1"\/><\/c:dLbl>/);
    expect(dLbls(ss[1])).not.toMatch(/<c:delete/);
    expect([...dLbls(ss[2]).matchAll(/<c:dLbl><c:idx val="(\d+)"\/><c:delete val="1"\/>/g)].map((m) => m[1])).toEqual(['0', '1']);
  });

  test('warna label per seri (putih di isian gelap)', () => {
    expect(dLbls(ss[0])).toMatch(/<a:defRPr[^>]*>(<a:solidFill><a:srgbClr val="FFFFFF"\/><\/a:solidFill>)/);
    expect(dLbls(ss[1])).toMatch(/<a:defRPr[^>]*>(<a:solidFill><a:srgbClr val="000000"\/><\/a:solidFill>)/);
    expect(wellFormed(out)).toBeNull();
  });
});

describe('patchSlideXml', () => {
  const xml = fx('slide-ph.xml');

  test('hanya <p:sp> dengan idx cocok yang dipindah (EMU dibulatkan)', () => {
    const box = { x: 1.249, y: 5.6, w: 8.426, h: 1.3 };
    const { xml: out, missed } = patchSlideXml(xml, [{ idx: 104, box }]);
    expect(missed).toEqual([]);
    const e = (v) => Math.round(v * EMU_PER_IN);
    expect(out).toContain(`<a:off x="${e(1.249)}" y="${e(5.6)}"/><a:ext cx="${e(8.426)}" cy="${e(1.3)}"/>`);
    expect(out).toContain('<a:off x="632765" y="548640"/>'); // idx 103 tetap
    expect(out).not.toContain('<a:off x="914400" y="1325880"/>');
    expect(wellFormed(out)).toBeNull();
  });

  test('idx tidak ada → dilaporkan (PATCH_FAILED di driver), XML tidak berubah', () => {
    const res = patchSlideXml(xml, [{ idx: 999, box: { x: 0, y: 0, w: 1, h: 1 } }]);
    expect(res.missed).toEqual([999]);
    expect(res.xml).toBe(xml);
    expect(patchSlideXml(xml, undefined)).toEqual({ xml, missed: [] });
  });
});

describe('normalizeParagraphs (satu <a:pPr> per paragraf)', () => {
  const bad = '<p:txBody><a:p><a:pPr algn="l"/><a:r><a:t>A</a:t></a:r><a:pPr algn="l"><a:buNone/></a:pPr><a:r><a:t>B</a:t></a:r></a:p><a:p><a:pPr algn="ctr"/><a:r><a:t>C</a:t></a:r></a:p></p:txBody>';

  test('pPr kedua dibuang, yang pertama dipertahankan; idempoten', () => {
    expect(countDuplicatePPr(bad)).toBe(1);
    const out = normalizeParagraphs(bad);
    expect(out).toBe('<p:txBody><a:p><a:pPr algn="l"/><a:r><a:t>A</a:t></a:r><a:r><a:t>B</a:t></a:r></a:p><a:p><a:pPr algn="ctr"/><a:r><a:t>C</a:t></a:r></a:p></p:txBody>');
    expect(countDuplicatePPr(out)).toBe(0);
    expect(normalizeParagraphs(out)).toBe(out);
  });

  test('paragraf tanpa pPr di awal tidak diberi/diambil pPr dari run', () => {
    const x = '<a:p><a:r><a:t>A</a:t></a:r><a:pPr algn="l"/><a:r><a:t>B</a:t></a:r></a:p>';
    expect(normalizeParagraphs(x)).toBe('<a:p><a:r><a:t>A</a:t></a:r><a:r><a:t>B</a:t></a:r></a:p>');
  });
});

describe('media & relasi', () => {
  test('planMediaDedupe: yang pertama per hash disimpan', () => {
    const { remap } = planMediaDedupe([
      { name: 'image-1-1.png', sha1: 'a' }, { name: 'image-2-1.png', sha1: 'b' }, { name: 'image-3-1.png', sha1: 'a' }, { name: 'image-4-1.png', sha1: 'a' },
    ]);
    expect(remap).toEqual({ 'image-3-1.png': 'image-1-1.png', 'image-4-1.png': 'image-1-1.png' });
    expect(planMediaDedupe([])).toEqual({ remap: {} });
  });

  test('applyRelsRemap hanya menulis ulang target media yang persis', () => {
    const rels = '<Relationships><Relationship Id="rId1" Target="../media/image-3-1.png"/><Relationship Id="rId2" Target="../media/image-3-10.png"/></Relationships>';
    expect(applyRelsRemap(rels, { 'image-3-1.png': 'image-1-1.png' }))
      .toBe('<Relationships><Relationship Id="rId1" Target="../media/image-1-1.png"/><Relationship Id="rId2" Target="../media/image-3-10.png"/></Relationships>');
  });

  test('chartPartsForSlide: nama pc-chart → bagian chart (target absolut atau relatif)', () => {
    expect(chartPartsForSlide(fx('slide-chart.xml'), fx('slide-chart.xml.rels'))).toEqual({ 'pc-chart:q:q-a:0': 'ppt/charts/chart1.xml' });
    const rel = fx('slide-chart.xml.rels').replace('/ppt/charts/chart1.xml', '../charts/chart7.xml');
    expect(chartPartsForSlide(fx('slide-chart.xml'), rel)).toEqual({ 'pc-chart:q:q-a:0': 'ppt/charts/chart7.xml' });
    expect(chartPartsForSlide(fx('slide-chart.xml'), '')).toEqual({});
  });
});

describe('postProcessPptx (driver JSZip)', () => {
  const PNG_A = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const PNG_B = Buffer.from('89504e470d0a1a0a0000000d4948445200000002000000020806000000', 'hex');

  async function miniPptx() {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    zip.file('ppt/slides/slide1.xml', fx('slide-chart.xml'));
    zip.file('ppt/slides/_rels/slide1.xml.rels', fx('slide-chart.xml.rels'));
    zip.file('ppt/slides/slide2.xml', fx('slide-ph.xml'));
    zip.file('ppt/slides/_rels/slide2.xml.rels', fx('slide-ph.xml.rels'));
    zip.file('ppt/charts/chart1.xml', fx('bar-2ser.xml'));
    zip.file('ppt/media/image-1-1.png', PNG_A);
    zip.file('ppt/media/image-2-1.png', PNG_A);
    zip.file('ppt/media/image-3-1.png', PNG_B);
    zip.file('ppt/slideLayouts/_rels/slideLayout2.xml.rels', '<Relationships><Relationship Id="rId1" Target="../media/image-2-1.png"/></Relationships>');
    return zip.generateAsync({ type: 'nodebuffer' });
  }

  const plan = {
    slides: [{ slideNo: 2, phOverrides: [{ idx: 104, box: { x: 1, y: 2, w: 3, h: 1 } }, { idx: 999, box: { x: 0, y: 0, w: 1, h: 1 } }] }],
    charts: {
      'pc-chart:q:q-a:0': { kind: 'bar', series: [{ size: 6, bold: false, color: '000000' }, { size: 9, bold: true, color: '000000' }], boxed: false, pointPositions: null, lastPoint: null, hideBelow: null, blanks: 'gap', numFmt: '0.0' },
      'pc-chart:hilang:0': { kind: 'bar', series: [] },
    },
    dedupeMedia: true,
    expectPptxgenjs: '4.0.',
  };

  test('menambal grafik & placeholder, melaporkan yang gagal, de-duplikasi media, kompres', async () => {
    const raw = await miniPptx();
    const { buffer, warnings, stats } = await postProcessPptx(raw, plan, { version: '4.0.1' });
    expect(buffer.slice(0, 2).toString('latin1')).toBe('PK');
    const zip = await JSZip.loadAsync(buffer);
    const chart = await zip.file('ppt/charts/chart1.xml').async('string');
    expect(chart).toMatch(/sz="900"/);
    expect(chart).toMatch(/<c:dispBlanksAs val="gap"\/>/);
    const slide2 = await zip.file('ppt/slides/slide2.xml').async('string');
    expect(slide2).toContain(`<a:off x="${EMU_PER_IN}" y="${2 * EMU_PER_IN}"/>`);
    expect(zip.file('ppt/media/image-2-1.png')).toBeNull();
    expect(zip.file('ppt/media/image-3-1.png')).not.toBeNull();
    const rels = await zip.file('ppt/slideLayouts/_rels/slideLayout2.xml.rels').async('string');
    expect(rels).toContain('../media/image-1-1.png');
    expect(stats).toMatchObject({ chartsPatched: 1, overridesApplied: 1, mediaRemoved: 1, skipped: false });
    expect(warnings.map((w) => w.code)).toEqual(['PATCH_FAILED', 'PATCH_FAILED']);
    expect(warnings[0].context).toMatchObject({ missed: [999] });
    expect(warnings[1].context).toMatchObject({ chart: 'pc-chart:hilang:0' });
  });

  test('versi pptxgenjs lain → tambalan dilewati (PATCH_SKIPPED_VERSION), dedupe tetap', async () => {
    const raw = await miniPptx();
    const issue = (code, params) => ({ code, level: 'warning', message: `pesan ${code}`, context: params });
    const { buffer, warnings, stats } = await postProcessPptx(raw, plan, { version: '4.1.0', issue });
    expect(stats.skipped).toBe(true);
    expect(warnings).toEqual([{ code: 'PATCH_SKIPPED_VERSION', level: 'warning', message: 'pesan PATCH_SKIPPED_VERSION', context: { version: '4.1.0', expected: '4.0.' } }]);
    const zip = await JSZip.loadAsync(buffer);
    expect(await zip.file('ppt/charts/chart1.xml').async('string')).toBe(fx('bar-2ser.xml'));
    expect(zip.file('ppt/media/image-2-1.png')).toBeNull();
  });

  test('buffer bukan zip → PATCH_FAILED dan buffer asli dikembalikan', async () => {
    const junk = Buffer.from('bukan pptx');
    const { buffer, warnings } = await postProcessPptx(junk, plan, { version: '4.0.1' });
    expect(buffer).toBe(junk);
    expect(warnings.map((w) => w.code)).toEqual(['PATCH_FAILED']);
  });

  test('versi pptxgenjs terpasang = 4.0.1 (dipatok di package.json)', () => {
    expect(pptxgenjsVersion()).toBe('4.0.1');
  });
});
