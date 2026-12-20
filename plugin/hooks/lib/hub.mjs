// Keeps each model's and company's autocompact switch and settings.json autoCompactWindow in step both ways.
// hub.json records the last agreed value of each, so a sync can tell which side changed.
import { windowOf } from "./compaction.mjs";
import { format } from "./mcp-idle.mjs";
import { autocompactKey, modelKey } from "./model-key.mjs";
import { COMPANIES, MODELS, MODEL_IDS, SETTING_NAMES, autocompactValue, currentName, currentValue, guestIds, guestOf, isAgentAutocompactLine, isAutocompactLine, isGuestModelLine, parseSwitches, sizeName } from "./switchboard.mjs";
import { switchName } from "./switch-line.mjs";

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function sizeIn(settings, id) {
  const byModel = isObject(settings?.modelSettings) ? settings.modelSettings : {};
  const key = autocompactKey(byModel, id);
  const w = key === undefined ? undefined : windowOf(String(byModel[key].autoCompactWindow));
  return typeof w === "number" ? w : "auto";
}

// `guests`: each company's model whose size is the company's.
export const autocompactIn = (settings, guests = {}) =>
  Object.fromEntries(Object.entries({ ...MODEL_IDS, ...guests }).map(([name, id]) => [name, sizeIn(settings, id)]));

// hub.json's record, each value checked, and the model each company's name stood for then; a record written before the rename keeps its values under `windows`.
function recordOf(text) {
  let parsed;
  try {
    parsed = JSON.parse(text ?? "");
  } catch {}
  const record = isObject(parsed?.autocompact) ? parsed.autocompact : parsed?.windows;
  const sizes = [...MODELS, ...COMPANIES].flatMap((model) => {
    const value = record?.[model] === undefined ? undefined : autocompactValue(String(record[model]));
    return value === undefined ? [] : [[model, value]];
  });
  return { last: Object.fromEntries(sizes), stoodFor: isObject(parsed?.models) ? parsed.models : {} };
}

function clearAutocompact(settings, isMeant) {
  for (const [key, entry] of Object.entries(settings.modelSettings ?? {})) {
    if (!isObject(entry) || !isMeant(modelKey(key))) continue;
    delete entry.autoCompactWindow;
    if (Object.keys(entry).length === 0) delete settings.modelSettings[key];
  }
}

// auto clears every key Claude Code would apply to the model, alias keys included; a size goes to the key it applies, else the model's id.
function setAutocompact(settings, id, value) {
  if (value === "auto") return clearAutocompact(settings, (key) => key === id);
  settings.modelSettings ??= {};
  const key = autocompactKey(settings.modelSettings, id) ?? id;
  if (!isObject(settings.modelSettings[key])) settings.modelSettings[key] = {};
  settings.modelSettings[key].autoCompactWindow = value;
}

// A company's size is one for all its models: settings.json keeps it by model, so each one in use holds it, and any other that had a size.
// Follows the rules of syncHub, but a company with no record was at auto, so a line written by hand counts. `stoodFor` is the model of the last sync: where
// the name stands for another now, that one's own size is no change of the company's.
function syncCompany(settings, { ids, line, last = "auto", stoodFor = ids[0], company }) {
  const held = Object.keys(settings.modelSettings ?? {}).map(modelKey).filter((id) => guestOf(id) === company && sizeIn(settings, id) !== "auto");
  const isMoved = stoodFor !== ids[0] && last !== "auto";
  const now = isMoved ? last : ([ids[0], ...held].map((id) => sizeIn(settings, id)).find((size) => size !== "auto") ?? "auto");
  const isLineKept = line !== undefined && line !== now && (now === last || line !== last);
  const size = isLineKept ? line : now;
  if (size === "auto") {
    if (held.length > 0) clearAutocompact(settings, (id) => guestOf(id) === company);
    return { size, isChanged: held.length > 0 };
  }
  // While the size stands, a model given its own in settings.json keeps it.
  const due = size === last ? ids.filter((id) => sizeIn(settings, id) === "auto" || (isMoved && id === ids[0] && sizeIn(settings, id) !== size)) : [...new Set([...ids, ...held])].filter((id) => sizeIn(settings, id) !== size);
  for (const id of due) setAutocompact(settings, id, size);
  return { size, isChanged: due.length > 0 };
}

// Claude Code's /model list takes a person's rows in modelPicker. empstack keeps its own there, one for each model of a company whose models are known, and leaves
// the person's, a lineup made to replace Claude Code's, and anything that does not read. Says whether it changed something.
const isOurs = (row) => typeof row?.description === "string" && row.description.endsWith("(empstack)");
function syncPicker(settings, rows, gone) {
  const picker = settings.modelPicker ?? {};
  const options = picker.options ?? [];
  if (!isObject(picker) || !Array.isArray(options) || picker.replaceBuiltInOptions) return false;
  const known = new Set([...gone, ...rows.map(({ model }) => guestOf(model))]);
  const kept = options.filter((row) => !isOurs(row) || !known.has(guestOf(row.model)));
  const next = [...kept, ...rows.filter(({ model }) => !kept.some((row) => row?.model === model))];
  if (JSON.stringify(next) === JSON.stringify(options)) return false;
  if (next.length > 0) settings.modelPicker = { ...picker, options: next };
  else {
    delete picker.options;
    if (Object.keys(picker).length === 0) delete settings.modelPicker;
  }
  return true;
}

const valueText = (value) => (value === "auto" ? "auto" : sizeName(value));

function nameOf(line) {
  const body = line.replace(/(^|\s)#.*$/, "");
  const at = body.indexOf(":");
  return at < 0 ? undefined : switchName(body.slice(0, at));
}

// A line a sidebar edit takes as `key`'s, under its current name or an old one the sync has not renamed yet.
const isLineOf = (n, key) => n !== undefined && (currentName(n) ?? n) === (currentName(key) ?? key);

const commentAt = (line) => {
  const m = /(^|\s)(#.*)$/.exec(line);
  return m ? line.length - m[2].length : undefined;
};

const withComment = (head, column, comment) => `${head}${" ".repeat(Math.max(1, column - head.length))}${comment}`;

function withValue(line, head, value) {
  const cr = line.endsWith("\r") ? "\r" : "";
  const body = line.slice(0, line.length - cr.length);
  const colon = body.indexOf(":");
  const rest = body.slice(colon + 1);
  const column = commentAt(rest);
  const next = `${head}:${value ?? (column === undefined ? rest : rest.slice(0, column).trimEnd())}`;
  return (column === undefined ? next : withComment(next, colon + 1 + column, rest.slice(column))) + cr;
}

const LEGACY_COMMENTS = new Map([
  [
    "# A window line (a size, or auto) syncs both ways with settings.json; a change applies from the next session.",
    "# An autocompact line (a size, or auto) syncs both ways with settings.json; a change applies from the next session.",
  ],
  ["# off: the empstack pane opens only by /empstack-panel", "# off: the empstack sidebar opens only by /empstack-sidebar"],
  ["# all: an autonomous run also fixes what it finds off the goal", "# nearby: an autonomous run also fixes what it finds in the code it works on"],
  ["# empstack: opens at the first skill or playbook; off: only by /empstack-sidebar", "# start: opens at session start; off: only by /empstack-sidebar"],
  ["# off | autopilot | on", "# which subagents may start their own: on | autopilot (Autopilot's PR owners) | off"],
  ["# which subagents may start their own: off | autopilot (Autopilot's PR owners) | on", "# which subagents may start their own: on | autopilot (Autopilot's PR owners) | off"],
]);

export function withLegacyLinesRenamed(text) {
  const lines = text.split("\n");
  const names = new Set(lines.map(nameOf));
  return lines
    .flatMap((line) => {
      const cr = line.endsWith("\r") ? "\r" : "";
      const whole = LEGACY_COMMENTS.get(line.slice(0, line.length - cr.length));
      if (whole) return [whole + cr];
      const name = nameOf(line);
      if (name === undefined) return [line];
      const current = currentName(name);
      if (current && names.has(current)) return [];
      const head = line.slice(0, line.indexOf(":"));
      const body = line.slice(0, line.length - cr.length).replace(/(^|\s)#.*$/, "");
      const value = currentValue(current ?? name, body.slice(body.indexOf(":") + 1));
      const old = new RegExp(`${name.split(" ").map(escaped).join("\\s+")}(?=[\`*\\s]*$)`, "i");
      // Markup inside an old name, such as backticks around its first word, leaves nothing to match: the head becomes the bare new name.
      const newHead = current ? (old.test(head) ? head.replace(old, current) : current) : head;
      const renamed = current || value ? withValue(line, newHead, value && ` ${value}`) : line;
      const comment = [...LEGACY_COMMENTS.keys()].find((c) => renamed.endsWith(c + cr));
      return [comment ? renamed.slice(0, renamed.length - comment.length - cr.length) + LEGACY_COMMENTS.get(comment) + cr : renamed];
    })
    .join("\n");
}

const escaped = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function withAutocompactLine(text, model, value) {
  const lines = text.split("\n");
  const cr = text.includes("\r\n") ? "\r" : "";
  const name = `${model} autocompact`;
  const at = lines.findLastIndex((line) => nameOf(line) === name);
  if (at >= 0) {
    lines[at] = withValue(lines[at], name, ` ${valueText(value)}`);
    return lines.join("\n");
  }
  const head = `${name}: ${valueText(value)}`;
  const isSetting = (line) => {
    const n = nameOf(line);
    return n !== undefined && (SETTING_NAMES.includes(currentName(n) ?? n) || isAutocompactLine(n));
  };
  const anchor = lines.findLastIndex(isSetting);
  // Align with the settings' first comment, else the template's column; a line added earlier may have pushed its own past it.
  const commented = lines.find((line) => isSetting(line) && commentAt(line.replace(/\r$/, "")) !== undefined);
  const column = commented === undefined ? 30 : commentAt(commented.replace(/\r$/, ""));
  const family = model === "gpt" ? "GPT" : model[0].toUpperCase() + model.slice(1);
  const article = /^[AEIOU]/.test(family) ? "an" : "a";
  const added = withComment(head, column, `# where ${article} ${family} session or subagent auto-compacts; kept in step with settings.json`);
  const first = lines.findIndex((line) => nameOf(line) !== undefined);
  const end = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  return withInserted(lines, anchor >= 0 ? anchor + 1 : first >= 0 ? first : end, added, cr);
}

const isSettingLine = (line) => {
  const n = nameOf(line);
  return n !== undefined && (SETTING_NAMES.includes(currentName(n) ?? n) || isAutocompactLine(n) || isAgentAutocompactLine(n) || isGuestModelLine(n) || n === "mcp idle");
};

const uncommented = (line) => (/^#\s?/.test(line) ? line.replace(/^#\s?/, "") : undefined);

export function withLine(text, name, value) {
  const lines = text.split("\n");
  const key = switchName(name);
  const at = lines.findLastIndex((line) => isLineOf(nameOf(line), key));
  if (at >= 0) {
    lines[at] = withValue(lines[at], name, ` ${value}`);
    return lines.join("\n");
  }
  const off = lines.findIndex((line) => {
    const body = uncommented(line);
    return body !== undefined && isLineOf(nameOf(body), key);
  });
  if (off >= 0) {
    const line = lines[off];
    const body = uncommented(line);
    const set = withValue(body, name, ` ${value}`);
    const cr = set.endsWith("\r") ? "\r" : "";
    const bare = set.slice(0, set.length - cr.length);
    const column = commentAt(bare);
    lines[off] = (column === undefined ? bare : withComment(bare.slice(0, column).trimEnd(), column + line.length - body.length, bare.slice(column))) + cr;
    return lines.join("\n");
  }
  const cr = text.includes("\r\n") ? "\r" : "";
  const added = `${name}: ${value}`;
  const isSetting = isSettingLine(added);
  const isAutocompact = (line) => {
    const n = nameOf(line);
    return n !== undefined && (isAutocompactLine(n) || isAgentAutocompactLine(n));
  };
  const near = isAgentAutocompactLine(key) ? lines.findLastIndex(isAutocompact) : -1;
  const anchor = near >= 0 ? near : isSetting ? lines.findLastIndex(isSettingLine) : -1;
  const first = lines.findIndex((line) => nameOf(line) !== undefined);
  const end = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  return withInserted(lines, anchor >= 0 ? anchor + 1 : isSetting && first >= 0 ? first : end, added, cr);
}

// The lines joined with `line` put at `at`, ended with `cr` like the rest: one
// put after a last line that has no newline gives that line the ending instead.
function withInserted(lines, at, line, cr) {
  if (at === lines.length && at > 0 && !lines[at - 1].endsWith("\r")) lines[at - 1] += cr;
  else line += cr;
  lines.splice(at, 0, line);
  return lines.join("\n");
}

export function withoutLine(text, name) {
  return text
    .split("\n")
    .map((line) => {
      if (!isLineOf(nameOf(line), switchName(name))) return line;
      const cr = line.endsWith("\r") ? "\r" : "";
      const bare = line.slice(0, line.length - cr.length);
      const column = commentAt(bare);
      return `# ${column === undefined ? bare : withComment(bare.slice(0, column).trimEnd(), column - 2, bare.slice(column))}${cr}`;
    })
    .join("\n");
}

// One sync. `board` is switches.md, `settings` settings.json, `hub` hub.json. Old-name lines are renamed first. Per model, s = switch, t = settings, last = record:
// no line takes t; s === t is in step; no record takes t; t === last: settings take s; s === last: line takes t; both moved: switch wins.
// `guests` is each company's own default model, where this computer knows it; a company with none in use stays as it is. `rows` are their models for the /model list,
// and `gone` the companies whose rows leave it.
// Without a switchboard only the rows are kept, and none is made.
// Resolves new texts, undefined where a file stays. An unparseable settings.json is never overwritten; only legacy names are renamed.
export function syncHub({ board, settings, hub, guests = {}, rows = [], gone = [] }) {
  let text = board === undefined ? undefined : withLegacyLinesRenamed(board);
  let parsed;
  try {
    parsed = settings === undefined ? {} : JSON.parse(settings.replace(/^\uFEFF/, ""));
  } catch {
    parsed = undefined;
  }
  if (!isObject(parsed) || (parsed.modelSettings !== undefined && !isObject(parsed.modelSettings))) {
    return { board: text === board ? undefined : text, settings: undefined, hub: undefined };
  }
  let isSettingsChanged = syncPicker(parsed, rows, gone);
  const settingsText = () => (isSettingsChanged ? format(parsed, settings ?? "{}\n") : undefined);
  if (text === undefined) return { board: undefined, settings: settingsText(), hub: undefined };
  const read = parseSwitches(text);
  const switches = read.autocompact;
  const now = autocompactIn(parsed);
  const { last, stoodFor } = recordOf(hub);
  const record = {};
  const models = {};
  for (const model of MODELS) {
    const [s, t, l] = [switches[model], now[model], last[model]];
    const isSwitchKept = s !== undefined && s !== t && l !== undefined && (t === l || s !== l);
    if (isSwitchKept) {
      setAutocompact(parsed, MODEL_IDS[model], s);
      isSettingsChanged = true;
    } else if (s !== t) text = withAutocompactLine(text, model, t);
    record[model] = isSwitchKept ? s : t;
  }
  for (const company of COMPANIES) {
    const ids = guestIds(read, company, guests[company]);
    const line = switches[company];
    if (ids.length === 0) {
      if (last[company] !== undefined) record[company] = last[company];
      if (stoodFor[company] !== undefined) models[company] = stoodFor[company];
      continue;
    }
    const { size, isChanged } = syncCompany(parsed, { line, last: last[company], stoodFor: stoodFor[company], ids, company });
    if (isChanged) isSettingsChanged = true;
    if (size !== (line ?? "auto")) text = withAutocompactLine(text, company, size);
    if (size !== "auto" || last[company] !== undefined) record[company] = size;
    if (size !== "auto") models[company] = ids[0];
  }
  const recorded = `${JSON.stringify({ autocompact: record, ...(Object.keys(models).length > 0 && { models }) }, null, 2)}\n`;
  return {
    board: text === board ? undefined : text,
    settings: settingsText(),
    hub: recorded === hub ? undefined : recorded,
  };
}
