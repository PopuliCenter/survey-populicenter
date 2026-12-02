import { useMemo, useState } from 'react';
import SlideThumb from './SlideThumb';
import SlideViewer, { DotLine } from './SlideViewer';
import { mastersKeyFor } from './SlideCanvas';
import { parseSlideKey } from '../contracts';

/**
 * Dek pratinjau (editor §6.6): ringkasan + daftar gambar kecil + penampil.
 * ≥ lg: rel kiri gambar kecil (berkelompok) dan penampil di kanan.
 * < lg: kisi gambar kecil; mengetuk satu slide membuka penampil dengan
 * tombol "← Semua slide".
 */

const CHIP = 'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary-300';

/** Peringatan dek per kunci slide; yang tanpa slideKey → kunci ''. */
export function warningsBySlide(warnings) {
  const map = new Map();
  for (const w of Array.isArray(warnings) ? warnings : []) {
    if (!w) continue;
    const k = w.slideKey || '';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(w);
  }
  return map;
}

/** Kelompok rel: Pembuka, judul bagian, Tabel silang, Penutup. */
export function groupSlides(slides) {
  const groups = [];
  let cur = null;
  const push = (label) => {
    if (!cur || cur.label !== label) {
      cur = { label, slides: [] };
      groups.push(cur);
    }
  };
  for (const s of slides) {
    const p = parseSlideKey(s.key) || {};
    if (p.kind === 'cover' || p.kind === 'methodology' || p.kind === 'profile') push('Pembuka');
    else if (p.kind === 'section') push(s.title || 'Bagian');
    else if (p.kind === 'xtDivider' || p.kind === 'crosstab') push('Tabel silang');
    else if (p.kind === 'closing') push('Penutup');
    else if (!cur || cur.label === 'Pembuka' || cur.label === 'Penutup' || cur.label === 'Tabel silang') push('Hasil survei');
    cur.slides.push(s);
  }
  return groups;
}

export default function DeckPreview({ deck, warnings, selectedKey, onSelect, surveyId, onNavigate }) {
  const slides = useMemo(() => (deck && Array.isArray(deck.slides) ? deck.slides : []), [deck]);
  const mastersKey = useMemo(() => mastersKeyFor(deck), [deck]);
  const byKey = useMemo(() => warningsBySlide(warnings), [warnings]);
  const [onlyWarn, setOnlyWarn] = useState(false);
  const [mobileView, setMobileView] = useState('grid');

  const selIndex = Math.max(0, slides.findIndex((s) => s.key === selectedKey));
  const selected = slides[selIndex] || null;
  const warnCount = (Array.isArray(warnings) ? warnings : []).filter((w) => w && w.level !== 'info').length;
  const visible = onlyWarn ? slides.filter((s) => byKey.has(s.key)) : slides;
  const groups = groupSlides(visible);
  const general = byKey.get('') || [];
  const theme = deck && deck.theme;
  const chrome = deck && deck.chrome;

  function choose(key) {
    onSelect && onSelect(key);
    setMobileView('viewer');
  }
  const go = (i) => slides[i] && onSelect && onSelect(slides[i].key);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-700">{`${slides.length} slide · ${warnCount} peringatan`}</p>
        <button
          type="button"
          aria-pressed={onlyWarn}
          onClick={() => setOnlyWarn((v) => !v)}
          className={`${CHIP} ${onlyWarn ? 'border-primary-600 bg-primary-50 text-primary-800' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50'}`}
        >
          Hanya yang ada peringatan
        </button>
      </div>

      {general.length > 0 && (
        <details className="rounded-lg border border-gray-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-gray-800">{`Peringatan umum (${general.length})`}</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {general.map((w, i) => (
              <li key={i}>
                <DotLine tone={w.level === 'error' ? 'negative' : w.level === 'info' ? 'neutral' : 'warning'}>{w.message}</DotLine>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
        <nav aria-label="Daftar slide" className={`${mobileView === 'viewer' ? 'hidden lg:block' : 'block'} relative min-w-0 lg:max-h-[75vh] lg:overflow-y-auto lg:pr-1`}>
          {visible.length === 0 ? (
            <p className="text-sm text-gray-600">Tidak ada slide dengan peringatan.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {groups.map((g, gi) => (
                <div key={`${g.label}-${gi}`} className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-600">{g.label}</h3>
                  <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                    {g.slides.map((s) => (
                      <li key={s.key} className="min-w-0">
                        <SlideThumb
                          slide={s}
                          theme={theme}
                          chrome={chrome}
                          mastersKey={mastersKey}
                          surveyId={surveyId}
                          selected={selected ? s.key === selected.key : false}
                          hasWarnings={byKey.has(s.key)}
                          onSelect={choose}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </nav>

        <div className={`${mobileView === 'grid' ? 'hidden lg:flex' : 'flex'} min-w-0 flex-col gap-2`}>
          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setMobileView('grid')}
              className="text-sm font-medium text-primary-700 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-300 rounded"
            >
              ← Semua slide
            </button>
          </div>
          {selected && (
            <SlideViewer
              slide={selected}
              theme={theme}
              chrome={chrome}
              mastersKey={mastersKey}
              surveyId={surveyId}
              index={selIndex}
              total={slides.length}
              warnings={byKey.get(selected.key) || []}
              onPrev={() => go(selIndex - 1)}
              onNext={() => go(selIndex + 1)}
              onNavigate={onNavigate}
            />
          )}
        </div>
      </div>
    </div>
  );
}
