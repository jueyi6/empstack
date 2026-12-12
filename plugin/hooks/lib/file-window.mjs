// The part of a growing transcript a check reads. `bytes(start)` gives the file from `start` to `size`.
const decode = (bytes) => new TextDecoder().decode(bytes);
const pastCutLine = (text) => text.slice(text.indexOf("\n") + 1);

// The last `max` bytes, without the line they begin in the middle of.
export async function lastBytes(size, max, bytes) {
  const start = Math.max(0, size - max);
  const text = decode(await bytes(start));
  return start === 0 ? text : pastCutLine(text);
}

// The whole lines past byte `from`, from at most the last `max` bytes, and the byte after them. A `from` past the end (file replaced) reads from the tail.
export async function linesPast(size, from, max, bytes) {
  const at = from <= size ? from : 0;
  const start = Math.max(at, size - max);
  const read = await bytes(start);
  const whole = read.lastIndexOf(10) + 1;
  const text = decode(read.subarray(0, whole));
  return { lines: (start === at ? text : pastCutLine(text)).split("\n").filter((line) => line.trim()), end: start + whole };
}
