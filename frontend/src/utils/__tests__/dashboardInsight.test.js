import { describe, test, expect } from 'vitest';
import { attentionItems, combinedForecast, forecast, tpdState } from '../dashboardInsight';

const DAY = 86400000;
const NOW = new Date('2026-12-03T05:00:00Z').getTime();
const at = (days) => new Date(NOW + days * DAY).toISOString();
const tpd = (over = {}) => ({ surveyorId: 'a', quota: 10, collected: 5, remaining: 5, lastResponseAt: at(-0.1), ...over });
const survey = (over = {}) => ({
  surveyId: 's', surveyTitle: 'Survei', totalQuota: 100, totalCollected: 40, pacePerDay: 10,
  startDate: at(-5), endDate: at(10), firstResponseAt: at(-4), excludedCount: 0, surveyors: [tpd()], ...over,
});
const texts = (...list) => attentionItems(list, NOW).map((i) => i.text);

describe('forecast', () => {
  test('sisa, perkiraan selesai, dan kebutuhan per hari', () => {
    expect(forecast(survey(), NOW)).toMatchObject({ remaining: 60, daysNeeded: 6, finishAt: NOW + 6 * DAY, daysLeft: 10, late: false, overdue: false, neededPerDay: 6 });
    expect(forecast(survey({ endDate: at(3) }), NOW)).toMatchObject({ late: true, daysLeft: 3, neededPerDay: 20 });
    expect(forecast(survey({ endDate: at(-1) }), NOW)).toMatchObject({ overdue: true, daysLeft: 0, neededPerDay: null });
  });

  test('laju 0, target tercapai, dan tanpa batas waktu tidak menghasilkan tanggal palsu', () => {
    expect(forecast(survey({ pacePerDay: 0 }), NOW)).toMatchObject({ daysNeeded: null, finishAt: null, late: false });
    expect(forecast(survey({ totalCollected: 120, endDate: at(-1) }), NOW)).toMatchObject({ remaining: 0, finishAt: null, overdue: false });
    expect(forecast(survey({ endDate: null }), NOW)).toMatchObject({ end: null, daysLeft: null, late: false });
  });
});

describe('combinedForecast', () => {
  test('mengikuti survei yang paling akhir, bukan rata-rata gabungan', () => {
    const cepat = survey({ pacePerDay: 60 }); // 1 hari
    const lambat = survey({ pacePerDay: 2 }); // 30 hari
    expect(combinedForecast([cepat, lambat], NOW)).toMatchObject({ remaining: 120, perDay: 62, daysNeeded: 30, stalled: 0 });
  });

  test('satu survei tanpa laju → belum bisa diestimasi; yang sudah selesai diabaikan', () => {
    expect(combinedForecast([survey(), survey({ pacePerDay: 0 })], NOW)).toMatchObject({ finishAt: null, stalled: 1 });
    expect(combinedForecast([survey(), survey({ totalCollected: 100, pacePerDay: 0 })], NOW)).toMatchObject({ daysNeeded: 6, stalled: 0 });
    expect(combinedForecast([], NOW)).toMatchObject({ remaining: 0, finishAt: null });
  });
});

test('keadaan TPD', () => {
  expect(tpdState(tpd({ collected: 10, remaining: 0 }), NOW)).toBe('done');
  expect(tpdState(tpd({ collected: 0, remaining: 10, lastResponseAt: null }), NOW)).toBe('notStarted');
  expect(tpdState(tpd({ lastResponseAt: at(-3) }), NOW)).toBe('idle');
  expect(tpdState(tpd({ lastResponseAt: at(-3), remaining: 0 }), NOW)).toBe('done');
  expect(tpdState(tpd(), NOW)).toBe('running');
});

describe('attentionItems', () => {
  test('survei yang wajar tidak menghasilkan apa-apa', () => {
    expect(texts(survey())).toEqual([]);
    expect(texts(survey({ totalCollected: 0, startDate: at(-0.5), firstResponseAt: null }))).toEqual([]); // baru mulai
    expect(texts(survey({ totalCollected: 0, startDate: at(2), firstResponseAt: null }))).toEqual([]); // belum mulai
  });

  test.each([
    [{ totalQuota: 0 }, /Kuota TPD belum diatur/],
    [{ endDate: at(-1) }, /sudah lewat, masih kurang 60/],
    [{ endDate: at(3) }, /laju 10 per hari.*Perlu 20 per hari/],
    [{ totalCollected: 0, firstResponseAt: null, pacePerDay: 0 }, /Belum ada data masuk/],
    [{ surveyors: [tpd(), tpd({ collected: 0, remaining: 10, lastResponseAt: null })] }, /1 dari 2 TPD belum mengirim/],
    [{ surveyors: [tpd({ lastResponseAt: at(-3) })] }, /1 TPD tidak mengirim data lebih dari 2 hari/],
    [{ excludedCount: 3 }, /3 responden dikecualikan/],
  ])('%j → satu peringatan yang tepat', (over, message) => {
    const found = texts(survey(over));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(message);
  });

  test('yang mendesak lebih dulu', () => {
    const items = attentionItems([survey({ surveyId: 'x', excludedCount: 1 }), survey({ surveyId: 'y', endDate: at(-1) })], NOW);
    expect(items.map((i) => [i.surveyId, i.urgent])).toEqual([['y', true], ['x', false]]);
  });
});
