'use strict';

const path = require('path');
const fs = require('fs');
const { once } = require('events');
const { Op } = require('sequelize');
const { Question, ExportJob } = require('../models');
const { buildExportData, writeXlsx, writeCsv } = require('../utils/exportFile');

/**
 * Build where clause for Response queries based on filters
 */
function buildResponseWhereClause(survey_id, filters = {}) {
  const whereClause = {
    survey_id,
    questionnaire_number: { [Op.notLike]: 'PENDING-%' },
  };

  // Selaras dengan routes/reports.js: respons yang dikecualikan dari laporan
  // (excluded) tidak ikut diekspor, kecuali saklar include_excluded aktif.
  const inc = filters.include_excluded;
  if (inc !== '1' && inc !== 'true' && inc !== true) {
    whereClause.excluded = false;
  }

  if (filters.start_date || filters.end_date) {
    whereClause.created_at = {};

    if (filters.start_date) {
      const start = new Date(`${filters.start_date}T00:00:00.000Z`);
      whereClause.created_at[Op.gte] = start;
    }

    if (filters.end_date) {
      const end = new Date(`${filters.end_date}T23:59:59.999Z`);
      whereClause.created_at[Op.lte] = end;
    }
  }

  if (filters.surveyor_id) {
    whereClause.surveyor_id = filters.surveyor_id;
  }

  if (filters.geo_status) {
    whereClause.geo_status = filters.geo_status;
  }

  return whereClause;
}


/**
 * Export job processor
 * Processes async export jobs from the Bull queue
 * 
 * Job data structure:
 * {
 *   jobId: UUID,
 *   survey_id: UUID,
 *   format: 'xlsx' | 'csv',
 *   filters: { start_date?, end_date?, surveyor_id?, geo_status? }
 * }
 */
async function processExportJob(job) {
  const { jobId, survey_id, format, filters } = job.data;

  try {
    // Idempotensi: retry BullMQ tak boleh memproses ulang job yang sudah selesai.
    const existing = await ExportJob.findByPk(jobId, { attributes: ['status'] });
    if (!existing) return { success: false, skipped: 'job-record-missing' };
    if (existing.status === 'completed') return { success: true, skipped: 'already-completed' };

    // Update job status to processing
    await ExportJob.update(
      { status: 'processing' },
      { where: { id: jobId } }
    );

    // Fetch questions for the survey
    const questions = await Question.findAll({
      where: { survey_id },
      attributes: ['id', 'text', 'order_index', 'type', 'options'],
      order: [['order_index', 'ASC']],
    });

    // Build where clause and fetch responses
    const whereClause = buildResponseWhereClause(survey_id, filters);

    // Ensure exports directory exists
    const exportsDir = path.join(__dirname, '..', '..', 'uploads', 'exports');
    await fs.promises.mkdir(exportsDir, { recursive: true });

    // Generate file
    const fileName = `export-${jobId}.${format}`;
    const filePath = path.join(exportsDir, fileName);

    const writers = { xlsx: writeXlsx, csv: writeCsv };
    if (!writers[format]) throw new Error(`Format tidak didukung: ${format}`);
    const output = fs.createWriteStream(filePath);
    const closed = once(output, 'close');
    closed.catch(() => {});
    await writers[format](output, whereClause, questions);
    await closed;

    // Update job status to completed
    await ExportJob.update(
      {
        status: 'completed',
        file_path: `uploads/exports/${fileName}`,
        completed_at: new Date(),
      },
      { where: { id: jobId } }
    );

    return { success: true, file_path: `uploads/exports/${fileName}` };
  } catch (error) {
    // Update job status to failed (L6: simpan alasan agar klien tahu sebabnya)
    await ExportJob.update(
      { status: 'failed', completed_at: new Date(), error_message: String(error && error.message || 'Kesalahan tak dikenal').slice(0, 500) },
      { where: { id: jobId } }
    );

    throw error;
  }
}

module.exports = { processExportJob, buildExportData };
