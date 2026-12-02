import { Link } from 'react-router-dom';
import Icon from '../../components/Icon';
import { COPY } from '../copy';
import { BTN_PRIMARY, BTN_SECONDARY } from '../styles';

/**
 * EditorHeader — tautan kembali, judul halaman, ringkasan survei, dan [Unduh PPTX].
 *
 * Unduh PPTX sekunder bagi editor (tombol utamanya Simpan), dan menjadi tombol
 * utama bagi pengguna mode lihat saja yang tidak punya Simpan.
 *
 * @param {{ backTo: string, onBack?: (e) => void, surveyTitle: string, meta?: string,
 *           canEdit: boolean, downloading?: boolean, slow?: boolean, onDownload: () => void }} props
 */
export default function EditorHeader({ backTo, onBack, surveyTitle, meta, canEdit, downloading = false, slow = false, onDownload }) {
  return (
    <div className="flex flex-col gap-3 min-w-0">
      <Link
        to={backTo}
        onClick={onBack}
        className="inline-flex w-fit items-center gap-1.5 rounded text-sm text-gray-600 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-300"
      >
        <Icon name="arrowLeft" className="h-4 w-4" />
        {COPY.back}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-bold text-gray-800">{COPY.pageTitle}</h1>
          <p className="break-words text-sm text-gray-700">{surveyTitle}</p>
          {meta && <p className="text-2xs text-gray-500">{meta}</p>}
        </div>
        <button
          type="button"
          onClick={onDownload}
          disabled={downloading}
          aria-label={COPY.download}
          className={canEdit ? BTN_SECONDARY : BTN_PRIMARY}
        >
          <Icon name="download" className="h-4 w-4" />
          {downloading ? COPY.downloading : COPY.download}
        </button>
      </div>
      {downloading && slow && <p role="status" className="text-2xs text-gray-500">{COPY.downloadSlow}</p>}
    </div>
  );
}
