import { TextContent } from './TextEl';
import { boxStyle, inToPx, normColor, shadowFilter, ZERO_INSET } from '../units';

/**
 * Bentuk DeckSpec: { type:'shape', shape:'rect'|'roundRect'|'ellipse'|'line'|'rightBracket',
 * box, fill, line:{color,width(pt)}|null, shadow:'soft'|'chip'|'map'|null, paras?, style? }.
 * Lebar garis dalam pt = px kanvas asli.
 */

function strokeOf(line) {
  if (!line) return null;
  const color = normColor(line.color);
  if (!color) return null;
  return { color, width: typeof line.width === 'number' ? line.width : 0.75 };
}

/** Garis lurus: kotak boleh berlebar/tinggi 0 (garis kolom metodologi). */
function LineShape({ el }) {
  const s = strokeOf(el.line) || { color: '#000000', width: 0.75 };
  const b = el.box || {};
  const w = inToPx(b.w);
  const h = inToPx(b.h);
  return (
    <svg
      data-el="shape"
      data-shape="line"
      width={Math.max(1, Math.abs(w))}
      height={Math.max(1, Math.abs(h))}
      style={{ position: 'absolute', left: inToPx(b.x), top: inToPx(b.y), overflow: 'visible', filter: shadowFilter(el.shadow) }}
    >
      <line x1={0} y1={0} x2={w} y2={h} stroke={s.color} strokeWidth={s.width} />
    </svg>
  );
}

/**
 * Kurung kanan (templat: rightBracket, tinggi lengkung ≈ 8 % tinggi):
 * lengkung kecil di atas & bawah, garis tegak di sisi kanan.
 */
function BracketShape({ el }) {
  const s = strokeOf(el.line) || { color: '#000000', width: 2 };
  const b = el.box || {};
  const w = inToPx(b.w);
  const h = inToPx(b.h);
  const r = Math.min(h / 2, h * 0.0833);
  const d = `M0,0 Q${w},0 ${w},${r} L${w},${h - r} Q${w},${h} 0,${h}`;
  return (
    <svg
      data-el="shape"
      data-shape="rightBracket"
      width={Math.max(1, w)}
      height={Math.max(1, h)}
      style={{ position: 'absolute', left: inToPx(b.x), top: inToPx(b.y), overflow: 'visible', filter: shadowFilter(el.shadow) }}
    >
      <path d={d} fill="none" stroke={s.color} strokeWidth={s.width} />
    </svg>
  );
}

export default function ShapeEl({ el, ctx = {} }) {
  if (el.shape === 'line') return <LineShape el={el} />;
  if (el.shape === 'rightBracket') return <BracketShape el={el} />;
  const s = strokeOf(el.line);
  const radius = el.shape === 'ellipse' ? '50%' : el.shape === 'roundRect' ? 6 : 0;
  const style = {
    font: 'body',
    size: 10,
    color: '000000',
    bold: false,
    align: 'center',
    valign: 'middle',
    inset: ZERO_INSET,
    ...(el.style || {}),
    fill: null, // isian dipasang di wadah bentuk, bukan di kotak teks
  };
  return (
    <div
      data-el="shape"
      data-shape={el.shape || 'rect'}
      data-name={el.name || undefined}
      style={{
        ...boxStyle(el.box),
        boxSizing: 'border-box',
        backgroundColor: normColor(el.fill),
        border: s ? `${s.width}px solid ${s.color}` : undefined,
        borderRadius: radius,
        filter: shadowFilter(el.shadow),
      }}
    >
      {Array.isArray(el.paras) && el.paras.length > 0 && (
        <TextContent paras={el.paras} style={style} fonts={ctx.fonts} />
      )}
    </div>
  );
}
