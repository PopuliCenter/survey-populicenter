import MoveButtons from '../components/MoveButtons';
import StatusDot from '../components/StatusDot';
import { TabLink } from '../components/EditorTabs';
import { BLOCK_LABELS, MIDDLE_BLOCKS } from '../contracts';
import { COPY } from '../copy';
import { autoBlockEnabled, moveBlock, setBlockEnabled, slideBlockOrder } from '../state/editorReducer';
import { CARD, CARD_TITLE, HINT } from '../styles';

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

const CHOICES = [
  { id: 'auto', label: COPY.blocks.auto },
  { id: 'on', label: COPY.blocks.on },
  { id: 'off', label: COPY.blocks.off },
];

const FIXED_NOTE = { cover: 'selalu di awal', closing: 'selalu di akhir' };

/**
 * SlideBlocksPanel — blok slide laporan (menggantikan tab "Urutan Slide"):
 * satu baris per blok dengan pilihan tiga keadaan (Otomatis / Tampil /
 * Sembunyikan) dan ▲▼ untuk blok tengah. Sampul selalu pertama, penutup selalu
 * terakhir. Isian disimpan di `slides` (hanya pilihan eksplisit).
 *
 * @param {{ draft: object, questions: object[], resolved?: object, readOnly?: boolean,
 *           onChange: (slides: object|undefined) => void }} props
 */
export default function SlideBlocksPanel({ draft, questions, resolved, readOnly = false, onChange }) {
  const slides = isPlainObject(draft.slides) ? draft.slides : undefined;
  const explicit = slides && isPlainObject(slides.enabled) ? slides.enabled : {};
  const order = slideBlockOrder(slides);
  const middle = order.filter((b) => MIDDLE_BLOCKS.includes(b));
  const estimate = resolved && resolved.slides && Number.isFinite(resolved.slides.estimated_count)
    ? resolved.slides.estimated_count
    : null;

  return (
    <section className={CARD} aria-labelledby="isi-blocks-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="isi-blocks-title" className={CARD_TITLE}>{COPY.blocks.title}</h2>
        {estimate !== null && <span className="text-xs text-gray-700">{COPY.content.estimate(estimate)}</span>}
      </div>
      <ul className="flex flex-col divide-y divide-gray-100">
        {order.map((block) => {
          const auto = autoBlockEnabled(block, draft, questions);
          const value = typeof explicit[block] === 'boolean' ? (explicit[block] ? 'on' : 'off') : 'auto';
          const effective = value === 'auto' ? auto : value === 'on';
          const label = BLOCK_LABELS[block] || block;
          const mi = middle.indexOf(block);
          const name = `slide-block-${block}`;
          return (
            <li key={block} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium text-gray-900">
                  {label}
                  {FIXED_NOTE[block] && <span className="font-normal text-gray-600"> ({FIXED_NOTE[block]})</span>}
                </span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <StatusDot tone={effective ? 'positive' : 'neutral'}>
                    {value === 'auto' ? (auto ? COPY.blocks.autoOn : COPY.blocks.autoOff) : effective ? COPY.blocks.on : COPY.blocks.off}
                  </StatusDot>
                  {block === 'crosstabs' && <TabLink target={{ tab: 'silang' }}>{COPY.blocks.crosstabLink}</TabLink>}
                </span>
                {block === 'profile' && value === 'on' && !auto && (
                  <StatusDot tone="warning">{COPY.blocks.profileEmpty}</StatusDot>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div role="radiogroup" aria-label={`Tampilkan blok ${label}`} className="inline-flex overflow-hidden rounded-lg border border-gray-300">
                  {CHOICES.map((c) => {
                    const checked = value === c.id;
                    return (
                      <label
                        key={c.id}
                        className={`cursor-pointer border-r border-gray-300 px-2.5 py-1 text-xs font-medium last:border-r-0 focus-within:ring-2 focus-within:ring-primary-300 ${
                          checked ? 'bg-primary-50 text-primary-700' : 'bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name={name}
                          value={c.id}
                          checked={checked}
                          disabled={readOnly}
                          onChange={() => onChange(setBlockEnabled(slides, block, c.id === 'auto' ? undefined : c.id === 'on'))}
                          className="sr-only"
                        />
                        {c.label}
                      </label>
                    );
                  })}
                </div>
                {mi < 0 && !readOnly && <span aria-hidden="true" className="hidden sm:inline-block sm:w-[66px]" />}
                {mi >= 0 && !readOnly && (
                  <MoveButtons
                    label={`blok ${label}`}
                    canUp={mi > 0}
                    canDown={mi < middle.length - 1}
                    onUp={() => onChange(moveBlock(slides, block, -1))}
                    onDown={() => onChange(moveBlock(slides, block, 1))}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className={HINT}>Urutan blok tengah bisa diubah; sampul selalu di awal dan penutup di akhir.</p>
    </section>
  );
}
