// A QR code drawn from Desk's QR string (byte mode, level L, the mask chosen as qrcode-terminal chooses).
const RS_L = [[1, 26, 19], [1, 44, 34], [1, 70, 55], [1, 100, 80], [1, 134, 108], [2, 86, 68], [2, 98, 78], [2, 121, 97], [2, 146, 116], [2, 86, 68, 2, 87, 69], [4, 101, 81], [2, 116, 92, 2, 117, 93], [4, 133, 107], [3, 145, 115, 1, 146, 116], [5, 109, 87, 1, 110, 88], [5, 122, 98, 1, 123, 99], [1, 135, 107, 5, 136, 108], [5, 150, 120, 1, 151, 121], [3, 141, 113, 4, 142, 114], [3, 135, 107, 5, 136, 108], [4, 144, 116, 4, 145, 117], [2, 139, 111, 7, 140, 112], [4, 151, 121, 5, 152, 122], [6, 147, 117, 4, 148, 118], [8, 132, 106, 4, 133, 107], [10, 142, 114, 2, 143, 115], [8, 152, 122, 4, 153, 123], [3, 147, 117, 10, 148, 118], [7, 146, 116, 7, 147, 117], [5, 145, 115, 10, 146, 116], [13, 145, 115, 3, 146, 116], [17, 145, 115], [17, 145, 115, 1, 146, 116], [13, 145, 115, 6, 146, 116], [12, 151, 121, 7, 152, 122], [6, 151, 121, 14, 152, 122], [17, 152, 122, 4, 153, 123], [4, 152, 122, 18, 153, 123], [20, 147, 117, 4, 148, 118], [19, 148, 118, 6, 149, 119]];
const EXP = new Array(512);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++, x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)) {
  EXP[i] = x;
  LOG[x] = i;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const blocksOf = (t) => {
  const r = RS_L[t - 1];
  const out = [];
  for (let i = 0; i < r.length; i += 3) for (let j = 0; j < r[i]; j++) out.push({ total: r[i + 1], data: r[i + 2] });
  return out;
};
function ecc(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gen[j] && EXP[LOG[gen[j]] + i];
    }
    gen = next;
  }
  const rem = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const c = rem[i];
    if (c) for (let j = 0; j < gen.length; j++) rem[i + j] ^= gen[j] && EXP[LOG[gen[j]] + LOG[c]];
  }
  return rem.slice(data.length);
}
const bch = (data, g, bits) => {
  let d = data << bits;
  const len = (x) => (x ? 32 - Math.clz32(x) : 0);
  while (len(d) - len(g) >= 0) d ^= g << (len(d) - len(g));
  return (data << bits) | d;
};
const MASKS = [(i, j) => (i + j) % 2 === 0, (i) => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0, (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0, (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0];
const alignAt = (t) => {
  if (t === 1) return [];
  const n = Math.floor(t / 7) + 2;
  const step = t === 32 ? 26 : Math.ceil((t * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let p = t * 4 + 10; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
};
/** The QR code of `text` (byte mode, level L): rows of true (dark) and false. */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let t = 1;
  for (; t <= 40; t++) {
    const cap = blocksOf(t).reduce((a, b) => a + b.data, 0) * 8;
    if (4 + (t < 10 ? 8 : 16) + bytes.length * 8 <= cap) break;
  }
  if (t > 40) throw new Error('too long for a QR code');
  const blocks = blocksOf(t);
  const cap = blocks.reduce((a, b) => a + b.data, 0) * 8;
  const bits = [];
  const put = (v, n) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, t < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  if (bits.length + 4 <= cap) put(0, 4);
  while (bits.length % 8) bits.push(0);
  for (let pad = 0; bits.length < cap; pad ^= 1) put(pad ? 0x11 : 0xec, 8);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  let off = 0;
  const dc = blocks.map((b) => words.slice(off, (off += b.data)));
  const ec = blocks.map((b, i) => ecc(dc[i], b.total - b.data));
  const data = [];
  for (let i = 0; i < Math.max(...dc.map((d) => d.length)); i++) for (const d of dc) if (i < d.length) data.push(d[i]);
  for (let i = 0; i < Math.max(...ec.map((d) => d.length)); i++) for (const d of ec) if (i < d.length) data.push(d[i]);
  const size = t * 4 + 17;
  const build = (test, mask) => {
    const m = Array.from({ length: size }, () => new Array(size).fill(null));
    const probe = (row, col) => {
      for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
        if (row + r < 0 || row + r >= size || col + c < 0 || col + c >= size) continue;
        m[row + r][col + c] = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6)) || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      }
    };
    probe(0, 0);
    probe(size - 7, 0);
    probe(0, size - 7);
    const pos = alignAt(t);
    for (const r of pos) for (const c of pos) {
      if (m[r][c] !== null) continue;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) m[r + y][c + x] = Math.abs(y) === 2 || Math.abs(x) === 2 || (y === 0 && x === 0);
    }
    for (let i = 8; i < size - 8; i++) {
      if (m[i][6] === null) m[i][6] = i % 2 === 0;
      if (m[6][i] === null) m[6][i] = i % 2 === 0;
    }
    const info = bch((1 << 3) | mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const on = !test && ((info >> i) & 1) === 1;
      if (i < 6) m[i][8] = on;
      else if (i < 8) m[i + 1][8] = on;
      else m[size - 15 + i][8] = on;
      if (i < 8) m[8][size - i - 1] = on;
      else if (i < 9) m[8][15 - i] = on;
      else m[8][14 - i] = on;
    }
    m[size - 8][8] = !test;
    if (t >= 7) {
      const tb = bch(t, 0x1f25, 12);
      for (let i = 0; i < 18; i++) {
        const on = !test && ((tb >> i) & 1) === 1;
        m[Math.floor(i / 3)][(i % 3) + size - 11] = on;
        m[(i % 3) + size - 11][Math.floor(i / 3)] = on;
      }
    }
    let row = size - 1;
    let inc = -1;
    let bit = 7;
    let byte = 0;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (;;) {
        for (let c = 0; c < 2; c++) {
          if (m[row][col - c] !== null) continue;
          let dark = byte < data.length && ((data[byte] >>> bit) & 1) === 1;
          if (MASKS[mask](row, col - c)) dark = !dark;
          m[row][col - c] = dark;
          if (--bit === -1) {
            byte++;
            bit = 7;
          }
        }
        row += inc;
        if (row < 0 || row >= size) {
          row -= inc;
          inc = -inc;
          break;
        }
      }
    }
    return m;
  };
  let best = 0;
  let low = Infinity;
  for (let k = 0; k < 8; k++) {
    const p = lost(build(true, k));
    if (p < low) {
      low = p;
      best = k;
    }
  }
  return build(false, best);
}
// The penalty of a mask, the way qrcode-terminal (and the encoder it vendors) counts it, so both draw the same code.
function lost(m) {
  const n = m.length;
  let p = 0;
  let dark = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    let same = 0;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      if ((y || x) && r + y >= 0 && r + y < n && c + x >= 0 && c + x < n && m[r + y][c + x] === m[r][c]) same++;
    }
    if (same > 5) p += 3 + same - 5;
    if (m[r][c]) dark++;
    if (r < n - 1 && c < n - 1) {
      const k = m[r][c] + m[r + 1][c] + m[r][c + 1] + m[r + 1][c + 1];
      if (k === 0 || k === 4) p += 3;
    }
    if (c < n - 6 && m[r][c] && !m[r][c + 1] && m[r][c + 2] && m[r][c + 3] && m[r][c + 4] && !m[r][c + 5] && m[r][c + 6]) p += 40;
    if (r < n - 6 && m[r][c] && !m[r + 1][c] && m[r + 2][c] && m[r + 3][c] && m[r + 4][c] && !m[r + 5][c] && m[r + 6][c]) p += 40;
  }
  return p + (Math.abs((100 * dark) / n / n - 50) / 5) * 10;
}
export function drawQr(canvas, text) {
  const m = qrMatrix(text);
  const scale = 6;
  const quiet = 4;
  const px = (m.length + quiet * 2) * scale;
  canvas.width = px;
  canvas.height = px;
  const g = canvas.getContext?.('2d');
  if (!g) return;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, px, px);
  g.fillStyle = '#000000';
  m.forEach((row, r) => row.forEach((on, c) => on && g.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale)));
}
