import { useRef } from 'react';
import LazyInView from '../../components/LazyInView';
import SlideCanvas from './SlideCanvas';
import { useElementWidth } from './SlideViewer';

/**
 * Gambar kecil satu slide (editor §6.6). Nama aksesibel ada di tombol; kanvas
 * sendiri aria-hidden. Kanvas baru dirender saat mendekati layar (LazyInView),
 * jadi dek 60 slide tetap ringan. Lebar kanvas mengikuti sel kisi (rel desktop
 * ± 208 px; kisi ponsel selebar kolom), dijepit 160..480 px.
 */
export default function SlideThumb({
  slide,
  theme,
  chrome,
  mastersKey,
  surveyId,
  width: fixedWidth,
  selected = false,
  hasWarnings = false,
  onSelect,
}) {
  const boxRef = useRef(null);
  const measured = useElementWidth(boxRef, { min: 160, max: 480, fallback: 208 });
  const width = fixedWidth || measured || 208;
  const H = Math.round((width * 7.5) / 10.833);
  const title = slide.title || slide.key;
  return (
    <button
      type="button"
      onClick={() => onSelect && onSelect(slide.key)}
      aria-label={`Slide ${slide.number}: ${title}`}
      aria-current={selected ? 'true' : undefined}
      data-slide-thumb={slide.key}
      className={`flex w-full flex-col gap-1 rounded-lg border p-1.5 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-primary-400 ${
        selected ? 'border-primary-600 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'
      }`}
    >
      <span ref={boxRef} className="block w-full overflow-hidden rounded border border-gray-200">
        <LazyInView minHeight={H}>
          <SlideCanvas slide={slide} theme={theme} chrome={chrome} mastersKey={mastersKey} surveyId={surveyId} width={width} />
        </LazyInView>
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-2xs text-gray-700">
        {hasWarnings && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />}
        <span className="truncate">{`${slide.number}. ${title}`}</span>
      </span>
    </button>
  );
}
