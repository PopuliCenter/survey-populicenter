/**
 * report/coverImage.js — gambar peta sampul kustom (PLAN §3.1, §4 #12–#13).
 *
 * Validasi berdasarkan ISI berkas (magic bytes + image-size), bukan MIME dari
 * klien. Kunci penyimpanan terikat pada survei:
 *   uploads/report-covers/<surveyId>/<uuid>.(png|jpg)
 */
'use strict';

const { imageSize } = require('image-size');
const { isCoverImageKey, COVER_IMAGE_MAX_BYTES } = require('./contracts');

/**
 * Batas dimensi (piksel per sisi). PNG kecil berkompresi tinggi berukuran
 * 16384² ≈ 1 GiB RGBA saat didekode di editor / PowerPoint; 8000 px sudah jauh
 * di atas kebutuhan peta sampul (kotak ±12 cm).
 */
const MAX_DIMENSION = 8000;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

const FORMATS = Object.freeze({
  png: Object.freeze({ mime: 'image/png', ext: 'png', sizeType: 'png' }),
  jpg: Object.freeze({ mime: 'image/jpeg', ext: 'jpg', sizeType: 'jpg' }),
});

/** Format menurut magic bytes: 'png' | 'jpg' | null. */
function magicFormat(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  if (buf.length >= PNG_MAGIC.length && buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return 'png';
  if (buf.length >= JPEG_MAGIC.length && buf.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) return 'jpg';
  return null;
}

/**
 * Periksa gambar PNG/JPEG dari buffer.
 * @returns {{ info: { mime: string, ext: 'png'|'jpg', w: number, h: number } | null,
 *             reason: null | 'format' | 'dimension' }}
 *   reason 'dimension' bila sisi > MAX_DIMENSION; 'format' bila bukan PNG/JPEG,
 *   rusak, kosong, atau > 5 MB.
 */
function inspectImage(buffer) {
  const bad = (reason) => ({ info: null, reason });
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > COVER_IMAGE_MAX_BYTES) return bad('format');
  const fmt = magicFormat(buffer);
  if (!fmt) return bad('format');
  let dim;
  try {
    dim = imageSize(buffer);
  } catch {
    return bad('format');
  }
  const spec = FORMATS[fmt];
  if (!dim || dim.type !== spec.sizeType) return bad('format');
  // EXIF orientasi 5–8 = diputar 90°: tukar lebar/tinggi agar rasio sesuai tampilan.
  const rotated = Number.isInteger(dim.orientation) && dim.orientation >= 5 && dim.orientation <= 8;
  const w = rotated ? dim.height : dim.width;
  const h = rotated ? dim.width : dim.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return bad('format');
  if (w > MAX_DIMENSION || h > MAX_DIMENSION) return bad('dimension');
  return { info: { mime: spec.mime, ext: spec.ext, w, h }, reason: null };
}

/**
 * Kenali gambar PNG/JPEG dari buffer.
 * @returns {{ mime: string, ext: 'png'|'jpg', w: number, h: number } | null}
 *   null bila bukan PNG/JPEG, rusak, kosong, > 5 MB, atau sisi > MAX_DIMENSION px.
 */
function sniffImage(buffer) {
  return inspectImage(buffer).info;
}

/** Kunci objek gambar sampul: uploads/report-covers/<surveyId>/<uuid>.<ext>. */
function coverImageKey(surveyId, uuid, ext) {
  const e = ext === 'jpeg' ? 'jpg' : ext;
  if (e !== 'png' && e !== 'jpg') throw new TypeError(`coverImageKey: ekstensi tidak didukung "${ext}"`);
  const key = `uploads/report-covers/${surveyId}/${uuid}.${e}`;
  if (!isCoverImageKey(key, String(surveyId))) throw new TypeError('coverImageKey: kunci tidak valid');
  return key;
}

/** MIME dari kunci (berdasarkan ekstensi); null bila tidak dikenal. */
function mimeForKey(key) {
  if (typeof key !== 'string') return null;
  if (key.endsWith('.png')) return FORMATS.png.mime;
  if (key.endsWith('.jpg')) return FORMATS.jpg.mime;
  return null;
}

module.exports = {
  MAX_DIMENSION,
  inspectImage,
  sniffImage,
  coverImageKey,
  isCoverImageKey,
  mimeForKey,
};
