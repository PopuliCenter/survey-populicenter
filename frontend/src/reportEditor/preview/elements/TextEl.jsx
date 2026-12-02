import { useLayoutEffect, useRef, useState } from 'react';
import { boxStyle, bulletMarker, DEFAULT_INSET, FALLBACK, insetPadding, normColor } from '../units';
import { fontStack, fontWeight } from '../fonts';

/**
 * Teks DeckSpec: paragraf (Para) berisi run (Run) — theme §7.
 *
 * Catatan ukuran huruf: ukuran ditulis sebagai `style` px di ruang slide asli
 * (72 px/in → 1 pt = 1 px) lalu seluruh kanvas diskalakan CSS transform. Ini
 * gambar dokumen, bukan teks UI, sehingga aturan skala teks Tailwind
 * (typography.test.js) tidak berlaku dan tidak ada kelas ukuran sembarang.
 */

const VALIGN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };

function runText(r) {
  return r && r.text !== undefined && r.text !== null ? String(r.text) : '';
}

/** Daftar paragraf; `style` = gaya bawaan kotak (font, size, color, bold, align). */
export function Paragraphs({ paras, style = {}, fonts }) {
  const list = Array.isArray(paras) ? paras : [];
  let ordinal = 0;
  return list.map((p, i) => {
    const para = p || {};
    if (para.bullet === 'number') ordinal += 1;
    else ordinal = 0;
    const runs = Array.isArray(para.runs) ? para.runs : [];
    const baseSize = typeof style.size === 'number' ? style.size : 12;
    const firstSize = runs.length && typeof runs[0].size === 'number' ? runs[0].size : baseSize;
    const marker = bulletMarker(para.bullet, ordinal);
    const indent = typeof para.indent === 'number' ? para.indent : 0;
    const empty = runs.every((r) => runText(r) === '');
    const pStyle = {
      margin: 0,
      position: 'relative',
      textAlign: para.align || style.align || 'left',
      lineHeight: typeof para.lineSpacing === 'number' && para.lineSpacing > 0 ? 1.2 * para.lineSpacing : 1.2,
      marginTop: typeof para.spaceBefore === 'number' ? para.spaceBefore : 0,
      marginBottom: typeof para.spaceAfter === 'number' ? para.spaceAfter : 0,
      fontSize: firstSize,
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
    };
    if (marker) pStyle.paddingLeft = `${1.4 + Math.max(0, indent - 1) * 1.2}em`;
    return (
      <p key={i} style={pStyle} data-bullet={para.bullet || undefined}>
        {marker && (
          <span
            style={{
              position: 'absolute',
              left: `${Math.max(0, indent - 1) * 1.2}em`,
              fontFamily: fontStack(runs[0]?.font || style.font, fonts),
              color: normColor(runs[0]?.color || style.color) || FALLBACK.ink,
            }}
          >
            {marker}
          </span>
        )}
        {empty ? (
          // Paragraf kosong tetap setinggi satu baris (spasi lebar-nol, U+200B).
          <span style={{ fontSize: firstSize }}>{'​'}</span>
        ) : (
          runs.map((r, j) => {
            const fontKey = r.font || style.font || 'body';
            const bold = r.bold !== undefined ? !!r.bold : !!style.bold;
            return (
              <span
                key={j}
                style={{
                  fontFamily: fontStack(fontKey, fonts),
                  fontSize: typeof r.size === 'number' ? r.size : baseSize,
                  fontWeight: fontWeight(fontKey, bold, fonts),
                  fontStyle: r.italic ? 'italic' : undefined,
                  textDecoration: r.underline ? 'underline' : undefined,
                  color: normColor(r.color || style.color) || FALLBACK.ink,
                }}
              >
                {runText(r)}
              </span>
            );
          })
        )}
      </p>
    );
  });
}

/**
 * Isi teks yang mengisi induknya (flex kolom, valign, inset). Dipakai TextBox
 * dan bentuk berisi teks (chip, gelembung).
 */
export function TextContent({ paras, style = {}, fonts, innerRef }) {
  const inset = style.inset || DEFAULT_INSET;
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: VALIGN[style.valign] || 'flex-start',
        boxSizing: 'border-box',
        ...insetPadding(inset),
      }}
    >
      <div ref={innerRef}>
        <Paragraphs paras={paras} style={style} fonts={fonts} />
      </div>
    </div>
  );
}

/**
 * Apakah isi teks (px) meluap dari kotak setinggi `boxH` (px)? PowerPoint tidak
 * memotong teks: isi boleh memakan inset atas/bawah dan sedikit melewati tepi
 * tanpa terlihat rusak (mis. periode sampul dua baris 12 pt di kotak 0,44 in).
 * Jadi yang dilaporkan hanya luapan nyata: melebihi tinggi PENUH kotak lebih
 * dari max(2 px, 6 %). Ukuran pasti tetap dinilai server (TEXT_OVERFLOW).
 */
export function textOverflows(contentH, boxH) {
  if (!(boxH > 0)) return false;
  return contentH > boxH + Math.max(2, boxH * 0.06);
}

/**
 * Kotak teks berposisi absolut. Bila `ctx.measure` aktif (penampil besar) dan
 * `measureId` diberikan, kotak yang isinya melebihi tinggi diberi garis putus
 * merah dan dilaporkan sebagai isu `text_overflow` lewat `ctx.report`.
 */
export function TextBox({ box, paras, style = {}, ctx = {}, measureId, role, name }) {
  const outerRef = useRef(null);
  const innerRef = useRef(null);
  const [over, setOver] = useState(false);
  const measure = !!(ctx.measure && measureId);

  useLayoutEffect(() => {
    if (!measure) return;
    const o = outerRef.current;
    const i = innerRef.current;
    if (!o || !i) return;
    // Belum ditata (mis. jsdom tanpa tata letak): jangan anggap meluap.
    const isOver = o.clientHeight > 0 ? textOverflows(i.scrollHeight, o.clientHeight) : false;
    if (isOver !== over) setOver(isOver);
    if (typeof ctx.report === 'function') ctx.report(measureId, role, isOver);
    // `ctx` dibuat ulang setiap render SlideCanvas, jadi efek ini berjalan
    // setiap kali kanvas dirender ulang (laporan isu dikumpulkan ulang).
  }, [measure, over, ctx, measureId, role, paras, box]);

  const fill = normColor(style.fill);
  return (
    <div
      ref={outerRef}
      data-el="text"
      data-name={name || undefined}
      data-role={role || undefined}
      data-overflow={over ? 'true' : undefined}
      style={{
        ...boxStyle(box),
        boxSizing: 'border-box',
        backgroundColor: fill,
        outline: over ? `2px dashed ${FALLBACK.overflow}` : undefined,
      }}
    >
      <TextContent paras={paras} style={style} fonts={ctx.fonts} innerRef={innerRef} />
    </div>
  );
}

/** Elemen `text` DeckSpec: { type:'text', name, box, paras, style }. */
export default function TextEl({ el, ctx, idx = 0 }) {
  const style = { font: 'body', size: 12, color: '000000', bold: false, align: 'left', valign: 'top', ...(el.style || {}) };
  return (
    <TextBox
      box={el.box}
      paras={el.paras}
      style={style}
      ctx={ctx}
      name={el.name}
      role={el.name}
      measureId={`text:${idx}`}
    />
  );
}
