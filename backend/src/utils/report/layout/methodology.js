/**
 * report/layout/methodology.js — slide metodologi 4 kolom (PC_TITLE_ONLY),
 * theme §12.10 + PLAN §3.5. Tanpa pembobotan statistik.
 *
 * Blok (disusun WP2): facts | numbered | bullets | paragraph | caption | table |
 * splitTable | spacer, masing-masing ber-priority 1|2|3. Teks boleh memuat
 * **tebal** / *miring* (parseInlineMarkup). Penumpukan per kolom dari y 1,0
 * sampai 6,85 dengan jarak 0,12. Bila meluap: (1) kecilkan teks 0,5 pt sampai
 * 6 pt; (2) tinggi baris tabel 0,15; (3) buang blok prioritas 3 lalu 2 dari
 * bawah; (4) METHOD_OVERFLOW dengan daftar blok yang dibuang.
 */
'use strict';

const { parseInlineMarkup } = require('../format');
const { textWidthIn, wrapLines } = require('../theme/textFit');
const {
  box, r3, clean, upper, run, para, phEl, textEl, shapeEl, tableName,
} = require('./common');

const COLUMNS = Object.freeze([{ x: 0.25, w: 2.25 }, { x: 2.62, w: 2.48 }, { x: 5.22, w: 2.12 }, { x: 7.46, w: 3.14 }]);
const TOP = 1.0;
const BOTTOM = 6.85;
const GAP = 0.12;
const RULE_XS = Object.freeze([2.56, 5.16, 7.4]);
const TITLE_OVERRIDE = Object.freeze({ x: 0.389, y: 0.36, w: 9.54, h: 0.64 });
const INSET = Object.freeze({ l: 0.04, r: 0.04, t: 0.03, b: 0.03 });
const FOOTNOTE_BOX = Object.freeze({ x: 0.25, y: 6.86, w: 4.2, h: 0.17 });
const MIN_TEXT = 6;
const NUMBER_INDENT = 27 / 72;
const BULLET_INDENT = 22 / 72;
const SPLIT_MIN_ROWS = 20; // ≤ 19 baris → satu tabel
const DEFAULT_SIZES = Object.freeze({ facts: 10, numbered: 7, bullets: 7.5, paragraph: 7.5, caption: 9 });
const DEFAULT_NAMES = Object.freeze({ facts: 'Fakta Kunci', numbered: 'Daftar Bernomor', bullets: 'Daftar', paragraph: 'Paragraf' });

const LH = 1.2;
const lineH = (pt) => (pt * LH) / 72;

function titleCaseHeading(h) {
  return clean(h).toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase());
}

/** Item (string ber-markup atau Run[]) → run DeckSpec pada ukuran tertentu. */
function itemRuns(item, size) {
  if (Array.isArray(item)) {
    return item.filter((r) => r && typeof r.text === 'string').map((r) => run(r.text, {
      size, ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}), ...(r.color ? { color: r.color } : {}),
    }));
  }
  const runs = parseInlineMarkup(clean(item));
  return runs.map((r) => run(r.text, { size, ...(r.bold ? { bold: true } : {}), ...(r.italic ? { italic: true } : {}) }));
}

const itemText = (item) => (Array.isArray(item) ? item.map((r) => (r && r.text) || '').join('') : parseInlineMarkup(clean(item)).map((r) => r.text).join(''));

function textHeight(paras, w) {
  // paras: [{ text, size, bold, indent, spaceAfter }]
  let h = INSET.t + INSET.b;
  paras.forEach((p, i) => {
    const lines = wrapLines(p.text, Math.max(0.3, w - INSET.l - INSET.r - (p.indent || 0)), p.size, 'body', !!p.bold);
    h += lines * lineH(p.size);
    if (i < paras.length - 1) h += (p.spaceAfter || 0) / 72;
  });
  return h;
}

/** Ukuran teks efektif setelah pengecilan. */
const sz = (base, delta) => Math.max(MIN_TEXT, base - delta);

/**
 * Rencana satu blok: { h, build(y, tableCounter) → elements[] }.
 * opts: { delta (pengecilan teks), rowHCap }.
 */
function planBlock(block, col, opts, slideKey) {
  const { delta, rowHCap } = opts;
  const w = col.w;
  const type = block.type;
  if (type === 'spacer') {
    const h = Math.max(0, Number(block.h) || 0.1);
    return { h, build: () => [] };
  }
  if (type === 'facts') {
    const size = sz(block.size || DEFAULT_SIZES.facts, delta);
    const lines = (Array.isArray(block.lines) ? block.lines : []).filter((l) => l && clean(l.text).trim());
    const measure = lines.map((l) => ({ text: clean(l.text), size, bold: true, spaceAfter: 6 }));
    const h = textHeight(measure, w);
    return {
      h,
      build: (y) => [textEl(DEFAULT_NAMES.facts, box(col.x, y, w, h),
        lines.map((l) => para(run(l.text, { bold: true, color: l.color || '000000', size }), { spaceAfter: 6 })),
        { size, bold: true, inset: { ...INSET } })],
    };
  }
  if (type === 'numbered' || type === 'bullets' || type === 'paragraph') {
    const size = sz(block.size || DEFAULT_SIZES[type], delta);
    const heading = clean(block.heading).trim();
    const measure = [];
    const paras = [];
    if (heading) {
      measure.push({ text: heading, size, bold: true, spaceAfter: 1 });
      paras.push(para(run(heading, { size, bold: true }), { spaceAfter: 1 }));
    }
    if (type === 'paragraph') {
      const parts = clean(block.text).split('\n').map((s) => s.trim()).filter(Boolean);
      for (const p of parts) {
        measure.push({ text: itemText(p), size, spaceAfter: 1 });
        paras.push(para(itemRuns(p, size), { align: 'justify', spaceAfter: 1 }));
      }
    } else {
      const bullet = type === 'numbered' ? 'number' : (block.bullet === 'dot' ? 'dot' : 'arrow');
      const indent = type === 'numbered' ? NUMBER_INDENT : BULLET_INDENT;
      for (const it of (Array.isArray(block.items) ? block.items : [])) {
        const txt = itemText(it);
        if (!txt.trim()) continue;
        measure.push({ text: txt, size, indent, spaceAfter: 1 });
        paras.push(para(itemRuns(it, size), { bullet, indent: 1, spaceAfter: 1, align: 'justify' }));
      }
    }
    if (!paras.length) return { h: 0, empty: true, build: () => [] };
    const h = textHeight(measure, w);
    const name = heading ? titleCaseHeading(heading) : DEFAULT_NAMES[type];
    return { h, build: (y) => [textEl(name, box(col.x, y, w, h), paras, { size, inset: { ...INSET } })] };
  }
  if (type === 'caption') {
    const size = sz(block.size || DEFAULT_SIZES.caption, delta);
    const text = clean(block.text).trim();
    if (!text) return { h: 0, empty: true, build: () => [] };
    const align = block.align === 'center' ? 'center' : 'left';
    const h = textHeight([{ text, size, bold: true }], w);
    const color = block.color || '003366';
    return {
      h,
      build: (y) => [textEl(`Judul ${titleCaseHeading(text)}`, box(col.x, y, w, h),
        [para(run(text, { size, bold: true, color }), { align })], { size, color, align, inset: { ...INSET } })],
    };
  }
  if (type === 'table' || type === 'splitTable') {
    const rows = Array.isArray(block.rows) ? block.rows : [];
    const cols = Array.isArray(block.columns) && block.columns.length ? block.columns : [{ label: '', w: 1 }];
    const split = type === 'splitTable' && rows.length >= SPLIT_MIN_ROWS;
    const baseRowH = Number(block.rowH) > 0 ? Number(block.rowH) : (block.style === 'grey' ? 0.145 : 0.2);
    const rowH = rowHCap ? Math.min(baseRowH, rowHCap) : baseRowH;
    const size = rowH < 0.17 ? Math.min(block.size || 7, 6.5) : (block.size || 7);
    const halves = split ? [rows.slice(0, Math.ceil(rows.length / 2)), rows.slice(Math.ceil(rows.length / 2))] : [rows];
    const partW = split ? (w - 0.02) / 2 : w;
    const tableH = (Math.max(...halves.map((h) => h.length)) + 1) * rowH;
    const foot = clean(block.footnote).trim();
    const footH = foot ? 0.17 : 0;
    return {
      h: tableH + footH,
      build: (y, counter) => {
        const els = halves.map((part, hi) => methodTable({
          block, cols, rows: part, x: col.x + hi * (partW + 0.02), y, w: partW, rowH, size, stretch: type === 'splitTable', name: tableName(slideKey, counter()),
        }));
        if (foot) {
          els.push(textEl('Catatan Tabel', box(col.x, y + tableH + 0.01, w, 0.15), [para(run(foot, { size: 6, italic: true, color: '595959' }))],
            { size: 6, color: '595959', inset: { l: 0, r: 0, t: 0, b: 0 } }));
        }
        return els;
      },
    };
  }
  return { h: 0, empty: true, build: () => [] };
}

/**
 * Lebar kolom tabel. Lebar total = jumlah lebar blok (≤ lebar tersedia), atau
 * penuh bila `stretch`. Bila isi diberikan, tiap kolom mendapat lebar isinya
 * yang terpanjang lebih dulu (agar "Kepulauan Bangka Belitung" atau
 * "28 September - 3 Oktober 2026" tidak terbungkus), lalu sisa ruang dibagi
 * menurut lebar blok; bila tidak cukup, dibagi menurut kebutuhan isi.
 *   content: { rows: string[][], header: string[], size } (opsional)
 */
function scaleWidths(cols, target, stretch, content = null) {
  const raw = cols.map((c) => (Number(c.w) > 0 ? Number(c.w) : 1));
  const sum = raw.reduce((a, b) => a + b, 0);
  const goal = stretch ? target : Math.min(sum, target);
  let out = raw.map((v) => (v * goal) / sum);
  if (content) {
    const pad = 0.09;
    const need = cols.map((_, ci) => Math.max(
      0.28,
      textWidthIn(content.header[ci] || '', content.size, 'body', true) + pad,
      ...content.rows.map((r) => textWidthIn(Array.isArray(r) ? r[ci] || '' : '', content.size, 'body') + pad),
    ));
    const needSum = need.reduce((a, b) => a + b, 0);
    if (needSum <= goal) out = need.map((n, i) => n + ((goal - needSum) * raw[i]) / sum);
    else out = need.map((n) => (n * goal) / needSum);
  }
  out = out.map(r3);
  const diff = r3(goal - out.reduce((a, b) => a + b, 0));
  out[0] = r3(out[0] + diff);
  return out;
}

function methodTable({ block, cols, rows, x, y, w, rowH, size, stretch = false, name }) {
  const grey = block.style === 'grey';
  const colW = scaleWidths(cols, w, stretch, {
    header: cols.map((c) => clean(c.label)),
    rows: rows.map((r) => (Array.isArray(r) ? r.map((v) => clean(v)) : [])),
    size,
  });
  // Kepala gaya "method": kolom label rata kiri seperti isinya (templat s2), sisanya tengah.
  const head = cols.map((c, i) => ({
    text: clean(c.label), paras: null, fill: grey ? 'BFBFBF' : '000000',
    color: grey ? '000000' : (i === 0 ? 'FFFFFF' : 'FFFF00'), size, bold: true,
    align: grey ? 'center' : (c.align || (i === 0 ? 'left' : 'center')), valign: 'middle',
  }));
  const body = rows.map((r, ri) => cols.map((c, ci) => ({
    text: clean(Array.isArray(r) ? r[ci] : ''), paras: null,
    fill: grey ? 'F2F2F2' : (ri % 2 ? 'F2F2F2' : 'FFFFFF'), color: '000000', size, bold: false,
    align: grey ? 'center' : (c.align || (ci === 0 ? 'left' : 'center')), valign: 'middle',
  })));
  const allRows = [head, ...body];
  const rowHs = allRows.map(() => r3(rowH));
  return {
    type: 'table',
    name,
    box: box(x, y, colW.reduce((a, b) => a + b, 0), rowHs.reduce((a, b) => a + b, 0)),
    table: {
      colW, rowH: rowHs, font: 'body', border: { color: 'FFFFFF', width: grey ? 0.75 : 0.5 },
      inset: grey ? { l: 0.014, r: 0.014, t: 0.01, b: 0.01 } : { l: 0.04, r: 0.03, t: 0.01, b: 0.01 },
      rows: allRows,
    },
  };
}

function blockLabel(b) {
  return clean(b.heading || b.text || b.id || b.type).trim();
}

/** Susun satu kolom; kembalikan blok yang dipakai + opsi + daftar yang dibuang. */
function stackColumn(blocks, col, slideKey) {
  let kept = blocks.filter((b) => b && typeof b === 'object');
  const dropped = [];
  let delta = 0;
  let rowHCap = null;
  const hasText = () => kept.some((b) => ['facts', 'numbered', 'bullets', 'paragraph', 'caption'].includes(b.type));
  const hasTable = () => kept.some((b) => b.type === 'table' || b.type === 'splitTable');
  const totalH = () => {
    const plans = kept.map((b) => planBlock(b, col, { delta, rowHCap }, slideKey)).filter((p) => !p.empty);
    return plans.reduce((s, p) => s + p.h, 0) + GAP * Math.max(0, plans.length - 1);
  };
  const avail = BOTTOM - TOP;
  for (let guard = 0; guard < 200 && totalH() > avail + 1e-9; guard++) {
    const maxBase = Math.max(0, ...kept.filter((b) => ['facts', 'numbered', 'bullets', 'paragraph', 'caption'].includes(b.type))
      .map((b) => (b.size || DEFAULT_SIZES[b.type] || 7)));
    if (hasText() && maxBase - delta > MIN_TEXT + 1e-9) { delta += 0.5; continue; }
    if (hasTable() && rowHCap === null) { rowHCap = 0.15; continue; }
    let idx = -1;
    for (const p of [3, 2]) {
      for (let i = kept.length - 1; i >= 0; i--) if (kept[i].priority === p) { idx = i; break; }
      if (idx >= 0) break;
    }
    if (idx < 0) break;
    const [gone] = kept.splice(idx, 1);
    dropped.push(blockLabel(gone));
    // Judul tabel tanpa tabel sesudahnya ikut dibuang.
    if ((gone.type === 'table' || gone.type === 'splitTable') && idx > 0 && kept[idx - 1].type === 'caption') {
      const nextIsTable = kept[idx] && (kept[idx].type === 'table' || kept[idx].type === 'splitTable');
      if (!nextIsTable) { const [cap] = kept.splice(idx - 1, 1); dropped.push(blockLabel(cap)); }
    }
  }
  const overflow = totalH() > avail + 1e-9;
  return { kept, dropped, delta, rowHCap, overflow };
}

function layoutMethodology(slide, ctx) {
  const key = slide.key;
  const title = upper(slide.title) || 'METODE SURVEI';
  let tsize = 26;
  for (const s of [26, 24, 22]) { tsize = s; if (textWidthIn(title, s, 'title', true) <= TITLE_OVERRIDE.w - 0.2) break; }
  const els = [phEl('title', [para(run(title, { size: tsize }))], box(TITLE_OVERRIDE.x, TITLE_OVERRIDE.y, TITLE_OVERRIDE.w, TITLE_OVERRIDE.h))];
  for (const x of RULE_XS) {
    els.push(shapeEl({ name: `Garis Kolom ${x}`, shape: 'line', box: box(x, TOP, 0, BOTTOM - TOP), line: { color: ctx.theme.colors.rule, width: 2 }, shadow: 'soft' }));
  }
  let tableN = 0;
  const counter = () => tableN++;
  const allDropped = [];
  let overflow = false;
  const columns = Array.isArray(slide.columns) ? slide.columns : [];
  COLUMNS.forEach((col, ci) => {
    const blocks = Array.isArray(columns[ci]) ? columns[ci] : [];
    const res = stackColumn(blocks, col, key);
    allDropped.push(...res.dropped);
    overflow = overflow || res.overflow;
    let y = TOP;
    for (const b of res.kept) {
      const plan = planBlock(b, col, { delta: res.delta, rowHCap: res.rowHCap }, key);
      if (plan.empty) continue;
      els.push(...plan.build(y, counter));
      y += plan.h + GAP;
    }
  });
  if (allDropped.length || overflow) {
    ctx.warn('METHOD_OVERFLOW', key, { list: allDropped.length ? allDropped.join(', ') : '(teks terpotong)' });
  }
  const notes = (Array.isArray(slide.footnotes) ? slide.footnotes : []).map((f) => clean(f).trim()).filter(Boolean);
  if (notes.length) {
    const text = notes.join(' · ');
    const w = textWidthIn(text, 6, 'body') + 0.05 <= FOOTNOTE_BOX.w ? FOOTNOTE_BOX.w : 10.35;
    els.push(textEl('Catatan Kaki', box(FOOTNOTE_BOX.x, FOOTNOTE_BOX.y, w, FOOTNOTE_BOX.h), [para(run(text, { size: 6, color: 'A6A6A6' }))],
      { size: 6, color: 'A6A6A6', inset: { l: 0, r: 0, t: 0, b: 0 } }));
  }
  return [{ master: 'PC_TITLE_ONLY', title, elements: els }];
}

module.exports = { layoutMethodology, planBlock, stackColumn, scaleWidths, COLUMNS };
