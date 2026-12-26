// Where a package's name may be asked about. One that comes from a registry of the person's own stays with that registry.
import { projectFolders, upward } from "./locks.mjs";
import { readToml } from "./toml.mjs";

// The public registries, and mirrors that hold only what those do.
const PUBLIC = /^(registry\.(npmjs\.org|yarnpkg\.com|npmmirror\.com)|pypi\.org|pypi\.tuna\.tsinghua\.edu\.cn|mirrors\.aliyun\.com|download\.pytorch\.org)$/i;
export const isPublic = (url) => PUBLIC.test(/^https?:\/\/(?:[^/@]*@)?([^/:]+)/i.exec(url)?.[1] ?? "");
export const PYPI = "https://pypi.org/simple";

// Stands for the address where a package comes from no public registry and the address itself is not known.
export const ELSEWHERE = "elsewhere";

export const pypiName = (name) => name.toLowerCase().replace(/[-_.]+/g, "-");

const ownFirst = (urls) => urls.find((url) => !isPublic(url)) ?? urls[0];
// `name=address` is uv's, and its variables can hold several.
export const addressIn = (value) => ownFirst(value.trim().split(/\s+/).map((one) => one.replace(/^[\w.-]+=(?=\w+:)/, "")));
const every = (url) => (typeof url === "string" && url ? [["", url]] : []);

// Each reader gives pairs of a scope and an address, with "" for every other name and `=name` for one package. The first of a scope counts.
// Of two lines in an .npmrc npm takes the last.
const inNpmrc = (text) => [...text.matchAll(/^[ \t]*(?:(@[^:\s]+):)?registry[ \t]*=[ \t]*["']?([^\s"']+)/gm)].map(([, scope = "", url]) => [scope, url]).reverse();
const inOldYarnrc = (text) => [...text.matchAll(/^[ \t]*"?(?:(@[^:\s"]+):)?registry"?[ \t]+"?([^\s"]+)/gm)].map(([, scope = "", url]) => [scope, url]);

// What stands under [install] goes before [global]. A value can stand on the indented line below its name.
function inPip(text) {
  const urls = {};
  const isOff = {};
  let section = "global";
  for (const [, header, url, none] of text.matchAll(/^[ \t]*(?:\[([^\]\n]*)\]|index[-_]url[ \t]*[=:](?:[ \t]*\n(?=[ \t\n]))*[ \t]*(\S+)|no[-_]index[ \t]*[=:][ \t]*(\w+))/gm)) {
    if (url) urls[section] = url;
    else if (none) isOff[section] = isTrue(none);
    else section = header;
  }
  return every((isOff.install ?? isOff.global) ? ELSEWHERE : (urls.install ?? urls.global));
}
const isTrue = (value) => /^(?:1|true|yes|y|on|t)$/i.test(value);

// The indented lines under a key at the left edge of a YAML text.
const under = (text, key) => new RegExp(`^${key}:[ \\t]*(?:#.*)?\\n((?:(?:[ \\t]+.*|[ \\t]*#.*|)\\n)*)`, "m").exec(`${text}\n`)?.[1] ?? "";

function inYarnrc(text) {
  const found = every(/^npmRegistryServer:[ \t]*["']?([^\s"']+)/m.exec(text)?.[1]);
  const [, inline = ""] = /^npmScopes:[ \t]*\{(.*)/m.exec(text) ?? [];
  for (const [, scope, url] of inline.matchAll(/(?<![\w.-])([\w.-]+)["']?:[ \t]*\{[^{}]*npmRegistryServer["']?:[ \t]*["']?([^\s"',}]+)/g)) found.push([`@${scope}`, url]);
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

// An index marked `explicit` serves only the packages that name it. A source without an index is a folder, a repository or a member of the workspace.
function inUv(settings = {}) {
  const listed = [settings.index ?? []].flat();
  const chosen = Object.entries(settings.sources ?? {}).flatMap(([name, source]) => [source].flat().map((one) => [`=${pypiName(name)}`, one?.index ? listed.find((index) => index?.name === one.index)?.url : ELSEWHERE]));
  const open = [settings, settings.pip ?? {}].flatMap((table) => [table["extra-index-url"] ?? [], table["index-url"] ?? []].flat());
  if (settings["no-index"] === true) open.push(ELSEWHERE);
  return [...chosen.filter(([, url]) => url), ...listed.filter((index) => index?.explicit !== true).flatMap((index) => every(index?.url)), ...open.flatMap(every)];
}

// Of Poetry's sources the primary ones are asked in PyPI's place. PyPI itself comes before the others.
const isAsked = (priority) => !/^(supplemental|secondary|explicit)$/i.test(priority ?? "");
const inPoetry = (text) => [readToml(text).tool?.poetry?.source ?? []].flat().filter(({ priority, secondary }) => isAsked(priority) && secondary !== true).flatMap(({ url }) => every(url));

// Pipenv asks its first source alone, and another one for the packages that name it.
function inPipfile(text) {
  const { source = [], pipenv, ...groups } = readToml(text);
  const listed = [source].flat();
  const named = Object.values(groups).flatMap((group) => Object.entries(group ?? {})).filter(([, one]) => one?.index);
  return [...named.map(([name, { index }]) => [`=${pypiName(name)}`, listed.find((one) => one?.name === index)?.url ?? ELSEWHERE]), ...every(ownFirst((pipenv?.install_search_all_sources === true ? listed : listed.slice(0, 1)).map((one) => one?.url)))];
}

// The sources a lock was made with go before the Pipfile's. A public one says nothing here, as the Pipfile may have changed since.
function inPipfileLock(text) {
  try {
    return every(JSON.parse(text)._meta.sources[0].url).filter(([, url]) => !isPublic(url));
  } catch {
    return [];
  }
}

// PDM asks all its sources.
const inPdm = (text) => [readToml(text).tool?.pdm?.source ?? []].flat().flatMap((one) => every(one?.url));
// `[pypi]` holds the address of PyPI's place, and `[pypi.<name>]` one asked beside it.
function inPdmConfig(text) {
  const { pypi = {} } = readToml(text);
  return [pypi, ...Object.values(pypi)].flatMap((one) => every(one?.url));
}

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
  chosen(inNpmrc, ["npm_config_globalconfig", "NPM_CONFIG_GLOBALCONFIG"]),
  ...far(inNpmrc, "~/AppData/Roaming/npm/etc/npmrc", "/etc/npmrc", "/usr/local/etc/npmrc", "/opt/homebrew/etc/npmrc"),
];
const NPM_FILES = [set("npm", true), near(".npmrc", inNpmrc), ...NPM_FAR];
const uvFile = (text) => inUv(readToml(text));
const PIP = [
  { name: "PIP_NO_INDEX", isSwitch: true },
  ...variables("PIP_INDEX_URL"),
  chosen(inPip, ["PIP_CONFIG_FILE"]),
  set("pip"),
  ...["pip.conf", "pip.ini"].map((file) => ({ venvFile: file, reader: inPip })),
  ...far(inPip, "~/.config/pip/pip.conf", "~/.pip/pip.conf", "~/AppData/Roaming/pip/pip.ini", "~/pip/pip.ini", "~/Library/Application Support/pip/pip.conf", "/etc/pip.conf", "/etc/xdg/pip/pip.conf", "C:/ProgramData/pip/pip.ini"),
];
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
  pip: PIP,
  uv: [
    ...variables("UV_INDEX", "UV_EXTRA_INDEX_URL", "UV_DEFAULT_INDEX", "UV_INDEX_URL"),
    chosen(uvFile, ["UV_CONFIG_FILE"]),
    near("uv.toml", uvFile),
    near("pyproject.toml", (text) => inUv(readToml(text).tool?.uv)),
    ...far(uvFile, "~/.config/uv/uv.toml", "~/AppData/Roaming/uv/uv.toml", "/etc/uv/uv.toml", "C:/ProgramData/uv/uv.toml"),
  ],
  poetry: [set("poetry"), near("pyproject.toml", inPoetry)],
  pipenv: [{ name: "PIPENV_PYPI_MIRROR", isForPypi: true }, near("Pipfile.lock", inPipfileLock), chosen(inPipfile, ["PIPENV_PIPFILE"]), near("Pipfile", inPipfile), ...PIP],
  pdm: [
    ...variables("PDM_PYPI_URL"),
    near("pyproject.toml", inPdm),
    set("pdm"),
    near("pdm.toml", inPdmConfig),
    // Its name in older releases.
    near(".pdm.toml", inPdmConfig),
    chosen(inPdmConfig, ["PDM_CONFIG_FILE"], "~/.config/pdm/config.toml"),
    ...far(inPdmConfig, "~/AppData/Local/pdm/pdm/config.toml", "~/Library/Application Support/pdm/config.toml", "/etc/xdg/pdm/config.toml", ...["/Library/Application Support", "/opt/homebrew/share", "/usr/local/share"].map((at) => `${at}/pdm/config.toml`), "C:/ProgramData/pdm/pdm/config.toml"),
    ...PIP,
  ],
  // Deno reads npm's settings, but not each of them, so one of the person's own counts wherever it stands.
  deno: [...NPM_VARIABLES, ...NPM_FILES, ...far(inNpmrc, "~/.npmrc")],
};
const FAMILIES = { npx: "npm", pnpx: "pnpm", bunx: "bun", pipx: "pip", uvx: "uv" };
const CONFIG = "~/.config/";
const familyOf = (program) => FAMILIES[program] ?? program;

// npm reads the files of its project alone, at the root of a workspace. A `node_modules` marks a project for it too. The others also go by the files
// of the folders between.
async function foldersOf(program, { dir, isGlobal }, io) {
  if (!/^(p?npm|bun)$/.test(program)) return [...upward(dir)];
  if (program === "npm" && isGlobal) return [];
  if (program === "npm")
    for (const at of upward(dir)) {
      if (await io.exists(`${at}/package.json`)) break;
      if (await io.exists(`${at}/node_modules`)) return [at];
    }
  const folders = await projectFolders(dir, program, io);
  return program === "npm" ? folders.slice(0, 1) : [...new Set([dir, ...folders.toReversed()])];
}

// The registries set for an install, by scope. `registries`, `variables` and `made` are what its command says: in its options, in its
// environment, and in settings it made before. `resolved` gives the full path of a file.
export async function registriesFor(install, resolved, io) {
  const { registries = [], variables: given = {}, made = [], venvs: known = [], environment } = install;
  const program = familyOf(install.program);
  const env = async (name) => given[name.toLowerCase()] || (await io.env?.(name)) || undefined;
  const read = async (path, reader) => {
    const bytes = await io.bytes(resolved(path));
    return bytes ? reader(new TextDecoder().decode(bytes).replace(/\r\n?/g, "\n")) : [];
  };
  const folders = await foldersOf(program, install, io);
  const ours = environment?.isOurs ? [...upward(install.dir)].map((at) => `${at}/.venv`) : [];
  const venvs = known.length ? known : [...ours, ...(program === "pip" ? await Promise.all(["VIRTUAL_ENV", "CONDA_PREFIX"].map(env)) : [])].filter(Boolean);
  const inPlace = async (place) => {
    if (place.isSwitch) return isTrue((await env(place.name)) ?? "") ? every(ELSEWHERE) : [];
    // A mirror that stands in for PyPI's address alone, so a public one leaves the other sources as they are.
    if (place.isForPypi) return every((await env(place.name)) ?? "").filter(([, url]) => !isPublic(url));
    if (place.name) return every(addressIn((await env(place.name)) ?? ""));
    if (place.program) return made.filter((one) => one.program === place.program && one.isProject === place.isProject).map(({ scope, url }) => [scope, url]).reverse();
    if (place.file) return (await Promise.all(folders.map((at) => read(`${at}/${place.file}`, place.reader)))).flat();
    if (place.venvFile) return (await Promise.all(venvs.map((at) => read(`${at}/${place.venvFile}`, place.reader)))).flat();
    const named = (await Promise.all((place.names ?? []).map(env))).find(Boolean);
    const path = named ?? place.path;
    const moved = path?.startsWith(CONFIG) && (await env("XDG_CONFIG_HOME"));
    return path ? [...(moved ? await read(moved + path.slice(CONFIG.length - 1), place.reader) : []), ...(await read(path, place.reader))] : [];
  };
  const found = (await Promise.all((PLACES[program] ?? []).map(inPlace))).flat();
  // uv asks every index in turn and the default one last, PDM all its sources, Poetry all its primary ones.
  const isEach = /^(?:uv|pdm|deno)$/.test(program) || (program === "poetry" && !registries.length);
  const all = [...registries, ...found];
  const others = all.filter(([scope]) => !scope).map(([, url]) => url);
  return Object.fromEntries([...(isEach && others.length ? [["", ownFirst(others)]] : []), ...all].reverse());
}

const VARIABLES = [...new Set(Object.values(PLACES).flat().flatMap(({ name, names = [] }) => [name ?? [], names].flat()).map((name) => name.toLowerCase()))];
const NAME = `(${VARIABLES.join("|")})`;
// A shell's own `NAME= npm i x` leaves the variable empty.
const ASSIGNED = new RegExp(`(?:^|[\\s;&|("'])(?:\\$env:${NAME}\\s*=\\s*|${NAME}["']?=)(?:"([^"]*)"|'([^']*)'|([^\\s"';&|)]+))`, "gi");

// The variables above that a command sets, by name in small letters.
export function variablesIn(command) {
  const found = {};
  for (const [, theirs, name, ...values] of command.matchAll(ASSIGNED)) {
    const value = values.find((one) => one !== undefined);
    const key = (theirs ?? name).toLowerCase();
    // Set for two commands, each to its own, the person's own registry counts for both.
    if (value && !(found[key] && !isPublic(found[key]))) found[key] = value;
  }
  return found;
}

const valueOf = (words, option) => words.find((word) => word.startsWith(`${option}=`))?.slice(option.length + 1) ?? words[words.indexOf(option) + 1 || words.length];

// The registries that `npm config set`, `poetry source add` and the like set, each with its scope. An address that only the shell knows, as in
// `registry $(cat url)`, counts as the person's own.
export function settingsOf(program, words) {
  const isProject = /(^| )(-L|--location)[ =]project( |$)/.test(words.join(" "));
  const [verb, next, ...rest] = words.filter((word, i) => !word.startsWith("-") && !/^(--(location|priority|userconfig|globalconfig|prefix|cwd|scope|registry)|-[LpC])$/.test(words[i - 1] ?? ""));
  // `npm login --scope=@acme --registry=<url>` ties the scope to that registry.
  if (/^(login|adduser)$/.test(verb)) {
    const [scope, url] = ["--scope", "--registry"].map((option) => valueOf(words, option));
    return scope && url ? [{ program, isProject: false, scope: `@${scope.replace(/^@/, "")}`, url }] : [];
  }
  if (program === "poetry") {
    const priority = valueOf(words, "--priority") ?? valueOf(words, "-p");
    return verb === "source" && next === "add" && isAsked(priority) ? [{ program, isProject: false, scope: "", url: rest[1] || (/^pypi$/i.test(rest[0] ?? "") ? PYPI : ELSEWHERE) }] : [];
  }
  if (program === "pdm") return verb === "config" && /^pypi\.(?:[\w-]+\.)?url$/.test(next) ? [{ program, isProject: false, scope: "", url: rest[0] || ELSEWHERE }] : [];
  const args = verb === "set" ? [next, ...rest] : /^(config|c)$/.test(verb) && next === "set" ? rest : [];
  const pairs = args[0]?.includes("=") ? args.map((one) => [one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]) : [args];
  return pairs.flatMap(([key = "", url]) => {
    const scopes = /^npmScopes(?:(?:\.|\[["']?)([\w-]+)["']?\]?)?$/.exec(key);
    if (scopes) return scopesIn(url, scopes[1]).map(([scope, address]) => ({ program, isProject, scope, url: address }));
    const [match, scope, inYaml] = /^(?:(@[\w.-]+):)?registry$|^(?:npmScopes(?:\.|\[["']?)([\w.-]+?)["']?\]?\.)?npmRegistryServer$|^(?:global|install|site|user)\.index[-_]url$/.exec(key) ?? [];
    return match ? [{ program, isProject, scope: scope ?? (inYaml ? `@${inYaml}` : ""), url: url || ELSEWHERE }] : [];
  });
}
// Yarn's `config set npmScopes --json '{"acme":{"npmRegistryServer":"..."}}'`, or the same for the one scope named.
function scopesIn(json, name) {
  try {
    const value = JSON.parse(json);
    return Object.entries(name ? { [name]: value } : value).flatMap(([scope, one]) => (one?.npmRegistryServer ? [[`@${scope}`, String(one.npmRegistryServer)]] : []));
  } catch {
    return [];
  }
}

export function isOwn(name, registries) {
  const url = registries[`=${name}`] ?? registries[name.startsWith("@") ? name.split("/")[0] : ""] ?? registries[""];
  return url !== undefined && !isPublic(url);
}
