import { useMemo, useRef, useState } from 'react';
import useModalA11y from '../../hooks/useModalA11y';
import {
  UI, autoOptionGuess, buildOverrideValue, compatibleTypes, mappableOptions, scoreText,
  setPrimaryPrevOption, unmappedPrev,
} from './waveUtils';

/**
 * Laci pencocokan satu pertanyaan × satu gelombang (data §6.1
 * "QuestionMatchDrawer"). Pilihan "Padanan di {kode}":
 *   - Otomatis (hapus keputusan manual; server mencocokkan ulang setiap kali)
 *   - pertanyaan gelombang lalu yang jenisnya cocok (urut skor, lalu urutan kuesioner)
 *   - "Tidak ada padanan (jangan tampilkan gelombang ini)" → null
 * Tabel opsi "Opsi survei ini | Opsi di {kode}": setiap opsi lama dipakai paling
 * banyak sekali. Simpan menulis string pendek bila opsi tidak disentuh, objek
 * `{question_id, options, rows}` bila diubah.
 *
 * Laci ini memasang komponennya sendiri saat dibuka (pemanggil memberi `key`
 * per sel), sehingga keadaan awal selalu dari sel & keputusan tersimpan.
 *
 * @param {object} props
 * @param {object} props.question — pertanyaan survei ini (bundle.questions[i])
 * @param {object} props.wave — MatchReport.waves[i] ({survey_id, code, title, questions})
 * @param {string} props.code — kode gelombang untuk judul
 * @param {object} [props.cell] — MatchCell
 * @param {object} [props.override] — hasil readOverride (undefined = otomatis)
 * @param {(value: string|null|object) => void} props.onSave
 * @param {() => void} props.onReset
 * @param {() => void} props.onClose
 */
const AUTO = '__auto__';
const NONE = '__none__';

const short = (s, n = 80) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

function normalizeMap(map, curOptions) {
  const out = {};
  for (const c of curOptions) {
    const v = map && map[c.key];
    out[c.key] = Array.isArray(v) ? v.map(String) : [];
  }
  return out;
}

export default function MatchDrawer({ question, wave, code, cell, override, onSave, onReset, onClose }) {
  const boxRef = useRef(null);
  useModalA11y(true, onClose, boxRef);
  const prevQuestions = useMemo(() => (Array.isArray(wave && wave.questions) ? wave.questions : []), [wave]);
  const prevById = useMemo(() => new Map(prevQuestions.map((p) => [p.id, p])), [prevQuestions]);
  const scores = useMemo(() => {
    const m = new Map();
    for (const c of (cell && cell.candidates) || []) if (c && c.question_id) m.set(c.question_id, c.score);
    if (cell && cell.question_id && typeof cell.score === 'number' && !m.has(cell.question_id)) m.set(cell.question_id, cell.score);
    return m;
  }, [cell]);

  const choices = useMemo(() => {
    const list = prevQuestions.filter((p) => compatibleTypes(question.type, p.type));
    return list.slice().sort((a, b) => {
      const sa = typeof scores.get(a.id) === 'number' ? scores.get(a.id) : -1;
      const sb = typeof scores.get(b.id) === 'number' ? scores.get(b.id) : -1;
      return sb - sa || (a.order_index ?? 0) - (b.order_index ?? 0);
    });
  }, [prevQuestions, question.type, scores]);

  const curOptions = useMemo(() => mappableOptions(question), [question]);

  const initialSel = override === undefined ? AUTO : override.question_id === null ? NONE : override.question_id;

  function initialMapping(prevId) {
    const prev = prevById.get(prevId);
    const prevOptions = mappableOptions(prev);
    if (override && !override.shorthand && override.question_id === prevId && Object.keys(override.options).length) {
      return normalizeMap({ ...autoOptionGuess(curOptions, prevOptions), ...override.options }, curOptions);
    }
    if (cell && cell.question_id === prevId && cell.options && cell.options.byCur) {
      return normalizeMap(cell.options.byCur, curOptions);
    }
    return normalizeMap(autoOptionGuess(curOptions, prevOptions), curOptions);
  }

  const [sel, setSel] = useState(initialSel);
  const [mapping, setMapping] = useState(() => (initialSel !== AUTO && initialSel !== NONE ? initialMapping(initialSel) : {}));
  const [touched, setTouched] = useState(() => !!(override && !override.shorthand && override.question_id === initialSel));

  const selectedPrev = sel !== AUTO && sel !== NONE ? prevById.get(sel) || null : null;
  const prevOptions = useMemo(() => mappableOptions(selectedPrev), [selectedPrev]);
  const showOptions = !!selectedPrev && curOptions.length > 0 && prevOptions.length > 0;
  const prevLabel = new Map(prevOptions.map((p) => [p.key, p.label]));
  const unmapped = showOptions ? unmappedPrev(mapping, prevOptions) : [];

  const autoText = (() => {
    const s = cell && cell.status;
    const p = cell && cell.question_id ? prevById.get(cell.question_id) : null;
    const sc = scoreText(cell && cell.score);
    if (s === 'auto' && p) return `Otomatis — ${short(p.text, 60)}${sc ? ` (${sc})` : ''}`;
    if (s === 'review' && p) return `Otomatis — belum dipakai (saran${sc ? ` ${sc}` : ''}: ${short(p.text, 50)})`;
    if (s === 'manual' || s === 'excluded' || s === 'invalid') return 'Otomatis (dicocokkan ulang oleh sistem)';
    return 'Otomatis — tidak ditemukan';
  })();

  function changeSel(value) {
    setSel(value);
    if (value !== AUTO && value !== NONE) {
      setMapping(initialMapping(value));
      setTouched(!!(override && !override.shorthand && override.question_id === value));
    }
  }

  function save() {
    if (sel === AUTO) {
      if (override !== undefined) onReset();
      else onClose();
      return;
    }
    if (sel === NONE) {
      onSave(null);
      return;
    }
    onSave(buildOverrideValue({ questionId: sel, options: mapping, touched: touched && showOptions }));
  }

  const selectId = `match-select-${question.id}`;
  const titleId = `match-drawer-title-${question.id}`;

  return (
    <div className="fixed inset-0 z-[90] flex justify-end" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button type="button" aria-label="Tutup" onClick={onClose} className="absolute inset-0 cursor-default bg-black/50" />
      <div ref={boxRef} tabIndex={-1} className="relative flex h-full w-full max-w-xl flex-col gap-4 overflow-y-auto bg-white p-4 shadow-2xl sm:p-6">
        <h3 id={titleId} className="text-lg font-bold text-gray-900">{`Pencocokan dengan ${code}`}</h3>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-600">Pertanyaan survei ini:</span>
          <p className="text-sm text-gray-900">{question.text}</p>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={selectId} className={UI.label}>{`Padanan di ${code}`}</label>
          <select id={selectId} value={sel} onChange={(e) => changeSel(e.target.value)} className={UI.input}>
            <option value={AUTO}>{autoText}</option>
            {choices.map((p) => {
              const sc = scoreText(scores.get(p.id));
              const no = typeof p.order_index === 'number' ? `P${p.order_index + 1}. ` : '';
              return <option key={p.id} value={p.id}>{`${no}${short(p.text)}${sc ? ` — ${sc}` : ''}`}</option>;
            })}
            {selectedPrev === null && sel !== AUTO && sel !== NONE && (
              <option value={sel}>{`${sel} (tidak ditemukan)`}</option>
            )}
            <option value={NONE}>Tidak ada padanan (jangan tampilkan gelombang ini)</option>
          </select>
          {cell && cell.status === 'invalid' && (
            <p className="text-xs text-red-700">Rujukan manual sebelumnya rusak (pertanyaan dihapus atau jenisnya tidak cocok). Pilih ulang.</p>
          )}
        </div>

        {selectedPrev && curOptions.length > 0 && !showOptions && (
          <p className={UI.small}>Opsi jawaban dipadankan otomatis untuk jenis pertanyaan ini.</p>
        )}

        {showOptions && (
          <div className="flex flex-col gap-2">
            <div className="relative overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-600">
                    <th scope="col" className="py-2 pr-3 font-medium">Opsi survei ini</th>
                    <th scope="col" className="py-2 font-medium">{`Opsi di ${code}`}</th>
                  </tr>
                </thead>
                <tbody>
                  {curOptions.map((c) => {
                    const mapped = mapping[c.key] || [];
                    const extras = mapped.slice(1);
                    const sid = `opt-${question.id}-${c.key}`;
                    return (
                      <tr key={c.key} className="border-b border-gray-100 align-top">
                        <th scope="row" className="py-2 pr-3 text-left font-normal text-gray-900">
                          <label htmlFor={sid}>{c.label}</label>
                        </th>
                        <td className="py-2">
                          <div className="flex flex-col gap-1">
                            <select
                              id={sid}
                              value={mapped[0] || ''}
                              onChange={(e) => {
                                setMapping((m) => setPrimaryPrevOption(m, c.key, e.target.value));
                                setTouched(true);
                              }}
                              className={`${UI.inputSm} w-full`}
                            >
                              <option value="">— tidak ada —</option>
                              {prevOptions.map((p) => (
                                <option key={p.key} value={p.key}>{p.label}</option>
                              ))}
                            </select>
                            {extras.length > 0 && (
                              <span className="flex flex-wrap items-center gap-1 text-xs text-gray-600">
                                <span>juga:</span>
                                {extras.map((k) => (
                                  <span key={k} className={UI.badge}>{prevLabel.get(k) || k}</span>
                                ))}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {unmapped.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 text-xs text-amber-800">
                <span className="font-medium">Belum dipetakan:</span>
                {unmapped.map((p) => <span key={p.key} className={UI.badge}>{p.label}</span>)}
              </div>
            )}
            <p className={UI.small}>{`Opsi tanpa padanan tidak punya angka untuk gelombang ${code} di grafik.`}</p>
          </div>
        )}

        <div className="mt-auto flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-3">
          <button type="button" className={UI.btn} onClick={onClose}>Batal</button>
          {override !== undefined && (
            <button type="button" className={UI.btn} onClick={onReset}>Kembalikan ke otomatis</button>
          )}
          <button type="button" className={UI.primary} onClick={save}>Terapkan</button>
        </div>
      </div>
    </div>
  );
}
