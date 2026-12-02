import { Paragraphs } from './TextEl';
import { FALLBACK, inToPx, insetPadding, normColor } from '../units';
import { fontStack, fontWeight } from '../fonts';

/**
 * Tabel DeckSpec: { type:'table', box, table:{ colW, rowH, font, border:{color,width},
 * inset, rows:[[Cell|null]] } }. Grid lengkap: null = sel tertutup rowspan/colspan.
 */
export default function TableEl({ el, ctx = {} }) {
  const t = el.table || {};
  const colW = Array.isArray(t.colW) ? t.colW : [];
  const rowH = Array.isArray(t.rowH) ? t.rowH : [];
  const rows = Array.isArray(t.rows) ? t.rows : [];
  const fontKey = t.font || 'body';
  const border = t.border || { color: 'FFFFFF', width: 1 };
  const borderCss = `${typeof border.width === 'number' ? border.width : 1}px solid ${normColor(border.color) || FALLBACK.paper}`;
  const widthPx = colW.reduce((s, w) => s + inToPx(w), 0);
  const box = el.box || {};
  return (
    <table
      data-el="table"
      data-name={el.name || undefined}
      style={{
        position: 'absolute',
        left: inToPx(box.x),
        top: inToPx(box.y),
        width: widthPx || inToPx(box.w),
        tableLayout: 'fixed',
        borderCollapse: 'collapse',
        fontFamily: fontStack(fontKey, ctx.fonts),
      }}
    >
      <colgroup>
        {colW.map((w, i) => <col key={i} style={{ width: inToPx(w) }} />)}
      </colgroup>
      <tbody>
        {rows.map((row, r) => (
          <tr key={r} style={{ height: typeof rowH[r] === 'number' ? inToPx(rowH[r]) : undefined }}>
            {(Array.isArray(row) ? row : []).map((cell, c) => {
              if (!cell) return null;
              const size = typeof cell.size === 'number' ? cell.size : 10;
              const cellStyle = {
                font: fontKey,
                size,
                color: cell.color || '000000',
                bold: !!cell.bold,
                align: cell.align || 'center',
              };
              return (
                <td
                  key={c}
                  colSpan={cell.colspan > 1 ? cell.colspan : undefined}
                  rowSpan={cell.rowspan > 1 ? cell.rowspan : undefined}
                  data-fill={cell.fill || undefined}
                  style={{
                    backgroundColor: normColor(cell.fill),
                    color: normColor(cell.color) || FALLBACK.ink,
                    fontSize: size,
                    fontWeight: fontWeight(fontKey, !!cell.bold, ctx.fonts),
                    textAlign: cell.align || 'center',
                    verticalAlign: cell.valign === 'top' ? 'top' : cell.valign === 'bottom' ? 'bottom' : 'middle',
                    border: borderCss,
                    lineHeight: 1.15,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    overflow: 'hidden',
                    boxSizing: 'border-box',
                    ...insetPadding(cell.inset || t.inset || { l: 0.014, r: 0.014, t: 0.01, b: 0.01 }),
                  }}
                >
                  {Array.isArray(cell.paras) && cell.paras.length
                    ? <Paragraphs paras={cell.paras} style={cellStyle} fonts={ctx.fonts} />
                    : (cell.text ?? '')}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
