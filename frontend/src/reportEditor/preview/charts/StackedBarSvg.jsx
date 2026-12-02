import { CategoryLabel, Legend } from './BarChartSvg';
import { FALLBACK, isNum, labelText, normColor, plotRect } from '../units';
import { fontStack, fontWeight } from '../fonts';

/**
 * Batang bertumpuk 100 % untuk pertanyaan matriks (ChartSpec kind 'percentBar',
 * theme §8.4). Baris matriks = kategori, atas → bawah (urutan tampilan, tidak
 * dibalik); kolom jawaban = seri, kiri → kanan sesuai urutan opsi. Label di
 * tengah segmen, disembunyikan bila nilainya di bawah `dataLabels.hideBelow`
 * (templat: 3,0).
 */
export default function StackedBarSvg({ chart, width, height, fonts }) {
  const categories = Array.isArray(chart.categories) ? chart.categories : [];
  const series = Array.isArray(chart.series) ? chart.series : [];
  const plot = plotRect(chart.plotLayout, width, height);
  const nCat = Math.max(1, categories.length);
  const band = plot.h / nCat;
  const gap = (isNum(chart.gapWidth) ? chart.gapWidth : 60) / 100;
  const barH = band / (1 + gap);
  const hideBelow = chart.dataLabels && isNum(chart.dataLabels.hideBelow) ? chart.dataLabels.hideBelow : null;
  const cat = chart.catAxis || {};
  const legendShown = !!(chart.legend && chart.legend.show) && series.length > 0;

  return (
    <g data-chart="percentBar">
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
      {categories.map((_, c) => {
        const vals = series.map((s) => (s && Array.isArray(s.values) && isNum(s.values[c]) ? Math.max(0, s.values[c]) : 0));
        const total = vals.reduce((a, b) => a + b, 0);
        if (total <= 0) return null;
        const y = plot.y + band * c + (band - barH) / 2;
        let x = plot.x;
        return (
          <g key={`r${c}`} data-row={c}>
            {series.map((s, si) => {
              const w = (vals[si] / total) * plot.w;
              const gx = x;
              x += w;
              if (w <= 0) return null;
              const lab = s.labels || {};
              const raw = Array.isArray(s.values) ? s.values[c] : null;
              const showLabel = isNum(raw) && !(hideBelow !== null && raw < hideBelow);
              const text = showLabel ? labelText(s, c) : '';
              return (
                <g key={`s${si}`} data-segment={`${c}:${si}`}>
                  <rect x={gx} y={y} width={w} height={barH} fill={normColor(s.color) || FALLBACK.muted} />
                  {text && (
                    <text
                      x={gx + w / 2}
                      y={y + barH / 2}
                      textAnchor="middle"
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
            })}
          </g>
        );
      })}
      {legendShown && (
        <Legend
          entries={series.map((s) => ({ name: s.name, color: normColor(s.color) || FALLBACK.muted }))}
          width={width}
          top={plot.y + plot.h + 4}
          fontSize={chart.legend.fontSize}
          fonts={fonts}
        />
      )}
    </g>
  );
}
