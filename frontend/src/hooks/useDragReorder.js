import { useCallback, useEffect, useRef, useState } from 'react';

const EDGE = 90;       // px dari tepi area gulir tempat gulir otomatis mulai
const MAX_SPEED = 2400; // px per detik, cukup untuk melintasi ratusan baris

function scrollParent(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement || document.documentElement;
}

/**
 * Seret-dan-lepas satu kolom berbasis pointer (mouse, sentuh, pena): berbeda
 * dengan drag HTML5, roda mouse tetap menggulir dan HP ikut didukung.
 *
 * Wadah memakai `listRef` (position: relative); tiap baris memberi
 * `data-drag-id`; `lineRef` adalah garis penanda (position: absolute) yang
 * digerakkan langsung di DOM agar ratusan baris tak dirender ulang tiap gerakan.
 *
 * @param {(id: string, toIndex: number) => void} onDrop  posisi 0-based pada daftar hasil
 */
export default function useDragReorder(onDrop) {
  const listRef = useRef(null);
  const lineRef = useRef(null);
  const stopRef = useRef(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const [draggingId, setDraggingId] = useState(null);

  useEffect(() => () => stopRef.current?.(), []);

  const startDrag = useCallback((e, id) => {
    if (e.button !== 0 || !listRef.current) return;
    e.preventDefault();
    stopRef.current?.();

    const list = listRef.current;
    const rows = [...list.querySelectorAll('[data-drag-id]')];
    const from = rows.findIndex((r) => r.dataset.dragId === id);
    if (from === -1) return;
    const scroller = scrollParent(list);
    const pointerId = e.pointerId;
    let y = e.clientY;
    let to = from;
    let raf = 0;

    const update = () => {
      let gap = 0;
      for (const row of rows) {
        const box = row.getBoundingClientRect();
        if (y <= box.top + box.height / 2) break;
        gap += 1;
      }
      to = gap > from ? gap - 1 : gap;
      const line = lineRef.current;
      if (!line) return;
      line.hidden = to === from;
      const end = rows[rows.length - 1];
      const top = gap < rows.length ? rows[gap].offsetTop : end.offsetTop + end.offsetHeight;
      line.style.transform = `translateY(${top}px)`;
      line.firstElementChild.textContent = `Pindah ke nomor ${to + 1}`;
      // Label di atas garis; di baris paling atas turun ke bawah agar tak terpotong.
      line.firstElementChild.style.top = gap === 0 ? '0' : '-1.5rem';
    };

    let last = performance.now();
    const tick = (now) => {
      const step = (MAX_SPEED * Math.min(50, Math.max(0, now - last))) / 1000;
      last = now;
      const box = scroller.getBoundingClientRect();
      const top = Math.max(box.top, 0);
      const bottom = Math.min(box.bottom, window.innerHeight);
      const up = Math.min(1, (top + EDGE - y) / EDGE);
      const down = Math.min(1, (y - (bottom - EDGE)) / EDGE);
      if (up > 0) scroller.scrollTop -= Math.ceil(up * step);
      else if (down > 0) scroller.scrollTop += Math.ceil(down * step);
      update();
      raf = requestAnimationFrame(tick);
    };

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId) return;
      y = ev.clientY;
      update();
    };
    const onKey = (ev) => { if (ev.key === 'Escape') stop(); };
    const onUp = (ev) => {
      if (ev.pointerId !== pointerId) return;
      stop();
      if (to !== from) onDropRef.current(id, to);
    };
    const onCancel = (ev) => { if (ev.pointerId === pointerId) stop(); };

    function stop() {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      if (lineRef.current) lineRef.current.hidden = true;
      stopRef.current = null;
      setDraggingId(null);
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';
    stopRef.current = stop;
    setDraggingId(id);
    raf = requestAnimationFrame(tick);
  }, []);

  return { listRef, lineRef, draggingId, startDrag };
}
