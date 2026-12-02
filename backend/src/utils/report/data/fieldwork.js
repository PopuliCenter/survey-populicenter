/**
 * report/data/fieldwork.js — ringkasan periode lapangan dari hitungan per hari
 * WIB (data §3.8). Murni. formatPeriod & suggestWaveCodes ada di report/format.js.
 *
 * Periode diambil dari hari start_time (WIB) sehingga wawancara yang melewati
 * tengah malam tidak memperpanjang periode. Hari "pencilan" (mis. data uji
 * beberapa hari sebelumnya) hanya DIPERINGATKAN — periode tidak pernah dipangkas
 * otomatis.
 */
'use strict';

const { daysBetween, toJakartaYmd } = require('../format');

/** Jeda > 3 hari memisahkan klaster hari lapangan. */
const OUTLIER_GAP_DAYS = 3;

function toIso(d) {
  if (d === null || d === undefined || d === '') return null;
  const t = d instanceof Date ? d : new Date(d);
  return Number.isFinite(t.getTime()) ? t.toISOString() : null;
}

/**
 * @param {Array<{date: string, n: number, first_at?: Date|string, last_at?: Date|string}>} days
 *        satu survei, urutan bebas
 * @param {{ fallbackStart?: Date|string|null, fallbackEnd?: Date|string|null }} [opts]
 *        survey.start_date / end_date bila belum ada respons
 * @returns {{ source: 'responses'|'survey_dates'|'none', n: number,
 *             start_date: string|null, end_date: string|null, first_at: string|null, last_at: string|null,
 *             days: Array<{date: string, n: number}>,
 *             main_range: {start_date: string|null, end_date: string|null},
 *             outliers: Array<{date: string, n: number}> }}
 */
function summarizeFieldwork(days, opts = {}) {
  const list = (Array.isArray(days) ? days : [])
    .map((d) => ({ date: toJakartaYmd(d && d.date), n: Number(d && d.n) || 0, first_at: d && d.first_at, last_at: d && d.last_at }))
    .filter((d) => d.date && d.n > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  if (list.length === 0) {
    const start = toJakartaYmd(opts.fallbackStart) || toJakartaYmd(opts.fallbackEnd);
    let end = toJakartaYmd(opts.fallbackEnd) || start;
    if (start && end && end < start) end = start;
    const source = start ? 'survey_dates' : 'none';
    return {
      source,
      n: 0,
      start_date: start || null,
      end_date: start ? end : null,
      first_at: null,
      last_at: null,
      days: [],
      main_range: { start_date: start || null, end_date: start ? end : null },
      outliers: [],
    };
  }

  // Gabungkan baris bertanggal sama (mis. dua baris dari sumber berbeda).
  const merged = [];
  for (const d of list) {
    const last = merged[merged.length - 1];
    if (last && last.date === d.date) {
      last.n += d.n;
      last.firsts.push(d.first_at);
      last.lasts.push(d.last_at);
    } else {
      merged.push({ date: d.date, n: d.n, firsts: [d.first_at], lasts: [d.last_at] });
    }
  }

  const n = merged.reduce((s, d) => s + d.n, 0);
  const firstTimes = merged.flatMap((d) => d.firsts).map(toIso).filter(Boolean).sort();
  const lastTimes = merged.flatMap((d) => d.lasts).map(toIso).filter(Boolean).sort();

  // Klaster: pisah bila dua hari berurutan berjarak > 3 hari.
  const clusters = [];
  for (const d of merged) {
    const cur = clusters[clusters.length - 1];
    if (cur && daysBetween(cur.days[cur.days.length - 1].date, d.date) <= OUTLIER_GAP_DAYS) {
      cur.days.push(d);
      cur.n += d.n;
    } else {
      clusters.push({ days: [d], n: d.n });
    }
  }
  let main = clusters[0];
  for (const c of clusters) if (c.n >= main.n) main = c; // seri → yang terbaru
  const limit = Math.max(5, Math.ceil(0.02 * n));
  const outliers = [];
  for (const c of clusters) {
    if (c === main || c.n > limit) continue;
    for (const d of c.days) outliers.push({ date: d.date, n: d.n });
  }

  return {
    source: 'responses',
    n,
    start_date: merged[0].date,
    end_date: merged[merged.length - 1].date,
    first_at: firstTimes[0] || null,
    last_at: lastTimes[lastTimes.length - 1] || null,
    days: merged.map((d) => ({ date: d.date, n: d.n })),
    main_range: { start_date: main.days[0].date, end_date: main.days[main.days.length - 1].date },
    outliers,
  };
}

module.exports = { summarizeFieldwork, OUTLIER_GAP_DAYS };
