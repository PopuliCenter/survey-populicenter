/**
 * StatusDot — status sebagai titik + teks (aturan sistem desain: warna hanya
 * membawa makna, selalu disertai teks).
 *
 * Props beku sejak WP0 (dipakai juga oleh tab Gelombang, Tabel Silang, Pratinjau).
 *
 * @param {{ tone?: 'positive'|'warning'|'negative'|'neutral', children: React.ReactNode }} props
 */
const DOT = {
  positive: 'bg-green-600',
  warning: 'bg-amber-500',
  negative: 'bg-red-600',
  neutral: 'bg-gray-400',
};

const TEXT = {
  positive: 'text-gray-800',
  warning: 'text-amber-800',
  negative: 'text-red-700',
  neutral: 'text-gray-700',
};

export default function StatusDot({ tone = 'neutral', children }) {
  const t = DOT[tone] ? tone : 'neutral';
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${TEXT[t]}`} data-tone={t}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT[t]}`} aria-hidden="true" />
      {children}
    </span>
  );
}
