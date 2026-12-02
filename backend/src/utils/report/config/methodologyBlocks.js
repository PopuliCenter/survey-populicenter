/**
 * report/config/methodologyBlocks.js — susunan blok slide metodologi per kolom
 * (PLAN §3.5; kontrak blok theme §12.10). WP2 menyusun, WP3 menumpuk & mengukur.
 *
 * Tanpa pembobotan: tidak ada blok/judul/teks IPW, raking, DEFF, design effect,
 * atau effective n (keputusan pengguna; dijaga tes).
 * Murni: tanpa DB.
 */
'use strict';

const {
  fmtCount, fmtDec, cleanText, parseInlineMarkup, toUpperId,
} = require('../format');
const { MAP_CREDIT } = require('../contracts');

const BLUE = '0070C0';
const BLACK = '000000';
const CAPTION_COLOR = '003366';

const PROFILE_COLS = Object.freeze([1.24, 0.38, 0.5]);
const PROVINCE_COLS = Object.freeze([1.74, 0.69, 0.69]);
const PROVINCE_SPLIT_COLS = Object.freeze([0.87, 0.345, 0.345]);
const WAVE_COLS = Object.freeze([0.442, 1.018, 0.79]);
const SINGLE_PROVINCE_TABLE_MAX = 19;
const MAX_PROFILE_TABLES = 3;
const PROFILE_MAX_CATEGORIES = 8;

const caption = (id, text, align = 'left') => ({
  id, type: 'caption', priority: 2, text, color: CAPTION_COLOR, size: 9, align,
});

/** Markup tebal / miring → Run[] (hanya bendera yang bernilai true yang ditulis). */
function markupRuns(text) {
  return parseInlineMarkup(text).map((r) => {
    const run = { text: r.text };
    if (r.bold) run.bold = true;
    if (r.italic) run.italic = true;
    return run;
  });
}

function labelledItem(label, text) {
  return [{ text: `${label}: `, bold: true }, ...markupRuns(text)];
}

const visible = (f) => !!(f && f.visible);
const textOf = (f) => (visible(f) && typeof f.display === 'string' ? f.display : null);
const listOf = (f) => (visible(f) && Array.isArray(f.display) ? f.display.slice() : null);
const stripEndDot = (s) => String(s).replace(/[.\s]+$/, '');

/** Label singkat kolom pertama tabel profil dari teks pertanyaan: "Jenis kelamin responden" → "Jenis Kelamin". */
function shortQuestionLabel(text) {
  let t = cleanText(text || '', { multiline: false }).replace(/[?:.!]+$/, '').trim();
  t = t.replace(/^(apakah|apa|berapa|bagaimana|siapa|di ?mana|sebutkan)\s+/i, '');
  t = t.replace(/\s+(responden|anda)$/i, '').trim();
  if (!t) return 'Kategori';
  const words = t.split(' ').map((w) => (w ? w.charAt(0).toLocaleUpperCase('id-ID') + w.slice(1) : w));
  let out = words.join(' ');
  if (out.length > 28) {
    const cutAt = out.lastIndexOf(' ', 27);
    out = `${out.slice(0, cutAt > 8 ? cutAt : 27)}…`;
  }
  return out;
}

function waveTableBlocks(f, reportData) {
  const rows = reportData && Array.isArray(reportData.wave_history) ? reportData.wave_history : [];
  if (!visible(f.wave_history) || rows.length < 2) return [];
  const max = reportData.waves_config && Number.isInteger(reportData.waves_config.history_max)
    ? reportData.waves_config.history_max : 12;
  return [
    caption('wave_history_caption', 'Tren Data Survei'),
    {
      id: 'wave_history',
      type: 'table',
      priority: 2,
      style: 'grey',
      columns: [
        { label: 'Survei', w: WAVE_COLS[0], align: 'center' },
        { label: 'Periode', w: WAVE_COLS[1], align: 'center' },
        { label: 'Metode', w: WAVE_COLS[2], align: 'center' },
      ],
      rows: rows.slice(0, max).map((r) => [String(r.code || '–'), String(r.period || '–'), String(r.method_label || 'Survei')]),
      size: 6,
      rowH: 0.145,
      footnote: null,
    },
  ];
}

function currentSeries(trend) {
  const series = trend && Array.isArray(trend.series) ? trend.series : [];
  return series.find((s) => s && s.is_current) || series[series.length - 1] || null;
}

function profileBlocks(f, reportData, demographics, labels) {
  if (!visible(f.sample_profile)) return [];
  const trends = reportData && Array.isArray(reportData.trends) ? reportData.trends : [];
  const byId = new Map(trends.map((t) => [t.question_id, t]));
  const tables = [];
  for (const qid of demographics || []) {
    if (tables.length >= MAX_PROFILE_TABLES) break;
    const t = byId.get(qid);
    if (!t || (t.type !== 'single_choice' && t.type !== 'rating_scale')) continue;
    const cats = Array.isArray(t.categories) ? t.categories : [];
    const cur = currentSeries(t);
    if (!cats.length || cats.length > PROFILE_MAX_CATEGORIES || !cur || t.empty) continue;
    const rows = cats.map((c, i) => [
      String(c.label),
      fmtCount(Array.isArray(cur.counts) ? cur.counts[i] : null) || '0',
      fmtDec(Array.isArray(cur.values) ? cur.values[i] : null),
    ]);
    tables.push({
      id: `profile_${qid}`,
      type: 'table',
      priority: 2,
      style: 'method',
      columns: [
        { label: (labels && labels[qid]) || shortQuestionLabel(t.text), w: PROFILE_COLS[0], align: 'left' },
        { label: 'n', w: PROFILE_COLS[1], align: 'center' },
        { label: '(%)', w: PROFILE_COLS[2], align: 'center' },
      ],
      rows,
      size: 7,
      rowH: 0.2,
      footnote: null,
    });
  }
  return tables.length ? [caption('profile_caption', 'PROFIL SAMPEL'), ...tables] : [];
}

function provinceBlocks(f, stats) {
  const prov = stats && stats.province;
  const list = prov && Array.isArray(prov.provinces) ? prov.provinces.filter((p) => p && p.n > 0) : [];
  if (!visible(f.province_table) || !list.length) return [];
  const unknown = Array.isArray(prov.unknown) ? prov.unknown.reduce((s, u) => s + (u.n || 0), 0) : 0;
  const total = list.reduce((s, p) => s + p.n, 0) + unknown || (stats.n_valid || 0);
  const rows = list
    .map((p) => ({ label: String(p.label || p.key), n: p.n }))
    .sort((a, b) => {
      const x = toUpperId(a.label);
      const y = toUpperId(b.label);
      return x < y ? -1 : x > y ? 1 : 0;
    })
    .map((p) => [p.label, fmtCount(p.n), fmtDec(total > 0 ? Math.round((p.n * 1000) / total) / 10 : null)]);
  const split = rows.length > SINGLE_PROVINCE_TABLE_MAX;
  const cols = split ? PROVINCE_SPLIT_COLS : PROVINCE_COLS;
  return [
    caption('province_caption', 'SEBARAN SAMPEL PER PROVINSI', 'center'),
    {
      id: 'province_table',
      type: split ? 'splitTable' : 'table',
      priority: 2,
      style: 'method',
      columns: [
        { label: 'Provinsi', w: cols[0], align: 'left' },
        { label: 'n', w: cols[1], align: 'center' },
        { label: '(%)', w: cols[2], align: 'center' },
      ],
      rows,
      size: 6.5,
      rowH: 0.185,
      footnote: null,
    },
  ];
}

function paragraph(id, heading, text, priority) {
  return { id, type: 'paragraph', priority, heading, text, size: 7.5 };
}

function bullets(id, heading, items, priority) {
  return { id, type: 'bullets', priority, heading, bullet: 'arrow', size: 7.5, items };
}

function periodFacts(period) {
  return period && period.text_method
    ? [{ text: 'Periode Pengambilan Data', color: BLUE }, { text: period.text_method, color: BLACK }]
    : [];
}

function onlineColumns(f, period, stats) {
  const col1 = [];
  const facts = [];
  if (f.sample_size && f.sample_size.display) facts.push({ text: `Data masuk ${f.sample_size.display} responden`, color: BLUE });
  facts.push(...periodFacts(period));
  if (facts.length) col1.push({ id: 'key_facts', type: 'facts', priority: 1, lines: facts });
  const notes = listOf(f.design_notes);
  if (notes) col1.push({ id: 'design_notes', type: 'numbered', priority: 1, heading: null, items: notes, size: 7 });

  const col2 = [];
  const sampleItems = [];
  const summary = textOf(f.data_summary);
  if (summary) sampleItems.push(summary);
  if (stats && stats.excluded_count > 0) {
    sampleItems.push(`${fmtCount(stats.excluded_count)} respons dikeluarkan dari analisis setelah pemeriksaan kualitas data.`);
  }
  if (sampleItems.length) col2.push(bullets('data_sample', 'DATA DAN SAMPEL', sampleItems, 1));
  const sources = listOf(f.population_sources);
  if (sources) {
    col2.push({ id: 'population_sources', type: 'numbered', priority: 2, heading: 'SUMBER DATA TARGET POPULASI', items: sources, size: 7 });
  }
  const qc = textOf(f.quality_control);
  if (qc) col2.push(paragraph('quality_control', 'KONTROL KUALITAS', qc, 2));
  return { col1, col2 };
}

function tatapColumns(f, period) {
  const col1 = [];
  const facts = [];
  if (f.sample_size && f.sample_size.display) facts.push({ text: `Jumlah sampel ${f.sample_size.display} responden`, color: BLUE });
  const moeOn = visible(f.moe);
  const conf = f.confidence_level ? f.confidence_level.value : 95;
  if (moeOn) {
    facts.push({ text: `Margin of error ${f.moe.display}`, color: BLUE });
    facts.push({ text: `pada tingkat kepercayaan ${conf}%`, color: BLACK });
  }
  facts.push(...periodFacts(period));
  if (facts.length) col1.push({ id: 'key_facts', type: 'facts', priority: 1, lines: facts });
  const items = [];
  const pop = textOf(f.population);
  if (pop) items.push(labelledItem('Populasi', pop));
  const iv = textOf(f.interview_method);
  if (iv) items.push(labelledItem('Metode wawancara', iv));
  const qc = textOf(f.quality_control);
  if (qc) items.push(labelledItem('Kontrol kualitas', qc));
  if (items.length) col1.push({ id: 'method_notes', type: 'numbered', priority: 1, heading: null, items, size: 7 });

  const col2 = [];
  const design = [];
  const sm = textOf(f.sampling_method);
  if (sm) design.push(sm);
  const cov = textOf(f.coverage);
  if (cov) design.push(`Cakupan wilayah: ${stripEndDot(cov)}.`);
  if (design.length) col2.push(bullets('sample_design', 'DESAIN SAMPEL', design, 1));
  if (moeOn) {
    const n = f.sample_size && f.sample_size.display ? f.sample_size.display : '–';
    col2.push(paragraph('moe', 'MARGIN OF ERROR',
      `Dengan jumlah sampel ${n} responden, margin of error ${f.moe.display} pada tingkat kepercayaan ${conf}% (asumsi simple random sampling).`, 1));
  }
  return { col1, col2 };
}

/**
 * Blok slide metodologi per kolom (PLAN §3.5).
 * @param {{mode?: 'online'|'tatap_muka', resolved: ResolvedConfig, reportData?: ReportData,
 *          stats?: ReportStats, demographics?: string[], mapCredit?: boolean,
 *          profileLabels?: Object<string,string>}} p
 *   demographics bawaan = resolved.outline.profile; profileLabels opsional menimpa label
 *   kolom pertama tabel profil per qid.
 * @returns {{columns: Block[][], footnotes: string[]}}  columns selalu 4 kolom
 */
function composeMethodologyColumns({
  mode, resolved, reportData = null, stats = null, demographics, mapCredit = false, profileLabels = null,
}) {
  const r = resolved || {};
  const f = (r.methodology && r.methodology.fields) || {};
  const m = mode || (r.mode && r.mode.value) || 'tatap_muka';
  const period = r.period || null;
  const demo = Array.isArray(demographics) ? demographics : ((r.outline && r.outline.profile) || []);

  const { col1, col2 } = m === 'online' ? onlineColumns(f, period, stats) : tatapColumns(f, period);
  col1.push(...waveTableBlocks(f, reportData));
  const wn = textOf(f.weighting_note);
  if (wn) col2.push(paragraph('weighting_note', 'CATATAN PEMBOBOTAN', wn, 1));
  const extra = listOf(f.extra_notes);
  if (extra) col2.push(bullets('extra_notes', 'CATATAN', extra, 3));

  const col3 = profileBlocks(f, reportData, demo, profileLabels);
  const col4 = provinceBlocks(f, stats);
  return { columns: [col1, col2, col3, col4], footnotes: mapCredit ? [MAP_CREDIT] : [] };
}

module.exports = {
  composeMethodologyColumns,
  shortQuestionLabel,
  markupRuns,
};
