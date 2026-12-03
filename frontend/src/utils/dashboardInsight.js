/**
 * dashboardInsight — perkiraan selesai dan daftar "perlu perhatian".
 *
 * Dihitung di klien dari jawaban /dashboard/survey-progress/:id yang memang
 * sudah dimuat dashboard, jadi tidak menambah permintaan ke server.
 */
const DAY = 86400000;
const num = (n) => Math.round(n).toLocaleString('id-ID');
const shortDate = (d) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });

/** Lewat dari ini tanpa kiriman (padahal kuota belum selesai) dianggap berhenti. */
export const IDLE_MS = 2 * DAY;

export function tpdState(s, now = Date.now()) {
  if (s.quota > 0 && s.remaining === 0) return 'done';
  if (!s.collected) return 'notStarted';
  if (s.lastResponseAt && now - new Date(s.lastResponseAt).getTime() > IDLE_MS) return 'idle';
  return 'running';
}

/** Perkiraan satu survei. `late` = melewati batas waktu survei menurut laju sekarang. */
export function forecast(p, now = Date.now()) {
  const remaining = Math.max(0, (p.totalQuota || 0) - (p.totalCollected || 0));
  const perDay = p.pacePerDay || 0;
  const end = p.endDate ? new Date(p.endDate).getTime() : null;
  const daysNeeded = remaining > 0 && perDay > 0 ? Math.ceil(remaining / perDay) : null;
  const finishAt = daysNeeded !== null ? now + daysNeeded * DAY : null;
  const daysLeft = end !== null ? Math.max(0, Math.ceil((end - now) / DAY)) : null;
  return {
    remaining,
    perDay,
    daysNeeded,
    finishAt,
    end,
    daysLeft,
    overdue: end !== null && end <= now && remaining > 0,
    late: end !== null && finishAt !== null && finishAt > end,
    neededPerDay: daysLeft ? remaining / daysLeft : null,
  };
}

/**
 * Gabungan beberapa survei: sisa & laju dijumlahkan, tetapi perkiraan selesainya
 * adalah survei yang PALING AKHIR. Membagi total sisa dengan total laju akan
 * menutupi satu survei yang tertinggal.
 */
export function combinedForecast(list, now = Date.now()) {
  const all = list.map((p) => forecast(p, now));
  const open = all.filter((f) => f.remaining > 0);
  const known = open.length > 0 && open.every((f) => f.finishAt !== null);
  const finishAt = known ? Math.max(...open.map((f) => f.finishAt)) : null;
  return {
    remaining: all.reduce((s, f) => s + f.remaining, 0),
    perDay: all.reduce((s, f) => s + f.perDay, 0),
    finishAt,
    daysNeeded: finishAt !== null ? Math.round((finishAt - now) / DAY) : null,
    stalled: open.filter((f) => f.finishAt === null).length,
  };
}

/**
 * Hal yang butuh tindakan, terurut dari yang paling mendesak.
 * @returns {{ surveyId: string, title: string, urgent: boolean, text: string }[]}
 */
export function attentionItems(list, now = Date.now()) {
  const items = [];
  for (const p of list) {
    const add = (urgent, text) => items.push({ surveyId: p.surveyId, title: p.surveyTitle, urgent, text });
    const f = forecast(p, now);
    if (!p.totalQuota) {
      add(true, 'Kuota TPD belum diatur, jadi progresnya tidak bisa dihitung.');
      continue;
    }
    if (f.overdue) {
      add(true, `Batas waktu ${shortDate(f.end)} sudah lewat, masih kurang ${num(f.remaining)} responden.`);
    } else if (f.late) {
      add(true, `Dengan laju ${num(f.perDay)} per hari, selesai sekitar ${shortDate(f.finishAt)}, melewati batas ${shortDate(f.end)}. Perlu ${num(Math.ceil(f.neededPerDay))} per hari.`);
    }
    const started = p.startDate ? now - new Date(p.startDate).getTime() > DAY : false;
    if (!p.totalCollected) {
      if (started) add(true, 'Belum ada data masuk, padahal survei sudah mulai lebih dari sehari.');
      continue;
    }
    const states = (p.surveyors || []).map((s) => tpdState(s, now));
    const notStarted = states.filter((s) => s === 'notStarted').length;
    const idle = states.filter((s) => s === 'idle').length;
    const running = p.firstResponseAt && now - new Date(p.firstResponseAt).getTime() > DAY;
    if (notStarted && running) add(false, `${num(notStarted)} dari ${num(states.length)} TPD belum mengirim data sama sekali.`);
    if (idle) add(false, `${num(idle)} TPD tidak mengirim data lebih dari 2 hari, padahal kuotanya belum selesai.`);
    if (p.excludedCount) add(false, `${num(p.excludedCount)} responden dikecualikan dari laporan. Kuotanya terbuka untuk pengganti, tetapi masih terhitung di progres.`);
  }
  return items.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}
