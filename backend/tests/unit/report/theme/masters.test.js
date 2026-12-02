/**
 * theme.js + masters.js — token tema, 7 master, indeks placeholder, aset merek
 * (theme §3–§4, §10.1; PLAN §3.7, §3.10).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  THEME, ASSETS_DIR, PUBLIC_ASSETS, assetPath, fontFace,
} = require('../../../../src/utils/report/theme/theme');
const {
  masterDefs, masterLayers, placeholderIndex, coverObjects, normChrome, placeholderSpecs, COVER_ADDRESS,
} = require('../../../../src/utils/report/theme/masters');
const { MASTER_NAMES, COVER_ORANGE, REPORT_ASSET_NAMES } = require('../../../../src/utils/report/contracts');
const { renderDots } = require('../../../../scripts/report/render-dot-background.cjs');

const CHROME = { footerText: 'PERIODE SURVEI: 16 – 19 NOVEMBER 2026', confidential: true, confidentialText: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' };

describe('THEME', () => {
  test('ukuran slide templat dan font', () => {
    expect(THEME.slide).toMatchObject({ w: 10.833, h: 7.5, emu: { w: 9906000, h: 6858000 } });
    expect(THEME.fonts).toEqual({ title: 'Franklin Gothic Medium', body: 'Calibri', cover: 'Helvetica' });
    expect(fontFace('title')).toBe('Franklin Gothic Medium');
    expect(fontFace('unknown')).toBe('Calibri');
    expect(THEME.colors.coverOrange).toBe(COVER_ORANGE);
    expect(Object.isFrozen(THEME.colors)).toBe(true);
  });

  test('tidak ada override tema & tidak ada cover-bg.jpg (PLAN C16)', () => {
    expect(THEME.assets).toEqual({ watermark: 'watermark-pc.png', dots: 'bg-dots.png', logo: 'populi-logo.png' });
    expect(fs.existsSync(path.join(ASSETS_DIR, 'cover-bg.jpg'))).toBe(false);
  });
});

describe('aset merek', () => {
  test('ketiga aset publik ada, PNG, dan namanya sesuai kontrak', () => {
    expect(Object.keys(PUBLIC_ASSETS).sort()).toEqual([...REPORT_ASSET_NAMES].sort());
    for (const a of Object.values(PUBLIC_ASSETS)) {
      const buf = fs.readFileSync(assetPath(a.file));
      expect(buf.slice(0, 4).toString('hex')).toBe('89504e47');
      expect(a.type).toBe('image/png');
    }
  });

  test('bg-dots.png yang di-commit = keluaran generator 150 dpi (deterministik)', () => {
    const committed = fs.readFileSync(assetPath(THEME.assets.dots));
    const { png, W, H } = renderDots(150);
    expect([W, H]).toEqual([1625, 1125]);
    expect(crypto.createHash('sha1').update(png).digest('hex')).toBe(crypto.createHash('sha1').update(committed).digest('hex'));
    expect(() => renderDots(96)).toThrow(/kelipatan/);
  });

  test('watermark = salinan byte templat (1983×1982 RGBA)', () => {
    const buf = fs.readFileSync(assetPath(THEME.assets.watermark));
    expect(buf.readUInt32BE(16)).toBe(1983);
    expect(buf.readUInt32BE(20)).toBe(1982);
    expect(buf[25]).toBe(6); // RGBA
  });
});

describe('masterDefs (deck.theme.masters)', () => {
  test('7 master dengan bentuk fixture WP0', () => {
    const m = masterDefs(THEME, CHROME);
    expect(Object.keys(m)).toEqual([...MASTER_NAMES]);
    for (const name of MASTER_NAMES) {
      expect(Object.keys(m[name])).toEqual(['background', 'watermark', 'confidential', 'footer', 'slideNumber', 'objects', 'placeholders']);
    }
    expect(m.PC_COVER).toMatchObject({ background: { color: 'FFFFFF' }, watermark: false, footer: false, slideNumber: false });
    expect(m.PC_CONTENT).toMatchObject({ background: { image: 'dots' }, watermark: true, footer: true, slideNumber: true, objects: [] });
    expect(Object.keys(m.PC_COVER.placeholders)).toEqual(['coverPeriod', 'coverTitle']);
    expect(Object.keys(m.PC_CONTENT.placeholders)).toEqual(['title', 'question', 'narrative']);
    expect(Object.keys(m.PC_CLOSING.placeholders)).toEqual(['title', 'contacts']);
    expect(m.PC_CONTENT.placeholders.title).toMatchObject({ box: { x: 0.692, y: 0.6, w: 9.54, h: 0.64 }, font: 'title', size: 28, bold: true });
  });

  test('objek sampul dibangun ulang (PLAN §3.10)', () => {
    const objs = coverObjects(THEME);
    expect(objs.map((o) => o.name)).toEqual(['Pita Alamat', 'Alamat', 'Kontak', 'Bilah Sisi 1', 'Bilah Sisi 2', 'Logo']);
    expect(objs[0]).toMatchObject({ type: 'shape', shape: 'rect', fill: 'F16022', box: { x: 0, y: 6.91, w: 10.833, h: 0.59 } });
    expect(objs[1].paras[0].runs[0].text).toBe(COVER_ADDRESS);
    expect(objs[3].fill).toBe('F16022');
    expect(objs[4].fill).toBe('E5E5E7');
    expect(objs[5]).toMatchObject({ type: 'image', asset: 'logo', box: { x: 0.54, y: 5.2, w: 2.55, h: 1.09 } });
  });

  test('footer & CONFIDENTIAL opsional', () => {
    const m = masterDefs(THEME, { footerText: null, confidential: false });
    expect(m.PC_CONTENT.footer).toBe(false);
    expect(m.PC_CONTENT.confidential).toBe(false);
    expect(normChrome({}).confidentialText).toBe('CONFIDENTIAL - TIDAK UNTUK PUBLIKASI');
    expect(normChrome({ footerText: '  ' }).footerText).toBeNull();
  });

  test('judul sampul tidak tebal di master (baris klien reguler; run membawa bold sendiri)', () => {
    expect(placeholderSpecs().PC_COVER.coverTitle.bold).toBe(false);
    expect(placeholderSpecs().PC_COVER.coverPeriod.bold).toBe(true);
  });
});

describe('masterLayers / placeholderIndex', () => {
  test('z-order non-sampul: watermark → CONFIDENTIAL → footer → placeholder', () => {
    const l = masterLayers(THEME, CHROME).PC_CONTENT.layers;
    expect(l.map((x) => (x.kind === 'element' ? x.el.name : `ph:${x.name}`)))
      .toEqual(['Watermark', 'Confidential', 'Footer Periode', 'ph:title', 'ph:question', 'ph:narrative']);
    expect(l[0].el.transparency).toBe(65);
    expect(l[2].el.paras[0].runs[0].text).toBe(CHROME.footerText);
  });

  test('idx = 100 + posisi, dihitung setelah chrome opsional', () => {
    expect(placeholderIndex(THEME, CHROME).PC_CONTENT).toEqual({ title: 103, question: 104, narrative: 105 });
    expect(placeholderIndex(THEME, { ...CHROME, footerText: null }).PC_CONTENT).toEqual({ title: 102, question: 103, narrative: 104 });
    expect(placeholderIndex(THEME, { footerText: null, confidential: false }).PC_CONTENT.title).toBe(101);
    // sampul: 6 objek + CONFIDENTIAL
    expect(placeholderIndex(THEME, CHROME).PC_COVER).toEqual({ coverPeriod: 107, coverTitle: 108 });
  });

  test('sampul tanpa nomor slide; lainnya FGM 12 FFC000', () => {
    const m = masterLayers(THEME, CHROME);
    expect(m.PC_COVER.slideNumber).toBeNull();
    expect(m.PC_TABLE.slideNumber).toMatchObject({ x: 9.724, y: 7.08, size: 12, color: 'FFC000', font: 'title' });
  });
});
