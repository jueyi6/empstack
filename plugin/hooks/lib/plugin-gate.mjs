// What Claude Code's own files say about installed plugins: which are new, which are on, and how to switch one off.
import { format, parseConfig } from "./mcp-idle.mjs";
import { folded, within } from "./paths.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const slashes = (path) => path.replace(/\\/g, "/").replace(/\/+$/, "");

// Fields of a marketplace's entry that only describe the plugin or say where it lies. Any other one can add something that runs.
const DESCRIBES = new Set(["name", "displayName", "description", "version", "author", "owner", "homepage", "repository", "license", "keywords", "category", "tags", "source", "strict", "icon", "screenshots"]);

function pluginsIn(text) {
  const plugins = text === undefined || text === null ? undefined : parseConfig(text)?.plugins;
  return Array.isArray(plugins) ? plugins : undefined;
}

// The folder of a plugin whose files the marketplace in `dir` holds itself, undefined for one it fetches from elsewhere.
export function folderIn(text, name, dir) {
  const source = pluginsIn(text)?.find((p) => p?.name === name)?.source;
  if (typeof source !== "string") return undefined;
  const base = parseConfig(text).metadata?.pluginRoot;
  const parts = [typeof base === "string" ? base : "", source].join("/").split(/[\\/]+/).filter((part) => part && part !== ".");
  return [slashes(dir), ...parts].join("/");
}

// What the marketplace's entry itself adds to the plugin (hooks, servers, folders), null for nothing and undefined where the file cannot tell.
// Claude Code reads the entry at every start, so a change there runs with no update of the plugin.
export function declaredIn(text, name) {
  const plugins = pluginsIn(text);
  if (!plugins) return undefined;
  const entry = plugins.find((p) => p?.name === name) ?? {};
  const acts = Object.entries(entry).filter(([key]) => !DESCRIBES.has(key));
  return acts.length ? JSON.stringify(Object.fromEntries(acts), null, 2) : null;
}

// Each entry of installed_plugins.json. `declared` gives what declaredIn says for a marketplace and a plugin's name.
export function installedIn(text, declared = () => undefined) {
  const plugins = parseConfig(text ?? "")?.plugins;
  if (!isObject(plugins)) return [];
  return Object.entries(plugins).flatMap(([id, installs]) =>
    (Array.isArray(installs) ? installs : []).flatMap((one) => {
      if (typeof one?.installPath !== "string") return [];
      const split = id.lastIndexOf("@");
      const [name, market] = split < 0 ? [id, ""] : [id.slice(0, split), id.slice(split + 1)];
      const project = typeof one.projectPath === "string" ? slashes(one.projectPath) : undefined;
      const { scope = "user", version, gitCommitSha, installedAt } = one;
      return [{ id, name, market, scope, project, version, dir: slashes(one.installPath), key: JSON.stringify([id, scope, project && folded(project)]), stamp: JSON.stringify([slashes(one.installPath), version, gitCommitSha, installedAt]), declared: declared(market, name) }];
    }),
  );
}

const PLACES = ["local", "project", "user"];
const valueIn = (doc, id) => (isObject(doc?.enabledPlugins) ? doc.enabledPlugins[id] : undefined);

// `docs` holds the parsed settings files: the project's own two and the person's.
export function isOn(id, docs) {
  const place = PLACES.find((p) => valueIn(docs[p], id) !== undefined);
  return place !== undefined && Boolean(valueIn(docs[place], id));
}

const isHere = (entry, here) => entry.scope !== "managed" && (entry.project === undefined || folded(entry.project) === folded(here) || within(entry.project, here));
export const isSeen = (entry, { seen }) => seen[entry.key] !== undefined && seen[entry.key].stamp === entry.stamp && (entry.declared === undefined || (seen[entry.key].declared ?? null) === entry.declared);

// The installs that are on here and not read yet, one for each plugin.
export function pending(entries, book, docs, here) {
  const fresh = entries.filter((e) => isHere(e, here) && isOn(e.id, docs) && !book.own?.includes(e.key) && !isSeen(e, book));
  return fresh.filter((e, i) => fresh.findIndex(({ id }) => id === e.id) === i);
}

// The entry for a plugin that Claude Code is about to load. One from a marketplace that is a folder loads from there and not from the copy on record, and one
// from a skills folder, from claude.ai or from the desktop app has no record. Its folder, version and parts stand for it, and `print` where its files were read.
// The app may hand a plugin over from another folder each time.
export function arriving({ provenance, root, version, provides, unread, print }, entries, here) {
  const own = entries.filter((e) => e.id === provenance);
  const lies = own.filter((e) => folded(e.dir) === folded(root));
  const entry = lies.find((e) => isHere(e, here)) ?? lies[0];
  if (entry) return entry;
  const [name, market = ""] = provenance.split(/@(?=[^@]*$)/);
  const place = market === "inline" ? [] : [folded(root)];
  return { id: provenance, name, market, scope: "other", version, dir: slashes(root), key: JSON.stringify([provenance, "other", ...place]), stamp: JSON.stringify([version, provides, unread, print]), declared: own.length ? own[0].declared : null };
}

// The book with these entries as read. `isOwn` knows empstack's own entry by its folder, once: from then on its key tells.
export function noted(book, entries, isOwn = () => false) {
  const own = entries.filter(isOwn).map((e) => e.key);
  return {
    own: [...new Set([...(book.own ?? []), ...own])],
    seen: { ...book.seen, ...Object.fromEntries(entries.map(({ key, dir, stamp, declared, print }) => [key, { dir, stamp, print, declared: declared === undefined ? book.seen[key]?.declared : declared }])) },
  };
}

// The settings files that have to say `false` for the plugin to be off here. The project's settings.json is shared with others, so its own local one speaks over it.
export function switchOff(id, isUser, docs) {
  const user = isUser && valueIn(docs.user, id) ? ["user"] : [];
  const after = isUser ? { ...docs, user: { enabledPlugins: { [id]: false } } } : docs;
  return isOn(id, after) ? [...user, "local"] : user;
}

function changed(text, change) {
  const config = text === undefined || text.trim() === "" ? {} : parseConfig(text);
  return isObject(config) ? format({ ...config, enabledPlugins: change({ ...config.enabledPlugins }) }, text ?? "") : undefined;
}

// The settings file's text with the plugin off. Undefined where the file does not parse.
export const withOff = (text, id) => changed(text, (plugins) => ({ ...plugins, [id]: false }));

// The text with this plugin named before all others, undefined where it is or has no place there. Claude Code loads hooks modules in this order, and one
// that is loaded before empstack never comes by its check.
export function withFirst(text, id) {
  const plugins = parseConfig(text ?? "")?.enabledPlugins;
  if (!isObject(plugins) || !(id in plugins) || Object.keys(plugins)[0] === id) return undefined;
  return changed(text, ({ [id]: own, ...others }) => ({ [id]: own, ...others }));
}
