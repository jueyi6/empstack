// The frontmatter fields of a skill or agent file, each a `key: value` line, or
// null when the file has none. A block scalar (`key: >`) takes the indented
// lines below it, joined by spaces. A quoted value loses its quotes, and a
// double-quoted one its escapes, which YAML writes as JSON does for the \" and
// \\ that descriptions use. Each other line, and a value strict YAML refuses or
// reads as something else, goes to `badLine`, so no YAML form gets past a check
// unread.
export function frontmatter(text, badLine = () => {}) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fields = {};
  let block;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) {
      block = /^[>|][+-]?$/.test(kv[2]) ? kv[1] : undefined;
      fields[kv[1]] = block ? "" : unquote(kv[2], () => badLine(line.trim()));
    } else if (block && /^\s+\S/.test(line)) fields[block] = `${fields[block]} ${line.trim()}`.trimStart();
    else if (line.trim()) badLine(line.trim());
  }
  return fields;
}

// What an unquoted value cannot hold: a sign YAML reads at the start (a `[a, b]` list is one), `: ` or a colon at the end, and ` #`.
const NEEDS_QUOTES = /^(?!\[[^[\]]*\]$)[[\]{}>|*&!%#`@,']|^[-?:](?:\s|$)|:(?:\s|$)|\s#/;

function unquote(value, bad) {
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  if (!value.startsWith('"')) {
    if (NEEDS_QUOTES.test(value)) bad();
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    bad();
    return value;
  }
}
