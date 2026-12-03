/**
 * Lonjakan unggahan (ratusan HP sinkron serempak) harus ANTRE di backend.
 * MinIO 1 GB hanya melayani ±35 permintaan serempak; lebih dari itu ia menjawab
 * 429 dan unggahan TPD gagal permanen (simulasi Desember 2026).
 */
describe('mediaStorage — antrean tulis ke MinIO', () => {
  const env = { ...process.env };
  let active;
  let peak;
  let putObject;
  let options;

  function load() {
    Object.assign(process.env, {
      MEDIA_STORAGE: 's3', MINIO_ENDPOINT: 'minio', MINIO_ACCESS_KEY: 'uji', MINIO_SECRET_KEY: 'uji',
    });
    let mod;
    jest.isolateModules(() => {
      jest.doMock('minio', () => ({
        Client: class {
          constructor(o) { options = o; this.putObject = putObject; }

          bucketExists() { return Promise.resolve(true); }
        },
      }));
      mod = require('../../src/utils/mediaStorage');
    });
    return mod;
  }

  beforeEach(() => {
    active = 0;
    peak = 0;
    putObject = jest.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => { setTimeout(r, 2); });
      active -= 1;
    });
  });

  afterEach(() => {
    process.env = { ...env };
    jest.dontMock('minio');
  });

  const save = (m, i) => m.saveBuffer(`uploads/audio/2026-12-03/a-${i}.webm`, Buffer.from('x'), 'audio/webm');

  test('100 unggahan serempak: semua tersimpan, paling banyak 8 tulis berbarengan', async () => {
    const m = load();
    await Promise.all(Array.from({ length: 100 }, (_, i) => save(m, i)));
    expect(putObject).toHaveBeenCalledTimes(100);
    expect(peak).toBe(8);
  });

  test('tulis yang gagal melepas jatahnya dan galatnya sampai ke pemanggil', async () => {
    const m = load();
    const ok = putObject;
    putObject = jest.fn().mockRejectedValue(new Error('disk penuh'));
    const bad = load();
    const hasil = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => save(bad, i)));
    expect(hasil.every((h) => h.status === 'rejected' && h.reason.message === 'disk penuh')).toBe(true);
    expect(putObject).toHaveBeenCalledTimes(20);
    putObject = ok;
    await save(m, 1);
  });

  test('klien MinIO mengulang beberapa kali sebelum menyerah', async () => {
    await save(load(), 1);
    expect(options.retryOptions.maximumRetryCount).toBeGreaterThanOrEqual(3);
  });
});
