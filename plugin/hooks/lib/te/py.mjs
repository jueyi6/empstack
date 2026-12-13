// Python's string and number behavior, where TokenEconomizer's port must give the result the Python gives.
import { SPACE } from "./patterns.mjs";

export const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const EDGES = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, "gu");
const SPACES = new RegExp(`[${SPACE}]+`, "u");
export const strip = (text) => text.replace(EDGES, "");
export const words = (text) => text.split(SPACES).filter(Boolean);
export const lines = (text) => text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
// text[:n], which counts characters and not UTF-16 units.
export const clip = (text, n) => (text.length <= n ? text : Array.from(text.slice(0, 2 * n)).slice(0, n).join(""));
export const baseName = (path) => path.replace(/\\/g, "/").replace(/\/+$/, "").split("/").at(-1);

// float(text) and int(text) for a string: both read digits of any script and `_` between digits, and strip any whitespace around.
// float() also takes a point, an exponent, inf, infinity and nan; NaN stands for what Python refuses.
const DECIMAL = /\p{Nd}/u;
const ascii = (text) =>
  Array.from(strip(text), (c) => {
    if (c < "\x80") return c;
    if (!DECIMAL.test(c)) return "?";
    // A script's digits run 0 to 9 from a code point of its own.
    let zero = c.codePointAt(0);
    const at = zero;
    while (DECIMAL.test(String.fromCodePoint(zero - 1))) zero--;
    return String((at - zero) % 10);
  }).join("");
const DIGITS = "\\d+(?:_\\d+)*";
const FLOAT = new RegExp(`^[+-]?(?:(?:${DIGITS})(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:e[+-]?${DIGITS})?$`, "i");
const INT = new RegExp(`^[+-]?${DIGITS}$`);
const SPECIAL = /^[+-]?(?:inf|infinity|nan)$/i;
export function pyFloat(text) {
  const s = ascii(text);
  if (SPECIAL.test(s)) return /nan/i.test(s) ? NaN : s.startsWith("-") ? -Infinity : Infinity;
  return FLOAT.test(s) ? Number(s.replace(/_/g, "")) : NaN;
}
export const pyInt = (text) => {
  const s = ascii(text);
  return INT.test(s) ? Number(s.replace(/_/g, "")) : NaN;
};

// round(x, digits) and f"{x:.<digits>f}": a tie goes to the even digit.
export function round(x, digits = 0) {
  const half = x * 2 ** (digits + 1);
  if (!Number.isInteger(half) || half % 2 === 0) return Number(x.toFixed(digits));
  const low = Math.floor(x * 10 ** digits);
  return (low % 2 === 0 ? low : low + 1) / 10 ** digits;
}
export const fixed = (x, digits = 0) => round(x, digits).toFixed(digits);

// fnmatch.fnmatchcase. A `]` first in a set stands for itself, and a range that runs backwards holds nothing.
// Matched by hand, not by one regular expression, which backtracks without end on a pattern of several `*`.
const STAR = Symbol("*");
const ANY = Symbol("?");
export function matchesGlob(text, pattern) {
  const tokens = [];
  for (const [c, not, set] of pattern.matchAll(/\[(!?)(\][^\]]*|[^\]]+)\]|[\s\S]/g)) {
    if (set && c !== "[!]") {
      const ranges = set.replace(/([\s\S])-([\s\S])/g, (range, from, to) => (from > to ? "" : range));
      tokens.push(new RegExp(`^[${not && "^"}${ranges.replace(/[\\^\][]/g, "\\$&")}]$`));
    } else if (c === "*") {
      if (tokens.at(-1) !== STAR) tokens.push(STAR);
    } else tokens.push(...(c === "?" ? [ANY] : c));
  }
  const fits = (token, char) => token === ANY || (typeof token === "string" ? token === char : token.test(char));
  let t = 0;
  let p = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (tokens[p] === STAR) star = p++, (mark = t);
    else if (p < tokens.length && fits(tokens[p], text[t])) p++, t++;
    else if (star >= 0) (p = star + 1), (t = ++mark);
    else return false;
  }
  while (tokens[p] === STAR) p++;
  return p === tokens.length;
}

const NO_CLOSING = new Error("No closing quotation");

// shlex.split: the words of a command, quotes and escapes resolved. Throws on an open quote or a last backslash.
export function* shellWords(text) {
  let word;
  let quote;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = undefined;
      else if (c === "\\" && quote === '"') {
        if (++i >= text.length) throw NO_CLOSING;
        word += text[i] === '"' || text[i] === "\\" ? text[i] : `\\${text[i]}`;
      } else word += c;
    } else if (" \t\r\n".includes(c)) {
      if (word !== undefined) yield word;
      word = undefined;
    } else {
      word ??= "";
      if (c === "'" || c === '"') quote = c;
      else if (c === "\\") {
        if (++i >= text.length) throw NO_CLOSING;
        word += text[i];
      } else word += c;
    }
  }
  if (quote) throw NO_CLOSING;
  if (word !== undefined) yield word;
}

const PUNCTUATION = "();<>|&\n";

// shlex.shlex(text, posix=False, punctuation_chars="();<>|&\n") with whitespace " \t\r" and whitespace_split: words and
// operators, quotes left on. A quote opens only at a word's start, and `#` drops the rest of the line even inside a word.
export function shellTokens(text) {
  const out = [];
  let i = 0;
  let token = "";
  let state = "";
  const emit = () => {
    if (token) out.push(token);
    token = "";
    state = "";
  };
  while (i < text.length) {
    const c = text[i];
    if (state === "'" || state === '"') {
      const end = text.indexOf(state, i);
      if (end < 0) throw NO_CLOSING;
      token += text.slice(i, end + 1);
      i = end + 1;
      emit();
    } else if (" \t\r".includes(c)) {
      emit();
      i++;
    } else if (c === "#") {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end + 1;
    } else if (PUNCTUATION.includes(c)) {
      if (state === "word") emit();
      token += c;
      state = "operator";
      i++;
    } else {
      if (state === "operator") emit();
      token += c;
      i++;
      if (!state) state = c === "'" || c === '"' ? c : "word";
    }
  }
  if (state === "'" || state === '"') throw NO_CLOSING;
  emit();
  return out;
}
