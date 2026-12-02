import { useState } from 'react';
import Banner from '../components/Banner';
import DeckPreview from '../preview/DeckPreview';
import useDeckPreview from '../hooks/useDeckPreview';

/**
 * Tab Pratinjau (PLAN §5 WP7). Props dibekukan (PLAN §5 WP0):
 *   { surveyId, canEdit, draft, dirty, onNavigate, onAutoTexts }
 *
 * Editor mengirim draf (`{config: draft}`) sehingga perubahan yang belum
 * disimpan ikut terlihat; peran baca selalu melihat konfigurasi tersimpan.
 * Pratinjau diambil saat tab dibuka dan saat "Perbarui pratinjau" ditekan.
 * Tombol Unduh PPTX ada di kepala halaman (WP5) dan tetap tersedia walau
 * pratinjau gagal.
 */

const BTN = 'px-3 py-1.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-50 disabled:cursor-not-allowed';

export const PREVIEW_COPY = Object.freeze({
  title: 'Pratinjau laporan',
  building: 'Menyusun pratinjau…',
  stale: 'Ada perubahan sejak pratinjau dibuat.',
  refresh: 'Perbarui pratinjau',
  reload: 'Muat ulang pratinjau',
  retry: 'Coba lagi',
  failPrefix: 'Pratinjau gagal dibuat',
  empty: 'Tidak ada slide yang ditampilkan. Periksa pengaturan di tab Isi Laporan.',
  draftNote: 'Pratinjau memakai perubahan yang belum disimpan.',
  approx: 'Pratinjau ini perkiraan. Huruf, posisi teks, dan grafik di PowerPoint bisa sedikit berbeda; semua grafik dan tabel di PPTX tetap bisa diedit (klik kanan › Edit Data). Pemisah desimal di grafik PowerPoint mengikuti bahasa Office (Indonesia: 38,3).',
});

function readSlideParam() {
  try {
    return new URLSearchParams(window.location.search).get('slide');
  } catch {
    return null;
  }
}

function Skeleton() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="aspect-[10.833/7.5] w-full animate-pulse rounded-lg bg-gray-100" />
      ))}
    </div>
  );
}

export default function PreviewTab({ surveyId, canEdit, draft, dirty, onNavigate, onAutoTexts }) {
  const { deck, warnings, status, error, stale, refresh, elapsedMs } = useDeckPreview({
    surveyId,
    canEdit,
    draft,
    onAutoTexts,
  });
  const [selectedKey, setSelectedKey] = useState(readSlideParam);
  const slides = deck && Array.isArray(deck.slides) ? deck.slides : [];
  const effectiveKey = slides.some((s) => s.key === selectedKey) ? selectedKey : (slides[0] ? slides[0].key : null);
  const loading = status === 'loading';
  const seconds = Math.floor(elapsedMs / 1000);

  function select(key) {
    setSelectedKey(key);
    if (typeof onNavigate === 'function') onNavigate({ tab: 'pratinjau', slide: key });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-white rounded-xl shadow p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-base font-semibold text-gray-800">{PREVIEW_COPY.title}</h2>
          {!stale && (
            <button type="button" className={BTN} onClick={refresh} disabled={loading}>
              {PREVIEW_COPY.reload}
            </button>
          )}
        </div>
        <p className="text-sm text-gray-600">{PREVIEW_COPY.approx}</p>
        {canEdit && dirty && !stale && <p className="text-xs text-gray-600">{PREVIEW_COPY.draftNote}</p>}
      </div>

      {loading && (
        <p role="status" className="text-sm text-gray-700">
          {seconds >= 3 ? `${PREVIEW_COPY.building} ${seconds} detik` : PREVIEW_COPY.building}
        </p>
      )}

      {status === 'error' && (
        <Banner
          tone="error"
          action={<button type="button" className={BTN} onClick={refresh}>{PREVIEW_COPY.retry}</button>}
        >
          {`${PREVIEW_COPY.failPrefix}: ${error}. Anda tetap bisa mengunduh PPTX.`}
        </Banner>
      )}

      {stale && !loading && (
        <Banner
          tone="info"
          action={<button type="button" className={BTN} onClick={refresh}>{PREVIEW_COPY.refresh}</button>}
        >
          {PREVIEW_COPY.stale}
        </Banner>
      )}

      {loading && !deck && <Skeleton />}

      {deck && slides.length === 0 && (
        <div className="bg-white rounded-xl shadow p-5 flex flex-col items-start gap-2">
          <p className="text-sm text-gray-700">{PREVIEW_COPY.empty}</p>
          {onNavigate && (
            <button type="button" className={BTN} onClick={() => onNavigate({ tab: 'isi' })}>Buka Isi Laporan</button>
          )}
        </div>
      )}

      {deck && slides.length > 0 && (
        <div className={`bg-white rounded-xl shadow p-3 sm:p-5 ${loading ? 'opacity-60' : ''}`} aria-busy={loading || undefined}>
          <DeckPreview
            deck={deck}
            warnings={warnings}
            selectedKey={effectiveKey}
            onSelect={select}
            surveyId={surveyId}
            onNavigate={onNavigate}
          />
        </div>
      )}
    </div>
  );
}
