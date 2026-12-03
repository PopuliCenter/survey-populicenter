import { describe, test, expect } from 'vitest';
import { moveQuestion, newlyBrokenJumps } from '../questionMove';

const q = (id, order_index, skip_logic = null) => ({ id, order_index, skip_logic });
const ids = (list) => list.map((x) => x.id).join('');

describe('moveQuestion', () => {
  const list = [q('a', 0), q('b', 1), q('c', 2), q('d', 3), q('e', 4)];

  test('memindah jauh ke bawah menggeser yang dilewati', () => {
    const r = moveQuestion(list, 'b', 3);
    expect(ids(r.questions)).toBe('acdbe');
    expect(r.questions.map((x) => x.order_index)).toEqual([0, 1, 2, 3, 4]);
  });

  test('memindah jauh ke atas', () => {
    expect(ids(moveQuestion(list, 'e', 0).questions)).toBe('eabcd');
  });

  test('hanya baris yang nomornya berubah yang dikirim ke server', () => {
    expect(moveQuestion(list, 'b', 2).changed).toEqual([
      { id: 'c', order_index: 1 },
      { id: 'b', order_index: 2 },
    ]);
  });

  test('tujuan di luar batas dijepit; tujuan sama atau id asing → null', () => {
    expect(ids(moveQuestion(list, 'a', 99).questions)).toBe('bcdea');
    expect(ids(moveQuestion(list, 'e', -5).questions)).toBe('eabcd');
    expect(moveQuestion(list, 'a', 0)).toBeNull();
    expect(moveQuestion(list, 'zzz', 0)).toBeNull();
  });

  test('nomor berlubang sisa penghapusan ikut dirapikan', () => {
    const r = moveQuestion([q('a', 0), q('c', 3), q('d', 7)], 'd', 1);
    expect(r.questions.map((x) => [x.id, x.order_index])).toEqual([['a', 0], ['d', 1], ['c', 2]]);
    expect(r.changed).toEqual([{ id: 'd', order_index: 1 }, { id: 'c', order_index: 2 }]);
  });
});

describe('newlyBrokenJumps', () => {
  const jump = (src, target) => [{
    conditions: [{ question_id: src, operator: 'equals', value: '1' }],
    action: 'jump_to', target_question_id: target,
  }];
  const list = [q('a', 0, jump('a', 'd')), q('b', 1), q('c', 2), q('d', 3)];

  test('tujuan lompatan dipindah ke atas pemiliknya → nomor pemilik dilaporkan', () => {
    const { questions } = moveQuestion(list, 'd', 0);
    expect(newlyBrokenJumps(list, questions)).toEqual([2]);
  });

  test('sumber syarat dipindah ke bawah pemilik lompatan → dilaporkan', () => {
    const syarat = [q('a', 0), q('b', 1, jump('a', 'd')), q('c', 2), q('d', 3), q('e', 4)];
    expect(newlyBrokenJumps(syarat, moveQuestion(syarat, 'a', 4).questions)).toEqual([1]);
  });

  test('lompatan yang tetap sah, atau sudah bermasalah sejak awal, tidak dilaporkan', () => {
    expect(newlyBrokenJumps(list, moveQuestion(list, 'b', 2).questions)).toEqual([]);
    const rusak = [q('a', 0), q('b', 1, jump('b', 'a')), q('c', 2)];
    expect(newlyBrokenJumps(rusak, moveQuestion(rusak, 'c', 0).questions)).toEqual([]);
  });
});
