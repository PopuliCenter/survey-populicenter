'use strict';

/**
 * Public routes — API read-only TANPA login untuk menayangkan hasil survei
 * (agregat) di website publik (populicenter.org).
 *
 * Hanya membaca artefak snapshot yang sudah di-publish admin. Tidak pernah
 * menyentuh data response mentah. Aman diekspos ke internet.
 */

const fs = require('fs');
const express = require('express');
const { stringify } = require('csv-stringify');
const { PUBLIC_ASSETS, assetPath } = require('../utils/report/theme/theme');
const { PublishedResult, MonitoringReport, Survey, Question, AppRelease } = require('../models');
const { toPublicRelease } = require('../utils/appRelease');
const { buildSnapshot, buildMonitoringSnapshot } = require('../utils/aggregateResults');
const { aggregateToCsv, monitoringToCsv, feedCell } = require('../utils/reportFeedCsv');
// Bangun ekspor MENTAH memakai helper yang SAMA dengan ekspor manual (header
// UPPERCASE & aturan kecualikan konsisten — satu sumber).
const {
  buildResponseWhereClause,
} = require('./reports');
const { writeCsv } = require('../utils/exportFile');

const router = express.Router();

// "Snapshot berkala": hitung ulang monitoring bila snapshot lebih tua dari TTL ini.
const MONITORING_TTL_MS = 15 * 60 * 1000;

// CORS terbuka khusus endpoint publik ini (data agregat, non-sensitif, tanpa
// kredensial) — agar bisa di-fetch dari WordPress/Elementor maupun server-side.
router.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  // Cache publik HANYA untuk hasil agregat yang memang diterbitkan. Rute bertoken
  // (feed CSV — termasuk data mentah per responden — & monitor) tidak boleh
  // tersimpan di Cloudflare/proxy: setelah token diganti/dimatikan, salinan di
  // edge masih bisa tersaji (audit 2026-11-23).
  res.set('Cache-Control', req.path.startsWith('/results') ? 'public, max-age=300' : 'private, no-store');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    return res.status(204).end();
  }
  next();
});

/**
 * GET /public/app-version
 * Rilis terbaru aplikasi TPD — dibaca APK saat dibuka untuk memunculkan
 * "versi baru tersedia" / wajib update. Tanpa login (layar wajib-update juga
 * harus tampil sebelum login) dan tanpa data pribadi. Tak di-cache (no-store,
 * lihat middleware di atas) agar pengumuman rilis langsung terbaca.
 */
router.get('/app-version', async (req, res, next) => {
  try {
    const latest = await AppRelease.findOne({
      where: { platform: 'android' },
      order: [['created_at', 'DESC']],
    });
    res.json({ release: toPublicRelease(latest) });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /public/results
 * Daftar survei yang hasilnya dipublikasikan (ringkas, untuk index/listing).
 */
router.get('/results', async (req, res, next) => {
  try {
    const rows = await PublishedResult.findAll({
      where: { is_published: true },
      attributes: ['slug', 'title', 'survey_type', 'summary', 'response_count', 'published_at'],
      order: [['published_at', 'DESC']],
    });
    res.json(
      rows.map((r) => ({
        slug: r.slug,
        title: r.title,
        type: r.survey_type,
        summary: r.summary,
        response_count: r.response_count,
        published_at: r.published_at,
      }))
    );
  } catch (error) {
    next(error);
  }
});

/**
 * GET /public/results/:slug
 * Snapshot agregat lengkap satu survei untuk dirender (grafik + peta).
 */
router.get('/results/:slug', async (req, res, next) => {
  try {
    const row = await PublishedResult.findOne({
      where: { slug: req.params.slug, is_published: true },
    });
    if (!row) {
      return res.status(404).json({ error: 'Hasil survei tidak ditemukan' });
    }
    res.json({
      slug: row.slug,
      title: row.title,
      type: row.survey_type,
      summary: row.summary,
      response_count: row.response_count,
      published_at: row.published_at,
      ...row.snapshot,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /public/monitor/:token
 * Snapshot MONITORING klien (capaian vs target) via link bertoken rahasia.
 * Dihitung ulang secara lazy bila sudah melewati TTL ("snapshot berkala").
 */
router.get('/monitor/:token', async (req, res, next) => {
  try {
    const mon = await MonitoringReport.findOne({
      where: { token: req.params.token, is_enabled: true },
    });
    if (!mon) {
      return res.status(404).json({ error: 'Monitoring tidak ditemukan atau dinonaktifkan' });
    }

    let snapshot = mon.snapshot;
    const stale =
      !mon.snapshot_at || Date.now() - new Date(mon.snapshot_at).getTime() > MONITORING_TTL_MS;

    if (stale || !snapshot) {
      try {
        snapshot = await buildMonitoringSnapshot(mon.survey_id);
        await mon.update({ snapshot, snapshot_at: new Date() });
      } catch (e) {
        // Bila recompute gagal namun ada snapshot lama, sajikan yang lama.
        if (!snapshot) throw e;
      }
    }

    res.json({ ...snapshot, snapshot_at: mon.snapshot_at });
  } catch (error) {
    next(error);
  }
});

// ===========================================================================
// TARIK KE SPREADSHEET — feed CSV bertoken (Google Sheets =IMPORTDATA / Excel)
// ===========================================================================
// Token pada URL = pembawa akses baca. Nonaktif → 404 (tak membocorkan apa pun).
// Data mentah butuh izin terpisah (report_feed_include_raw). CSV di-stream.

async function findFeedSurvey(token) {
  if (!token) return null;
  return Survey.findOne({
    where: { report_feed_token: token, report_feed_enabled: true },
    attributes: ['id', 'title', 'report_feed_include_raw'],
  });
}

function streamCsv(res, filename, headers, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  const stringifier = stringify({ header: false });
  stringifier.on('error', () => { try { res.end(); } catch { /* noop */ } });
  stringifier.pipe(res);
  // feedCell: jawaban berawalan "=" dkk. tidak boleh jalan sebagai rumus.
  stringifier.write(headers.map(feedCell));
  for (const r of rows) stringifier.write(r.map(feedCell));
  stringifier.end();
}

/**
 * GET /public/feed/:token/rekap.csv — rekap jawaban agregat (per pertanyaan).
 */
router.get('/feed/:token/rekap.csv', async (req, res, next) => {
  try {
    const survey = await findFeedSurvey(req.params.token);
    if (!survey) return res.status(404).json({ error: 'Feed tidak ditemukan atau nonaktif' });
    const snapshot = await buildSnapshot(survey.id);
    const { headers, rows } = aggregateToCsv(snapshot);
    streamCsv(res, 'rekap.csv', headers, rows);
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ error: error.message });
    next(error);
  }
});

/**
 * GET /public/feed/:token/monitoring.csv — capaian vs target (total + provinsi).
 */
router.get('/feed/:token/monitoring.csv', async (req, res, next) => {
  try {
    const survey = await findFeedSurvey(req.params.token);
    if (!survey) return res.status(404).json({ error: 'Feed tidak ditemukan atau nonaktif' });
    const snapshot = await buildMonitoringSnapshot(survey.id);
    const { headers, rows } = monitoringToCsv(snapshot);
    streamCsv(res, 'monitoring.csv', headers, rows);
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ error: error.message });
    next(error);
  }
});

/**
 * GET /public/feed/:token/mentah.csv — data mentah per responden (SENSITIF).
 * Hanya bila report_feed_include_raw aktif; committed & non-excluded saja.
 */
router.get('/feed/:token/mentah.csv', async (req, res, next) => {
  try {
    const survey = await findFeedSurvey(req.params.token);
    // 404 (bukan 403) bila mentah tak diizinkan → tak membocorkan keberadaannya.
    if (!survey || !survey.report_feed_include_raw) {
      return res.status(404).json({ error: 'Feed tidak ditemukan atau nonaktif' });
    }
    const { whereClause } = buildResponseWhereClause(survey.id, { response_status: 'committed' });
    const questions = await Question.findAll({
      where: { survey_id: survey.id },
      attributes: ['id', 'text', 'order_index', 'type', 'options'],
      order: [['order_index', 'ASC']],
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="mentah.csv"');
    await writeCsv(res, whereClause, questions, { mapCell: feedCell });
  } catch (error) {
    if (res.headersSent) return res.destroy(error);
    next(error);
  }
});

// Aset merek laporan (watermark, latar titik, logo) dimuat sekali per proses.
const reportAssetCache = new Map();

/**
 * GET /public/report-assets/:name — aset merek untuk pratinjau laporan v2
 * (editor memuatnya sebagai blob). name ∈ watermark | dots | logo, TANPA
 * ekstensi agar regex statis nginx `\.(png|jpg…)$` tidak menyambarnya. Hanya
 * aset merek (tanpa data survei), jadi boleh di-cache publik 7 hari — header
 * ditimpa di sini karena middleware di atas memasang `private, no-store`.
 */
router.get('/report-assets/:name', async (req, res, next) => {
  try {
    const name = String(req.params.name || '');
    if (!Object.prototype.hasOwnProperty.call(PUBLIC_ASSETS, name)) {
      return res.status(404).json({ error: 'Aset tidak ditemukan' });
    }
    const asset = PUBLIC_ASSETS[name];
    let buf = reportAssetCache.get(name);
    if (!buf) {
      try {
        buf = await fs.promises.readFile(assetPath(asset.file));
      } catch {
        return res.status(404).json({ error: 'Aset tidak ditemukan' });
      }
      reportAssetCache.set(name, buf);
    }
    res.set('Cache-Control', 'public, max-age=604800');
    res.type(asset.type);
    return res.send(buf);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
