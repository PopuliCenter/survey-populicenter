import React, { useCallback, useEffect, useState } from 'react';
import api from '../services/api';
import CopyButton from './CopyButton';

/**
 * GoogleSheetsPanel — data mentah per responden ditulis server ke satu tab
 * Google Sheets lewat service account ("email robot").
 *
 * Admin: menyambungkan, mengatur otomatis, memutuskan. Supervisor: melihat
 * status & menekan Sinkronkan. Penulisan dikerjakan worker; panel ini memantau.
 */
const POLL_MS = 3000;
// Antrean yang tak bergerak selama ini dianggap macet: tombol dibuka lagi.
const STUCK_MS = 15 * 60 * 1000;

const STATUS = {
  queued: { label: 'Menunggu giliran', cls: 'bg-gray-100 text-gray-700' },
  running: { label: 'Sedang menulis', cls: 'bg-gray-100 text-gray-700' },
  ok: { label: 'Tersinkron', cls: 'bg-green-50 text-green-700' },
  error: { label: 'Gagal', cls: 'bg-red-50 text-red-700' },
};

const BTN = 'px-3 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg disabled:opacity-50';

const fmtTime = (iso) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const messageOf = (err, fallback) => err.response?.data?.error || err.message || fallback;

function ServerSetup({ invalid }) {
  return (
    <div className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-2">
      <p className="font-medium text-gray-800">
        {invalid ? 'Berkas kunci di server tidak bisa dibaca' : 'Kunci Google belum dipasang di server'}
      </p>
      <p>Cukup sekali untuk semua survei:</p>
      <ol className="list-decimal pl-5 space-y-1">
        <li>Di <span className="font-medium">console.cloud.google.com</span>, buat project baru dan aktifkan <span className="font-medium">Google Sheets API</span>.</li>
        <li>Buat <span className="font-medium">Service Account</span> khusus aplikasi ini, lalu <em>Keys → Add key → JSON</em>.</li>
        <li>Simpan berkas itu di server sebagai <code className="font-mono text-xs">secrets/google-sheets.json</code>, lalu muat ulang halaman ini.</li>
      </ol>
      <p className="text-gray-500">Kunci hanya disimpan di server, tidak ditempel di aplikasi.</p>
    </div>
  );
}

function ConnectForm({ robotEmail, busy, onSubmit, onCancel }) {
  const [link, setLink] = useState('');
  const [auto, setAuto] = useState(true);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => { e.preventDefault(); onSubmit({ spreadsheet: link.trim(), auto }); }}
    >
      <div>
        <p className="text-sm text-gray-700">
          1. Di spreadsheet, tekan <em>Bagikan</em>, tempel email robot ini, dan pilih <span className="font-medium">Editor</span>:
        </p>
        <div className="mt-1 flex items-center gap-2">
          <code className="min-w-0 truncate text-xs font-mono text-gray-800 bg-gray-50 border border-gray-200 rounded-md px-2 py-1.5" title={robotEmail}>{robotEmail}</code>
          <CopyButton text={robotEmail} label="Salin email" />
        </div>
      </div>
      <div>
        <label htmlFor="sheet-link" className="text-sm text-gray-700">2. Tempel alamat spreadsheet:</label>
        <input
          id="sheet-link"
          type="text"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="https://docs.google.com/spreadsheets/d/…"
          className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800"
        />
      </div>
      <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="mt-0.5" />
        <span>Perbarui otomatis tiap ±30 menit bila ada data baru</span>
      </label>
      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
        Berisi data per responden, termasuk koordinat GPS. Siapa pun yang bisa membuka spreadsheet itu bisa
        melihatnya, jadi jangan setel &ldquo;Siapa saja yang memiliki link&rdquo;.
      </p>
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !link.trim()} className={BTN}>
          {busy ? 'Menyambungkan…' : 'Sambungkan'}
        </button>
        {onCancel && <button type="button" onClick={onCancel} disabled={busy} className={BTN}>Batal</button>}
      </div>
    </form>
  );
}

/** @param {{ surveyId: string, canManage?: boolean }} props canManage = admin */
function GoogleSheetsPanel({ surveyId, canManage = false }) {
  const [data, setData] = useState(null); // { robot: { state, email }, sync }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [changing, setChanging] = useState(false);
  const base = `/reports/surveys/${surveyId}/sheet-sync`;

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setChanging(false);
    api.get(base)
      .then((res) => { if (alive) setData(res.data); })
      .catch((err) => { if (alive) setError(messageOf(err, 'Gagal memuat status Google Sheets.')); });
    return () => { alive = false; };
  }, [base]);

  const sync = data?.sync || null;
  const waiting = !!sync && (sync.status === 'queued' || sync.status === 'running');
  // updated_at = kapan status terakhir berubah (bukan kapan sinkron terakhir berhasil).
  const stuck = waiting && Date.now() - new Date(sync.updated_at).getTime() > STUCK_MS;
  const active = waiting && !stuck;

  // Pantau sampai worker selesai. Galat jaringan sesaat diabaikan; dicoba lagi.
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const timer = setInterval(() => {
      api.get(base).then((res) => { if (alive) setData(res.data); }).catch(() => {});
    }, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [active, base]);

  const act = useCallback(async (request, fallback) => {
    setBusy(true);
    setError(null);
    try {
      const res = await request();
      setData(res.data);
      return true;
    } catch (err) {
      setError(messageOf(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const connect = async (body) => {
    if (await act(() => api.put(base, body), 'Gagal menyambungkan.')) setChanging(false);
  };
  const disconnect = () => {
    if (!window.confirm('Putuskan sambungan? Data yang sudah tertulis di spreadsheet TIDAK ikut terhapus; hapus tab-nya sendiri bila perlu.')) return;
    act(() => api.delete(base), 'Gagal memutuskan sambungan.');
  };

  const status = sync && (STATUS[sync.status] || STATUS.queued);
  const robotReady = data?.robot?.state === 'ok';

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium text-gray-800">Data mentah ke Google Sheets</p>
        <p className="text-xs text-gray-500 mt-0.5">
          Aplikasi menulis satu baris per responden ke satu tab spreadsheet, tanpa tautan publik. Respons yang
          dikecualikan atau dihapus ikut hilang saat sinkron berikutnya.
        </p>
      </div>

      {error && (
        <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>
      )}
      {!data && !error && <p className="text-sm text-gray-500">Memuat status Google Sheets…</p>}

      {data && !robotReady && (canManage
        ? <ServerSetup invalid={data.robot?.state === 'invalid'} />
        : <p className="text-sm text-gray-500">Belum siap dipakai. Minta admin memasang kunci Google di server.</p>)}

      {data && robotReady && !sync && !canManage && (
        <p className="text-sm text-gray-500">Survei ini belum tersambung. Hanya admin yang bisa menyambungkan.</p>
      )}
      {data && robotReady && canManage && (!sync || changing) && (
        <ConnectForm
          key={`${surveyId}-${changing}`}
          robotEmail={data.robot.email}
          busy={busy}
          onSubmit={connect}
          onCancel={sync ? () => setChanging(false) : null}
        />
      )}

      {sync && !changing && (
        <div className="border border-gray-200 rounded-lg p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span role="status" className={`px-2 py-0.5 rounded text-xs font-medium ${status.cls}`}>{status.label}</span>
            <a href={sync.url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary-700 hover:underline">
              Buka tab &ldquo;{sync.sheet_title}&rdquo;
            </a>
            {sync.last_synced_at && (
              <span className="text-xs text-gray-500">
                {Number(sync.row_count || 0).toLocaleString('id-ID')} responden · {fmtTime(sync.last_synced_at)}
              </span>
            )}
          </div>
          {sync.status === 'error' && sync.last_error && <p className="text-sm text-red-700">{sync.last_error}</p>}
          {canManage && (
            <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={sync.auto}
                disabled={busy}
                onChange={(e) => act(() => api.put(base, { auto: e.target.checked }), 'Gagal menyimpan.')}
                className="mt-0.5"
              />
              <span>Perbarui otomatis tiap ±30 menit bila ada data baru</span>
            </label>
          )}
          {!canManage && <p className="text-xs text-gray-500">Pembaruan otomatis: {sync.auto ? 'menyala' : 'mati'}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || active || !robotReady}
              onClick={() => act(() => api.post(`${base}/run`), 'Gagal memulai sinkron.')}
              className={BTN}
            >
              Sinkronkan sekarang
            </button>
            {canManage && (
              <>
                <button type="button" disabled={busy || !robotReady} onClick={() => setChanging(true)} className={BTN}>Ganti spreadsheet</button>
                <button type="button" disabled={busy} onClick={disconnect} className="px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 rounded-lg disabled:opacity-50">
                  Putuskan
                </button>
              </>
            )}
          </div>
          <p className="text-xs text-gray-500">
            Isi tab ini selalu ditimpa. Taruh catatan, rumus, dan pivot di tab lain.
          </p>
        </div>
      )}
    </div>
  );
}

export default GoogleSheetsPanel;
