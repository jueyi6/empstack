// DEFLATE (RFC 1951) with its zlib and gzip wrappers. The engine gives a hooks module no DecompressionStream and no node:zlib.
export const MAX_OUT = 20_000_000;

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function table(lengths) {
  const count = new Uint16Array(16);
  for (const length of lengths) count[length]++;
  count[0] = 0;
  const start = new Uint16Array(16);
  for (let i = 1; i < 16; i++) start[i] = start[i - 1] + count[i - 1];
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((length, symbol) => {
    if (length) symbols[start[length]++] = symbol;
  });
  return { count, symbols };
}

const FIXED = {
  literals: table([...Array(144).fill(8), ...Array(112).fill(9), ...Array(24).fill(7), ...Array(8).fill(8)]),
  distances: table(Array(30).fill(5)),
};

class TooLarge extends Error {}

// Throws on input that is not a whole DEFLATE stream. `end` is where the stream stopped. What it writes comes off `budget.left`, also where it fails.
function run(input, from, budget) {
  let at = from;
  let hold = 0;
  let held = 0;
  let out = new Uint8Array(Math.max(1024, input.length * 4));
  let size = 0;
  const bits = (n) => {
    while (held < n) {
      if (at >= input.length) throw new Error("deflate: input ended early");
      hold |= input[at++] << held;
      held += 8;
    }
    const value = hold & ((1 << n) - 1);
    hold >>>= n;
    held -= n;
    return value;
  };
  const symbol = ({ count, symbols }) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length++) {
      code |= bits(1);
      if (code - count[length] < first) return symbols[index + (code - first)];
      index += count[length];
      first = (first + count[length]) << 1;
      code <<= 1;
    }
    throw new Error("deflate: bad code");
  };
  const room = (n) => {
    if (n > budget.left) {
      budget.left = 0;
      throw new TooLarge("deflate: output too large");
    }
    budget.left -= n;
    if (size + n <= out.length) return;
    const grown = new Uint8Array(Math.min(MAX_OUT, Math.max(out.length * 2, size + n)));
    grown.set(out);
    out = grown;
  };
  const dynamic = () => {
    const literalCount = bits(5) + 257;
    const distanceCount = bits(5) + 1;
    const codeCount = bits(4) + 4;
    const codeLengths = Array(19).fill(0);
    for (let i = 0; i < codeCount; i++) codeLengths[ORDER[i]] = bits(3);
    const codes = table(codeLengths);
    const lengths = [];
    while (lengths.length < literalCount + distanceCount) {
      const s = symbol(codes);
      if (s < 16) lengths.push(s);
      else {
        if (s === 16 && lengths.length === 0) throw new Error("deflate: bad lengths");
        const value = s === 16 ? lengths.at(-1) : 0;
        const times = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7);
        for (let i = 0; i < times; i++) lengths.push(value);
      }
    }
    return { literals: table(lengths.slice(0, literalCount)), distances: table(lengths.slice(literalCount, literalCount + distanceCount)) };
  };

  for (let isLast = false; !isLast; ) {
    isLast = bits(1) === 1;
    const type = bits(2);
    if (type === 3) throw new Error("deflate: bad block");
    if (type === 0) {
      hold = held = 0;
      const length = input[at] | (input[at + 1] << 8);
      if (at + 4 + length > input.length || length !== (~(input[at + 2] | (input[at + 3] << 8)) & 0xffff)) throw new Error("deflate: bad stored block");
      room(length);
      out.set(input.subarray(at + 4, at + 4 + length), size);
      size += length;
      at += 4 + length;
      continue;
    }
    const { literals, distances } = type === 1 ? FIXED : dynamic();
    for (;;) {
      const s = symbol(literals);
      if (s === 256) break;
      if (s < 256) {
        room(1);
        out[size++] = s;
        continue;
      }
      if (s > 285) throw new Error("deflate: bad length");
      const length = LENGTH_BASE[s - 257] + bits(LENGTH_BITS[s - 257]);
      const d = symbol(distances);
      if (d > 29) throw new Error("deflate: bad distance");
      const distance = DIST_BASE[d] + bits(DIST_BITS[d]);
      if (distance > size) throw new Error("deflate: distance too far");
      room(length);
      for (let i = 0; i < length; i++, size++) out[size] = out[size - distance];
    }
  }
  return { bytes: out.slice(0, size), end: at };
}

export const inflate = (input) => run(input, 0, { left: MAX_OUT }).bytes;

const isGzip = (input, at) => input[at] === 0x1f && input[at + 1] === 0x8b && input[at + 2] === 8;

function gzipStart(input, start) {
  const flags = input[start + 3];
  let at = start + 10;
  if (flags & 4) at += 2 + (input[at] | (input[at + 1] << 8));
  for (const flag of [8, 16])
    if (flags & flag) {
      while (at < input.length && input[at] !== 0) at++;
      at++;
    }
  return flags & 2 ? at + 2 : at;
}

// The bytes a gzip, zlib or raw DEFLATE stream holds, or undefined. Random bytes can start a raw stream, so one counts only when it uses up its input.
// Throws where the output is larger than `budget.left`, and leaves nothing of the budget then.
export function unpack(input, budget = { left: MAX_OUT }) {
  const tried = (from) => {
    try {
      return run(input, from, budget);
    } catch (error) {
      if (error instanceof TooLarge) throw error;
      return undefined;
    }
  };
  if (isGzip(input, 0)) {
    // A gzip file can hold several members, one after another; 8 bytes of checksum and size end each.
    const members = [];
    for (let at = 0; isGzip(input, at); ) {
      const member = tried(gzipStart(input, at));
      if (!member) return undefined;
      members.push(member.bytes);
      at = member.end + 8;
    }
    const all = new Uint8Array(members.reduce((sum, bytes) => sum + bytes.length, 0));
    members.reduce((at, bytes) => (all.set(bytes, at), at + bytes.length), 0);
    return all;
  }
  const zlib = (input[0] & 15) === 8 && ((input[0] << 8) | input[1]) % 31 === 0 && !(input[1] & 32) ? tried(2) : undefined;
  if (zlib) return zlib.bytes;
  const raw = tried(0);
  return raw?.end === input.length ? raw.bytes : undefined;
}
