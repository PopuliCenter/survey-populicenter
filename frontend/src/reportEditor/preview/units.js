/**
 * Satuan & konstanta gambar pratinjau slide (PLAN §5 WP7, editor §7.1).
 *
 * Kanvas asli memakai 72 px per inci, sehingga 1 pt = 1 px CSS dan ukuran huruf
 * DeckSpec (pt) bisa dipakai apa adanya. SlideCanvas lalu menskalakan seluruh
 * kanvas dengan CSS transform ke lebar yang diminta.
 *
 * Pratinjau adalah GAMBAR DOKUMEN, bukan antarmuka aplikasi: warnanya selalu
 * berasal dari DeckSpec (tema server) dan tidak mengikuti mode malam. Literal
 * warna yang boleh ada di sini hanyalah cadangan bila spec tidak mengirim warna
 * (#000000, #FFFFFF, #D9D9D9, #DCE6F2, #A6A6A6, #EEEEEE) dan merah garis luapan
 * (#C00000) — semuanya warna templat (spec.json), bukan token aplikasi.
 */

import { fmtDec } from '../format';

export const PX_PER_IN = 72;

/** Ukuran slide templat Populi (A4 lanskap, 10,833 × 7,5 in). */
export const DEFAULT_SLIDE_IN = Object.freeze({ w: 10.833, h: 7.5 });

/** Inset kotak teks bawaan PowerPoint (in): kiri/kanan 0,1, atas/bawah 0,05. */
export const DEFAULT_INSET = Object.freeze({ l: 0.1, r: 0.1, t: 0.05, b: 0.05 });
export const ZERO_INSET = Object.freeze({ l: 0, r: 0, t: 0, b: 0 });

/** Warna cadangan templat (spec.json) — hanya dipakai bila DeckSpec tidak mengirim warna. */
export const FALLBACK = Object.freeze({
  ink: '#000000',
  paper: '#FFFFFF',
  axis: '#D9D9D9',
  dot: '#DCE6F2',
  muted: '#A6A6A6',
  placeholder: '#EEEEEE',
  overflow: '#C00000',
});

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Inci → px kanvas asli. */
export function inToPx(v) {
  return num(v) * PX_PER_IN;
}

/** Ukuran kanvas asli (px) dari tema DeckSpec: 10,833 × 7,5 in → 780 × 540. */
export function slideSize(theme) {
  const s = (theme && theme.slide) || DEFAULT_SLIDE_IN;
  const wIn = num(s.w, DEFAULT_SLIDE_IN.w) || DEFAULT_SLIDE_IN.w;
  const hIn = num(s.h, DEFAULT_SLIDE_IN.h) || DEFAULT_SLIDE_IN.h;
  return { W: Math.round(wIn * PX_PER_IN), H: Math.round(hIn * PX_PER_IN), wIn, hIn };
}

/**
 * Warna 6-hex DeckSpec → CSS. null/undefined → undefined; 'C00000' → '#C00000';
 * '#c00000' tetap. Nilai lain yang tidak berbentuk hex diabaikan (undefined).
 */
export function normColor(c) {
  if (c === null || c === undefined || c === '') return undefined;
  const s = String(c).trim();
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)) return s.toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s.toUpperCase()}`;
  return undefined;
}

/** Box {x,y,w,h} (in) → gaya posisi absolut (px kanvas asli). */
export function boxStyle(box) {
  const b = box || {};
  return {
    position: 'absolute',
    left: inToPx(b.x),
    top: inToPx(b.y),
    width: Math.max(0, inToPx(b.w)),
    height: Math.max(0, inToPx(b.h)),
  };
}

/** Inset (in) → padding CSS (px). */
export function insetPadding(inset) {
  const i = inset || DEFAULT_INSET;
  return {
    paddingLeft: inToPx(num(i.l)),
    paddingRight: inToPx(num(i.r)),
    paddingTop: inToPx(num(i.t)),
    paddingBottom: inToPx(num(i.b)),
  };
}

/** transparency 0..100 (pptxgenjs) → opacity CSS 1..0. */
export function opacityFromTransparency(t) {
  const v = num(t, 0);
  return Math.min(1, Math.max(0, 1 - v / 100));
}

/**
 * Penanda butir. 'arrow' adalah panah Wingdings "Ø" di templat; di peramban
 * didekati dengan U+27A2. Disimpan sebagai escape agar berkas JSX tidak memuat
 * karakter dingbat (dijaga typography.test.js).
 */
export const BULLET_GLYPHS = Object.freeze({ dot: '•', arrow: '➢' });

/** Teks penanda butir; `ordinal` (1-based) dipakai untuk 'number'. */
export function bulletMarker(bullet, ordinal) {
  if (bullet === 'number') return `${ordinal}.`;
  if (bullet === 'arrow') return BULLET_GLYPHS.arrow;
  if (bullet === 'dot' || bullet === true) return BULLET_GLYPHS.dot;
  return '';
}

/**
 * Bayangan preset DeckSpec → CSS filter (pendekatan; PowerPoint memakai
 * bayangan luar dengan blur/offset dalam pt):
 *   soft = blur 3, offset 1,5, 35 %; chip = blur 3, offset 2, 40 %;
 *   map  = blur 10, offset 4, abu-abu 45 % (PLAN §3.7).
 */
export const SHADOW_FILTERS = Object.freeze({
  soft: 'drop-shadow(1px 1px 1.5px rgba(0,0,0,0.35))',
  chip: 'drop-shadow(1.4px 1.4px 1.5px rgba(0,0,0,0.4))',
  map: 'drop-shadow(2px 2px 5px rgba(128,128,128,0.45))',
});

export function shadowFilter(preset) {
  return (preset && SHADOW_FILTERS[preset]) || undefined;
}

/**
 * Pola titik latar master (editor §7.3): ubin templat 8×8 px pada 75 dpi berisi
 * titik #DCE6F2 berselang-seling setiap 4/75 in (= 3,84 px kanvas).
 */
export function dotsBackground() {
  const cell = (4 / 75) * PX_PER_IN;
  const half = cell / 2;
  return {
    backgroundColor: FALLBACK.paper,
    backgroundImage: `radial-gradient(${FALLBACK.dot} 0.66px, transparent 0.8px), radial-gradient(${FALLBACK.dot} 0.66px, transparent 0.8px)`,
    backgroundSize: `${cell}px ${cell}px`,
    backgroundPosition: `0 0, ${half}px ${half}px`,
  };
}

/** Latar master DeckSpec ({image:'dots'} | {color}) → gaya CSS. */
export function backgroundStyle(master) {
  const bg = (master && master.background) || {};
  if (bg.image === 'dots') return dotsBackground();
  return { backgroundColor: normColor(bg.color) || FALLBACK.paper };
}

// ── Grafik ───────────────────────────────────────────────────────────────────

/** Bidang plot (px) dari pecahan plotLayout terhadap bingkai grafik. */
export function plotRect(plotLayout, width, height) {
  const pl = plotLayout || { x: 0.3, y: 0.02, w: 0.62, h: 0.82 };
  return {
    x: num(pl.x) * width,
    y: num(pl.y) * height,
    w: Math.max(1, num(pl.w, 1) * width),
    h: Math.max(1, num(pl.h, 1) * height),
  };
}

/** theme §8.2: max(10, ceil(m/5)·5). */
export function niceAxisMax(m) {
  return Math.max(10, Math.ceil(num(m) / 5) * 5);
}

/** Nilai terbesar dari semua seri (null diabaikan). */
export function maxSeriesValue(series) {
  let m = 0;
  for (const s of series || []) {
    for (const v of (s && s.values) || []) if (typeof v === 'number' && Number.isFinite(v) && v > m) m = v;
  }
  return m;
}

/** Rentang sumbu nilai: valueAxis.max bila ada, selain itu nilai rapi dari data. */
export function axisRange(valueAxis, series, factor = 1.08) {
  const min = valueAxis && typeof valueAxis.min === 'number' ? valueAxis.min : 0;
  const max = valueAxis && typeof valueAxis.max === 'number' && valueAxis.max > min
    ? valueAxis.max
    : niceAxisMax(maxSeriesValue(series) * factor);
  return { min, max: max > min ? max : min + 1 };
}

/** Teks label data: displayValues (sudah berkoma dari server) atau format cadangan "38,3". */
export function labelText(series, i) {
  const dv = series && Array.isArray(series.displayValues) ? series.displayValues[i] : undefined;
  if (typeof dv === 'string') return dv;
  const v = series && Array.isArray(series.values) ? series.values[i] : null;
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  return fmtDec(v, 1);
}

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Nama peran placeholder → label Indonesia untuk pesan luapan teks. */
export const ROLE_LABELS = Object.freeze({
  title: 'judul',
  question: 'pertanyaan',
  narrative: 'narasi',
  coverTitle: 'judul sampul',
  coverPeriod: 'periode sampul',
  contacts: 'kontak',
});

export function roleLabel(role) {
  return ROLE_LABELS[role] || role || 'teks';
}

/** Pesan isu luapan teks (editor §6.6). */
export function overflowMessage(role) {
  return `Teks '${roleLabel(role)}' melebihi kotak di slide.`;
}
