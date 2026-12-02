import { useState } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import IconButton from '../../components/IconButton';
import MoveButtons from '../components/MoveButtons';
import { COPY } from '../copy';
import { CARD, CHECKBOX, HINT, INPUT, INPUT_INVALID } from '../styles';

/**
 * SectionCard — satu bagian (section_groups[i]): nama, subjudul, slide pembatas,
 * sembunyikan seluruh bagian, urutan bagian, hapus (pertanyaannya pindah ke
 * "Belum masuk bagian"; tidak ada data yang hilang), dan daftar pertanyaannya.
 *
 * @param {object} props
 * @param {{ id: string, title: string, subtitle?: string, show_divider?: false, hidden?: true, question_ids: string[] }} props.group
 * @param {number} props.index
 * @param {number} props.count — jumlah bagian
 * @param {number} props.hiddenCount — pertanyaan tersembunyi di bagian ini
 * @param {string} [props.error]
 * @param {boolean} [props.readOnly]
 * @param {boolean} [props.searching] — pencarian aktif (urutan tidak bisa diubah)
 * @param {(patch: object) => void} props.onUpdate
 * @param {(delta: number) => void} props.onMove
 * @param {() => void} props.onDelete
 * @param {React.ReactNode} props.children — baris pertanyaan (<li>)
 */
export default function SectionCard({
  group,
  index,
  count,
  hiddenCount = 0,
  error,
  readOnly = false,
  searching = false,
  onUpdate,
  onMove,
  onDelete,
  children,
}) {
  const [confirm, setConfirm] = useState(false);
  const id = `section-${group.id}`;
  const title = group.title || '';
  const k = group.question_ids.length;
  const errId = `${id}-error`;

  return (
    <section className={CARD} aria-labelledby={`${id}-heading`} data-section-id={group.id}>
      <h2 id={`${id}-heading`} className="sr-only">Bagian {title || 'tanpa nama'}</h2>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <input
            id={`${id}-title`}
            type="text"
            value={title}
            onChange={(e) => onUpdate({ title: e.target.value })}
            aria-label="Nama bagian"
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? errId : undefined}
            readOnly={readOnly}
            className={`${INPUT} font-semibold ${error ? INPUT_INVALID : ''}`}
          />
          <span className={HINT}>
            {k} pertanyaan{hiddenCount > 0 ? ` · ${hiddenCount} disembunyikan` : ''} · tampil huruf kapital di slide pembatas
          </span>
        </div>
        {!readOnly && (
          <div className="flex shrink-0 items-center gap-0.5">
            <MoveButtons
              label={`bagian '${title}'`}
              canUp={index > 0}
              canDown={index < count - 1}
              onUp={() => onMove(-1)}
              onDown={() => onMove(1)}
              disabledReason={searching ? COPY.content.searchMoveHint : undefined}
            />
            <IconButton icon="trash" label={`Hapus bagian '${title}'`} onClick={() => setConfirm(true)} />
          </div>
        )}
      </div>
      {error && <p id={errId} className="text-xs font-medium text-red-700">{error}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-gray-700">
          Subjudul (opsional)
          <input
            type="text"
            value={group.subtitle || ''}
            onChange={(e) => onUpdate({ subtitle: e.target.value })}
            readOnly={readOnly}
            placeholder="Mis. Penilaian warga"
            className={INPUT}
          />
        </label>
        <div className="flex flex-col justify-end gap-2">
          <label className="inline-flex items-center gap-2 text-sm text-gray-800">
            <input
              type="checkbox"
              className={CHECKBOX}
              checked={group.show_divider !== false}
              disabled={readOnly}
              onChange={(e) => onUpdate({ show_divider: e.target.checked ? undefined : false })}
            />
            Tampilkan slide pembatas
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-gray-800">
            <input
              type="checkbox"
              className={CHECKBOX}
              checked={group.hidden === true}
              disabled={readOnly}
              onChange={(e) => onUpdate({ hidden: e.target.checked ? true : undefined })}
            />
            Sembunyikan seluruh bagian
          </label>
        </div>
      </div>
      {k === 0 && !searching && (
        <p className="text-sm text-gray-600">Belum ada pertanyaan. Pindahkan pertanyaan ke sini lewat &quot;Pindah ke&quot;.</p>
      )}
      <ul className={`flex flex-col gap-2 ${group.hidden ? 'opacity-70' : ''}`}>{children}</ul>
      <ConfirmDialog
        open={confirm}
        tone="primary"
        title={COPY.content.deleteTitle(title)}
        description={COPY.content.deleteBody(k)}
        confirmLabel={COPY.content.deleteConfirm}
        onConfirm={() => {
          setConfirm(false);
          onDelete();
        }}
        onCancel={() => setConfirm(false)}
      />
    </section>
  );
}
