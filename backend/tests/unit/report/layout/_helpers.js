/**
 * Pembantu tes tata letak (WP3). Data sintetis saja.
 */
const { layoutDeck } = require('../../../../src/utils/report/layout');

const SURVEY_ID = 'f1c2a3b4-0000-4000-8000-000000000501';

function baseModel(slides, over = {}) {
  return {
    version: 2,
    survey: { id: SURVEY_ID, title: 'Survei Contoh Uji Tata Letak', mode: 'online', waveCode: 'Nov 26' },
    chrome: { footerText: 'PERIODE SURVEI: 16 – 19 NOVEMBER 2026', confidential: true, confidentialText: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' },
    meta: { title: 'Laporan — Survei Contoh Uji Tata Letak', subject: 'Laporan Survei' },
    slides,
    ...over,
  };
}

const cat = (label, role = 'substantive') => ({ label, role });
const narrative = (key, text = 'Narasi contoh.') => ({ key, text, auto: text, is_custom: false, stale: false });

function questionSlide(over = {}) {
  return {
    key: 'q:q-1',
    kind: 'question',
    source: { kind: 'question', question_id: 'q-1' },
    notes: null,
    narrative: narrative('q-1'),
    title: 'KINERJA LAYANAN',
    question: 'Seberapa puas Anda terhadap layanan contoh?',
    chart: {
      type: 'bar',
      categories: [cat('Sangat puas'), cat('Puas'), cat('Tidak puas'), cat('Sangat tidak puas'), cat('Tidak tahu', 'nonSubstantive')],
      series: [
        { name: 'Okt 26', role: 'previous', values: [4.6, 34.1, 40.7, 15, 5.6] },
        { name: 'Nov I 26', role: 'previous', values: [5, 36, 39.3, 14.2, 5.5] },
        { name: 'Nov II 26', role: 'current', values: [7.6, 30.7, 36.7, 13.4, 11.6] },
      ],
      axisMax: null,
    },
    brackets: [{ from: 0, to: 1 }, { from: 2, to: 3 }],
    ...over,
  };
}

/** Tata letak satu slide model → slide deck (array, karena bisa dipecah) + peringatan. */
function lay(slides, over) {
  const { deck, warnings } = layoutDeck(baseModel(Array.isArray(slides) ? slides : [slides], over));
  return { deck, slides: deck.slides, warnings };
}

/** Semua teks run pada satu slide deck (ph, text, shape, sel tabel). */
function slideText(slide) {
  const out = [];
  const paras = (ps) => (ps || []).forEach((p) => (p.runs || []).forEach((r) => out.push(r.text)));
  for (const el of slide.elements) {
    if (el.paras) paras(el.paras);
    if (el.type === 'table') {
      el.table.rows.forEach((row) => row.forEach((c) => {
        if (!c) return;
        if (c.paras) paras(c.paras); else out.push(c.text);
      }));
    }
  }
  return out.join(' ');
}

const byType = (slide, type) => slide.elements.filter((e) => e.type === type);
const ph = (slide, name) => slide.elements.find((e) => e.type === 'ph' && e.ph === name);
const named = (slide, name) => slide.elements.find((e) => e.name === name);
const codes = (warnings) => warnings.map((w) => w.code);

module.exports = {
  SURVEY_ID, baseModel, cat, narrative, questionSlide, lay, slideText, byType, ph, named, codes,
};
