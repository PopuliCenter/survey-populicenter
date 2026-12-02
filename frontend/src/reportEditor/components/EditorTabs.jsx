import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { COPY } from '../copy';
import { targetToParams } from '../contracts';
import { BTN_LINK } from '../styles';

/** Query string untuk target editor `{ tab, q?, ct?, slide? }` → "?tab=isi&q=q-5". */
export function targetSearch(target) {
  return `?${new URLSearchParams(targetToParams(target)).toString()}`;
}

/**
 * TabLink — tautan ke tab lain di editor (mengganti ?tab=… tanpa menumpuk riwayat).
 * Berupa <a>, jadi tetap bisa diklik di dalam <fieldset disabled> (mode lihat saja).
 *
 * @param {{ target: { tab: string, q?: string, ct?: string, slide?: string },
 *           children: React.ReactNode, className?: string }} props
 */
export function TabLink({ target, children, className = BTN_LINK }) {
  return (
    <Link to={{ search: targetSearch(target) }} replace className={className}>
      {children}
    </Link>
  );
}

/**
 * EditorTabs — daftar tab (role="tablist"). Panah kiri/kanan, Home, End
 * berpindah tab. Lencana: titik merah + jumlah galat, atau titik kuning +
 * jumlah peringatan. Strip bisa digulir mendatar sendiri; halaman tidak.
 *
 * Strip WAJIB `relative`: teks `sr-only` di lencana berposisi absolut. Tanpa
 * induk berposisi, ia lolos dari area gulir strip dan melebarkan halaman
 * (375 px → 586 px saat tab di luar layar punya lencana).
 *
 * @param {{ tabs: Array<{ id: string, label: string, errors?: number, warnings?: number }>,
 *           active: string, onSelect: (id: string) => void }} props
 */
export default function EditorTabs({ tabs, active, onSelect }) {
  const refs = useRef({});

  function onKeyDown(e, i) {
    const n = tabs.length;
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % n;
    else if (e.key === 'ArrowLeft') j = (i - 1 + n) % n;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = n - 1;
    if (j === null) return;
    e.preventDefault();
    const next = tabs[j].id;
    onSelect(next);
    const el = refs.current[next];
    if (el) el.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={COPY.tablistLabel}
      className="relative flex min-w-0 gap-1 overflow-x-auto overflow-y-hidden whitespace-nowrap border-b border-gray-200"
    >
      {tabs.map((t, i) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => { refs.current[t.id] = el; }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-controls={`panel-${t.id}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-300 ${
              selected ? 'border-primary-600 text-primary-700' : 'border-transparent text-gray-600 hover:text-gray-900'
            }`}
          >
            {t.label}
            {t.errors > 0 ? (
              <span className="inline-flex items-center gap-1 text-2xs font-semibold text-red-700">
                <span className="h-1.5 w-1.5 rounded-full bg-red-600" aria-hidden="true" />
                <span aria-hidden="true">{t.errors}</span>
                <span className="sr-only">({t.errors} kesalahan)</span>
              </span>
            ) : t.warnings > 0 ? (
              <span className="inline-flex items-center gap-1 text-2xs font-semibold text-amber-700">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                <span aria-hidden="true">{t.warnings}</span>
                <span className="sr-only">({t.warnings} peringatan)</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
