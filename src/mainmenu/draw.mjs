// The main menu's screen as lines: the facts, the state of the loop ({ screen, mark, typed, message }) and a width in,
// lines out. Pure. Every line is at most the width less one, a continuation line indented under its text, so the loop
// always knows how many lines it drew. Colour (bold, dim) only marks; nothing is said by it alone.
import { WORDS, screenOf } from './entries.mjs';

/** Words of `text` in lines of at most `width`; continuation lines start with `indent` spaces. */
export function wrap(text, width, indent = 0) {
  const w = Math.max(10, width);
  const out = [];
  let line = '';
  const room = () => w - (out.length ? indent : 0);
  for (let word of String(text).split(' ')) {
    if (word === '' && line === '') continue;
    while (word.length > room()) {
      // A word longer than the line (a long name): cut it.
      if (line) {
        out.push(line);
        line = '';
      }
      out.push(word.slice(0, room()));
      word = word.slice(room());
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= room()) line += ` ${word}`;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line || !out.length) out.push(line);
  return out.map((l, i) => (i ? ' '.repeat(indent) + l : l));
}

const BOLD = (s) => `\x1b[1m${s}\x1b[0m`;
const DIM = (s) => `\x1b[2m${s}\x1b[0m`;

/** The head: "Hoprig · <folder>", the folder cut from the left with … when it is too long. */
function head(folder, width) {
  const line = `Hoprig · ${folder}`;
  if (line.length <= width) return line;
  return `Hoprig · …${folder.slice(folder.length - Math.max(1, width - 10))}`;
}

/**
 * The lines of one screen. o: { cols, rows, color, plain }. The last line is the prompt with what was typed. Empty
 * lines between the parts only from 60 columns up and only while the screen has the rows for them.
 */
export function draw(facts, state = {}, o = {}) {
  const cols = Number.isInteger(o.cols) && o.cols > 0 ? o.cols : 80;
  const rows = Number.isInteger(o.rows) && o.rows > 0 ? o.rows : 24;
  const width = cols - 1;
  const name = state.screen || 'top';
  const s = screenOf(facts, name);
  const blocks = []; // { lines, style, gap }
  const add = (lines, style = null, gap = false) => blocks.push({ lines, style, gap });

  s.title.forEach((t, i) => {
    if (name === 'top' && i === 0) add([head(t.replace(/^Hoprig · /, ''), width)], 'head');
    else add(wrap(t, width), null, name === 'top' && i === 1);
  });
  const keyW = Math.max(1, ...s.items.map((i) => i.key.length));
  const rowItems = s.items.filter((i) => i.row);
  const nameW = Math.max(0, ...rowItems.map((i) => i.row.name.length));
  const withLabel = cols >= 60;
  const labelW = withLabel ? Math.max(0, ...rowItems.map((i) => i.row.label.length)) : 0;
  s.items.forEach((item, at) => {
    const marked = at === state.mark;
    const lead = `${marked ? '>' : ' '} ${item.key.padEnd(keyW)}  `;
    const text = item.row
      ? [item.row.name.padEnd(nameW), withLabel && labelW ? item.row.label.padEnd(labelW) : null, item.row.state].filter((x) => x !== null).join('  ')
      : item.text;
    const lines = wrap(text, width - lead.length, 0).map((l, i) => (i ? ' '.repeat(lead.length) : lead) + l);
    // A gap after the title (lower screens) and before the block of entries that follows the New session block.
    add(lines, marked ? 'mark' : null, (name !== 'top' && at === 0) || !!item.gap);
  });
  const tail = [];
  for (const n of s.notes) tail.push(wrap(n, width, n.startsWith('! ') ? 2 : 0));
  if (state.message) tail.push(wrap(state.message, width));
  const hint = (o.plain ? WORDS.plainHint : WORDS.hint)[s.lower ? 'lower' : 'top'];
  if (!s.ask) tail.push(wrap(hint, width));
  tail.forEach((lines, i) => add(lines, i === tail.length - 1 && !s.ask ? 'hint' : null, i === 0));

  const prompt = s.ask || '> ';
  let typed = String(state.typed || '');
  if (prompt.length + typed.length > width) typed = typed.slice(typed.length - (width - prompt.length));
  add([prompt + typed]);

  const count = blocks.reduce((n, b) => n + b.lines.length, 0);
  const gaps = blocks.filter((b, i) => b.gap && i > 0).length;
  const spaced = cols >= 60 && count + gaps <= rows;
  const out = [];
  blocks.forEach((b, i) => {
    if (spaced && b.gap && i > 0) out.push('');
    for (const l of b.lines) {
      if (!o.color) out.push(l);
      else if (b.style === 'head') out.push(BOLD('Hoprig') + l.slice('Hoprig'.length));
      else if (b.style === 'mark') out.push(BOLD(l));
      else if (b.style === 'hint') out.push(DIM(l));
      else out.push(l);
    }
  });
  return out;
}

/** The two lines printed before the command of an entry runs. */
export const sameLines = (line) => [WORDS.sameLine, `  ${line}`];
