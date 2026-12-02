import { useAssetUrl, useUploadUrl } from '../assets';
import { boxStyle, FALLBACK, opacityFromTransparency } from '../units';

/**
 * Gambar DeckSpec: { type:'image', asset:'logo'|'watermark'|'upload', uploadKey?, box,
 * sizing:'contain'|'stretch', transparency }.
 * Aset merek lewat GET /public/report-assets/:name, unggahan lewat
 * GET /reports/surveys/:id/cover-image?key= — keduanya sebagai blob (assets.js).
 */
export default function ImageEl({ el, ctx = {} }) {
  const isUpload = el.asset === 'upload';
  const brand = useAssetUrl(isUpload ? null : el.asset);
  const upload = useUploadUrl(isUpload ? ctx.surveyId : null, isUpload ? el.uploadKey : null);
  const { url, failed } = isUpload ? upload : brand;
  const style = {
    ...boxStyle(el.box),
    opacity: opacityFromTransparency(el.transparency),
  };
  if (!url) {
    // Memuat: kosong. Gagal / aset tak dikenal: kotak abu muda (editor §7.4).
    return (
      <div
        data-el="image"
        data-asset={el.asset || undefined}
        data-state={failed ? 'missing' : 'loading'}
        style={{ ...style, backgroundColor: failed ? FALLBACK.placeholder : undefined }}
      />
    );
  }
  return (
    <img
      data-el="image"
      data-asset={el.asset || undefined}
      src={url}
      alt=""
      draggable={false}
      style={{ ...style, objectFit: el.sizing === 'contain' ? 'contain' : 'fill' }}
    />
  );
}
