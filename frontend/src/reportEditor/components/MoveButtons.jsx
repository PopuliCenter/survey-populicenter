import IconButton from '../../components/IconButton';

/**
 * MoveButtons — pasangan tombol naik/turun untuk mengubah urutan baris.
 *
 * Props beku (PLAN §5 WP0): { label, canUp, canDown, onUp, onDown }.
 * Tambahan opsional:
 *   - `idBase`: menulis `data-move-id="<idBase>:up|down"` pada tombol, sehingga
 *     pemanggil bisa mengembalikan fokus ke tombol yang sama setelah baris pindah.
 *   - `disabledReason`: bila diisi, kedua tombol nonaktif dan alasannya menjadi
 *     label (mis. "Kosongkan pencarian untuk mengubah urutan").
 *
 * @param {object} props
 * @param {string} props.label — nama benda yang dipindah, mis. "bagian Kinerja Layanan"
 * @param {boolean} props.canUp
 * @param {boolean} props.canDown
 * @param {() => void} props.onUp
 * @param {() => void} props.onDown
 * @param {string} [props.idBase]
 * @param {string} [props.disabledReason]
 */
export default function MoveButtons({ label, canUp, canDown, onUp, onDown, idBase, disabledReason }) {
  const upLabel = disabledReason || `Pindahkan ${label} ke atas`;
  const downLabel = disabledReason || `Pindahkan ${label} ke bawah`;
  return (
    <span className="inline-flex items-center gap-0.5">
      <IconButton
        icon="moveUp"
        label={upLabel}
        onClick={onUp}
        disabled={!canUp || !!disabledReason}
        {...(idBase ? { 'data-move-id': `${idBase}:up` } : {})}
      />
      <IconButton
        icon="moveDown"
        label={downLabel}
        onClick={onDown}
        disabled={!canDown || !!disabledReason}
        {...(idBase ? { 'data-move-id': `${idBase}:down` } : {})}
      />
    </span>
  );
}
