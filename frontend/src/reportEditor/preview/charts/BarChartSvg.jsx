import { axisRange, FALLBACK, isNum, labelText, normColor, plotRect } from '../units';
import { estimateTextWidth, fontStack, fontWeight, wrapText } from '../fonts';

/**
 * Batang horizontal berkelompok (ChartSpec kind 'bar', theme §8.2 / §14).
 *
 * Urutan TAMPILAN: kategori[0] di ATAS (tidak dibalik — hanya adaptor
 * pptxgenjs yang membalik, C7). Dalam satu pita, seri digambar dari bawah ke
 * atas sesuai urutan seri, sehingga gelombang terbaru (seri terakhir) menjadi
 * batang teratas. Label memakai displayValues ("38,3").
 */

/** Legenda di bawah bingkai: kotak 6 px + nama, dipusatkan, membungkus baris. */
export function Legend({ entries, width, top, fontSize = 9, fonts }) {
  const size = isNum(fontSize) ? fontSize : 9;
  const gap = 10;
  const items = entries.map((e) => ({ ...e, w: 6 + 4 + estimateTextWidth(e.name, size, 'body') }));
  const rows = [];
  let cur = [];
  let curW = 0;
  for (const it of items) {
    const add = cur.length ? gap + it.w : it.w;
    if (cur.length && curW + add > width) {
      rows.push({ items: cur, w: curW });
      cur = [it];
      curW = it.w;
    } else {
      cur.push(it);
      curW += add;
    }
  }
  if (cur.length) rows.push({ items: cur, w: curW });
  const lineH = size * 1.3;
  return (
    <g data-legend="true" fontFamily={fontStack('body', fonts)} fontSize={size}>
      {rows.map((row, r) => {
        let x = Math.max(0, (width - row.w) / 2);
        const y = top + r * lineH;
        return row.items.map((it, i) => {
          const gx = x;
          x += it.w + gap;
          return (
            <g key={`${r}-${i}`} data-legend-item={it.name}>
              <rect x={gx} y={y + (lineH - 6) / 2} width={6} height={6} fill={it.color} />
              <text x={gx + 10} y={y + lineH / 2} dominantBaseline="central" fill={FALLBACK.ink}>{it.name}</text>
            </g>
          );
        });
      })}
    </g>
  );
}

/** Label kategori rata kanan, maksimal 3 baris, di kiri bidang plot. */
export function CategoryLabel({ text, x, yCenter, maxWidth, fontSize, color, fonts }) {
  const size = isNum(fontSize) ? fontSize : 10;
  const lines = wrapText(text, maxWidth, size, { maxLines: 3 });
  const lineH = size * 1.15;
  const y0 = yCenter - ((lines.length - 1) * lineH) / 2;
  return (
    <text
      textAnchor="end"
      fontFamily={fontStack('body', fonts)}
      fontSize={size}
      fill={normColor(color) || FALLBACK.ink}
      data-category={text}
    >
      {lines.map((l, i) => (
        <tspan key={i} x={x} y={y0 + i * lineH} dominantBaseline="central">{l}</tspan>
      ))}
    </text>
  );
}

export default function BarChartSvg({ chart, width, height, fonts }) {
  const categories = Array.isArray(chart.categories) ? chart.categories : [];
  const series = Array.isArray(chart.series) ? chart.series : [];
  const plot = plotRect(chart.plotLayout, width, height);
  const nCat = Math.max(1, categories.length);
  const nSer = Math.max(1, series.length);
  const band = plot.h / nCat;
  // gapWidth PowerPoint = jarak antarkelompok dalam persen SATU batang (bukan
  // kelompok): pita = (nSeri + gap) × tebal batang (theme §8.3 "capacity check").
  const gap = (isNum(chart.gapWidth) ? chart.gapWidth : 182) / 100;
  const barT = band / (nSer + gap);
  const groupH = barT * nSer;
  const { min, max } = axisRange(chart.valueAxis, series);
  const len = (v) => Math.max(0, Math.min(1, (v - min) / (max - min))) * plot.w;
  const cat = chart.catAxis || {};
  const legendShown = !!(chart.legend && chart.legend.show) && series.length > 0;

  return (
    <g data-chart="bar">
      {categories.map((label, c) => (
        <CategoryLabel
          key={`c${c}`}
          text={label}
          x={plot.x - 5}
          yCenter={plot.y + band * c + band / 2}
          maxWidth={Math.max(20, plot.x - 8)}
          fontSize={cat.fontSize}
          color={cat.color}
          fonts={fonts}
        />
      ))}
      {categories.map((_, c) => series.map((s, si) => {
        const v = s && Array.isArray(s.values) ? s.values[c] : null;
        if (!isNum(v)) return null;
        const y = plot.y + band * c + (band - groupH) / 2 + (nSer - 1 - si) * barT;
        const w = len(v);
        const lab = s.labels || {};
        const text = labelText(s, c);
        return (
          <g key={`b${c}-${si}`} data-bar={`${c}:${si}`} data-category-index={c} data-series-index={si}>
            <rect x={plot.x} y={y} width={w} height={barT} fill={normColor(s.color) || FALLBACK.muted} data-y={y} />
            {text && (
              <text
                x={plot.x + w + 3}
                y={y + barT / 2}
                dominantBaseline="central"
                fontFamily={fontStack('body', fonts)}
                fontSize={isNum(lab.size) ? lab.size : 9}
                fontWeight={fontWeight('body', !!lab.bold, fonts)}
                fill={normColor(lab.color) || FALLBACK.ink}
              >
                {text}
              </text>
            )}
          </g>
        );
      }))}
      <line
        x1={plot.x}
        y1={plot.y}
        x2={plot.x}
        y2={plot.y + plot.h}
        stroke={normColor(cat.lineColor) || FALLBACK.axis}
        strokeWidth={isNum(cat.lineWidth) ? cat.lineWidth : 0.75}
      />
      {legendShown && (
        <Legend
          // Legenda mendaftar gelombang terbaru lebih dulu, seperti templat.
          entries={series.slice().reverse().map((s) => ({ name: s.name, color: normColor(s.color) || FALLBACK.muted }))}
          width={width}
          top={plot.y + plot.h + 4}
          fontSize={chart.legend.fontSize}
          fonts={fonts}
        />
      )}
    </g>
  );
}
