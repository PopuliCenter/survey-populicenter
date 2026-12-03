// Jawaban server yang BUKAN penolakan atas isi data: server sibuk, sedang dimulai
// ulang, atau masa masuk TPD habis. Data harus menunggu & dikirim lagi sendiri,
// jangan ditandai "gagal". (500 sengaja tidak termasuk: bisa menetap pada satu
// data dan akan menahan seluruh antrean di belakangnya.)
const TEMPORARY = new Set([401, 408, 429, 502, 503, 504]);

/** true bila kegagalan kirim bersifat sementara (termasuk jaringan putus). */
export function isTemporaryFailure(err) {
  return !err?.response || TEMPORARY.has(err.response.status);
}
