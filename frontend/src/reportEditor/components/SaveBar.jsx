import StatusDot from './StatusDot';
import { COPY } from '../copy';
import { BTN_PRIMARY, BTN_SECONDARY } from '../styles';

/**
 * SaveBar — bilah simpan lengket di bawah area konten (hanya untuk editor).
 * Kiri: status perubahan. Kanan: [Batalkan perubahan] (sekunder, bila ada
 * perubahan) dan [Simpan] — satu-satunya tombol utama di layar.
 *
 * Margin negatif menyamakan lebar dengan padding `main` di Layout
 * (p-4 / md:px-8), jadi bilah tidak meluap di layar 375 px.
 *
 * @param {{ count: number, errorCount?: number, saving?: boolean,
 *           onSave: () => void, onDiscard: () => void }} props
 */
export default function SaveBar({ count, errorCount = 0, saving = false, onSave, onDiscard }) {
  const dirty = count > 0;
  return (
    <div
      role="region"
      aria-label="Simpan perubahan"
      className="sticky bottom-0 z-20 -mx-4 md:-mx-8 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 bg-white px-4 py-3 md:px-8"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" aria-live="polite">
        <StatusDot tone={dirty ? 'warning' : 'neutral'}>{dirty ? COPY.dirty(count) : COPY.clean}</StatusDot>
        {errorCount > 0 && <StatusDot tone="negative">{COPY.fixErrors(errorCount)}</StatusDot>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {dirty && (
          <button type="button" onClick={onDiscard} disabled={saving} className={BTN_SECONDARY}>
            {COPY.discard}
          </button>
        )}
        <button
          type="button"
          onClick={onSave}
          disabled={!dirty || errorCount > 0 || saving}
          className={BTN_PRIMARY}
        >
          {saving ? COPY.saving : COPY.save}
        </button>
      </div>
    </div>
  );
}
