import { fmtCount, fmtPct } from '../format';

/**
 * Pratinjau tabel silang (PLAN §5 WP6): gambar dokumen, SELALU terang
 * (`bg-paper`, warna literal templat — tidak memakai token tema / mode malam).
 *
 * Warna templat, cermin spec.json tables.crosstab (theme §12.7):
 *   kepala & label baris #BFBFBF tebal, baris BASELINE #FF9900 tebal,
 *   sel nilai #F2F2F2, garis putih 1 px, tinta hitam, Calibri 10.
 * Sel diformat fmtPct ("29,3%"); kosong/disembunyikan → "–". Kolom "n" hanya
 * di pratinjau (tidak tampil di slide).
 */
const C = Object.freeze({
  header: '#BFBFBF',
  baseline: '#FF9900',
  rowLabel: '#BFBFBF',
  cell: '#F2F2F2',
  border: '#FFFFFF',
  ink: '#000000',
  muted: '#595959',
});

const FONT = 'Calibri,Carlito,"Segoe UI",Arial,sans-serif';
const upper = (s) => String(s == null ? '' : s).toLocaleUpperCase('id-ID');

const base = {
  border: `1px solid ${C.border}`,
  padding: '4px 6px',
  textAlign: 'center',
  verticalAlign: 'middle',
  color: C.ink,
  fontSize: 10,
  lineHeight: 1.2,
};
const S = {
  head: { ...base, backgroundColor: C.header, fontWeight: 700 },
  baseline: { ...base, backgroundColor: C.baseline, fontWeight: 700 },
  rowLabel: { ...base, backgroundColor: C.rowLabel, fontWeight: 700, textAlign: 'left' },
  cell: { ...base, backgroundColor: C.cell },
  nHead: { ...base, color: C.muted, fontWeight: 400, fontStyle: 'italic', backgroundColor: 'transparent' },
  n: { ...base, color: C.muted, backgroundColor: 'transparent' },
};

export default function CrosstabTablePreview({ table, showN = true }) {
  if (!table) return null;
  const columns = Array.isArray(table.columns) ? table.columns : [];
  const rows = Array.isArray(table.rows) ? table.rows : [];
  const baseline = table.baseline || {};
  const hasTotal = !!table.has_total;
  const bdLabel = table.breakdown && table.breakdown.label ? upper(table.breakdown.label) : 'KATEGORI';
  const notes = Array.isArray(table.notes) ? table.notes.filter(Boolean) : [];
  const cells = (values, total, style, suppressed) => [
    ...columns.map((_, i) => (
      <td key={`v${i}`} style={style}>{suppressed ? '–' : fmtPct(Array.isArray(values) ? values[i] : null)}</td>
    )),
    hasTotal ? <td key="t" style={style}>{suppressed ? '–' : fmtPct(total)}</td> : null,
  ];

  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2 rounded-lg border border-gray-200 bg-paper p-3" style={{ color: C.ink, fontFamily: FONT }}>
      <figcaption style={{ fontWeight: 700, fontSize: 12, color: C.ink }}>{table.title}</figcaption>
      <div className="relative overflow-x-auto">
        <table data-crosstab-preview="true" style={{ borderCollapse: 'collapse', fontFamily: FONT, minWidth: '100%' }}>
          <thead>
            <tr>
              <th scope="col" style={S.head}>{bdLabel}</th>
              {columns.map((c, i) => <th key={c.key ?? i} scope="col" style={S.head}>{upper(c.label)}</th>)}
              {hasTotal && <th scope="col" style={S.head}>TOTAL</th>}
              {showN && <th scope="col" style={S.nHead}>n (tidak tampil di slide)</th>}
            </tr>
          </thead>
          <tbody>
            <tr data-row="baseline">
              <th scope="row" style={{ ...S.baseline, textAlign: 'left' }}>BASELINE</th>
              {cells(baseline.values, baseline.total, S.baseline, false)}
              {showN && <td style={S.n}>{fmtCount(baseline.n)}</td>}
            </tr>
            {rows.map((r, ri) => {
              const lowMark = r.low_n && table.mark_low_n !== false ? '*' : '';
              return (
                <tr key={r.key ?? ri} data-row={r.key ?? ri} data-low-n={r.low_n ? 'true' : undefined}>
                  <th scope="row" style={S.rowLabel} title={r.low_n ? 'n kecil: angka kategori ini tidak stabil' : undefined}>
                    {`${upper(r.label)}${lowMark}`}
                    {r.low_n && (
                      // Titik peringatan UI (bukan bagian slide) — editor §6.5.
                      <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" aria-hidden="true" data-low-n-dot="true" />
                    )}
                    {r.note && <span style={{ display: 'block', fontWeight: 400 }}>{`(${upper(r.note)})`}</span>}
                    {r.low_n && <span className="sr-only"> (n kecil)</span>}
                  </th>
                  {cells(r.values, r.total, S.cell, !!r.suppressed)}
                  {showN && <td style={S.n}>{fmtCount(r.n)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {notes.length > 0 && <p style={{ fontSize: 9, color: C.muted, margin: 0 }}>{notes.join(' ')}</p>}
    </figure>
  );
}
