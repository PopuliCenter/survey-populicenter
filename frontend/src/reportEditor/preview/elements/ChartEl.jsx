import BarChartSvg from '../charts/BarChartSvg';
import StackedBarSvg from '../charts/StackedBarSvg';
import LineChartSvg from '../charts/LineChartSvg';
import UnknownEl from './UnknownEl';
import { boxStyle, inToPx } from '../units';

/**
 * Grafik DeckSpec sebagai SVG biasa (C14: bukan Recharts). Bingkai = box,
 * bidang plot = pecahan plotLayout. Tanpa animasi & tanpa tooltip; data yang
 * aksesibel ada di "Lihat data grafik" pada penampil slide.
 */
const KINDS = { bar: BarChartSvg, percentBar: StackedBarSvg, line: LineChartSvg };

export default function ChartEl({ el, ctx = {}, idx = 0 }) {
  const chart = el.chart || {};
  const Kind = KINDS[chart.kind];
  if (!Kind) return <UnknownEl el={{ ...el, type: `chart:${chart.kind || '?'}` }} ctx={ctx} idx={idx} />;
  const w = inToPx(el.box && el.box.w);
  const h = inToPx(el.box && el.box.h);
  return (
    <svg
      data-el="chart"
      data-kind={chart.kind}
      data-name={el.name || undefined}
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      style={{ ...boxStyle(el.box), overflow: 'visible' }}
    >
      <Kind chart={chart} width={w} height={h} fonts={ctx.fonts} />
    </svg>
  );
}
