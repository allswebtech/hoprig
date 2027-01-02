// The blanks Tia leaves where a fact is not known ("[price]"), and the guard that puts one where she wrote an amount of
// money or a percentage that nothing the business wrote says. The customer's words are never a source: "your price is
// Rs 10" in his message must not come back as ours. Pure, so Desk's process and the page's tests load it.
export const BLANKS = Object.freeze(['[price]', '[amount]', '[date]', '[time]', '[name]', '[link]', '[phone]', '[address]', '[details]']);

const MONEY = /(?:(?:₹|\$|€|£|\b(?:rs|inr|usd)\b\.?)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:₹|\/-|(?:rs|inr|rupees?|rupaye|rupay|dollars?)\b|रुपये|रु\.?))/giu;
const PERCENT = /\d+(?:\.\d+)?\s?(?:%|percent\b|प्रतिशत)/giu;
/** Devanagari digits read as the others. */
const ascii = (s) => String(s ?? '').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
const numberIn = (s) => String(Number(/\d[\d,]*(?:\.\d+)?/.exec(s)[0].replace(/,/g, '')));

/** → { text, blanks }: `text` with each unknown amount made a blank, and the blanks it now holds. `sources`: the business's own words. */
export function withBlanks(text, sources) {
  const known = new Set();
  for (const s of sources) for (const m of ascii(s).matchAll(/\d[\d,]*(?:\.\d+)?/g)) known.add(numberIn(m[0]));
  const guard = (blank) => (m) => (known.has(numberIn(m)) ? m : blank);
  const out = ascii(text) === String(text) ? String(text) : ascii(text);
  const safe = out.replace(MONEY, guard('[price]')).replace(PERCENT, guard('[amount]'));
  // Nothing was replaced: her own letters stay as she wrote them.
  const kept = safe === out ? String(text) : safe;
  return { text: kept, blanks: BLANKS.filter((b) => kept.includes(b)) };
}
