// Keeps each model's autocompact switch and settings.json autoCompactWindow in step both ways.
// hub.json records the last agreed value of each, so a sync can tell which side changed.
import { windowOf } from "./compaction.mjs";
import { currentModels } from "./current-models.mjs";
import { format } from "./mcp-idle.mjs";
import { LAST_IDS, autocompactKey, modelKey, newestIds } from "./model-key.mjs";
import { COMPANIES, MODELS, MODEL_IDS, SETTING_NAMES, autocompactValue, currentName, currentValue, guestOf, isAgentAutocompactLine, isAutocompactLine, isValueLine, parseSwitches, sizeName } from "./switchboard.mjs";
import { switchName } from "./switch-line.mjs";

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function sizeIn(settings, id) {
  const byModel = isObject(settings?.modelSettings) ? settings.modelSettings : {};
  const key = autocompactKey(byModel, id);
  const w = key === undefined ? undefined : windowOf(String(byModel[key].autoCompactWindow));
  return typeof w === "number" ? w : "auto";
}

// `guests`: the ids of other companies' models. `ids`: the version each family runs.
export const autocompactIn = (settings, guests = [], ids = MODEL_IDS) =>
  Object.fromEntries([...Object.entries(ids), ...guests.map((id) => [id, id])].map(([name, id]) => [name, sizeIn(settings, id)]));

// The models `hub` named when it was written.
function namedIn(hub) {
  try {
    const { models } = JSON.parse(hub);
    return Array.isArray(models) ? models : [];
  } catch {
    return [];
  }
}

// A family's versions that take its size, oldest first.
const versionsOf = (model, ids) => [...new Set([LAST_IDS[model], MODEL_IDS[model], ids[model]])].filter(Boolean);

// Gives a model not `named` yet the size its predecessor has, unless it has its own. Says whether it did.
function carriedOver(settings, named, ids) {
  let isChanged = false;
  for (const model of MODELS) {
    const versions = versionsOf(model, ids);
    for (const [i, id] of versions.entries()) {
      if (i === 0) continue;
      const size = sizeIn(settings, versions[i - 1]);
      if (named.includes(id) || size === "auto" || autocompactKey(settings.modelSettings, id) !== undefined) continue;
      setAutocompact(settings, id, size);
      isChanged = true;
    }
  }
  return isChanged;
}

// hub.json's record, each value checked; a record written before the rename keeps its values under `windows`.
function recordOf(text) {
  let parsed;
  try {
    parsed = JSON.parse(text ?? "");
  } catch {}
  const record = isObject(parsed?.autocompact) ? parsed.autocompact : parsed?.windows;
  const sizes = Object.entries(isObject(record) ? record : {}).flatMap(([model, raw]) => {
    const value = MODELS.includes(model) || guestOf(model) ? autocompactValue(String(raw)) : undefined;
    return value === undefined ? [] : [[model, value]];
  });
  return Object.fromEntries(sizes);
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

// A company's versions past the newest of each kind are listed only where one is its default (told first), in use or given a size.
function listedOf(rows, settings, { guestModel = {}, agentAutocompact = new Map() }) {
  const ids = rows.map(({ model }) => model);
  const used = [...COMPANIES.map((company) => ids.find((id) => guestOf(id) === company)), settings.model, ...Object.values(guestModel)];
  const sized = ids.filter((id) => agentAutocompact.has(id) || sizeIn(settings, id) !== "auto");
  const listed = currentModels(ids, [...used, ...sized]);
  return rows.filter(({ model }) => listed.includes(model));
}

// Claude Code's /model list takes a person's rows in modelPicker. empstack keeps its own there, one for each model so listed, and leaves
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
  const family = model[0].toUpperCase() + model.slice(1);
  const article = /^[AEIOU]/.test(family) ? "an" : "a";
  const added = withComment(head, column, `# ${article} ${family} session or subagent compacts about 33k before this size; kept in step with settings.json`);
  const first = lines.findIndex((line) => nameOf(line) !== undefined);
  const end = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  return withInserted(lines, anchor >= 0 ? anchor + 1 : first >= 0 ? first : end, added, cr);
}

const isSettingLine = (line) => {
  const n = nameOf(line);
  return n !== undefined && (SETTING_NAMES.includes(currentName(n) ?? n) || isAutocompactLine(n) || isAgentAutocompactLine(n) || isValueLine(n));
};
// The last setting above the model switches, else the last one anywhere: one that stands below them takes no new line along.
function lastSetting(lines) {
  const seat = lines.findIndex((line) => nameOf(line) !== undefined && !isSettingLine(line));
  const above = seat < 0 ? -1 : lines.slice(0, seat).findLastIndex(isSettingLine);
  return above >= 0 ? above : lines.findLastIndex(isSettingLine);
}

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
  const anchor = near >= 0 ? near : isSetting ? lastSetting(lines) : -1;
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
// a line that does not read is left as written, and s waits until it reads; no line takes t; s === t is in step; no record takes t, but on a switchboard the sidebar just made (`isNewBoard`) s is what the person set there; t === last: settings take s; s === last: line takes t; both moved: switch wins.
// `rows` are the other companies' models for the /model list, and `gone` the companies whose rows leave it. For such a model no line and no record both mean auto.
// `running` is the session's model. Without a switchboard only the rows are kept, and none is made.
// Resolves new texts, undefined where a file stays. An unparseable settings.json is never overwritten; only legacy names are renamed.
export function syncHub({ board, settings, hub, rows = [], gone = [], running, isNewBoard = false }) {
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
  const switchboard = text === undefined ? {} : parseSwitches(text);
  let isSettingsChanged = syncPicker(parsed, listedOf(rows, parsed, switchboard), gone);
  const settingsText = () => (isSettingsChanged ? format(parsed, settings ?? "{}\n") : undefined);
  if (text === undefined) return { board: undefined, settings: settingsText(), hub: undefined };
  const { autocompact: switches, agentAutocompact, unreadable } = switchboard;
  const named = namedIn(hub);
  const ids = newestIds([...named, running]);
  if (carriedOver(parsed, named, ids)) isSettingsChanged = true;
  const now = autocompactIn(parsed, [], ids);
  const last = recordOf(hub);
  const record = {};
  for (const model of MODELS) {
    const [s, t, l] = [switches[model], now[model], last[model]];
    if (unreadable.has(`${model} autocompact`)) {
      record[model] = l ?? t;
      continue;
    }
    const isSwitchKept = s !== undefined && s !== t && (l === undefined ? isNewBoard : t === l || s !== l);
    if (isSwitchKept) {
      for (const id of versionsOf(model, ids)) setAutocompact(parsed, id, s);
      isSettingsChanged = true;
    } else if (s !== t) text = withAutocompactLine(text, model, t);
    record[model] = isSwitchKept ? s : t;
  }
  for (const id of new Set([...rows.map(({ model }) => model), ...Object.keys(last).filter(guestOf)])) {
    const [s, t, l] = [agentAutocompact.get(id) ?? "auto", sizeIn(parsed, id), last[id] ?? "auto"];
    if (unreadable.has(`${id} autocompact`)) {
      if (l !== "auto") record[id] = l;
      continue;
    }
    const isSwitchKept = s !== t && (t === l || s !== l);
    if (isSwitchKept) {
      setAutocompact(parsed, id, s);
      isSettingsChanged = true;
    } else if (s !== t) text = t === "auto" ? withoutLine(text, `${id} autocompact`) : withLine(text, `${id} autocompact`, sizeName(t));
    const size = isSwitchKept ? s : t;
    if (size !== "auto") record[id] = size;
  }
  const recorded = `${JSON.stringify({ autocompact: record, models: Object.values(ids) }, null, 2)}\n`;
  return {
    board: text === board ? undefined : text,
    settings: settingsText(),
    hub: recorded === hub ? undefined : recorded,
  };
}
