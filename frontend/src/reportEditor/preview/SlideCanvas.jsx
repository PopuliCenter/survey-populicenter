import { memo, useLayoutEffect, useRef } from 'react';
import PhEl from './elements/PhEl';
import TextEl from './elements/TextEl';
import ShapeEl from './elements/ShapeEl';
import ImageEl from './elements/ImageEl';
import MapEl from './elements/MapEl';
import TableEl from './elements/TableEl';
import ChartEl from './elements/ChartEl';
import UnknownEl from './elements/UnknownEl';
import { backgroundStyle, FALLBACK, overflowMessage, slideSize, ZERO_INSET } from './units';
import { fontStack } from './fonts';

/**
 * SlideCanvas — satu slide DeckSpec digambar sebagai HTML/SVG (PLAN §5 WP7,
 * theme §14, editor §7.2).
 *
 * Kanvas asli 780 × 540 px (72 px/in) lalu diskalakan `transform: scale()`
 * ke `width`. Urutan gambar: latar master → chrome master (watermark, objek
 * master sampul, CONFIDENTIAL, footer, nomor halaman) → elemen slide.
 *
 * Slide adalah gambar dokumen: selalu putih (`bg-paper`), warnanya dari
 * DeckSpec, tidak mengikuti mode malam aplikasi.
 *
 * Memo: dirender ulang hanya bila `slide.hash`, `width`, `mastersKey`
 * (tema + chrome dek), `measureOverflow`, `onIssues`, `measureKey` atau
 * `surveyId` berubah — setiap respons pratinjau adalah objek baru, jadi identitas
 * objek tidak dipakai. `measureKey` tidak digambar; mengubahnya (mis. setelah huruf
 * web selesai dimuat) memaksa deteksi luapan teks mengukur ulang.
 */

const RENDERERS = {
  ph: PhEl,
  text: TextEl,
  shape: ShapeEl,
  image: ImageEl,
  map: MapEl,
  table: TableEl,
  chart: ChartEl,
};

export function renderElement(el, idx, ctx) {
  const Comp = (el && RENDERERS[el.type]) || UnknownEl;
  return <Comp key={idx} el={el || {}} ctx={ctx} idx={idx} />;
}

/** Kunci memo tema + chrome dek (dipakai DeckPreview/PreviewTab). */
export function mastersKeyFor(deck) {
  if (!deck) return '';
  return JSON.stringify([deck.theme || null, deck.chrome || null]);
}

/** Elemen chrome master sintetis (z-order theme §10.1). */
export function chromeElements({ master, theme, chrome, slide }) {
  const out = [];
  const tc = (theme && theme.chrome) || {};
  const colors = (theme && theme.colors) || {};
  const ch = chrome || {};
  if (master.watermark && tc.watermark) {
    out.push({
      type: 'image',
      name: 'Watermark',
      asset: 'watermark',
      box: tc.watermark,
      transparency: typeof tc.watermark.transparency === 'number' ? tc.watermark.transparency : 65,
      sizing: 'stretch',
    });
  }
  for (const obj of Array.isArray(master.objects) ? master.objects : []) out.push(obj);
  const confBox = slide.master === 'PC_COVER' ? (tc.confidentialCover || tc.confidential) : tc.confidential;
  if (master.confidential && ch.confidential !== false && confBox) {
    out.push({
      type: 'text',
      name: 'Confidential',
      box: confBox,
      paras: [{ runs: [{ text: ch.confidentialText || 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' }], align: 'center' }],
      style: { font: 'body', size: confBox.size || 12, color: colors.confidential || 'C00000', bold: true, align: 'center', valign: 'middle', inset: ZERO_INSET },
    });
  }
  if (master.footer && ch.footerText && tc.footer) {
    out.push({
      type: 'text',
      name: 'Footer',
      box: tc.footer,
      paras: [{ runs: [{ text: ch.footerText }], align: tc.footer.align || 'right' }],
      style: { font: 'body', size: tc.footer.size || 14, color: colors.footer || 'C00000', bold: true, align: tc.footer.align || 'right', valign: 'middle', inset: ZERO_INSET },
    });
  }
  if (master.slideNumber && tc.slideNumber && slide.number !== undefined && slide.number !== null) {
    const sn = tc.slideNumber;
    out.push({
      type: 'text',
      name: 'Nomor Slide',
      box: sn,
      paras: [{ runs: [{ text: String(slide.number) }], align: sn.align || 'right' }],
      style: { font: sn.font || 'title', size: sn.size || 12, color: sn.color || colors.pageNumber || 'FFC000', bold: false, align: sn.align || 'right', valign: 'middle', inset: ZERO_INSET },
    });
  }
  return out;
}

function SlideCanvasImpl({ slide, theme, chrome, width = 320, surveyId, measureOverflow = false, onIssues }) {
  const { W, H } = slideSize(theme);
  const scale = width > 0 ? width / W : 1;
  const master = (theme && theme.masters && slide && theme.masters[slide.master]) || {};
  const issuesRef = useRef(new Map());
  const lastIssuesRef = useRef('');
  // Dikumpulkan ulang setiap render: elemen teks melapor di layout effect masing-masing.
  issuesRef.current = new Map();

  const ctx = {
    fonts: theme && theme.fonts,
    master,
    surveyId,
    measure: !!measureOverflow,
    report(id, role, over) {
      if (over) issuesRef.current.set(id, { code: 'text_overflow', level: 'warning', elementId: id, role: role || null, message: overflowMessage(role) });
      else issuesRef.current.delete(id);
    },
  };
  const chromeCtx = { ...ctx, measure: false };

  useLayoutEffect(() => {
    if (!measureOverflow || typeof onIssues !== 'function') return;
    const list = [...issuesRef.current.values()];
    const key = JSON.stringify([slide && slide.key, list]);
    if (key !== lastIssuesRef.current) {
      lastIssuesRef.current = key;
      onIssues(list);
    }
  });

  if (!slide) return null;
  const chromeEls = chromeElements({ master, theme, chrome, slide });
  return (
    <div
      className="relative overflow-hidden bg-paper"
      style={{ width, height: (width * H) / W }}
      aria-hidden="true"
      data-slide-key={slide.key}
      data-master={slide.master}
    >
      <div
        data-canvas="native"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: W,
          height: H,
          transform: `scale(${scale})`,
          transformOrigin: '0 0',
          color: FALLBACK.ink,
          fontFamily: fontStack('body', theme && theme.fonts),
          ...backgroundStyle(master),
        }}
      >
        {chromeEls.map((el, i) => renderElement(el, `m${i}`, chromeCtx))}
        {(Array.isArray(slide.elements) ? slide.elements : []).map((el, i) => renderElement(el, i, ctx))}
      </div>
    </div>
  );
}

/** Pembanding memo (diekspor untuk tes). */
export function slideCanvasPropsEqual(prev, next) {
  const ph = prev.slide && prev.slide.hash;
  const nh = next.slide && next.slide.hash;
  const sameSlide = ph && nh ? ph === nh : prev.slide === next.slide;
  const sameMasters = prev.mastersKey !== undefined || next.mastersKey !== undefined
    ? prev.mastersKey === next.mastersKey
    : prev.theme === next.theme && prev.chrome === next.chrome;
  return sameSlide
    && sameMasters
    && prev.width === next.width
    && prev.measureOverflow === next.measureOverflow
    && prev.onIssues === next.onIssues
    && prev.measureKey === next.measureKey
    && prev.surveyId === next.surveyId;
}

const SlideCanvas = memo(SlideCanvasImpl, slideCanvasPropsEqual);
export default SlideCanvas;
