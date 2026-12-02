/**
 * Teks antarmuka Editor Laporan yang diperiksa tes (satu sumber untuk komponen
 * dan tes). Teks lain yang hanya muncul sekali ditulis langsung di komponennya.
 *
 * Bahasa: Indonesia, kalimat pendek, tanpa istilah teknik pembobotan —
 * laporan ini sengaja tidak dibobot (hanya ada catatan pembobotan bebas).
 */
import { MAP_CREDIT } from './contracts';

export const COPY = Object.freeze({
  pageTitle: 'Editor Laporan',
  back: 'Kembali ke Laporan & Ekspor',
  loading: 'Memuat editor laporan…',
  loadFail: 'Gagal memuat editor laporan',
  retry: 'Coba lagi',
  notFound: 'Survei tidak ditemukan atau Anda tidak punya akses.',
  readOnly: 'Mode lihat saja — hanya admin dan supervisor yang dapat mengubah pengaturan laporan.',
  noResponses: 'Belum ada respons sah. Laporan tetap bisa disusun, tetapi grafik dan narasi akan kosong.',
  upgraded: 'Pengaturan laporan lama sudah dibaca ke format baru. Periksa isian, lalu Simpan agar tersimpan dalam format baru.',
  tablistLabel: 'Bagian editor laporan',
  missingTab: 'Bagian ini belum tersedia di versi aplikasi ini.',

  download: 'Unduh PPTX',
  downloading: 'Menyusun PPTX…',
  downloadSlow: 'Survei besar bisa memakan waktu hingga 1 menit.',
  pptxOk: 'Laporan PPTX berhasil diunduh.',
  pptxFail: 'Gagal membuat laporan PPTX.',
  pptxWarnings: (k) => `Laporan diunduh — ${k} catatan perlu diperiksa di Pratinjau.`,

  save: 'Simpan',
  saving: 'Menyimpan…',
  discard: 'Batalkan perubahan',
  clean: 'Belum ada perubahan',
  dirty: (k) => `${k} perubahan belum disimpan`,
  fixErrors: (k) => `${k} isian perlu diperbaiki`,
  saved: 'Pengaturan laporan tersimpan.',
  invalid: 'Periksa isian yang ditandai merah.',
  saveFail: 'Gagal menyimpan pengaturan laporan',
  tabErrors: (k) => (k === 1 ? 'Perbaiki 1 isian di tab ini sebelum menyimpan:' : `Perbaiki ${k} isian di tab ini sebelum menyimpan:`),
  future: 'Pengaturan laporan ini dibuat oleh versi aplikasi yang lebih baru. Muat ulang halaman sebelum mengubahnya.',

  leave: {
    title: 'Perubahan belum disimpan. Tinggalkan halaman?',
    body: 'Perubahan yang belum disimpan akan hilang.',
    confirm: 'Tinggalkan halaman',
    cancel: 'Tetap di sini',
  },
  conflict: {
    title: 'Pengaturan sudah diubah pengguna lain',
    body: (who, when) => `Pengaturan ini baru saja diubah oleh ${who} (${when}). Terapkan perubahan Anda di atas versi terbaru?`,
    apply: 'Terapkan perubahan saya',
    discard: 'Buang perubahan saya',
  },
  unsaved: {
    title: 'Unduh PPTX',
    body: 'Perubahan belum disimpan. Unduh versi tersimpan atau simpan dulu?',
    saveThen: 'Simpan lalu unduh',
    downloadSaved: 'Unduh versi tersimpan',
    cancel: 'Batal',
    blocked: 'Perbaiki isian bertanda merah sebelum menyimpan.',
  },
  draft: {
    found: (when) => `Ada perubahan yang belum tersimpan dari ${when}.`,
    restore: 'Pulihkan',
    discard: 'Buang',
  },
  review: {
    title: (k) => `${k} hal perlu diperiksa sebelum mengunduh.`,
    show: 'Lihat',
    open: (tab) => `Buka di ${tab}`,
    more: (n) => `+${n} hal lainnya.`,
  },

  field: {
    auto: 'Otomatis',
    boilerplate: 'Teks baku',
    manual: 'Diubah manual',
    resetAuto: 'Kembali ke otomatis',
    resetBoilerplate: 'Kembali ke teks baku',
    showOnSlide: 'Tampil di slide',
    source: 'Sumber',
    noAuto: 'Belum ada nilai otomatis — isi manual bila perlu.',
    emptyMeansAuto: 'Kosong = memakai teks otomatis.',
    addItem: 'Tambah poin',
    lastItemHint: "Untuk menghilangkan seluruh blok, matikan 'Tampil di slide'.",
  },

  mode: {
    title: 'Jenis survei',
    online: 'Survei online',
    onlineHint: 'Undangan WA blast / chatbot. Non-probability; hasil tidak digeneralisasi.',
    tatap: 'Survei tatap muka',
    tatapHint: 'Wawancara langsung oleh TPD. Multistage random sampling, dengan margin of error.',
    unset: 'Mode belum dipilih — sementara memakai Survei tatap muka.',
    helper: 'Mode menentukan isian Metodologi dan label sampul. Isian yang sudah diubah tetap tersimpan saat berpindah mode.',
  },

  confidential: {
    title: 'Label rahasia',
    toggle: 'Tandai CONFIDENTIAL di setiap slide',
    text: 'Teks label',
    defaultText: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI',
  },

  coverMap: {
    title: 'Peta sampul',
    select: 'Peta di sampul',
    autoHint: (label) => `Otomatis: ${label}`,
    unknown: (names) => `Wilayah tidak dikenali: ${names}. Pilih manual.`,
    credit: `Peta otomatis mencantumkan sumber: ${MAP_CREDIT}`,
    alt: (label) => `Pratinjau peta sampul: ${label}`,
    searchProv: 'Cari provinsi…',
    searchKab: 'Cari kab/kota…',
    pickHint: 'Pilih minimal satu wilayah (maks. 10).',
    maxReached: 'Maksimal 10 wilayah.',
    none: 'Sampul dibuat tanpa peta.',
    loading: 'Memuat pratinjau peta…',
    failed: 'Pratinjau peta gagal dimuat.',
    optionsFailed: 'Daftar wilayah gagal dimuat.',
  },

  coverImage: {
    upload: 'Unggah gambar (PNG/JPG, maks. 5 MB)',
    uploading: 'Mengunggah…',
    replace: 'Ganti gambar',
    remove: 'Hapus gambar',
    invalid: 'Berkas harus PNG atau JPG, maks. 5 MB.',
    required: 'Unggah gambar peta terlebih dahulu.',
    empty: 'Belum ada gambar peta. Gambar akan dipasang di area peta sampul (tidak terpotong).',
    thumbAlt: 'Gambar peta sampul yang diunggah',
    thumbFail: 'Gambar tidak dapat dimuat.',
  },

  weightingHelp: 'Persentase di laporan ini **tidak dibobot**. Isi hanya untuk penjelasan; kosongkan agar tidak tampil.',
  otherModeFields: 'Isian mode lain (disimpan, tidak dipakai)',
  removeEntry: 'Hapus isian',
  legacyNotes: "Teks metodologi lama dipindahkan ke 'Catatan tambahan'. Periksa isian terstruktur di atas.",

  narrative: {
    label: 'Narasi',
    reset: 'Kembali ke narasi otomatis',
    stale: 'Data berubah sejak narasi ini ditulis. Narasi otomatis terbaru:',
    useAuto: 'Pakai narasi otomatis',
    keepMine: 'Tetap pakai narasi saya',
    legacy: 'Narasi ditulis manual (pengaturan lama).',
    empty: 'Belum ada data untuk narasi otomatis. Tulis narasi manual bila perlu.',
  },

  content: {
    intro: 'Tetapkan bagian sekali. Tiap bagian menjadi slide pembatas; urutkan pertanyaan dengan tombol naik/turun.',
    search: 'Cari pertanyaan…',
    searchMoveHint: 'Kosongkan pencarian untuk mengubah urutan',
    addSection: 'Tambah bagian',
    oneSection: 'Buat satu bagian berisi semua pertanyaan',
    newSectionTitle: 'Bagian baru',
    moveTo: 'Pindah ke',
    profile: 'Profil Responden',
    rest: 'Belum masuk bagian',
    restNote: "Tampil di akhir sebagai 'Hasil Lainnya'.",
    restNoGroups: "Tanpa bagian, semua pertanyaan tampil di bawah satu pembatas 'HASIL SURVEI'.",
    profileEmpty: 'Belum ada. Pindahkan pertanyaan demografi ke sini dari daftar di bawah.',
    makeDemographic: 'Jadikan demografi',
    suggestDemographic: 'Saran: demografi',
    hide: 'Sembunyikan dari laporan',
    show: 'Tampilkan di laporan',
    settings: 'Atur',
    hiddenChip: 'Disembunyikan',
    autoHiddenChip: 'Otomatis disembunyikan',
    crosstabChip: 'Dipakai di tabel silang',
    manualNarrativeChip: 'Narasi manual',
    staleChip: 'Data berubah',
    empty: 'Survei ini belum punya pertanyaan yang bisa dibuat grafik (pilihan tunggal, pilihan ganda, skala, matriks, wilayah).',
    openBuilder: 'Buka Pembuat Survei',
    estimate: (n) => `Perkiraan jumlah slide: ${n}`,
    deleteTitle: (t) => `Hapus bagian '${t}'?`,
    deleteBody: (k) => `${k} pertanyaan dipindah ke 'Belum masuk bagian'.`,
    deleteConfirm: 'Hapus bagian',
    lineDisabled: '(butuh padanan gelombang sebelumnya)',
    trendToggle: (k) => `Tampilkan tren gelombang yang cocok (${k})`,
    hideBrackets: 'Sembunyikan kurung jumlah',
  },

  blocks: {
    title: 'Blok slide',
    auto: 'Otomatis',
    on: 'Tampil',
    off: 'Sembunyikan',
    autoOn: 'Otomatis: tampil',
    autoOff: 'Otomatis: tidak tampil',
    crosstabLink: 'Atur isi di tab Tabel Silang',
    profileEmpty: 'Slide Profil Responden aktif tetapi belum ada pertanyaan demografi.',
  },
});

/**
 * Render teks bantuan bermarkah sederhana (**tebal**, *miring*) menjadi potongan
 * { text, bold, italic } — komponen yang membungkusnya menjadi <strong>/<em>.
 */
export function splitMarkup(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0;
  let m;
  const s = String(text == null ? '' : text);
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ text: m[1], bold: true });
    else out.push({ text: m[2], italic: true });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}
