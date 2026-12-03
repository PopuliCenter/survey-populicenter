import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../../services/api';
import {
  getQueueByStatus,
  updateQueueStatus,
  clearSyncedQueue,
  deleteQueueEntry,
  getPendingCount,
  getMediaFilesByLocalId,
  deleteMediaFilesByLocalId,
} from '../../utils/storage';
import { addNetworkListener, getNetworkStatus, hapticNotify } from '../../utils/capacitorBridge';
import { toastSuccess, toastWarning } from '../../utils/toastBus';
import { isTemporaryFailure } from '../utils/submitError';

// SATU sinkron untuk seluruh aplikasi, bukan per layar. Dulu kuncinya per layar:
// daftar survei mulai mengunggah, TPD membuka kuesioner, lalu layar kuesioner
// menyinkron data yang SAMA sekali lagi → kiriman ganda, sebagian ditandai gagal.
let activeSync = null;

async function sendEntry(entry) {
  // Step 1: upload media files first (audio, photos, signature)
  const mediaFiles = await getMediaFilesByLocalId(entry.localId);
  let signature_path = null;
  const audio_paths = []; // bisa >1 segmen (wawancara di-pending lalu dilanjutkan)
  const photo_paths = [];

  for (const media of mediaFiles) {
    const formData = new FormData();
    formData.append(media.type === 'audio' ? 'audio' : media.type === 'signature' ? 'signature' : 'photo', media.blob, media.filename);

    let endpoint;
    if (media.type === 'audio') endpoint = '/upload/audio';
    else if (media.type === 'signature') endpoint = '/upload/signature';
    else endpoint = '/upload/photo';

    const uploadRes = await api.post(endpoint, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000, // unggah media: beri waktu lebih untuk koneksi lambat
    });

    if (media.type === 'audio') audio_paths.push(uploadRes.data.path);
    else if (media.type === 'signature') signature_path = uploadRes.data.path;
    else photo_paths.push(uploadRes.data.path);
  }

  const payload = {
    survey_id: entry.survey_id,
    answers: entry.answers,
    geo: entry.geo,
  };
  if (audio_paths.length > 0) payload.audio_paths = audio_paths;
  if (signature_path) payload.signature_path = signature_path;
  if (photo_paths.length > 0) payload.photo_paths = photo_paths;
  if (entry.start_geo) {
    payload.start_latitude = entry.start_geo.lat;
    payload.start_longitude = entry.start_geo.lng;
    payload.start_geo_status = entry.start_geo.status;
  }
  // Durasi wawancara ASLI: sesi /start di bawah dibuat SAAT SINKRON, jadi tanpa
  // ini durasi ≈ 0. Teruskan waktu wawancara yang direkam klien.
  if (entry.client_start_time) payload.client_start_time = entry.client_start_time;
  if (entry.client_end_time) payload.client_end_time = entry.client_end_time;

  // Step 2: pakai sesi dari percobaan online bila ada. Server mengenali sesi yang
  // sudah tersimpan & membalas sukses — termasuk saat kuota TPD sudah penuh.
  if (entry.session_token) {
    try {
      await api.post('/responses/submit', { ...payload, session_token: entry.session_token }, { keepLoginOn401: true });
      return;
    } catch (err) {
      // Sesi kedaluwarsa (401) / sudah dibersihkan server (404) → buka sesi baru.
      if (![401, 404].includes(err.response?.status)) throw err;
    }
  }

  // Step 3: start a response session, then submit
  const startRes = await api.post('/responses/start', { survey_id: entry.survey_id });
  await api.post('/responses/submit', { ...payload, session_token: startRes.data.session_token });
}

/**
 * Kirim seluruh antrean, satu per satu.
 * @returns {Promise<boolean>} true bila terhenti oleh gangguan sementara
 */
async function runSync() {
  const handled = new Set();
  let syncedCount = 0;
  let failedCount = 0;
  let interrupted = false;

  try {
    // Baca ulang tiap putaran: data yang masuk antrean di tengah sinkron ikut terkirim.
    for (;;) {
      const entry = (await getQueueByStatus('pending')).find((e) => !handled.has(e.localId));
      if (!entry) break;
      handled.add(entry.localId);
      try {
        await sendEntry(entry);
        // Success: mark as synced and clean up media files
        await updateQueueStatus(entry.localId, 'synced');
        await deleteMediaFilesByLocalId(entry.localId);
        syncedCount += 1;
      } catch (err) {
        if (isTemporaryFailure(err)) {
          // Jaringan putus / server sibuk — berhenti; data tetap 'pending'.
          console.warn('useSyncManager: gangguan sementara, sinkron ditunda', err.message);
          interrupted = true;
          break;
        }
        // Server menolak datanya — mark as failed, continue to next
        const errorMessage =
          err.response?.data?.error ||
          err.response?.data?.message ||
          `Error ${err.response.status}`;
        await updateQueueStatus(entry.localId, 'failed', errorMessage);
        failedCount += 1;
      }
    }

    // Clean up synced entries
    await clearSyncedQueue();
  } catch (err) {
    console.error('useSyncManager: syncNow error', err);
  }

  // Umpan balik hasil sinkron (pop-up sesaat) — hanya bila ada yang diproses.
  if (syncedCount > 0 && failedCount === 0) {
    toastSuccess(`${syncedCount} data berhasil terkirim`);
    hapticNotify('success');
  } else if (syncedCount > 0 && failedCount > 0) {
    toastWarning(`${syncedCount} terkirim, ${failedCount} gagal`);
    hapticNotify('warning');
  } else if (failedCount > 0) {
    toastWarning(`${failedCount} data gagal terkirim — coba lagi nanti`);
    hapticNotify('warning');
  }
  return interrupted;
}

/**
 * Hook untuk mengelola sinkronisasi Offline Queue ke backend.
 *
 * @returns {{
 *   isOnline: boolean,
 *   isSyncing: boolean,
 *   pendingCount: number,
 *   failedItems: object[],
 *   syncNow: () => Promise<void>,
 *   deleteFailedItem: (localId: number) => Promise<void>,
 * }}
 */
function useSyncManager() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingItems, setPendingItems] = useState([]);
  const [failedItems, setFailedItems] = useState([]);
  const retryTimerRef = useRef(null);
  const mountedRef = useRef(true);
  const syncRef = useRef(null);

  // ─── Refresh counts from IndexedDB ─────────────────────────────────────────
  const refreshCounts = useCallback(async () => {
    try {
      const count = await getPendingCount();
      const pending = await getQueueByStatus('pending');
      const failed = await getQueueByStatus('failed');
      setPendingCount(count);
      setPendingItems(pending);
      setFailedItems(failed);
    } catch (err) {
      console.error('useSyncManager: refreshCounts error', err);
    }
  }, []);

  // ─── Sync logic ─────────────────────────────────────────────────────────────
  const syncNow = useCallback(async () => {
    if (!navigator.onLine) return;
    clearTimeout(retryTimerRef.current);
    setIsSyncing(true);
    if (!activeSync) activeSync = runSync().finally(() => { activeSync = null; });
    const interrupted = await activeSync;
    setIsSyncing(false);
    await refreshCounts();
    // Coba lagi sendiri 45–90 detik kemudian. Diacak supaya ratusan HP tidak
    // menyerbu bersamaan tepat saat server kembali hidup.
    if (interrupted && mountedRef.current) {
      retryTimerRef.current = setTimeout(() => syncRef.current(), 45000 + Math.random() * 45000);
    }
  }, [refreshCounts]);

  useEffect(() => {
    syncRef.current = syncNow;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(retryTimerRef.current);
    };
  }, [syncNow]);

  // ─── Delete a failed item ───────────────────────────────────────────────────
  const deleteFailedItem = useCallback(async (localId) => {
    try {
      await deleteMediaFilesByLocalId(localId);
      await deleteQueueEntry(localId);
      await refreshCounts();
    } catch (err) {
      console.error('useSyncManager: deleteFailedItem error', err);
    }
  }, [refreshCounts]);

  // ─── Retry a single failed item ─────────────────────────────────────────────
  // Kembalikan status 'failed' → 'pending' (hapus pesan error), lalu picu sync ulang.
  const retryFailedItem = useCallback(async (localId) => {
    try {
      await updateQueueStatus(localId, 'pending', null);
      await refreshCounts();
      if (navigator.onLine) syncNow();
    } catch (err) {
      console.error('useSyncManager: retryFailedItem error', err);
    }
  }, [refreshCounts, syncNow]);

  // ─── Retry all failed items ─────────────────────────────────────────────────
  const retryAllFailed = useCallback(async () => {
    try {
      const failed = await getQueueByStatus('failed');
      for (const entry of failed) {
        await updateQueueStatus(entry.localId, 'pending', null);
      }
      await refreshCounts();
      if (navigator.onLine) syncNow();
    } catch (err) {
      console.error('useSyncManager: retryAllFailed error', err);
    }
  }, [refreshCounts, syncNow]);

  // ─── Status jaringan + sinkron otomatis ─────────────────────────────────────
  // Pakai @capacitor/network (akurat di WebView Android) via capacitorBridge;
  // fallback ke event 'online'/'offline' di web.
  useEffect(() => {
    let cleanup = () => {};
    let active = true;

    refreshCounts();

    (async () => {
      try {
        const init = await getNetworkStatus();
        if (active) {
          setIsOnline(init.connected);
          if (init.connected) syncNow();
        }
      } catch {
        if (active && navigator.onLine) syncNow();
      }

      cleanup = await addNetworkListener(({ connected }) => {
        if (!active) return;
        setIsOnline(connected);
        if (connected) syncNow();
      });
    })();

    return () => { active = false; if (typeof cleanup === 'function') cleanup(); };
  }, [refreshCounts, syncNow]);

  return {
    isOnline,
    isSyncing,
    pendingCount,
    pendingItems,
    failedItems,
    syncNow,
    deleteFailedItem,
    retryFailedItem,
    retryAllFailed,
  };
}

export default useSyncManager;
