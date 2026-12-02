/**
 * Kelas Tailwind bersama Editor Laporan (sistem desain: satu tombol utama per
 * layar, sekunder bergaris, warna hanya dari token palet — mode gelap ikut).
 */

export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 disabled:bg-gray-400 disabled:cursor-not-allowed rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-primary-400';

export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-gray-300';

export const BTN_SECONDARY_SM =
  'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-gray-300';

export const BTN_LINK =
  'rounded text-xs font-medium text-primary-700 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-300 disabled:opacity-50 disabled:no-underline';

export const INPUT =
  'w-full min-w-0 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-400 disabled:bg-gray-50 disabled:text-gray-600';

export const INPUT_INVALID = 'border-red-500 focus:ring-red-300';

export const CARD = 'bg-white rounded-xl shadow p-4 sm:p-5 flex flex-col gap-4 min-w-0';

export const CARD_TITLE = 'text-sm font-semibold text-gray-800';

export const LABEL = 'text-sm font-medium text-gray-800';

export const HINT = 'text-2xs text-gray-500';

export const CHECKBOX = 'w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-400';
