import { Legend } from './BarChartSvg';
import { axisRange, FALLBACK, isNum, labelText, normColor, plotRect } from '../units';
import { estimateTextWidth, fontStack, fontWeight } from '../fonts';

/**
 * Garis tren antargelombang (ChartSpec kind 'line', theme §8.5).
 * Kategori = kode gelombang kiri → kanan. Posisi label per titik datang dari
 * server (`dataLabels.pointPositions[s][p]` ∈ t|b|r|l); titik terakhir memakai
 * `dataLabels.lastPoint` (11 pt tebal, kanan, geser `dy[s]` × tinggi bingkai).
 * Label berkotak putih dengan garis warna seri. Nilai kosong = celah garis.
 */

function niceStep(max) {
  const raw = max / 5;
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const n = raw / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

function labelCenter(pos, px, py, r, w, h) {
  switch (pos) {
    case 'b': return { cx: px, cy: py + r + 3 + h / 2 };
    case 'r': return { cx: px + r + 4 + w / 2, cy: py };
    case 'l': return { cx: px - r - 4 - w / 2, cy: py };
    case 'ctr': return { cx: px, cy: py };
    default: return { cx: px, cy: py - r - 3 - h / 2 };
  }
}

export default function LineChartSvg({ chart, width, height, fonts }) {
  const categories = Array.isArray(chart.categories) ? chart.categories : [];
  const series = Array.isArray(chart.series) ? chart.series : [];
  const plot = plotRect(chart.plotLayout, width, height);
  const n = Math.max(1, categories.length);
  const { min, max } = axisRange(chart.valueAxis, series, 1.15);
  const xAt = (i) => plot.x + ((i + 0.5) * plot.w) / n;
  const yAt = (v) => plot.y + plot.h * (1 - Math.max(0, Math.min(1, (v - min) / (max - min))));
  const dl = chart.dataLabels || {};
  const positions = Array.isArray(dl.pointPositions) ? dl.pointPositions : null;
  const last = dl.lastPoint || null;
  const lineW = chart.line && isNum(chart.line.width) ? chart.line.width : 2.25;
  const markerR = (chart.line && isNum(chart.line.markerSize) ? chart.line.markerSize : 5) / 2;
  const cat = chart.catAxis || {};
  const catSize = isNum(cat.fontSize) ? cat.fontSize : 9;
  const grid = chart.gridlines && chart.gridlines.value;
  const gridLines = [];
  if (grid) {
    const step = niceStep(max - min);
    for (let v = min + step; v <= max + 1e-9; v += step) gridLines.push(v);
  }
  const legendShown = !!(chart.legend && chart.legend.show) && series.length > 0;

  return (
    <g data-chart="line">
      {gridLines.map((v) => (
        <line
          key={`g${v}`}
          x1={plot.x}
          x2={plot.x + plot.w}
          y1={yAt(v)}
          y2={yAt(v)}
          stroke={normColor(grid.color) || FALLBACK.axis}
          strokeWidth={isNum(grid.width) ? grid.width : 0.75}
        />
      ))}
      <line
        x1={plot.x}
        x2={plot.x + plot.w}
        y1={plot.y + plot.h}
        y2={plot.y + plot.h}
        stroke={normColor(cat.lineColor) || FALLBACK.axis}
        strokeWidth={isNum(cat.lineWidth) ? cat.lineWidth : 0.75}
      />
      {categories.map((c, i) => (
        <text
          key={`c${i}`}
          x={xAt(i)}
          y={plot.y + plot.h + catSize * 0.9}
          textAnchor="middle"
          dominantBaseline="central"
          fontFamily={fontStack('body', fonts)}
          fontSize={catSize}
          fill={normColor(cat.color) || FALLBACK.ink}
          data-category={c}
        >
          {c}
        </text>
      ))}
      {series.map((s, si) => {
        const color = normColor(s.color) || FALLBACK.muted;
        const vals = Array.isArray(s.values) ? s.values : [];
        // Ruas garis terputus di nilai kosong (blanks: 'gap').
        const segments = [];
        let cur = [];
        vals.forEach((v, i) => {
          if (isNum(v)) cur.push(`${xAt(i)},${yAt(v)}`);
          else if (cur.length) {
            segments.push(cur);
            cur = [];
          }
        });
        if (cur.length) segments.push(cur);
        return (
          <g key={`s${si}`} data-series={s.name}>
            {segments.map((pts, k) => (
              pts.length > 1
                ? <polyline key={k} points={pts.join(' ')} fill="none" stroke={color} strokeWidth={lineW} strokeLinejoin="round" />
                : null
            ))}
            {vals.map((v, i) => (isNum(v)
              ? <circle key={`m${i}`} cx={xAt(i)} cy={yAt(v)} r={markerR} fill={color} stroke={color} strokeWidth={0.75} />
              : null))}
          </g>
        );
      })}
      {series.map((s, si) => {
        const color = normColor(s.color) || FALLBACK.muted;
        const lab = s.labels || {};
        const vals = Array.isArray(s.values) ? s.values : [];
        const lastIdx = vals.length - 1;
        return vals.map((v, i) => {
          if (!isNum(v)) return null;
          const text = labelText(s, i);
          if (!text) return null;
          const isLast = !!last && i === lastIdx;
          const size = isLast && isNum(last.size) ? last.size : (isNum(lab.size) ? lab.size : 9);
          const bold = isLast ? !!last.bold : !!lab.bold;
          const pos = isLast ? (last.position || 'r') : (positions && positions[si] && positions[si][i]) || dl.position || 't';
          const w = estimateTextWidth(text, size, 'body', bold) + 4;
          const h = size * 1.3;
          const px = xAt(i);
          const dy = isLast && Array.isArray(last.dy) && isNum(last.dy[si]) ? last.dy[si] * height : 0;
          const { cx, cy } = labelCenter(pos, px, yAt(v), markerR, w, h);
          return (
            <g key={`l${si}-${i}`} data-point={`${si}:${i}`} data-pos={pos}>
              {dl.boxed && (
                <rect x={cx - w / 2} y={cy + dy - h / 2} width={w} height={h} fill={FALLBACK.paper} stroke={color} strokeWidth={0.75} />
              )}
              <text
                x={cx}
                y={cy + dy}
                textAnchor="middle"
                dominantBaseline="central"
                fontFamily={fontStack('body', fonts)}
                fontSize={size}
                fontWeight={fontWeight('body', bold, fonts)}
                fill={normColor(lab.color) || FALLBACK.ink}
              >
                {text}
              </text>
            </g>
          );
        });
      })}
      {legendShown && (
        <Legend
          entries={series.map((s) => ({ name: s.name, color: normColor(s.color) || FALLBACK.muted }))}
          width={width}
          top={plot.y + plot.h + catSize * 1.8}
          fontSize={chart.legend.fontSize}
          fonts={fonts}
        />
      )}
    </g>
  );
}
