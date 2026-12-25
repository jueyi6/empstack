// The text of a file, for an engine whose TextDecoder knows UTF-8 alone: UTF-16, Korean Windows' CP949 and the cells of an .xlsx too.
import { MAX_OUT, inflate } from "./inflate.mjs";

// CP949 has the 2,350 common syllables at B0A1-C8FE and the other 8,822 around them, both in Unicode's order. A bit for each syllable from U+AC00, lowest first: whether it is a common one.
const COMMON = "3970ffe3110b30311082011100003950b7e1110b307910b321110a003959b603150b2011102303110b201110a003978b60311003010008003110b0011100003930b2010000003950b647150b323110b30301000000000007110b303100920111081210000003510be030100303000020111032010000003118b6010100303110310111030010000003558b2200000003110b207970bfa3110b3031101200000000b1d0b383110b30311033111000003150b2c111001000000001110b003110a203910b2010000101000000111030030103203170b6411100003150b2479f8bf83110b301000000000000079d0ba43110b30111003011000003951ba2111000010000101110b0010000003110b20100001010000201110a2011101203950b2010000003910b703110b383110b300000000000000031d0b383110b301000010000000031100201010000100000011000000000000311812000000001000000111032000000003910b0011103001110b203110b7c3110b30310082000000003110b383110b203110b301100a003110b20110002000000101110b201110a203110b201000010100000031109203110b203110b6600000003110b203d70b6a3110b70301002000000003150b683110b3031108b01000000b150b20110003000000001110a201110a007970b2a1110a00100000011100001110900111090000000003950bb2f9f0b223110b32310020000000003950b603910b303110a3211000007110b2011000101000010311030011000003970b2610100101000000311002011109203110b0000000003150be03150b383110b3030001000000000391093010000203000b3000000003110320000000000000001000000100002031109200000000000000000000001000020111030000000003110b20b970b323110b303110b201110120f9d0b343110b303110b3011100207150b22311002011109101110b003110b203910ba6100001031101203110b2030109203130b2000000003918b24b11033831103300000020000000031503301110000000000001000003950320310001010000101110300100000031103201000010100000011000000000020315830011101003110b203778b363110b303190b2a11102003b70f753110b2071d0f3e1110b103179ba03110b3031009203110b203110b203170b20311033031103203110b203110ba03114bef11109003178b743d50b703110b30351012011100003150b603110b20111033010000003150be83010a2010000301110b2031000203170b20100001010000003110b0011101003110b2000000003950b663590b303110b30110002000000003110b301000020100001000000003110ba03010010100001011103000000020311032010000300000000100000010000001000920000000031103683510b703110b30151012000000003110b303110b20110001011000203110b20111002000000001110b2010001003110b20100001011000001110b2011101203110b2000000003930b203110b203110b30300002000000003910b303110b201110b3010000003110b2031101201000020101000010000003110b20111002010000203110b201110100311032000000003110b203130b303110b30100002000000003150b303110b20110001011000003110b2411000001000000110082010000003110b2010000101000000311032011101203950b0011103003110b207150b323110b30300000000000003110b303110b2011103301010a003110b201000020000000011000001110a003950b2010000200000000111090011109201110b0000000003110b203112b203110b30100002000000003150b203110b203110b3011102003112b22311082031008203110a201110a003112920111012031100203110b2031109203d30b2211103203110b20";
let syllables;
function cp949() {
  if (syllables) return syllables;
  syllables = new Map();
  const rest = [];
  for (let i = 0, common = 0; i < 11172; i++) {
    const letter = String.fromCharCode(0xac00 + i);
    if (!(parseInt(COMMON[i >> 2], 16) & (1 << (i & 3)))) rest.push(letter);
    else syllables.set(((0xb0 + Math.floor(common / 94)) << 8) | (0xa1 + (common++ % 94)), letter);
  }
  for (let lead = 0x81, at = 0; at < rest.length; lead++)
    for (let trail = 0x41; trail <= (lead > 0xa0 ? 0xa0 : 0xfe) && at < rest.length; trail++)
      if (trail <= 0x5a || (trail >= 0x61 && trail <= 0x7a) || trail >= 0x81) syllables.set((lead << 8) | trail, rest[at++]);
  return syllables;
}

// What is no syllable, such as a Hanja, comes out as U+FFFD. `isPartly`: some did, or most syllables are the uncommon ones, as Shift-JIS and Windows-1252 read.
function fromCp949(bytes) {
  const letters = cp949();
  const parts = [];
  let [common, uncommon, lost] = [0, 0, 0];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] < 0x80) {
      parts.push(String.fromCharCode(bytes[i]));
      continue;
    }
    const [lead, trail] = [bytes[i], bytes[++i]];
    const letter = letters.get((lead << 8) | trail);
    if (letter === undefined) lost++;
    else if (lead >= 0xb0 && trail >= 0xa1) common++;
    else uncommon++;
    parts.push(letter ?? "\uFFFD");
  }
  return { text: parts.join(""), isPartly: lost > 0 || uncommon > common };
}

function fromUtf16(bytes, isBig) {
  const parts = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) parts.push(String.fromCharCode(isBig ? (bytes[i] << 8) | bytes[i + 1] : bytes[i] | (bytes[i + 1] << 8)));
  return parts.join("");
}

const utf8 = (bytes) => new TextDecoder().decode(bytes);

const isAscii = (byte) => (byte >= 32 && byte < 127) || byte === 9 || byte === 10 || byte === 13;
// Four ASCII bytes in a row: no UTF-16 of a language that writes with spaces.
const isRun = (bytes, at) => isAscii(bytes[at]) && isAscii(bytes[at + 1]) && isAscii(bytes[at + 2]) && isAscii(bytes[at + 3]);

// UTF-16 that another program appended bytes to, or the other way round: PowerShell 5.1 writes UTF-16 and Git Bash does not.
function fromMixed(bytes, isBig, isWide) {
  const parts = [];
  const narrow = (from, to) => {
    const text = utf8(bytes.subarray(from, to));
    parts.push(text.includes("\uFFFD") ? fromCp949(bytes.subarray(from, to)).text : text);
  };
  for (let at = 0; at < bytes.length; ) {
    if (isWide && !isRun(bytes, at)) {
      if (at + 1 < bytes.length) parts.push(String.fromCharCode(isBig ? (bytes[at] << 8) | bytes[at + 1] : bytes[at] | (bytes[at + 1] << 8)));
      at += 2;
      continue;
    }
    const nul = bytes.indexOf(0, at);
    // One NUL alone stands between two texts, as in /proc/<pid>/environ.
    const isAlone = nul >= 0 && nul + 2 < bytes.length && bytes[nul + 2] !== 0;
    const end = nul < 0 ? bytes.length : isBig || isAlone ? nul : Math.max(at, nul - 1);
    narrow(at, end);
    if (isAlone) parts.push("\n");
    at = isAlone ? nul + 1 : end;
    isWide = nul >= 0 && !isAlone;
  }
  return parts.join("");
}

// The texts of bytes that hold a NUL, none where they are no text.
function withNuls(bytes) {
  const first = bytes.indexOf(0);
  const head = bytes.subarray(0, Math.max(0, first - 1));
  // Korean UTF-16 may start with letters that hold no NUL.
  const isWide = first < 2 || (!head.every(isAscii) && !head.some((_, at) => isRun(head, at)));
  const isBig = isWide && first % 2 === 0;
  const mixed = fromMixed(bytes, isBig, isWide);
  return /[\0-\x08\x0e-\x1a\x1c-\x1f]/.test(mixed) ? [] : [mixed];
}

// The unpacked files of a zip whose name `isWanted`.
function* unzipped(bytes, isWanted) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  let at = view.getUint32(end + 16, true);
  let room = MAX_OUT;
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    const [size, length] = [view.getUint32(at + 20, true), view.getUint16(at + 28, true)];
    if (isWanted(utf8(bytes.subarray(at + 46, at + 46 + length)))) {
      if ((room -= view.getUint32(at + 24, true)) < 0) throw new Error("too large");
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const packed = bytes.subarray(start, start + size);
      yield utf8(view.getUint16(at + 10, true) === 0 ? packed : inflate(packed));
    }
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescaped = (xml) =>
  xml
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex, number, name) => (name ? (ENTITIES[name] ?? whole) : String.fromCodePoint(parseInt(hex ?? number, hex ? 16 : 10))))
    .replace(/_x([\da-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const plainOf = (xml) => (xml.includes("<![CDATA[") ? xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")) : xml);

// Every cell's text or number, and every comment. A cell of the kind "s" holds a place in the shared strings instead.
function cellsOf(bytes) {
  const cells = new Set();
  for (const xml of unzipped(bytes, (name) => /^xl\/(?:sharedStrings|worksheets\/[^/]+|comments[^/]*|comments\/[^/]+)\.xml$/i.test(name)))
    for (const [, tag, attributes, inner] of plainOf(xml).matchAll(/<(?:\w+:)?(si|c|comment)((?:\s[^>]*)?)(?<!\/)>([\s\S]*?)<\/(?:\w+:)?\1>/g)) {
      // A Japanese name's reading stands beside it and is not in the cell.
      const text = [...inner.replace(/<(?:\w+:)?rPh[\s>][\s\S]*?<\/(?:\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)</g)].map(([, part]) => part).join("");
      const value = tag === "c" && !/\st="s"/.test(attributes) ? /<(?:\w+:)?v>([^<]*)</.exec(inner)?.[1] : "";
      for (const part of [text, value]) if (part) cells.add(unescaped(part));
      // 1.012345678E9 and 1234567.8899999999 are how a file may hold what programs print as 1012345678 and 1234567.89.
      if (value && /^-?[\d.]+(?:E[-+]?\d+)?$/i.test(value)) cells.add(String(Number(value)));
    }
  return [...cells];
}

// The ways a file's bytes read as text, none where they are no text. `isPartly`: some letters are in an encoding not known here.
export function textsIn(bytes) {
  const starts = (...magic) => magic.every((byte, i) => bytes[i] === byte);
  if (starts(0x50, 0x4b, 3, 4)) {
    try {
      return { texts: [JSON.stringify(cellsOf(bytes))].filter((text) => text !== "[]"), isPartly: false };
    } catch {
      return { texts: [], isPartly: false };
    }
  }
  if (starts(0xff, 0xfe) || starts(0xfe, 0xff)) {
    const isBig = bytes[0] === 0xfe;
    const [whole, mixed] = [fromUtf16(bytes.subarray(2), isBig), fromMixed(bytes.subarray(2), isBig, true)];
    // Two Hanja may look like four ASCII letters.
    return { texts: mixed === whole ? [whole] : [whole, mixed], isPartly: false };
  }
  if (bytes.includes(0)) return { texts: withNuls(bytes), isPartly: false };
  const text = utf8(bytes);
  if (!text.includes("\uFFFD")) return { texts: [text], isPartly: false };
  const korean = fromCp949(bytes);
  // As a program that takes it for UTF-8 prints it, and as it is meant.
  return { texts: [text, korean.text], isPartly: korean.isPartly };
}
