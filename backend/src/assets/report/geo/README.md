# Peta sampul laporan

`indonesia-geo.json` adalah siluet Indonesia untuk sampul laporan PPTX. Peta mengikuti cakupan survei: nasional, provinsi, atau kab/kota. Berkas ini dibaca oleh `src/utils/reportGeo.js`.

## Sumber & lisensi

| Lapisan | Sumber | Lisensi |
|---|---|---|
| Batas negara (siluet nasional) | geoBoundaries IDN ADM0, berasal dari OpenStreetMap | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), © kontributor OpenStreetMap |
| Batas kab/kota (siluet provinsi & kab/kota) | geoBoundaries IDN ADM2, berasal dari BPS/WFP/OCHA (2020) | [CC BY 3.0 IGO](https://creativecommons.org/licenses/by/3.0/igo/) |
| Penentuan provinsi tiap kab/kota | geoBoundaries IDN ADM1 (OSM, 2017). Hanya dipakai saat membangun data, tidak ikut disimpan | ODbL 1.0 |

Rujukan geoBoundaries: Runfola, D. et al. (2020) *geoBoundaries: A global database of political administrative boundaries.* PLoS ONE 15(4): e0231866.

Data di berkas ini adalah turunan dari sumber di atas. Isinya sudah disederhanakan, dikuantisasi, dan dicocokkan ke kode wilayah BPS yang dipakai aplikasi.

- **Lisensi berkas ini.** Bagian yang berasal dari OSM tunduk pada ODbL 1.0. Bagian dari BPS/WFP/OCHA tunduk pada CC BY 3.0 IGO.
- **Atribusi.** Laporan atau gambar yang memakai peta ini sebaiknya mencantumkan baris ini, misalnya di catatan sampul atau slide metodologi: "Peta: geoBoundaries — © kontributor OpenStreetMap (ODbL); BPS/OCHA (CC BY 3.0 IGO)".

## Membangun ulang

Data mentah tidak di-commit. Cadangannya ada di PC tim, di `report-assets/geo/raw/` yang di-ignore git. Unduh dari geoBoundaries (gbOpen, IDN, versi *simplified*):

```
https://www.geoboundaries.org/api/current/gbOpen/IDN/ADM0/
https://www.geoboundaries.org/api/current/gbOpen/IDN/ADM1/
https://www.geoboundaries.org/api/current/gbOpen/IDN/ADM2/
```

Lalu jalankan dari root repo:

```
node scripts/report/build-geo.cjs
```

Skrip ini mencetak kab/kota yang cocok lewat ejaan mirip, perairan, dan wilayah yang tak tercocok. Bila data wilayah aplikasi (`frontend/public/wilayahIndonesia.json`) berubah, misalnya ada pemekaran atau Papua Barat Daya ditambahkan, bangun ulang dan periksa laporannya. Tes `tests/unit/reportGeo.test.js` gagal bila ada kab/kota aplikasi yang tak punya peta.
