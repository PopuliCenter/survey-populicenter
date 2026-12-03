'use strict';

/**
 * Sinkron data mentah survei → satu tab Google Sheets lewat service account
 * ("email robot"). Satu survei = paling banyak satu sambungan.
 *
 * Baris DIBUAT ULANG (id baru) saat spreadsheet-nya diganti, jadi pekerjaan
 * antrean milik sambungan lama tidak bisa menulis status ke sambungan baru.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('sheet_syncs', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
        primaryKey: true,
        allowNull: false,
      },
      survey_id: {
        type: Sequelize.UUID,
        allowNull: false,
        unique: true,
        references: { model: 'surveys', key: 'id' },
        onDelete: 'CASCADE',
      },
      spreadsheet_id: { type: Sequelize.STRING(120), allowNull: false },
      // Tab yang DIBUAT aplikasi. Hanya tab ini yang pernah ditulis.
      sheet_id: { type: Sequelize.BIGINT, allowNull: false },
      sheet_title: { type: Sequelize.STRING(120), allowNull: false },
      auto: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      // queued | running | ok | error
      status: { type: Sequelize.STRING(12), allowNull: false, defaultValue: 'queued' },
      last_error: { type: Sequelize.TEXT, allowNull: true },
      row_count: { type: Sequelize.INTEGER, allowNull: true },
      // Sidik isi terakhir yang tertulis — sinkron otomatis dilewati bila sama.
      fingerprint: { type: Sequelize.STRING(64), allowNull: true },
      last_attempt_at: { type: Sequelize.DATE, allowNull: true },
      last_synced_at: { type: Sequelize.DATE, allowNull: true },
      created_by: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('sheet_syncs');
  },
};
