# Fixture Laporan v2 (`tests/fixtures/report/`)

Fixture untuk tes laporan PPTX v2 (lihat kontrak di `src/utils/report/contracts.js`).

## Aturan data sintetis (WAJIB — repo ini publik)

- Semua isi **sintetis**: judul "Survei Contoh …", klien "Dinas Contoh", partai "Partai A–G",
  angka buatan (n = 1.230), UUID `f1c2a3b4-0000-4000-8000-…`, surel `@example.org`.
- **Jangan pernah** menyalin teks, temuan, judul, atau angka dari laporan klien, file template PPTX,
  render slide, maupun ekspor survei nyata.
- Data wilayah (nama/kode BPS provinsi & kab/kota) dan jalur peta dari `src/assets/report/geo/`
  boleh dipakai: itu data publik beratribusi (lihat `MAP_CREDIT`).
- Tidak ada istilah pembobotan statistik (IPW, raking, DEFF, design effect, effective n) —
  pembobotan di luar cakupan (PLAN §7). `contracts.test.js` memeriksa hal ini.

## Fixture WP0 (kontrak §3, minimal, saling konsisten)

Satu survei contoh: **online**, tipe `daerah`, 3 gelombang (Okt 26 → Nov I 26 → Nov II 26 = gelombang
ini) + 1 baris riwayat manual (Ags 25), 7 pertanyaan (pilihan tunggal, Likert, skala 1–10, matriks,
wilayah), satu tabel silang (q-puas × jenis kelamin), peta sampul provinsi DKI Jakarta (`31`).

| Berkas | Bentuk | Isi |
|---|---|---|
| `reportData.min.json` | `ReportData` (PLAN §3.3; data §4) | `trends` (MultiWave untuk tiap tipe), `crosstabs`, `breakdown_counts`, `wave_history` (+ `title`), `current_wave`, `warnings` ber-Issue. Tanpa `questions` dan tanpa `fieldwork.labels`. |
| `stats.min.json` | `ReportStats` (§3.3) | n valid, dikecualikan, ditinjau, fieldwork, jadwal WIB, provinsi, target, desain. |
| `resolved.min.json` | `ResolvedConfig` (§3.4) | Field sampul & metodologi (`ResolvedField`), outline, `ResolvedQuestion` (narasi otomatis + hash, satu narasi manual yang basi), blok slide, peringatan. |
| `reportModel.min.json` | `ReportModel` (§3.6) | **Setiap jenis slide sekali**: cover, methodology, profile, section (hasil), question (batang 3 gelombang + kurung), trend (garis + gelembung), rating (tabel 1–10 + tren), matrix, section (pembatas tabel silang), crosstab, closing. Lolos `validateReportModel`. |
| `deck.min.json` | `DeckSpec` (§3.7) | Hasil tata letak dari model di atas (11 slide; `number`, `title`, `source`, `narrative`, `hash`), elemen `ph`/`text`/`shape`/`chart`/`table`/`image`/`map`, `theme.masters` (geometri placeholder + objek master sampul). |

Konsistensi yang dijaga oleh `tests/unit/report/contracts.test.js`:
- semua berkas JSON valid dan tercantum di README ini;
- persentase = `pct1(counts, n)`, jumlah Likert/kurung/tabel silang = `displaySum` (aturan C8);
- `hash` slide = `sha1(JSON.stringify(slide tanpa hash)).slice(0, 12)`; `number` berurutan;
- kunci slide model = kunci slide deck (urutan sama); `slides.estimated_count` = jumlah slide deck;
- `auto_narrative_hash` = `sha1(teks dinormalisasi spasi).slice(0, 12)`;
- invarian DeckSpec dasar (kotak dalam batas, panjang seri, lebar grid tabel & `colW`, elemen `map`).

Catatan bentuk yang dibekukan lewat contoh ini:
- `trend.series[].role` dan seri grafik `matrix` memakai **peran kategori**
  (`substantive | nonSubstantive | other`); seri grafik `bar` memakai `previous | current`.
- Baris tabel silang di model memakai label apa adanya; tata letak yang mengapitalkan.
- `deck.theme.masters[MASTER]` = `{ background, watermark, confidential, footer, slideNumber, objects[], placeholders{} }`;
  `objects` memakai bentuk elemen DeckSpec (pita alamat, kontak, bilah sisi, logo pada `PC_COVER`).
- Sel tabel yang tertutup `rowspan/colspan` bernilai `null` (grid lengkap).

Berkas ini awalnya dihasilkan sekali oleh skrip sementara agar angkanya konsisten, lalu dipelihara
dengan tangan. Bila mengubah angka, perbarui semua turunan (persentase, jumlah, narasi, hash).

## Fixture paket lain (ditambahkan pemiliknya; tercantum di sini agar README tetap lengkap)

| Berkas | Pemilik | Isi |
|---|---|---|
| `reportDataSynthetic.js` | WP1 | `syntheticReportData({waves, crosstabs})` — PRNG berbenih, lewat fungsi murni. |
| `model-online.json`, `model-tatapmuka.json`, `model-edge.json` | WP3 | ReportModel untuk smoke render. |
| `xml/*.xml` | WP3 | Potongan XML sintetis untuk tes post-processor. |
| `pipeline-config.json`, `pipeline-config-v1.json` | WP8 | Konfigurasi v2/v1 untuk smoke pipeline. |
