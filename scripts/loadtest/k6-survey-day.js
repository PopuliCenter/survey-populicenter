/* eslint-disable */
/**
 * k6-survey-day.js — Simulasi hari-H survei lapangan: 10 wilayah, ratusan TPD
 * login lalu menyetor data (start → upload media → submit) bersamaan.
 *
 * 🚨 STAGING/LOKAL SAJA — DILARANG ke produksi. Skrip hanya berjalan ke
 *    localhost, IP jaringan privat, atau host berawalan "staging.".
 *
 * Prasyarat: seed dulu di server target —
 *   docker compose exec backend node scripts/loadtest-seed.cjs
 *
 * Jalankan (contoh, dari mesin mana pun yang bisa akses staging):
 *   k6 run -e BASE_URL=http://IP-STAGING scripts/loadtest/k6-survey-day.js
 *
 * Knob (env -e):
 *   BASE_URL   (wajib)  mis. http://localhost / http://10.0.0.5
 *   MODE       (load)   load | spike | stress — preset skenario (lihat di bawah)
 *   TPD        (300)    jumlah VU dasar = jumlah akun TPD hasil seeder
 *   RAMP       (2m)     [load] durasi gelombang login (0 → TPD VU)
 *   STEADY     (10m)    [load] durasi beban puncak
 *   SPIKE_VUS  (2×TPD)  [spike] tinggi lonjakan mendadak
 *   STRESS_STEP(TPD)    [stress] kenaikan VU tiap tangga
 *   STRESS_STEPS (5)    [stress] jumlah tangga (mis. 5×300 → puncak 1500 VU)
 *
 * MODE:
 *   load   : ramp landai → tahan. Ambang KETAT (lolos/gagal). Uji utama.
 *   spike  : baseline → LONJAKAN seketika → pulih. Meniru login pagi/sinkron.
 *   stress : naik bertangga sampai jebol. Cari batas & cara gagal.
 *   ⚠ spike/stress mencapai VU > jumlah akun → set di .env target:
 *       LOGIN_IP_RATE_LIMIT_MAX=100000   (semua VU 1 IP, kalau tidak → 429 login)
 *     dan seed kuota besar: LT_QUOTA=100000 (kalau tidak → 403 kuota habis).
 *   MEDIA      (1)      1 = ikut upload foto+audio; 0 = submit data saja
 *   PHOTO_KB   (400)    ukuran foto sintetis
 *   AUDIO_KB   (900)    ukuran audio sintetis
 *   THINK_MIN  (3)      jeda "wawancara" minimum (detik)
 *   THINK_MAX  (8)      jeda maksimum
 *   PASSWORD   (LoadTest#2026)
 *
 * Catatan limiter: semua VU berasal dari SATU IP generator, sehingga pagar
 * login lapis-2 (per-IP, default 100/15 menit) akan menolak login ke-101 —
 * itu BUKTI pagarnya bekerja, bukan bug. Untuk menguji kapasitas penuh dari
 * satu generator, set di .env staging: LOGIN_IP_RATE_LIMIT_MAX=100000
 * (di lapangan nyata tiap TPD punya IP CGNAT berbeda-beda).
 */
import http from 'k6/http';
import { check, sleep, fail } from 'k6';
import crypto from 'k6/crypto';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.BASE_URL;
if (!BASE) fail('BASE_URL wajib diisi, mis. -e BASE_URL=http://ip-staging');
// Daftar IZIN, bukan daftar larangan: domain/IP produksi baru otomatis tertolak.
const HOST = (BASE.match(/^https?:\/\/([^/:@]+)(:\d+)?\/?$/i) || [])[1] || '';
const LOKAL = /^(localhost|127\.0\.0\.1|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})$/i;
if (!LOKAL.test(HOST) && !/(^|\.)staging\./i.test(HOST)) {
  fail('DITOLAK: BASE_URL harus localhost, IP jaringan privat, atau host "staging.…". Load test DILARANG ke produksi.');
}

const TPD = parseInt(__ENV.TPD || '300', 10);
const MEDIA = (__ENV.MEDIA || '1') === '1';
const THINK_MIN = parseFloat(__ENV.THINK_MIN || '3');
const THINK_MAX = parseFloat(__ENV.THINK_MAX || '8');
const PASSWORD = __ENV.PASSWORD || 'LoadTest#2026';
const MODE = (__ENV.MODE || 'load').toLowerCase(); // load | spike | stress

// Media sintetis — dibuat sekali per VU, dipakai ulang tiap iterasi.
const PHOTO = crypto.randomBytes(parseInt(__ENV.PHOTO_KB || '400', 10) * 1024);
const AUDIO = crypto.randomBytes(parseInt(__ENV.AUDIO_KB || '900', 10) * 1024);

const rateLimited = new Counter('rate_limited_429');
const submitOk = new Counter('submit_ok');
const tSubmit = new Trend('submit_duration', true);
const tUpload = new Trend('upload_duration', true);

// ── Preset skenario per MODE ────────────────────────────────────────────────
// load   : beban puncak NORMAL — ramp landai lalu tahan. Uji lolos/gagal.
// spike  : LONJAKAN mendadak (baseline → seketika tinggi). Meniru gelombang
//          login pagi / sinkron serempak saat sinyal balik. Cari: apakah server
//          tersedak & pulih, atau tumbang.
// stress : naik BERTANGGA melewati normal sampai jebol. Cari: batas atas & cara
//          gagalnya (429/antre = aman; korup/OOM = temuan).
const BASELINE = Math.max(5, Math.round(TPD * 0.1)); // baseline kecil utk spike
function scenarioFor(mode) {
  if (mode === 'spike') {
    const spikeVus = parseInt(__ENV.SPIKE_VUS, 10) || TPD * 2;
    return {
      executor: 'ramping-vus', startVUs: BASELINE,
      stages: [
        { duration: '30s', target: BASELINE },  // baseline tenang
        { duration: '10s', target: spikeVus },  // ⚡ LONJAKAN mendadak
        { duration: '1m',  target: spikeVus },  // tahan puncak
        { duration: '10s', target: BASELINE },  // turun cepat
        { duration: '1m',  target: BASELINE },  // pulih? (recovery)
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '20s',
    };
  }
  if (mode === 'stress') {
    const step = parseInt(__ENV.STRESS_STEP, 10) || TPD;    // besar tiap tangga
    const steps = parseInt(__ENV.STRESS_STEPS, 10) || 5;    // jumlah tangga
    const stages = [];
    for (let i = 1; i <= steps; i++) {
      stages.push({ duration: '30s', target: step * i }); // naik ke tangga i
      stages.push({ duration: '1m',  target: step * i }); // tahan & amati
    }
    stages.push({ duration: '30s', target: 0 });
    return { executor: 'ramping-vus', startVUs: 0, stages, gracefulRampDown: '30s' };
  }
  // load (default)
  return {
    executor: 'ramping-vus', startVUs: 0,
    stages: [
      { duration: __ENV.RAMP || '2m', target: TPD },     // gelombang login pagi
      { duration: __ENV.STEADY || '10m', target: TPD },  // puncak sinkron
      { duration: '1m', target: 0 },
    ],
    gracefulRampDown: '30s',
  };
}

// Ambang KETAT hanya di mode 'load' (uji lolos/gagal). Di spike/stress tujuannya
// MENGAMATI batas — ambang ketat akan "gagal" secara wajar & menyesatkan, jadi
// dilonggarkan (hanya jaga agar bukan ~total error). Baca metrik di ringkasan.
const STRICT = {
  http_req_failed: ['rate<0.01'],
  submit_duration: ['p(95)<800'],
  upload_duration: ['p(95)<3000'],
};
export const options = {
  scenarios: { survey_day: scenarioFor(MODE) },
  thresholds: MODE === 'load' ? STRICT : { http_req_failed: ['rate<0.95'] },
};

// State per-VU (login sekali, dipakai semua iterasi)
let token = null;
let survey = null;
let questions = null;
let localSeq = 0;

const authHeaders = () => ({ headers: { Authorization: `Bearer ${token}` } });
const jsonHeaders = () => ({
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
});

function loginOnce() {
  if (token) return true;
  const email = `tpd${String(((__VU - 1) % TPD) + 1).padStart(4, '0')}@loadtest.local`;
  const res = http.post(`${BASE}/auth/login`, JSON.stringify({ email, password: PASSWORD }), {
    headers: { 'Content-Type': 'application/json' },
    tags: { name: 'login' },
  });
  if (res.status === 429) { rateLimited.add(1); sleep(5); return false; }
  if (!check(res, { 'login 200': (r) => r.status === 200 })) { sleep(3); return false; }
  token = res.json('token');

  // Ambil survei [LOADTEST] yang ditugaskan + pertanyaannya (sekali saja)
  const list = http.get(`${BASE}/surveys`, { ...authHeaders(), tags: { name: 'surveys-list' } });
  if (!check(list, { 'daftar survei 200': (r) => r.status === 200 })) { token = null; return false; }
  const arr = list.json('surveys') || list.json(); // dukung {surveys:[...]} atau [...]
  // Seeder menugaskan tiap TPD ke SATU survei round-robin: tpd(i) → survei[(i-1)%N].
  // Cocokkan di sisi VU (urut judul → Wilayah 01..N) agar VU memakai survei yang
  // BENAR-BENAR ditugaskan — kalau tidak, /start balas 403 & VU idle.
  const lt = (Array.isArray(arr) ? arr : [])
    .filter((s) => (s.title || '').startsWith('[LOADTEST]'))
    .sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  if (lt.length === 0) fail('Survei [LOADTEST] tidak ditemukan — sudah jalankan seeder?');
  survey = lt[(__VU - 1) % lt.length];

  const detail = http.get(`${BASE}/surveys/${survey.id}`, { ...authHeaders(), tags: { name: 'survey-detail' } });
  if (!check(detail, { 'detail survei 200': (r) => r.status === 200 })) { token = null; return false; }
  const d = detail.json('survey') || detail.json();
  questions = (d.questions || d.Questions || []).sort((a, b) => a.order_index - b.order_index);
  if (questions.length < 3) fail(`Pertanyaan survei tidak lengkap (${questions.length})`);
  return true;
}

export default function surveyDay() {
  if (!loginOnce()) return;

  // ── 1 iterasi = 1 wawancara ─────────────────────────────────────────────
  const start = http.post(`${BASE}/responses/start`, JSON.stringify({ survey_id: survey.id }), {
    ...jsonHeaders(), tags: { name: 'start' },
  });
  if (start.status === 429) { rateLimited.add(1); sleep(5); return; }
  if (start.status === 403) { sleep(30); return; } // kuota VU ini habis — diam
  if (!check(start, { 'start 201': (r) => r.status === 201 })) { sleep(3); return; }
  const sessionToken = start.json('session_token');
  const clientStart = new Date().toISOString();

  // "Wawancara" berlangsung…
  sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));

  // Nomor kuesioner unik antar-VU & antar-iterasi. WAJIB ANGKA SAJA (validasi
  // unique_id menolak huruf/strip). VU×10jt + seq → integer unik.
  localSeq += 1;
  const uniqueNumber = String(__VU * 10000000 + localSeq);

  // Cek ketersediaan nomor (alur nyata: gerbang anti-double di depan)
  const uniqueQ = questions.find((q) => q.type === 'unique_id');
  const cek = http.post(`${BASE}/responses/check-unique`, JSON.stringify({
    survey_id: survey.id, question_id: uniqueQ.id, value: uniqueNumber,
  }), { ...jsonHeaders(), tags: { name: 'check-unique' } });
  check(cek, { 'check-unique 200': (r) => r.status === 200 });

  // Upload media (opsional)
  let photoPaths = [];
  let audioPaths = [];
  if (MEDIA) {
    const up1 = http.post(`${BASE}/upload/photo`, {
      photo: http.file(PHOTO, 'photo.jpg', 'image/jpeg'),
    }, { ...authHeaders(), tags: { name: 'upload-photo' } });
    tUpload.add(up1.timings.duration);
    if (up1.status === 429) rateLimited.add(1);
    else if (check(up1, { 'foto 201': (r) => r.status === 201 })) photoPaths = [up1.json('path')];

    const up2 = http.post(`${BASE}/upload/audio`, {
      audio: http.file(AUDIO, 'rec.webm', 'audio/webm'),
    }, { ...authHeaders(), tags: { name: 'upload-audio' } });
    tUpload.add(up2.timings.duration);
    if (up2.status === 429) rateLimited.add(1);
    else if (check(up2, { 'audio 201': (r) => r.status === 201 })) audioPaths = [up2.json('path')];
  }

  // Submit
  const [, qChoice, qText] = questions;
  const submit = http.post(`${BASE}/responses/submit`, JSON.stringify({
    session_token: sessionToken,
    answers: [
      { question_id: uniqueQ.id, answer_value: uniqueNumber },
      { question_id: qChoice.id, answer_value: Math.random() < 0.5 ? 'SETUJU' : 'TIDAK SETUJU' },
      { question_id: qText.id, answer_value: 'JAWABAN SINTETIS UJI BEBAN' },
    ],
    start_latitude: -6.2 + Math.random() * 0.1,
    start_longitude: 106.8 + Math.random() * 0.1,
    start_geo_status: 'available',
    client_start_time: clientStart,
    client_end_time: new Date().toISOString(),
    ...(photoPaths.length ? { photo_paths: photoPaths } : {}),
    ...(audioPaths.length ? { audio_paths: audioPaths } : {}),
  }), { ...jsonHeaders(), tags: { name: 'submit' } });

  tSubmit.add(submit.timings.duration);
  if (submit.status === 429) rateLimited.add(1);
  if (check(submit, { 'submit 201': (r) => r.status === 201 || r.status === 200 })) submitOk.add(1);

  sleep(1 + Math.random() * 2);
}
