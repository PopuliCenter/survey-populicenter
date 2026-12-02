/**
 * Tumpukan huruf pratinjau slide (editor §7.6, theme §14).
 *
 * DeckSpec memakai kunci huruf 'title' | 'body' | 'cover' (atau nama keluarga
 * langsung). Franklin Gothic Medium didekati "Libre Franklin" yang sudah
 * dibundel aplikasi (src/index.css), jadi judul tetap mirip saat luring.
 */

export const DEFAULT_FONTS = Object.freeze({
  title: 'Franklin Gothic Medium',
  body: 'Calibri',
  cover: 'Helvetica',
});

const STACKS = Object.freeze({
  'Franklin Gothic Medium': '"Franklin Gothic Medium","Libre Franklin Variable","Libre Franklin","Arial Narrow",Arial,sans-serif',
  Calibri: 'Calibri,Carlito,"Segoe UI",Arial,sans-serif',
  Helvetica: 'Helvetica,Arial,sans-serif',
});

/** Kunci ('title'|'body'|'cover') atau nama keluarga → nama keluarga. */
export function fontFamilyName(keyOrFamily, deckFonts) {
  const fonts = { ...DEFAULT_FONTS, ...(deckFonts || {}) };
  if (!keyOrFamily) return fonts.body;
  return fonts[keyOrFamily] || keyOrFamily;
}

/** Nilai CSS font-family untuk kunci/keluarga. */
export function fontStack(keyOrFamily, deckFonts) {
  const fam = fontFamilyName(keyOrFamily, deckFonts);
  return STACKS[fam] || `"${fam}",Arial,sans-serif`;
}

/**
 * Bobot CSS. Franklin Gothic MEDIUM bercetak tebal lebih ringan daripada
 * Calibri tebal; pengganti Libre Franklin dibatasi 600 agar judul tidak terlalu
 * hitam (theme §14).
 */
export function fontWeight(keyOrFamily, bold, deckFonts) {
  if (!bold) return 400;
  return fontFamilyName(keyOrFamily, deckFonts) === DEFAULT_FONTS.title ? 600 : 700;
}

/** Rata-rata lebar karakter (em) — dikalibrasi di theme §9 (textFit.js). */
const EM = Object.freeze({ body: 0.47, bodyBold: 0.5, bodyCaps: 0.62, title: 0.56, cover: 0.64 });

function emFor(fontKey, bold, text) {
  const fam = fontFamilyName(fontKey);
  if (fam === DEFAULT_FONTS.title) return EM.title;
  if (fam === DEFAULT_FONTS.cover) return EM.cover;
  if (!/[a-z]/.test(text)) return EM.bodyCaps;
  return bold ? EM.bodyBold : EM.body;
}

/** Perkiraan lebar teks (px) pada ukuran `sizePx`. */
export function estimateTextWidth(text, sizePx, fontKey = 'body', bold = false) {
  const s = String(text == null ? '' : text);
  return s.length * emFor(fontKey, bold, s) * sizePx;
}

/**
 * Bungkus kata sederhana untuk label SVG (label kategori, legenda).
 * Mengembalikan ≤ maxLines baris; sisa teks dipotong dengan "…".
 */
export function wrapText(text, maxWidthPx, sizePx, { fontKey = 'body', bold = false, maxLines = 2 } = {}) {
  const words = String(text == null ? '' : text).split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const limit = Math.max(1, maxWidthPx);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || estimateTextWidth(next, sizePx, fontKey, bold) <= limit) {
      cur = next;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1]}…`;
  return kept;
}
