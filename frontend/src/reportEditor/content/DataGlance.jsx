import { fmtCount, fmtDec } from '../format';
import { HINT } from '../styles';

export const GLANCE_MAX = 6;

/**
 * DataGlance — ringkasan data pertanyaan (seri gelombang ini, urutan tampil):
 * "n = 1.230 menjawab", lalu maksimal 6 kategori dengan persentase dan batang
 * tipis. Memakai token dasbor (ikut mode gelap) — ini bukan gambar slide.
 *
 * @param {{ question: { type?: string, n?: number, distribution?: Array<{key,label,count,pct}> } }} props
 */
export default function DataGlance({ question }) {
  const q = question || {};
  const dist = Array.isArray(q.distribution) ? q.distribution : [];
  const shown = dist.slice(0, GLANCE_MAX);
  const rest = dist.length - shown.length;

  return (
    <div className="flex flex-col gap-2 min-w-0" aria-label="Ringkasan data">
      <p className="text-sm font-medium text-gray-800">Ringkasan data</p>
      <p className={HINT}>n = {fmtCount(Number.isFinite(q.n) ? q.n : 0)} menjawab</p>
      {q.type === 'matrix' ? (
        <p className="text-xs text-gray-600">Matriks — lihat tab Pratinjau untuk grafiknya.</p>
      ) : shown.length === 0 ? (
        <p className="text-xs text-gray-600">Belum ada jawaban.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {shown.map((d) => {
            const pct = Number.isFinite(d.pct) ? Math.max(0, Math.min(100, d.pct)) : 0;
            return (
              <li key={String(d.key)} className="flex flex-col gap-0.5 min-w-0">
                <span className="flex items-baseline justify-between gap-3 text-xs text-gray-800">
                  <span className="min-w-0 truncate">{d.label}</span>
                  <span className="shrink-0 tabular-nums">{fmtDec(d.pct)}</span>
                </span>
                <span className="block h-1.5 w-full overflow-hidden rounded bg-gray-100" aria-hidden="true">
                  <span className="block h-full rounded bg-primary-500" style={{ width: `${pct}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {rest > 0 && <p className={HINT}>+{rest} kategori lain</p>}
    </div>
  );
}
