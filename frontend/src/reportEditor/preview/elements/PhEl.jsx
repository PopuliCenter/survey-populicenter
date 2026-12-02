import { TextBox } from './TextEl';
import UnknownEl from './UnknownEl';
import { DEFAULT_INSET } from '../units';

/**
 * Placeholder master: { type:'ph', ph, box|null, paras }.
 * `box: null` = posisi dari master (deck.theme.masters[M].placeholders[ph]);
 * gaya bawaan (huruf, ukuran, tebal, rata) juga dari master, run menimpanya.
 */
export default function PhEl({ el, ctx, idx = 0 }) {
  const def = (ctx && ctx.master && ctx.master.placeholders && ctx.master.placeholders[el.ph]) || null;
  const box = el.box || (def && def.box);
  if (!box) return <UnknownEl el={el} ctx={ctx} idx={idx} />;
  const style = {
    font: (def && def.font) || 'body',
    size: def && typeof def.size === 'number' ? def.size : 12,
    bold: !!(def && def.bold),
    align: (def && def.align) || 'left',
    valign: (def && def.valign) || 'top',
    color: '000000',
    inset: DEFAULT_INSET,
  };
  return (
    <TextBox
      box={box}
      paras={el.paras}
      style={style}
      ctx={ctx}
      name={`ph:${el.ph}`}
      role={el.ph}
      measureId={`ph:${idx}`}
    />
  );
}
