
export const COPIED = [
  "tools", "disallowedTools", "model", "effort", "permissionMode", "maxTurns", "skills", "initialPrompt", "memory",
  "isolation", "background", "omitClaudeMd",
];
// Fields a copy cannot carry: a file with one gets no copy, since the copy would not be the same agent.
const UNCARRIED = ["hooks", "mcpServers"];
const LISTS = new Set(["tools", "disallowedTools", "skills"]);
const CHOICES = { isolation: ["worktree", "remote"], background: ["true"], omitClaudeMd: ["true"] };

const UNREAD = Symbol("unread");

const KEY = /^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/;
const ITEM = /^[ \t]*-(?:[ \t]+(.*))?$/;
const LOOSE_KEY = /^[ \t]*["']?([A-Za-z][\w-]*)["']?[ \t]*:/;
const isBlank = (line) => /^\s*(#.*)?$/.test(line);

// UNREAD where YAML would read something else than the text, such as an alias or a mapping.
function plain(raw) {
  const text = raw.replace(/(^|\s)#.*$/, "").trim();
  if (/^(~|null)$/i.test(text)) return "";
  return /^[&*!%@`|>{[]/.test(text) || /:(\s|$)/.test(text) ? UNREAD : text;
}

function scalar(raw) {
  const text = raw.trim();
  if (text.startsWith('"')) {
    const [, quoted, rest = ""] = /^("(?:[^"\\]|\\.)*")(.*)$/.exec(text) ?? [];
    if (quoted === undefined || plain(rest) !== "") return UNREAD;
    try {
      return JSON.parse(quoted);
    } catch {
      return UNREAD;
    }
  }
  if (text.startsWith("'")) {
    const [, quoted, rest = ""] = /^'((?:[^']|'')*)'(.*)$/.exec(text) ?? [];
    return quoted === undefined || plain(rest) !== "" ? UNREAD : quoted.replace(/''/g, "'");
  }
  return plain(text);
}

function flowItems(raw) {
  const text = raw.trim();
  if (!text.startsWith("[")) return UNREAD;
  const items = [""];
  let quote;
  for (let i = 1; i < text.length; i++) {
    const c = text[i];
    // The list ends at its first closing bracket outside quotes; what follows is a comment or nothing.
    if (!quote && c === "]") return plain(text.slice(i + 1)) === "" ? items.map(scalar).filter((item) => item !== "") : UNREAD;
    if (!quote && c === ",") items.push("");
    else {
      items[items.length - 1] += c;
      if (quote === '"' && c === "\\") items[items.length - 1] += text[++i] ?? "";
      else if (c === quote) quote = undefined;
      else if (!quote && (c === '"' || c === "'")) quote = c;
    }
  }
  return UNREAD;
}

function valueOf(key, raw, under) {
  const lines = under.filter((line) => !isBlank(line));
  const isList = LISTS.has(key);
  if (raw === "") {
    if (lines.length === 0) return undefined;
    const items = lines.map((line) => ITEM.exec(line));
    if (!isList || items.some((item) => !item)) return UNREAD;
    return items.map((item) => scalar(item[1] ?? "")).filter((item) => item !== "");
  }
  if (lines.length > 0) return UNREAD;
  if (raw.startsWith("[")) return isList ? flowItems(raw) : UNREAD;
  const value = scalar(raw);
  if (value === UNREAD) return UNREAD;
  if (value === "") return undefined;
  if (isList) {
    const items = value.split(",").map((item) => item.trim()).filter(Boolean);
    // In `Bash(git add, git commit), Read` a comma stands inside parentheses, where only Claude Code knows whether it splits.
    return items.length > 1 && items.some((item) => item.split("(").length !== item.split(")").length) ? UNREAD : items;
  }
  if (key === "maxTurns") return /^\d+$/.test(value) ? Number(value) : UNREAD;
  if (key === "effort" && /^\d+$/.test(value)) return Number(value);
  if (!(key in CHOICES)) return value;
  if (value === "false" && CHOICES[key].includes("true")) return undefined;
  return CHOICES[key].includes(value) ? (value === "true" ? true : value) : UNREAD;
}

// The frontmatter is null when the file opens one that does not close, undefined when it opens none.
function split(text) {
  const file = text.replace(/^\uFEFF/, "");
  if (!/^---[ \t]*(\r?\n|$)/.test(file)) return { head: undefined, body: file };
  const found = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(file);
  return found ? { head: found[1] ?? "", body: found[2] ?? "" } : { head: null, body: "" };
}

// `unreadable` names each kept field that does not read with confidence, each field a copy cannot carry, or `frontmatter` for one that does not close.
export function agentFile(text) {
  const { head, body } = split(text);
  if (head === null) return { fields: {}, prompt: "", unreadable: ["frontmatter"] };
  const entries = [];
  const unreadable = [];
  for (const line of (head ?? "").split(/\r?\n/)) {
    const key = KEY.exec(line);
    if (key) entries.push({ key: key[1], raw: (key[2] ?? "").trim(), under: [] });
    else if (/^[ \t-]/.test(line) && entries.length > 0) {
      const owner = entries.at(-1);
      owner.under.push(line);
      // A key set in under another field's plain value, which YAML refuses;
      // a block scalar's text (`|`, `>`) may hold one.
      const loose = LOOSE_KEY.exec(line)?.[1];
      if (loose && COPIED.includes(loose) && !/^[|>]/.test(owner.raw)) unreadable.push(loose);
    } else if (!isBlank(line)) {
      const loose = LOOSE_KEY.exec(line)?.[1];
      if (loose && (COPIED.includes(loose) || UNCARRIED.includes(loose))) unreadable.push(loose);
    }
  }
  const fields = {};
  const keys = entries.map((entry) => entry.key);
  for (const { key, raw, under } of entries) {
    if (UNCARRIED.includes(key)) {
      unreadable.push(key);
      continue;
    }
    const value = valueOf(key, raw, under);
    // YAML refuses a field given twice.
    const isBad = value === UNREAD || (Array.isArray(value) && value.includes(UNREAD)) || keys.indexOf(key) !== keys.lastIndexOf(key);
    if (isBad && COPIED.includes(key)) unreadable.push(key);
    else if (!isBad && value !== undefined) fields[key] = value;
  }
  for (const key of unreadable) delete fields[key];
  return { fields, prompt: body.trim(), unreadable: [...new Set(unreadable)] };
}
