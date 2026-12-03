'use strict';

const { DataTypes } = require('sequelize');

/** Sambungan survei → tab Google Sheets. Lihat migrasi 20261203000001-create-sheet-syncs. */
module.exports = (sequelize) => {
  const SheetSync = sequelize.define('SheetSync', {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    survey_id: { type: DataTypes.UUID, allowNull: false, unique: true },
    spreadsheet_id: { type: DataTypes.STRING(120), allowNull: false },
    sheet_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      // BIGINT dibaca pg sebagai string; sheetId Google selalu muat di Number.
      get() {
        const v = this.getDataValue('sheet_id');
        return v === null || v === undefined ? v : Number(v);
      },
    },
    sheet_title: { type: DataTypes.STRING(120), allowNull: false },
    auto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'queued' },
    last_error: { type: DataTypes.TEXT, allowNull: true },
    row_count: { type: DataTypes.INTEGER, allowNull: true },
    fingerprint: { type: DataTypes.STRING(64), allowNull: true },
    last_attempt_at: { type: DataTypes.DATE, allowNull: true },
    last_synced_at: { type: DataTypes.DATE, allowNull: true },
    created_by: { type: DataTypes.UUID, allowNull: true },
  }, {
    tableName: 'sheet_syncs',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  return SheetSync;
};
