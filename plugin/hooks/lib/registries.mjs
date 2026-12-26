// Where a package's name may be asked about. One that comes from a registry of the person's own stays with that registry.
import { projectFolders, upward } from "./locks.mjs";
import { readToml } from "./toml.mjs";

// The public registries, and mirrors that hold only what those do.
const PUBLIC = /^(registry\.(npmjs\.org|yarnpkg\.com|npmmirror\.com)|pypi\.org|pypi\.tuna\.tsinghua\.edu\.cn|mirrors\.aliyun\.com|download\.pytorch\.org)$/i;
export const isPublic = (url) => PUBLIC.test(/^https?:\/\/(?:[^/@]*@)?([^/:]+)/i.exec(url)?.[1] ?? "");
export const PYPI = "https://pypi.org/simple";

export const pypiName = (name) => name.toLowerCase().replace(/[-_.]+/g, "-");

const ownFirst = (urls) => urls.find((url) => !isPublic(url)) ?? urls[0];
// `name=address` is uv's, and its variables can hold several.
export const addressIn = (value) => ownFirst(value.trim().split(/\s+/).map((one) => one.replace(/^[\w.-]+=(?=\w+:)/, "")));
const every = (url) => (typeof url === "string" && url ? [["", url]] : []);

// Each reader gives pairs of a scope and an address, with "" for every other name and `=name` for one package. The first of a scope counts.
// Of two lines in an .npmrc npm takes the last.
const inNpmrc = (text) => [...text.matchAll(/^[ \t]*(?:(@[^:\s]+):)?registry[ \t]*=[ \t]*["']?([^\s"']+)/gm)].map(([, scope = "", url]) => [scope, url]).reverse();
const inOldYarnrc = (text) => [...text.matchAll(/^[ \t]*"?(?:(@[^:\s"]+):)?registry"?[ \t]+"?([^\s"]+)/gm)].map(([, scope = "", url]) => [scope, url]);

// What stands under [install] goes before [global].
function inPip(text) {
  const urls = {};
  let section = "global";
  for (const [, header, url] of text.matchAll(/^[ \t]*(?:\[([^\]\n]*)\]|index[-_]url[ \t]*[=:][ \t]*(\S+))/gm)) {
    if (url) urls[section] = url;
    else section = header;
  }
  return every(urls.install ?? urls.global);
}

// The indented lines under a key at the left edge of a YAML text.
const under = (text, key) => new RegExp(`^${key}:[ \\t]*(?:#.*)?\\n((?:(?:[ \\t]+.*|[ \\t]*#.*|)\\n)*)`, "m").exec(`${text}\n`)?.[1] ?? "";

function inYarnrc(text) {
  const found = every(/^npmRegistryServer:[ \t]*["']?([^\s"']+)/m.exec(text)?.[1]);
  const [, inline = ""] = /^npmScopes:[ \t]*\{(.*)/m.exec(text) ?? [];
  for (const [, scope, url] of inline.matchAll(/([\w.-]+)["']?:[ \t]*\{[^{}]*npmRegistryServer["']?:[ \t]*["']?([^\s"',}]+)/g)) found.push([`@${scope}`, url]);
  let depth;
  let scope;
  for (const line of under(text, "npmScopes").split("\n")) {
    const [, indent, key, value] = /^([ \t]+)["']?([^\s"':#]+)["']?:\s*["']?([^\s"']*)/.exec(line) ?? [];
    if (!key) continue;
    depth ??= indent.length;
    if (indent.length <= depth) scope = `@${key}`;
    else if (key === "npmRegistryServer") found.push([scope, value]);
  }
  return found;
}

const inPnpmYaml = (text) =>
  [...under(text, "registries").matchAll(/^[ \t]+["']?([^\s"':#]+)["']?:[ \t]*["']?([^\s"']+)/gm)].map(([, scope, url]) => [scope === "default" ? "" : scope, url]).concat(every(/^registry:[ \t]*["']?([^\s"']+)/m.exec(text)?.[1]));

const urlOf = (registry) => registry?.url ?? registry;
function inBunfig(text) {
  const { registry, scopes } = readToml(text).install ?? {};
  return [...every(urlOf(registry)), ...Object.entries(scopes ?? {}).map(([scope, one]) => [`@${scope.replace(/^@/, "")}`, String(urlOf(one))])];
}

// An index marked `explicit` serves only the packages that name it.
function inUv(settings = {}) {
  const listed = [settings.index ?? []].flat();
  const chosen = Object.entries(settings.sources ?? {}).flatMap(([name, source]) => [source].flat().map((one) => [`=${pypiName(name)}`, listed.find((index) => index?.name === one?.index)?.url]));
  const open = [settings, settings.pip ?? {}].flatMap((table) => [table["extra-index-url"] ?? [], table["index-url"] ?? []].flat());
  return [...chosen.filter(([, url]) => url), ...listed.filter((index) => index?.explicit !== true).flatMap((index) => every(index?.url)), ...open.flatMap(every)];
}

// Of Poetry's sources the primary ones are asked in PyPI's place. PyPI itself comes before the others.
const isAsked = (priority) => !/^(supplemental|secondary|explicit)$/i.test(priority ?? "");
const inPoetry = (text) => [readToml(text).tool?.poetry?.source ?? []].flat().filter(({ priority, secondary }) => isAsked(priority) && secondary !== true).flatMap(({ url }) => every(url));

// Where a program looks: a variable, the files of a project's folders, what the command itself has set with the program named, and the files of the
// person and the computer, where `~` is the home folder and a variable can name another file.
const variables = (...names) => names.map((name) => ({ name }));
const near = (file, reader) => ({ file, reader });
const set = (program, isProject = false) => ({ program, isProject });
const far = (reader, ...paths) => paths.map((path) => ({ path, reader }));
const chosen = (reader, names, path) => ({ path, names, reader });

const NPM_VARIABLES = variables("npm_config_registry", "NPM_CONFIG_REGISTRY");
const NPM_FAR = [
  set("npm"),
  chosen(inNpmrc, ["npm_config_userconfig", "NPM_CONFIG_USERCONFIG"], "~/.npmrc"),
  ...far(inNpmrc, "~/AppData/Roaming/npm/etc/npmrc", "/etc/npmrc", "/usr/local/etc/npmrc", "/opt/homebrew/etc/npmrc"),
];
const NPM_FILES = [set("npm", true), near(".npmrc", inNpmrc), ...NPM_FAR];
const uvFile = (text) => inUv(readToml(text));
// The first place that sets a scope counts.
const PLACES = {
  npm: [...NPM_VARIABLES, ...NPM_FILES],
  pnpm: [
    ...variables("pnpm_config_registry", "PNPM_CONFIG_REGISTRY"),
    near("pnpm-workspace.yaml", inPnpmYaml),
    ...NPM_VARIABLES,
    set("pnpm", true),
    set("npm", true),
    near(".npmrc", inNpmrc),
    set("pnpm"),
    ...NPM_FAR,
    ...["~/.config/pnpm", "~/AppData/Local/pnpm/config", "~/Library/Preferences/pnpm"].flatMap((at) => [...far(inNpmrc, `${at}/rc`), ...far(inPnpmYaml, `${at}/config.yaml`)]),
  ],
  yarn: [
    ...variables("YARN_NPM_REGISTRY_SERVER", "YARN_REGISTRY"),
    set("yarn"),
    near(".yarnrc.yml", inYarnrc),
    near(".yarnrc", inOldYarnrc),
    ...far(inYarnrc, "~/.yarnrc.yml"),
    ...far(inOldYarnrc, "~/.yarnrc"),
    ...NPM_VARIABLES,
    ...NPM_FILES,
  ],
  bun: [...variables("BUN_CONFIG_REGISTRY"), ...NPM_VARIABLES, near("bunfig.toml", inBunfig), ...far(inBunfig, "~/.bunfig.toml"), ...NPM_FILES],
  pip: [
    ...variables("PIP_INDEX_URL"),
    chosen(inPip, ["PIP_CONFIG_FILE"]),
    set("pip"),
    ...["pip.conf", "pip.ini"].map((file) => ({ venvFile: file, reader: inPip })),
    ...far(inPip, "~/.config/pip/pip.conf", "~/.pip/pip.conf", "~/AppData/Roaming/pip/pip.ini", "~/pip/pip.ini", "~/Library/Application Support/pip/pip.conf", "/etc/pip.conf", "/etc/xdg/pip/pip.conf", "C:/ProgramData/pip/pip.ini"),
  ],
  uv: [
    ...variables("UV_INDEX", "UV_EXTRA_INDEX_URL", "UV_DEFAULT_INDEX", "UV_INDEX_URL"),
    chosen(uvFile, ["UV_CONFIG_FILE"]),
    near("uv.toml", uvFile),
    near("pyproject.toml", (text) => inUv(readToml(text).tool?.uv)),
    ...far(uvFile, "~/.config/uv/uv.toml", "~/AppData/Roaming/uv/uv.toml", "/etc/uv/uv.toml", "C:/ProgramData/uv/uv.toml"),
  ],
  poetry: [set("poetry"), near("pyproject.toml", inPoetry)],
};
const FAMILIES = { npx: "npm", pnpx: "pnpm", bunx: "bun", pipx: "pip", uvx: "uv" };
const familyOf = (program) => FAMILIES[program] ?? program;

// npm reads the files of its project alone, at the root of a workspace. The others also go by those of the folders between.
async function foldersOf(program, { dir, isGlobal }, io) {
  if (!/^(p?npm|bun)$/.test(program)) return [...upward(dir)];
  if (program === "npm" && isGlobal) return [];
  const folders = await projectFolders(dir, program, io);
  return program === "npm" ? folders.slice(0, 1) : [...new Set([dir, ...folders.toReversed()])];
}

// The registries set for an install, by scope. `registries`, `variables` and `made` are what its command says: in its options, in its
// environment, and in settings it made before. `resolved` gives the full path of a file.
export async function registriesFor(install, resolved, io) {
  const { registries = [], variables: given = {}, made = [], venv } = install;
  const program = familyOf(install.program);
  const env = async (name) => given[name.toLowerCase()] || (await io.env?.(name)) || undefined;
  const read = async (path, reader) => {
    const bytes = await io.bytes(resolved(path));
    return bytes ? reader(new TextDecoder().decode(bytes).replace(/\r\n?/g, "\n")) : [];
  };
  const [folders, active] = await Promise.all([foldersOf(program, install, io), venv ?? (program === "pip" ? env("VIRTUAL_ENV") : undefined)]);
  const inPlace = async (place) => {
    if (place.name) return every(addressIn((await env(place.name)) ?? ""));
    if (place.program) return made.filter((one) => one.program === place.program && one.isProject === place.isProject).map(({ scope, url }) => [scope, url]).reverse();
    if (place.file) return (await Promise.all(folders.map((at) => read(`${at}/${place.file}`, place.reader)))).flat();
    if (place.venvFile) return active ? read(`${active}/${place.venvFile}`, place.reader) : [];
    const named = (await Promise.all((place.names ?? []).map(env))).find(Boolean);
    const path = named ?? place.path;
    return path ? read(path, place.reader) : [];
  };
  const found = (await Promise.all((PLACES[program] ?? []).map(inPlace))).flat();
  // uv asks every index in turn and the default one last, Poetry all its primary sources.
  const isEach = program === "uv" || (program === "poetry" && !registries.length);
  const all = [...registries, ...found];
  const others = all.filter(([scope]) => !scope).map(([, url]) => url);
  return Object.fromEntries([...(isEach && others.length ? [["", ownFirst(others)]] : []), ...all].reverse());
}

const VARIABLES = [...new Set(Object.values(PLACES).flat().flatMap(({ name, names = [] }) => [name ?? [], names].flat()).map((name) => name.toLowerCase()))];
const ASSIGNED = new RegExp(`(?:^|[\\s;&|("'])(?:\\$env:)?(${VARIABLES.join("|")})["']?\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"';&|)]+))`, "gi");

// The variables above that a command sets, by name in small letters.
export function variablesIn(command) {
  const found = {};
  for (const [, name, ...values] of command.matchAll(ASSIGNED)) {
    const value = values.find((one) => one !== undefined);
    const key = name.toLowerCase();
    // Set for two commands, each to its own, the person's own registry counts for both.
    if (value && !(found[key] && !isPublic(found[key]))) found[key] = value;
  }
  return found;
}

// The registries that `npm config set`, `poetry source add` and the like set, each with its scope.
export function settingsOf(program, words) {
  const isProject = /(^| )(-L|--location)[ =]project( |$)/.test(words.join(" "));
  const [verb, next, ...rest] = words.filter((word, i) => !word.startsWith("-") && !/^(--location|-L|--priority|-p)$/.test(words[i - 1] ?? ""));
  if (program === "poetry") {
    const priority = words.find((word, i) => /^(--priority|-p)$/.test(words[i - 1] ?? "")) ?? words.find((word) => word.startsWith("--priority="))?.slice(11);
    return verb === "source" && next === "add" && isAsked(priority) ? every(rest[1]).map(([scope, url]) => ({ program, isProject: false, scope, url })) : [];
  }
  const args = verb === "set" ? [next, ...rest] : /^(config|c)$/.test(verb) && next === "set" ? rest : [];
  const pairs = args.length > 1 && !args[0].includes("=") ? [args] : args.map((one) => [one?.slice(0, one.indexOf("=")), one?.slice(one.indexOf("=") + 1)]);
  return pairs.flatMap(([key = "", url]) => {
    const [match, scope, inYaml] = /^(?:(@[\w.-]+):)?registry$|^(?:npmScopes(?:\.|\[["']?)([\w.-]+?)["']?\]?\.)?npmRegistryServer$|^(?:global|install|site|user)\.index[-_]url$/.exec(key) ?? [];
    return match && url ? [{ program, isProject, scope: scope ?? (inYaml ? `@${inYaml}` : ""), url }] : [];
  });
}

export function isOwn(name, registries) {
  const url = registries[`=${name}`] ?? registries[name.startsWith("@") ? name.split("/")[0] : ""] ?? registries[""];
  return url !== undefined && !isPublic(url);
}
