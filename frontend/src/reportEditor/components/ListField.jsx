import IconButton from '../../components/IconButton';
import MoveButtons from './MoveButtons';
import { COPY } from '../copy';
import { BTN_SECONDARY_SM, HINT, INPUT, INPUT_INVALID } from '../styles';

/**
 * ListField — daftar poin teks yang bisa ditambah, diubah urutannya, dan dihapus
 * (catatan desain, sumber data populasi, catatan tambahan).
 *
 * @param {object} props
 * @param {string} props.id — prefiks id elemen
 * @param {string} props.label — nama daftar, dipakai di label aksesibel per poin
 * @param {string[]} props.items
 * @param {(items: string[]) => void} props.onChange
 * @param {boolean} [props.readOnly]
 * @param {number} [props.maxItems=20]
 * @param {number} [props.minItems=0] — ≥ 1: poin terakhir tidak bisa dihapus
 * @param {boolean} [props.invalid]
 * @param {string} [props.describedBy]
 * @param {string} [props.placeholder]
 */
export default function ListField({
  id,
  label,
  items,
  onChange,
  readOnly = false,
  maxItems = 20,
  minItems = 0,
  invalid = false,
  describedBy,
  placeholder,
}) {
  const list = Array.isArray(items) ? items : [];
  const lockLast = minItems > 0 && list.length <= minItems;

  function update(i, text) {
    const next = [...list];
    next[i] = text;
    onChange(next);
  }
  function move(i, delta) {
    const j = i + delta;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }
  function remove(i) {
    onChange(list.filter((_, k) => k !== i));
  }
  function add() {
    onChange([...list, '']);
    requestAnimationFrame(() => {
      const el = document.getElementById(`${id}-${list.length}`);
      if (el) el.focus();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {list.length === 0 && readOnly && <p className="text-sm text-gray-600">—</p>}
      {list.map((text, i) => (
        // Indeks sebagai kunci: poin tidak punya id; urutan berubah hanya lewat tombol.
        <div key={i} className="flex items-start gap-2 min-w-0">
          <span className="w-5 shrink-0 pt-2 text-right text-xs text-gray-500" aria-hidden="true">{i + 1}.</span>
          <textarea
            id={`${id}-${i}`}
            aria-label={`${label} — poin ${i + 1}`}
            aria-invalid={invalid ? 'true' : undefined}
            aria-describedby={describedBy}
            rows={2}
            value={text}
            placeholder={placeholder}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) => update(i, e.target.value)}
            className={`${INPUT} ${invalid ? INPUT_INVALID : ''}`}
          />
          {!readOnly && (
            <span className="flex shrink-0 flex-wrap items-center">
              <MoveButtons
                label={`poin ${i + 1}`}
                canUp={i > 0}
                canDown={i < list.length - 1}
                onUp={() => move(i, -1)}
                onDown={() => move(i, 1)}
              />
              <IconButton
                icon="trash"
                label={`Hapus poin ${i + 1}`}
                onClick={() => remove(i)}
                disabled={lockLast}
              />
            </span>
          )}
        </div>
      ))}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={add} disabled={list.length >= maxItems} className={BTN_SECONDARY_SM}>
            + {COPY.field.addItem}
          </button>
          {lockLast && <span className={HINT}>{COPY.field.lastItemHint}</span>}
        </div>
      )}
    </div>
  );
}
