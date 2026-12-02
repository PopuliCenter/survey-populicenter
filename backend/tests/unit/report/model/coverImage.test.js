/**
 * Gambar peta sampul kustom (PLAN §3.1, §4 #12–#13): pengenalan berdasarkan isi
 * berkas (magic bytes + image-size), kunci terikat survei, MIME dari kunci.
 */
'use strict';

const {
  sniffImage, inspectImage, coverImageKey, isCoverImageKey, mimeForKey, MAX_DIMENSION,
} = require('../../../../src/utils/report/coverImage');
const { COVER_IMAGE_MAX_BYTES } = require('../../../../src/utils/report/contracts');
const {
  SURVEY_ID, pngBuffer, jpegBuffer, gifBuffer,
} = require('./helpers');

const UUID = '0b6f3c3e-4a7d-4a52-9d0e-2b8f6a1c9e01';

describe('sniffImage', () => {
  test('PNG dan JPEG dikenali dengan ukurannya', () => {
    expect(sniffImage(pngBuffer(4, 3))).toEqual({ mime: 'image/png', ext: 'png', w: 4, h: 3 });
    expect(sniffImage(jpegBuffer(5, 2))).toEqual({ mime: 'image/jpeg', ext: 'jpg', w: 5, h: 2 });
  });

  test('GIF, teks, kosong, bukan Buffer → null', () => {
    expect(sniffImage(gifBuffer())).toBeNull();
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
    expect(sniffImage('iVBORw0KGgo=')).toBeNull();
    expect(sniffImage(null)).toBeNull();
  });

  test('magic PNG tapi rusak/terpotong → null', () => {
    expect(sniffImage(pngBuffer(4, 3).subarray(0, 12))).toBeNull();
  });

  test('magic PNG dengan isi JPEG (tipe tak cocok) → null', () => {
    const fake = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), jpegBuffer(2, 2)]);
    expect(sniffImage(fake)).toBeNull();
  });

  test('lebih dari 5 MB → null', () => {
    const big = Buffer.concat([pngBuffer(2, 2), Buffer.alloc(COVER_IMAGE_MAX_BYTES)]);
    expect(sniffImage(big)).toBeNull();
  });

  test('dimensi tak wajar → null', () => {
    expect(sniffImage(pngBuffer(1, 1))).not.toBeNull();
    const huge = pngBuffer(1, 1);
    huge.writeUInt32BE(MAX_DIMENSION + 1, 16); // lebar di IHDR
    expect(sniffImage(huge)).toBeNull();
  });

  test('batas 8000 piksel per sisi (PNG & JPEG, lebar & tinggi); alasan "dimension"', () => {
    expect(MAX_DIMENSION).toBe(8000);
    expect(inspectImage(pngBuffer(8000, 1))).toEqual({ info: { mime: 'image/png', ext: 'png', w: 8000, h: 1 }, reason: null });
    expect(inspectImage(pngBuffer(8001, 1))).toEqual({ info: null, reason: 'dimension' });
    expect(inspectImage(pngBuffer(1, 8001))).toEqual({ info: null, reason: 'dimension' });
    expect(inspectImage(jpegBuffer(8000, 8000)).info).toMatchObject({ w: 8000, h: 8000 });
    expect(inspectImage(jpegBuffer(8001, 2)).reason).toBe('dimension');
    const atLimit = pngBuffer(1, 1);
    atLimit.writeUInt32BE(16384, 16); // batas lama — kini ditolak
    expect(sniffImage(atLimit)).toBeNull();
    expect(inspectImage(gifBuffer())).toEqual({ info: null, reason: 'format' });
  });
});

describe('kunci gambar sampul', () => {
  test('format kunci terikat survei', () => {
    const key = coverImageKey(SURVEY_ID, UUID, 'png');
    expect(key).toBe(`uploads/report-covers/${SURVEY_ID}/${UUID}.png`);
    expect(isCoverImageKey(key, SURVEY_ID)).toBe(true);
    expect(isCoverImageKey(key, 'f1c2a3b4-0000-4000-8000-000000000999')).toBe(false);
    expect(coverImageKey(SURVEY_ID, UUID, 'jpeg')).toMatch(/\.jpg$/);
  });

  test('ekstensi atau uuid tidak sah → TypeError', () => {
    expect(() => coverImageKey(SURVEY_ID, UUID, 'gif')).toThrow(TypeError);
    expect(() => coverImageKey(SURVEY_ID, '../../etc', 'png')).toThrow(TypeError);
  });

  test('isCoverImageKey menolak traversal dan variasi', () => {
    const ok = `uploads/report-covers/${SURVEY_ID}/${UUID}.png`;
    expect(isCoverImageKey(`${ok}.exe`, SURVEY_ID)).toBe(false);
    expect(isCoverImageKey(`uploads/report-covers/${SURVEY_ID}/../${UUID}.png`, SURVEY_ID)).toBe(false);
    expect(isCoverImageKey(ok.replace('.png', '.gif'), SURVEY_ID)).toBe(false);
    expect(isCoverImageKey(undefined, SURVEY_ID)).toBe(false);
  });

  test('mimeForKey', () => {
    expect(mimeForKey('a.png')).toBe('image/png');
    expect(mimeForKey('a.jpg')).toBe('image/jpeg');
    expect(mimeForKey('a.gif')).toBeNull();
    expect(mimeForKey(null)).toBeNull();
  });
});
