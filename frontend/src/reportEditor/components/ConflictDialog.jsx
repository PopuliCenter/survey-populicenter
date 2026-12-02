import { useId, useRef } from 'react';
import useModalA11y from '../../hooks/useModalA11y';
import { COPY } from '../copy';
import { fmtDateTimeId } from '../format';
import { BTN_PRIMARY, BTN_SECONDARY } from '../styles';

/**
 * ChoiceDialog — dialog modal dengan beberapa pilihan (Escape / klik latar =
 * tutup tanpa memilih). Fokus terkunci di dalam dan kembali ke pemicu.
 *
 * @param {{ open: boolean, title: string, children?: React.ReactNode,
 *           actions: Array<{ label: string, onClick: () => void, primary?: boolean, disabled?: boolean }>,
 *           onClose: () => void }} props
 */
export function ChoiceDialog({ open, title, children, actions, onClose }) {
  const ref = useRef(null);
  const titleId = useId();
  useModalA11y(open, onClose, ref);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" aria-label="Tutup" onClick={onClose} className="absolute inset-0 bg-black/50 cursor-default" />
      <div ref={ref} tabIndex={-1} className="relative flex w-full max-w-md flex-col gap-4 rounded-xl bg-white p-6 shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-gray-900">{title}</h3>
        {children && <div className="flex flex-col gap-2 text-sm text-gray-700">{children}</div>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={a.onClick}
              disabled={a.disabled}
              className={a.primary ? BTN_PRIMARY : BTN_SECONDARY}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** "baru saja" / "5 menit lalu" / tanggal-jam WIB. */
export function relativeTime(iso, now = Date.now()) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 'baru saja';
  const min = Math.round((now - t) / 60000);
  if (min < 1) return 'baru saja';
  if (min < 60) return `${min} menit lalu`;
  return fmtDateTimeId(t);
}

/**
 * ConflictDialog — Simpan ditolak 409 karena pengaturan sudah diubah orang lain.
 * "Terapkan perubahan saya" menerapkan patch pengguna di atas versi terbaru lalu
 * menyimpan ulang; "Buang perubahan saya" memuat ulang versi terbaru.
 *
 * @param {{ open: boolean, current?: object, currentMeta?: object, busy?: boolean,
 *           onApply: () => void, onDiscard: () => void, onClose: () => void }} props
 */
export default function ConflictDialog({ open, current, busy = false, onApply, onDiscard, onClose }) {
  const by = current && current.updated_by;
  const who = (by && (by.email || by.name)) || 'pengguna lain';
  const when = relativeTime(current && current.updated_at);
  return (
    <ChoiceDialog
      open={open}
      title={COPY.conflict.title}
      onClose={onClose}
      actions={[
        { label: COPY.conflict.discard, onClick: onDiscard, disabled: busy },
        { label: COPY.conflict.apply, onClick: onApply, primary: true, disabled: busy },
      ]}
    >
      <p>{COPY.conflict.body(who, when)}</p>
    </ChoiceDialog>
  );
}
