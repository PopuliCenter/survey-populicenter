/**
 * report/data/regions.js — 38 provinsi kanonik dan skema wilayah untuk tabel
 * silang (data §3.7). Murni.
 *
 * Kunci provinsi = keluaran normalizeProvince() (huruf besar, tanpa awalan
 * administratif): "JAKARTA", "YOGYAKARTA", "KEPULAUAN BANGKA BELITUNG", dst.
 */
'use strict';

const { titleCaseProvince } = require('../format');

const SUMATERA = Object.freeze([
  'ACEH', 'SUMATERA UTARA', 'SUMATERA BARAT', 'RIAU', 'KEPULAUAN RIAU', 'JAMBI',
  'SUMATERA SELATAN', 'KEPULAUAN BANGKA BELITUNG', 'BENGKULU', 'LAMPUNG',
]);
const JAWA = Object.freeze(['JAKARTA', 'JAWA BARAT', 'BANTEN', 'JAWA TENGAH', 'YOGYAKARTA', 'JAWA TIMUR']);
const BALI_NUSRA = Object.freeze(['BALI', 'NUSA TENGGARA BARAT', 'NUSA TENGGARA TIMUR']);
const KALIMANTAN = Object.freeze([
  'KALIMANTAN BARAT', 'KALIMANTAN TENGAH', 'KALIMANTAN SELATAN', 'KALIMANTAN TIMUR', 'KALIMANTAN UTARA',
]);
const SULAWESI = Object.freeze([
  'SULAWESI UTARA', 'GORONTALO', 'SULAWESI TENGAH', 'SULAWESI BARAT', 'SULAWESI SELATAN', 'SULAWESI TENGGARA',
]);
const MALUKU = Object.freeze(['MALUKU', 'MALUKU UTARA']);
const PAPUA = Object.freeze([
  'PAPUA', 'PAPUA BARAT', 'PAPUA BARAT DAYA', 'PAPUA TENGAH', 'PAPUA PEGUNUNGAN', 'PAPUA SELATAN',
]);

/** 10 + 6 + 3 + 5 + 6 + 2 + 6 = 38 provinsi. */
const PROVINCES_38 = Object.freeze([
  ...SUMATERA, ...JAWA, ...BALI_NUSRA, ...KALIMANTAN, ...SULAWESI, ...MALUKU, ...PAPUA,
]);
const PROVINCE_SET = new Set(PROVINCES_38);

/** Kunci kanonik → nama tampil ("DKI Jakarta", "DI Yogyakarta", selebihnya huruf judul). */
const PROVINCE_DISPLAY = Object.freeze(Object.fromEntries(PROVINCES_38.map((k) => [k, titleCaseProvince(k)])));

/** Nama tampil provinsi; kunci di luar 38 provinsi tetap dijadikan huruf judul. */
function provinceDisplay(key) {
  const k = String(key == null ? '' : key).trim();
  if (!k) return '';
  return PROVINCE_DISPLAY[k] || titleCaseProvince(k);
}

function isKnownProvince(key) {
  return PROVINCE_SET.has(key);
}

const freezeGroup = (g) => Object.freeze({ ...g, provinces: Object.freeze([...g.provinces]) });

const JAWA_BARAT = ['JAKARTA', 'BANTEN', 'JAWA BARAT'];
const JAWA_TENGAH_TIMUR = ['JAWA TIMUR', 'JAWA TENGAH', 'YOGYAKARTA'];

/**
 * Skema wilayah bawaan. populi4 = 4 baris template Populi; Kalimantan masuk
 * "Indonesia Timur" (asumsi, PLAN §9.1 — skema bisa diubah / pakai custom).
 */
const REGION_SCHEMES = Object.freeze({
  populi4: Object.freeze({
    label: '4 wilayah (template Populi)',
    groups: Object.freeze([
      { key: 'sumatera', label: 'Sumatera', note: null, provinces: SUMATERA },
      { key: 'jawa_barat', label: 'Jawa bagian barat', note: 'DKI Jakarta, Banten, Jawa Barat', provinces: JAWA_BARAT },
      { key: 'jawa_tengah_timur', label: 'Jawa bagian tengah/timur', note: 'Jawa Timur, Jawa Tengah, DIY', provinces: JAWA_TENGAH_TIMUR },
      {
        key: 'indonesia_timur',
        label: 'Indonesia Timur',
        note: null,
        provinces: [...BALI_NUSRA, ...KALIMANTAN, ...SULAWESI, ...MALUKU, ...PAPUA],
      },
    ].map(freezeGroup)),
  }),
  pulau7: Object.freeze({
    label: '7 pulau besar',
    groups: Object.freeze([
      { key: 'sumatera', label: 'Sumatera', note: null, provinces: SUMATERA },
      { key: 'jawa', label: 'Jawa', note: null, provinces: JAWA },
      { key: 'bali_nusra', label: 'Bali & Nusa Tenggara', note: null, provinces: BALI_NUSRA },
      { key: 'kalimantan', label: 'Kalimantan', note: null, provinces: KALIMANTAN },
      { key: 'sulawesi', label: 'Sulawesi', note: null, provinces: SULAWESI },
      { key: 'maluku', label: 'Maluku', note: null, provinces: MALUKU },
      { key: 'papua', label: 'Papua', note: null, provinces: PAPUA },
    ].map(freezeGroup)),
  }),
});

/**
 * Kelompok wilayah untuk satu provinsi kanonik.
 * @param {string|{groups:Array}|Array<{key:string, provinces:string[]}>} schemeOrGroups
 *        nama skema ('populi4'|'pulau7'), objek skema, atau daftar kelompok (custom)
 * @param {string} canonicalProvince keluaran normalizeProvince()
 * @returns {string|null} key kelompok; null bila tidak dikenal / tidak masuk kelompok mana pun
 */
function groupForProvince(schemeOrGroups, canonicalProvince) {
  if (!canonicalProvince) return null;
  let groups = schemeOrGroups;
  if (typeof schemeOrGroups === 'string') groups = REGION_SCHEMES[schemeOrGroups] && REGION_SCHEMES[schemeOrGroups].groups;
  else if (schemeOrGroups && !Array.isArray(schemeOrGroups)) groups = schemeOrGroups.groups;
  if (!Array.isArray(groups)) return null;
  for (const g of groups) {
    if (g && Array.isArray(g.provinces) && g.provinces.includes(canonicalProvince)) return g.key;
  }
  return null;
}

module.exports = {
  PROVINCES_38,
  PROVINCE_DISPLAY,
  REGION_SCHEMES,
  provinceDisplay,
  isKnownProvince,
  groupForProvince,
};
