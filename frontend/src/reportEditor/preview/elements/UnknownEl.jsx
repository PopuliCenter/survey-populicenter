import { boxStyle, FALLBACK } from '../units';

const DEFAULT_BOX = { x: 0.2, y: 0.2, w: 2.5, h: 0.5 };

/** Elemen yang belum bisa dipratinjau: kotak putus-putus berlabel (editor §7.4). */
export default function UnknownEl({ el }) {
  const type = (el && el.type) || 'tanpa jenis';
  const box = (el && el.box) || DEFAULT_BOX;
  return (
    <div
      data-el="unknown"
      style={{
        ...boxStyle(box),
        boxSizing: 'border-box',
        border: `1px dashed ${FALLBACK.muted}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        fontSize: 9,
        color: FALLBACK.muted,
        fontFamily: 'Calibri,Carlito,"Segoe UI",Arial,sans-serif',
        padding: 2,
      }}
    >
      {`Elemen "${type}" tidak dapat dipratinjau`}
    </div>
  );
}
