/**
 * WP1 — fixture sintetis (tests/fixtures/report/reportDataSynthetic.js) sebagai
 * kontrak ReportData (PLAN §3.3): bentuk sama dengan fixture WP0, deterministik,
 * persen = pct1(hitungan, n), jumlah Likert = jumlah tampilan (C8).
 */
'use strict';

const { syntheticReportData, syntheticDatabase, SURVEY_ID } = require('../../../fixtures/report/reportDataSynthetic');
const wp0 = require('../../../fixtures/report/reportData.min.json');
const { pct1, displaySum } = require('../../../../src/utils/report/format');
const { isIssue } = require('../../../../src/utils/report/contracts');

function eachSeriesBlock(mw, fn) {
  if (Array.isArray(mw.rows)) for (const r of mw.rows) fn(r, `${mw.question_id}/${r.row}`);
  else fn(mw, mw.question_id);
}

describe('syntheticReportData({ waves: 7, crosstabs: true })', () => {
  const rd = syntheticReportData({ waves: 7, crosstabs: true });

  test('kunci tingkat atas sama dengan fixture WP0 (urutan juga)', () => {
    expect(Object.keys(rd)).toEqual(Object.keys(wp0));
    expect(Object.keys(rd.fieldwork)).toEqual(Object.keys(wp0.fieldwork));
    expect(Object.keys(rd.trends[0])).toEqual(Object.keys(wp0.trends[0]));
    expect(Object.keys(rd.crosstabs[0])).toEqual(Object.keys(wp0.crosstabs[0]));
    expect(Object.keys(rd.wave_history[0])).toEqual(Object.keys(wp0.wave_history[0]));
    expect(Object.keys(rd.breakdown_counts[0])).toEqual(Object.keys(wp0.breakdown_counts[0]));
  });

  test('deterministik (PRNG berbenih) & generated_at tetap', () => {
    expect(syntheticReportData({ waves: 7, crosstabs: true })).toEqual(rd);
    expect(rd.generated_at).toBe('2026-11-21T03:20:00.000Z');
    expect(syntheticReportData({ waves: 7, crosstabs: true, seed: 7 })).not.toEqual(rd);
  });

  test('7 gelombang: Jun 26 … Nov I 26, Nov II 26 (gelombang ini terakhir)', () => {
    const puas = rd.trends.find((t) => t.question_id === 'q-puas');
    expect(puas.series.map((s) => s.wave_code)).toEqual(['Jun 26', 'Jul 26', 'Ags 26', 'Sep 26', 'Okt 26', 'Nov I 26', 'Nov II 26']);
    expect(rd.survey).toEqual({ id: SURVEY_ID, title: 'Survei Contoh Kepuasan Layanan Publik', type: 'daerah', mode: 'online' });
    expect(rd.n_valid).toBe(1230);
  });

  test('persen = pct1(hitungan, n); null hanya bila kategori tak ada di gelombang itu', () => {
    for (const mw of rd.trends) {
      eachSeriesBlock(mw, (block, where) => {
        for (const s of block.series) {
          expect(s.values).toHaveLength(block.categories.length);
          s.values.forEach((v, i) => {
            if (v === null) expect(s.counts[i]).toBeNull();
            else expect([where, v]).toEqual([where, pct1(s.counts[i], s.n)]);
          });
        }
        expect(block.series[block.series.length - 1].is_current).toBe(true);
      });
    }
  });

  test('jumlah Likert = aturan jumlah tampilan', () => {
    for (const mw of rd.trends) {
      eachSeriesBlock(mw, (block) => {
        if (!block.likert) return;
        const pos = block.likert.positive_keys.map((k) => block.categories.findIndex((c) => c.key === k));
        block.series.forEach((s, i) => expect(block.likert.positive_sum[i]).toBe(displaySum(s.values, pos)));
      });
    }
  });

  test('kasus pencocokan tercakup: manual, DK+RF → DKRF, opsi baru (null), opsi tanpa padanan, matriks', () => {
    const puas = rd.trends.find((t) => t.question_id === 'q-puas');
    expect(puas.series[0].match.status).toBe('manual');
    const arah = rd.trends.find((t) => t.question_id === 'q-arah');
    expect(arah.categories[arah.categories.length - 1]).toMatchObject({ label: 'Tidak tahu/Tidak menjawab', tag: 'DKRF' });
    expect(arah.series.every((s) => s.values[s.values.length - 1] !== null)).toBe(true);
    const partai = rd.trends.find((t) => t.question_id === 'q-partai');
    const g = partai.categories.findIndex((c) => c.label === 'Partai G');
    expect(partai.series.slice(0, 4).every((s) => s.values[g] === null)).toBe(true);
    expect(rd.warnings.some((w) => w.code === 'option_unmatched' && w.context.code === 'Okt 26')).toBe(true);
    const media = rd.trends.find((t) => t.question_id === 'q-media');
    expect(media.series).toHaveLength(6); // gelombang tertua tanpa pertanyaan media
    const matrix = rd.trends.find((t) => t.question_id === 'q-matrix');
    expect(matrix.rows.map((r) => r.series.length)).toEqual([7, 7, 7]);
  });

  test('tabel silang, breakdown_counts, riwayat, peringatan ber-Issue', () => {
    expect(rd.crosstabs).toHaveLength(7);
    for (const t of rd.crosstabs) {
      expect(t.rows.reduce((s, r) => s + r.n, 0) + t.unclassified_n).toBe(t.baseline.n);
    }
    expect(rd.breakdown_counts.map((b) => b.total)).toEqual([1230, 1230, 1230]);
    expect(rd.wave_history).toHaveLength(8);
    expect(rd.wave_history[7]).toMatchObject({ code: 'Ags 25', source: 'manual' });
    expect(rd.warnings.every(isIssue)).toBe(true);
    expect(rd.warnings.some((w) => w.code === 'mixed_modes')).toBe(true);
  });

  test('opsi: tanpa tabel silang / satu gelombang', () => {
    const one = syntheticReportData({ waves: 1, crosstabs: false, n: 100 });
    expect(one.crosstabs).toEqual([]);
    expect(one.breakdown_counts).toEqual([]);
    expect(one.trends.every((t) => (t.series || t.rows[0].series).length === 1)).toBe(true);
    expect(one.current_wave).toEqual({ code: 'Nov 26', code_suggested: true });
    const db = syntheticDatabase({ waves: 2, n: 10, prevN: 5 });
    expect(db.responses.filter((r) => r.excluded || r.questionnaire_number.startsWith('PENDING'))).toHaveLength(4);
  });
});
