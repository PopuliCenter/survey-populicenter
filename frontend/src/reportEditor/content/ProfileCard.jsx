import { CARD, CARD_TITLE, HINT } from '../styles';
import { COPY } from '../copy';

/**
 * ProfileCard — "Profil Responden (demografi)": pertanyaan di `demographics`
 * (urut sesuai daftar). Kartu selalu paling atas; tidak bisa dihapus/dipindah.
 * Tampil sebagai slide Profil Responden (maks. 4 grafik per slide).
 *
 * @param {{ count: number, searching?: boolean, children: React.ReactNode }} props
 */
export default function ProfileCard({ count, searching = false, children }) {
  return (
    <section className={CARD} aria-labelledby="isi-profile-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="isi-profile-title" className={CARD_TITLE}>Profil Responden (demografi)</h2>
        <span className="text-xs text-gray-700">{count} pertanyaan</span>
      </div>
      <p className={HINT}>Tampil di slide Profil Responden (maks. 4 grafik per slide) dan tabel profil sampel di Metodologi.</p>
      {count === 0 && !searching && <p className="text-sm text-gray-600">{COPY.content.profileEmpty}</p>}
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}
