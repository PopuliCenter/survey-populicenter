/**
 * report/layout/closing.js — penutup (PC_CLOSING), theme §12.12.
 * "TERIMA KASIH" + kontak dari theme.org (web bertautan, surel, dua baris
 * kosong, alamat dua baris).
 */
'use strict';

const { run, para, phEl } = require('./common');

function layoutClosing(slide, ctx) {
  const org = ctx.theme.org;
  return [{
    master: 'PC_CLOSING',
    title: 'TERIMA KASIH',
    elements: [
      phEl('title', [para(run('TERIMA KASIH'))]),
      phEl('contacts', [
        para(run(org.web, { link: org.webUrl, color: ctx.theme.colors.link, underline: true })),
        para(run(org.email)),
        para(run('')),
        para(run('')),
        para(run(org.address[0])),
        para(run(org.address[1])),
      ]),
    ],
  }];
}

module.exports = { layoutClosing };
