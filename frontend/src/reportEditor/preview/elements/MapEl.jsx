import { boxStyle, normColor, shadowFilter } from '../units';

/** Oranye sampul templat (PLAN §3.10, COVER_ORANGE) — cadangan bila `fill` kosong. */
const COVER_ORANGE = '#F16022';

/**
 * Peta sampul: { type:'map', box, scope, fill:'F16022', shadow:'map', svg:{viewBox, path} }.
 * `svg.path` sudah dipusatkan server untuk ukuran box (reportGeo.svgPath), jadi
 * cukup digambar sebagai <svg viewBox> seukuran box.
 */
export default function MapEl({ el }) {
  const svg = el.svg || {};
  if (!svg.path) return null;
  const fill = normColor(el.fill) || COVER_ORANGE;
  return (
    <svg
      data-el="map"
      data-level={el.scope && el.scope.level ? el.scope.level : undefined}
      viewBox={svg.viewBox || undefined}
      preserveAspectRatio="xMidYMid meet"
      style={{ ...boxStyle(el.box), overflow: 'visible', filter: shadowFilter(el.shadow || 'map') }}
    >
      <path d={svg.path} fill={fill} fillRule="evenodd" />
    </svg>
  );
}
