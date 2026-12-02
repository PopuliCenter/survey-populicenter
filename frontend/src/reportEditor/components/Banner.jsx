import Icon from '../../components/Icon';

/**
 * Banner — pemberitahuan sebaris di halaman editor laporan.
 *
 * Props beku sejak WP0 (dipakai juga oleh tab Gelombang, Tabel Silang, Pratinjau).
 *
 * @param {object} props
 * @param {'info'|'warning'|'error'|'readonly'} [props.tone='info']
 * @param {string} [props.title] — teks tebal di awal
 * @param {React.ReactNode} props.children
 * @param {React.ReactNode} [props.action] — tombol sekunder/tautan (bukan tombol utama)
 */
const TONES = {
  info: { box: 'border-blue-200 bg-blue-50 text-blue-800', icon: 'clock', role: 'status' },
  warning: { box: 'border-amber-200 bg-amber-50 text-amber-800', icon: 'alert', role: 'status' },
  error: { box: 'border-red-200 bg-red-50 text-red-800', icon: 'xCircle', role: 'alert' },
  readonly: { box: 'border-gray-200 bg-gray-50 text-gray-800', icon: 'lock', role: 'note' },
};

export default function Banner({ tone = 'info', title, children, action }) {
  const key = TONES[tone] ? tone : 'info';
  const t = TONES[key];
  return (
    <div
      role={t.role}
      data-tone={key}
      className={`flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm ${t.box}`}
    >
      <span className="flex min-w-0 flex-1 items-start gap-2">
        <Icon name={t.icon} className="w-4 h-4 shrink-0 mt-0.5" />
        <span className="min-w-0">
          {title && <b className="font-semibold">{title}</b>}
          {title && children ? ' ' : null}
          {children}
        </span>
      </span>
      {action && <span className="flex shrink-0 items-center gap-2">{action}</span>}
    </div>
  );
}
