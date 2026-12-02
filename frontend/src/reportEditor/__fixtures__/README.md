# Fixture editor laporan (`src/reportEditor/__fixtures__/`)

Contoh **badan respons** endpoint Laporan v2 (PLAN §4) untuk tes Vitest editor (WP5–WP7).
Semua data **sintetis** (repo publik): "Survei Contoh Kepuasan Layanan Publik", klien "Dinas Contoh",
n = 1.230, UUID `f1c2a3b4-0000-4000-8000-…`. Jangan menyalin teks/temuan klien, template PPTX,
atau render slide. Nama & kode wilayah BPS serta jalur peta berasal dari data geo publik di backend.

Survei contohnya sama dengan fixture backend `backend/tests/fixtures/report/*.min.json`
(online, 3 gelombang Okt 26 → Nov I 26 → Nov II 26, tabel silang q-puas × jenis kelamin, peta
sampul DKI Jakarta).

| Berkas | Endpoint | Isi |
|---|---|---|
| `bundle.json` | #3 `GET /surveys/:id/report-config/editor` | Bundel editor: `survey`, `permissions.can_edit=true`, `config` (v2 tersimpan + cermin lama), `_meta`, `field_specs`, `stats`, `resolved`, `questions` (distribusi, `chart_options`, `auto.narrative/narrative_hash`), `current_wave`, `waves_context`, `cover_map`, `warnings`. Satu narasi manual basi (`q-rating`). |
| `deck.json` | #9 `POST /reports/surveys/:id/deck-spec` | `{ deck, warnings, generated_ms }`; `deck` identik dengan `backend/tests/fixtures/report/deck.min.json` (11 slide, setiap jenis slide sekali, elemen `map`). |
| `matchReport.json` | #6 `POST /reports/surveys/:id/waves/match` | MatchReport: status `auto`, `manual`, `none` per gelombang. |
| `crosstabPreview.json` | #8 `POST /reports/surveys/:id/crosstab-preview` | `{ total_n, breakdowns, tables[+narrative_key/auto/hash], warnings }`. |
| `crosstabSources.json` | #7 `GET /reports/surveys/:id/crosstab-sources` | Sumber kategori + saran, target, skema wilayah `populi4`/`pulau7`, kelompok usia bawaan, provinsi. |
| `waveCandidates.json` | #5 `GET /reports/surveys/:id/waves/candidates` | Kandidat (dua tertaut, satu draf `linkable:false`). |
| `coverMap.json` | #10 `GET /reports/surveys/:id/cover-map` | `{ kind:'geo', level:'provinsi', codes:['31'], label, unknown, viewBox:'0 0 630 255.6', path }`. |
| `coverMapOptions.json` | #11 `GET /reports/surveys/:id/cover-map/options` | Cuplikan provinsi & kab/kota (respons asli memuat semuanya). |

Tes `__tests__/contracts.test.js` memastikan setiap berkas valid JSON dan tercantum di sini.

Bentuk yang dihasilkan kode backend — perbarui dari kode, jangan dengan tangan, bila backend berubah:
- `deck.json`: `deck` = `layoutDeck(reportModel.min.json).deck` (`backend/src/utils/report/layout`),
  `warnings` = `deck.warnings`; `deck` juga ditulis apa adanya (JSON 2 spasi + baris baru) ke
  `backend/tests/fixtures/report/deck.min.json`.
- `bundle.json` `field_specs` = `serializeFieldSpecs()` (`backend/src/utils/report/config/fieldSpecs.js`).
- Tes yang butuh peringatan tata letak menyuntikkan peringatan sintetis sendiri (dek fixture tanpa peringatan).
