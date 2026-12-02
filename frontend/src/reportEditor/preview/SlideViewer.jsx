import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import SlideCanvas from './SlideCanvas';
import { editorTargetForSlide } from '../contracts';
import { fmtDec } from '../format';

/**
 * Penampil slide besar (editor §6.6): kanvas dengan deteksi luapan teks,
 * navigasi sebelumnya/berikutnya (juga tombol panah), daftar peringatan,
 * tautan "Ubah di editor", tabel data grafik dan teks slide yang aksesibel.
 */

const BTN = 'px-3 py-1.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-50 disabled:cursor-not-allowed';
const MIN_W = 280;
const MAX_W = 1100;
const FALLBACK_W = 720;

const HAS_RO = typeof ResizeObserver !== 'undefined';

/**
 * Lebar elemen via ResizeObserver, dijepit [min, max]. Selama elemen belum
 * terukur (mis. tersembunyi `hidden` di ponsel) hasilnya `null` agar pemanggil
 * tidak menggambar slide dengan ukuran tebakan lalu "berkedip"; lebar terakhir
 * dipertahankan saat elemen disembunyikan lagi. Tanpa ResizeObserver (jsdom)
 * → `fallback`. Bawaan penampil besar: 280..1100, cadangan 720.
 */
export function useElementWidth(ref, { min = MIN_W, max = MAX_W, fallback = FALLBACK_W } = {}) {
  const [w, setW] = useState(HAS_RO ? null : fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !HAS_RO) return undefined;
    const measure = () => {
      const cw = Math.floor(el.clientWidth);
      if (cw > 0) setW(Math.min(max, Math.max(min, cw)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, min, max]);
  return w;
}

/**
 * Bertambah setiap kali huruf web selesai dimuat (Libre Franklin, dll.): ukuran
 * teks berubah, jadi deteksi luapan di kanvas harus mengukur ulang.
 */
export function useFontsTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : null;
    if (!fonts || typeof fonts.addEventListener !== 'function') return undefined;
    let alive = true;
    const bump = () => {
      if (alive) setTick((t) => t + 1);
    };
    if (fonts.ready && typeof fonts.ready.then === 'function') fonts.ready.then(bump);
    fonts.addEventListener('loadingdone', bump);
    return () => {
      alive = false;
      fonts.removeEventListener('loadingdone', bump);
    };
  }, []);
  return tick;
}

const TONE = { error: 'negative', warning: 'warning', info: 'neutral' };

const DOT = { negative: 'bg-red-600', warning: 'bg-amber-500', neutral: 'bg-gray-400' };
const INK = { negative: 'text-red-700', warning: 'text-amber-800', neutral: 'text-gray-700' };

/** Titik + teks yang boleh membungkus (pesan peringatan bisa panjang; layar 375 px). */
export function DotLine({ tone = 'warning', children }) {
  const t = DOT[tone] ? tone : 'warning';
  return (
    <span className={`flex items-start gap-1.5 text-xs font-medium ${INK[t]}`} data-tone={t}>
      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${DOT[t]}`} aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
const CHART_KIND_LABEL = { bar: 'grafik batang', percentBar: 'grafik batang 100%', line: 'grafik garis tren' };

function parasText(paras) {
  return (Array.isArray(paras) ? paras : [])
    .map((p) => (Array.isArray(p && p.runs) ? p.runs.map((r) => (r && r.text) || '').join('') : ''))
    .filter((t) => t.trim() !== '')
    .join('\n');
}

/** Semua teks slide berurutan (judul, pertanyaan, isi tabel, narasi …). */
export function slideText(slide) {
  const out = [];
  for (const el of (slide && slide.elements) || []) {
    if (!el) continue;
    if (el.type === 'ph' || el.type === 'text' || el.type === 'shape') {
      const t = parasText(el.paras);
      if (t) out.push(t);
    } else if (el.type === 'table' && el.table && Array.isArray(el.table.rows)) {
      for (const row of el.table.rows) {
        const cells = (row || []).filter(Boolean).map((c) => (c.paras ? parasText(c.paras) : (c.text ?? '')));
        if (cells.some((c) => String(c).trim() !== '')) out.push(cells.join(' | '));
      }
    }
  }
  return out.join('\n');
}

function ChartDataTable({ el, index }) {
  const chart = el.chart || {};
  const cats = Array.isArray(chart.categories) ? chart.categories : [];
  const series = Array.isArray(chart.series) ? chart.series : [];
  return (
    <div className="relative overflow-x-auto">
      <table className="min-w-full text-xs border border-gray-200">
        <caption className="text-left text-xs font-medium text-gray-700 py-1">
          {`Grafik ${index + 1} (${CHART_KIND_LABEL[chart.kind] || 'grafik'})`}
        </caption>
        <thead className="bg-gray-50">
          <tr>
            <th scope="col" className="px-2 py-1 text-left font-medium text-gray-700">{chart.kind === 'line' ? 'Gelombang' : 'Kategori'}</th>
            {series.map((s, i) => <th key={i} scope="col" className="px-2 py-1 text-right font-medium text-gray-700">{s.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {cats.map((c, ci) => (
            <tr key={ci} className="border-t border-gray-100">
              <th scope="row" className="px-2 py-1 text-left font-normal text-gray-800">{c}</th>
              {series.map((s, si) => (
                <td key={si} className="px-2 py-1 text-right tabular-nums text-gray-800">
                  {fmtDec(Array.isArray(s.values) ? s.values[ci] : null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SlideViewer({
  slide,
  theme,
  chrome,
  mastersKey,
  surveyId,
  index,
  total,
  warnings = [],
  onPrev,
  onNext,
  onNavigate,
}) {
  const boxRef = useRef(null);
  const width = useElementWidth(boxRef);
  const fontsTick = useFontsTick();
  // Isu luapan disimpan bersama kunci slidenya: isu slide lama tidak terbawa,
  // dan laporan slide baru (dari layout effect kanvas) tidak terhapus.
  const [issuesFor, setIssuesFor] = useState({ key: null, list: [] });
  const slideKey = slide && slide.key;
  const handleIssues = useCallback((list) => setIssuesFor({ key: slideKey, list }), [slideKey]);
  const issues = issuesFor.key === slideKey ? issuesFor.list : [];

  if (!slide) return null;
  const title = slide.title || slide.key;
  const target = editorTargetForSlide(slide.key);
  const charts = (slide.elements || []).filter((e) => e && e.type === 'chart');
  const text = slideText(slide);
  const allIssues = [
    ...warnings.map((w) => ({ level: w.level || 'warning', message: w.message })),
    ...issues.map((w) => ({ level: 'warning', message: w.message })),
  ];
  const narr = slide.narrative;

  function onKeyDown(e) {
    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      onPrev && onPrev();
    } else if (e.key === 'ArrowRight' && index < total - 1) {
      e.preventDefault();
      onNext && onNext();
    }
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-300"
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={`Penampil slide ${slide.number}: ${title}`}
    >
      <div ref={boxRef} className="w-full min-w-0">
        <div role="img" aria-label={`Slide ${slide.number}: ${title}`} className="overflow-hidden rounded border border-gray-200">
          {width ? (
            <SlideCanvas
              // Dipasang ulang per slide/isi: elemen tidak dipakai ulang antar-slide, jadi
              // tidak ada transisi CSS (aturan reduced-motion global memberi transisi
              // 0,01 ms pada SEMUA properti) yang membuat ukuran terbaca masih ukuran lama.
              key={`${slide.key}|${slide.hash || ''}`}
              slide={slide}
              theme={theme}
              chrome={chrome}
              mastersKey={mastersKey}
              surveyId={surveyId}
              width={width - 2 /* garis tepi 1 px kiri & kanan */}
              measureOverflow
              measureKey={fontsTick}
              onIssues={handleIssues}
            />
          ) : (
            <div className="aspect-[10.833/7.5] w-full bg-paper" />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-700" aria-live="polite">{`Slide ${slide.number} dari ${total}`}</p>
        <div className="flex flex-wrap items-center gap-2">
          {target.tab !== 'pratinjau' && onNavigate && (
            <button type="button" className="text-sm font-medium text-primary-700 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-300 rounded" onClick={() => onNavigate(target)}>
              Ubah di editor
            </button>
          )}
          <button type="button" className={BTN} onClick={onPrev} disabled={index <= 0}>‹ Sebelumnya</button>
          <button type="button" className={BTN} onClick={onNext} disabled={index >= total - 1}>Berikutnya ›</button>
        </div>
      </div>

      {narr && narr.stale && (
        <DotLine tone="warning">Narasi diubah manual dan datanya sudah berubah. Periksa angka di narasi.</DotLine>
      )}
      {narr && narr.is_custom && !narr.stale && <DotLine tone="neutral">Narasi ditulis manual.</DotLine>}

      {allIssues.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="Peringatan slide ini">
          {allIssues.map((w, i) => (
            <li key={i}><DotLine tone={TONE[w.level] || 'warning'}>{w.message}</DotLine></li>
          ))}
        </ul>
      )}

      {charts.length > 0 && (
        <details className="rounded-lg border border-gray-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-gray-800">Lihat data grafik</summary>
          <div className="mt-2 flex flex-col gap-3">
            {charts.map((el, i) => <ChartDataTable key={i} el={el} index={i} />)}
          </div>
        </details>
      )}
      {text && (
        <details className="rounded-lg border border-gray-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-gray-800">Teks slide</summary>
          <p className="mt-2 whitespace-pre-wrap text-sm text-gray-800">{text}</p>
        </details>
      )}
    </section>
  );
}
