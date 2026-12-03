import React, { useState } from 'react';

/**
 * Nomor pertanyaan di Builder + pegangan seret.
 * - Klik nomornya → ketik nomor tujuan, Enter. Jalan pintas untuk jarak jauh
 *   dan untuk pengguna keyboard.
 * - Tarik pegangannya → pindah dengan mouse atau jari.
 *
 * @param {{ number: number, total: number, disabled?: boolean,
 *           onMoveTo: (number: number) => void, onDragStart: (e: PointerEvent) => void }} props
 */
function QuestionMoveControls({ number, total, disabled = false, onMoveTo, onDragStart }) {
  const [value, setValue] = useState(null); // null = tidak sedang diketik

  function submit(e) {
    e.preventDefault();
    const target = parseInt(value, 10);
    setValue(null);
    if (Number.isInteger(target)) onMoveTo(target);
  }

  return (
    <div className="flex-shrink-0 w-10 flex flex-col items-center gap-1">
      {value === null ? (
        <button
          type="button"
          onClick={() => setValue(String(number))}
          disabled={disabled}
          aria-label={`Pindahkan pertanyaan ${number} ke nomor lain`}
          title="Klik untuk mengetik nomor tujuan"
          className="w-8 h-8 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-sm font-semibold hover:ring-2 hover:ring-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-400"
        >
          {number}
        </button>
      ) : (
        <form onSubmit={submit} noValidate>
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max={total}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setValue(null); }}
            onBlur={() => setValue(null)}
            onFocus={(e) => e.target.select()}
            autoFocus
            aria-label={`Nomor tujuan pertanyaan ${number}`}
            title="Ketik nomor tujuan, lalu Enter"
            className="w-12 h-8 px-1 text-center text-sm border border-primary-600 rounded-md bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-primary-600"
          />
        </form>
      )}
      <button
        type="button"
        onPointerDown={onDragStart}
        disabled={disabled}
        tabIndex={-1}
        aria-label={`Seret pertanyaan ${number}`}
        title="Tahan lalu seret untuk memindahkan"
        className="w-10 h-8 inline-flex items-center justify-center rounded-md text-gray-500 hover:text-gray-900 hover:bg-gray-100 cursor-grab touch-none"
      >
        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          {[3, 8, 13].flatMap((cy) => [5, 11].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.4" />))}
        </svg>
      </button>
    </div>
  );
}

export default QuestionMoveControls;
