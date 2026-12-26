// Where a package's name may be asked about. One that comes from a registry of the person's own stays with that registry.

// The public registries, and mirrors that hold only what those do.
const PUBLIC = /^(registry\.(npmjs\.org|yarnpkg\.com|npmmirror\.com)|pypi\.org|pypi\.tuna\.tsinghua\.edu\.cn|mirrors\.aliyun\.com|download\.pytorch\.org)$/i;
export const isPublic = (url) => PUBLIC.test(/^https?:\/\/(?:[^/@]*@)?([^/:]+)/i.exec(url)?.[1] ?? "");

const NPM = /^(npm|npx|pnpm|pnpx|yarn|bunx?)$/;
const PNPM = /^pnp[mx]$/;
const YARN = /^yarn$/;
const BUN = /^bunx?$/;
const PIP = /^pipx?$/;
const UV = /^uvx?$/;
const POETRY = /^poetry$/;

// `name=address` is uv's, and UV_INDEX can hold several.
function addressIn(value) {
  const all = value.trim().split(/\s+/).map((one) => one.replace(/^[\w.-]+=(?=\w+:)/, ""));
  return all.find((url) => !isPublic(url)) ?? all[0];
}
const every = (url) => (url ? [["", url]] : []);

// Each reader below gives pairs of a scope and an address, with "" for every other name and `=name` for one package.
const inNpmrc = (text) => [...text.matchAll(/^\s*(?:(@[^:\s]+):)?registry\s*=\s*["']?([^\s"']+)/gm)].map(([, scope = "", url]) => [scope, url]);
const inOldYarnrc = (text) => [...text.matchAll(/^\s*"?(?:(@[^:\s"]+):)?registry"?\s+"?([^\s"]+)/gm)].map(([, scope = "", url]) => [scope, url]);
const inPip = (text) => every(/^\s*index[-_]url\s*[=:]\s*(\S+)/m.exec(text)?.[1]);

// The indented lines under a key at the left edge of a YAML text.
const under = (text, key) => new RegExp(`^${key}:[ \\t]*(?:#.*)?\\n((?:(?:[ \\t]+.*|[ \\t]*#.*|)\\n)*)`, "m").exec(`${text}\n`)?.[1] ?? "";

function inYarnrc(text) {
  const found = every(/^npmRegistryServer:\s*["']?([^\s"']+)/m.exec(text)?.[1]);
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

const inPnpmWorkspace = (text) =>
  [...under(text, "registries").matchAll(/^[ \t]+["']?([^\s"':#]+)["']?:\s*["']?([^\s"']+)/gm)].map(([, scope, url]) => [scope === "default" ? "" : scope, url]).concat(every(/^registry:\s*["']?([^\s"']+)/m.exec(text)?.[1]));

// A TOML text's tables: the name in brackets, "" for what stands before the first, and the lines below it.
function tablesOf(text) {
  const [first, ...rest] = `\n${text}`.split(/^[ \t]*(?=\[)/m);
  return [["", first], ...rest.map((table) => [/^\[+\s*([^\]]*?)\s*\]/.exec(table)?.[1] ?? "", table.replace(/^.*/, "")])];
}
const valueIn = (table, key) => new RegExp(`^\\s*${key}\\s*=\\s*(?:\\{.*?\\burl\\s*=\\s*)?["']([^"']+)["']`, "m").exec(table)?.[1];
const isSet = (table, key) => new RegExp(`^\\s*${key}\\s*=\\s*true`, "m").test(table);

const inBunfig = (text) =>
  tablesOf(text).flatMap(([name, table]) => {
    if (name === "install") return every(valueIn(table, "registry"));
    if (name !== "install.scopes") return [];
    return [...table.matchAll(/^\s*["']?@?([\w.-]+)["']?\s*=\s*(?:\{.*?\burl\s*=\s*)?["']([^"']+)["']/gm)].map(([, scope, url]) => [`@${scope}`, url]);
  });

// uv.toml holds the tables of pyproject.toml's [tool.uv]. An index marked `explicit` serves only the packages that name it.
const inUv = (prefix) => (text) => {
  const tables = tablesOf(text).filter(([name]) => name.startsWith(prefix) || `${name}.` === prefix).map(([name, table]) => [name.slice(prefix.length), table]);
  const indexes = tables.filter(([name]) => name === "index").map(([, table]) => ({ name: valueIn(table, "name"), url: valueIn(table, "url"), isExplicit: isSet(table, "explicit") })).filter(({ url }) => url);
  const chosen = tables.filter(([name]) => name === "sources").flatMap(([, table]) => [...table.matchAll(/^\s*["']?([\w.-]+)["']?\s*=.*?\bindex\s*=\s*["']([^"']+)["']/gm)]);
  return [
    ...chosen.map(([, name, index]) => [`=${pypiName(name)}`, indexes.find((one) => one.name === index)?.url]),
    ...every(indexes.find(({ url, isExplicit }) => !isExplicit && !isPublic(url))?.url),
    ...tables.filter(([name]) => name === "" || name === "pip").flatMap(([, table]) => every(valueIn(table, "index-url"))),
  ].filter(([, url]) => url);
};

// Of Poetry's sources the primary ones are asked in PyPI's place. PyPI itself comes before the others.
const inPoetry = (text) =>
  tablesOf(text)
    .filter(([name, table]) => name === "tool.poetry.source" && !/^\s*(?:priority\s*=\s*["'](?:supplemental|secondary|explicit)|secondary\s*=\s*true)/m.test(table))
    .flatMap(([, table]) => every(valueIn(table, "url")));

const PIP_FILES = ["pip.conf", "pip.ini"];
// The files each program reads: beside the project or above it, and those of the person and the computer. `~` is the home folder.
const NEAR = [
  [NPM, [[".npmrc", inNpmrc]]],
  [YARN, [[".yarnrc.yml", inYarnrc], [".yarnrc", inOldYarnrc]]],
  [PNPM, [["pnpm-workspace.yaml", inPnpmWorkspace]]],
  [BUN, [["bunfig.toml", inBunfig]]],
  [PIP, PIP_FILES.flatMap((file) => [`.venv/${file}`, `venv/${file}`]).map((file) => [file, inPip])],
  [UV, [["uv.toml", inUv("")], ["pyproject.toml", inUv("tool.uv.")]]],
  [POETRY, [["pyproject.toml", inPoetry]]],
];
const FAR = [
  [NPM, ["~/.npmrc", "~/AppData/Roaming/npm/etc/npmrc", "/etc/npmrc", "/usr/local/etc/npmrc", "/opt/homebrew/etc/npmrc"].map((file) => [file, inNpmrc])],
  [YARN, [["~/.yarnrc.yml", inYarnrc], ["~/.yarnrc", inOldYarnrc]]],
  [PNPM, ["~/.config/pnpm/rc", "~/AppData/Local/pnpm/config/rc", "~/Library/Preferences/pnpm/rc"].map((file) => [file, inNpmrc])],
  [BUN, [["~/.bunfig.toml", inBunfig]]],
  [PIP, ["~/.config/pip/pip.conf", "~/.pip/pip.conf", "~/AppData/Roaming/pip/pip.ini", "~/pip/pip.ini", "~/Library/Application Support/pip/pip.conf", "/etc/pip.conf", "/etc/xdg/pip/pip.conf", "C:/ProgramData/pip/pip.ini"].map((file) => [file, inPip])],
  [UV, ["~/.config/uv/uv.toml", "~/AppData/Roaming/uv/uv.toml", "/etc/uv/uv.toml", "C:/ProgramData/uv/uv.toml"].map((file) => [file, inUv("")])],
];
// The same in the environment, and the variables that name such a file.
const VARIABLES = [
  [NPM, ["npm_config_registry", "NPM_CONFIG_REGISTRY"]],
  [YARN, ["YARN_NPM_REGISTRY_SERVER", "YARN_REGISTRY"]],
  [BUN, ["BUN_CONFIG_REGISTRY"]],
  [PIP, ["PIP_INDEX_URL"]],
  [UV, ["UV_DEFAULT_INDEX", "UV_INDEX", "UV_INDEX_URL"]],
];
const NAMING = [
  [NPM, [["npm_config_userconfig", inNpmrc], ["NPM_CONFIG_USERCONFIG", inNpmrc]]],
  [PIP, [["PIP_CONFIG_FILE", inPip]]],
  [UV, [["UV_CONFIG_FILE", inUv("")]]],
];
const of = (table, program) => table.filter(([programs]) => programs.test(program)).flatMap(([, entries]) => entries);

export const pypiName = (name) => name.toLowerCase().replace(/[-_.]+/g, "-");

// The registries set for an install by `program`, by scope: in the environment, then in the nearest file, then in those of the person.
export async function registriesFor(program, folders, home, io) {
  const env = async (name) => (await io.env?.(name)) || undefined;
  const read = async ([path, reader]) => {
    const bytes = await io.bytes(path);
    return bytes ? reader(new TextDecoder().decode(bytes).replace(/\r\n?/g, "\n")) : [];
  };
  const named = async ([name, reader]) => {
    const path = await env(name);
    return path ? read([path.replace(/\\/g, "/"), reader]) : [];
  };
  const venv = PIP.test(program) ? await env("VIRTUAL_ENV") : undefined;
  const files = [
    ...(venv ? PIP_FILES.map((file) => [`${venv.replace(/\\/g, "/")}/${file}`, inPip]) : []),
    ...folders.flatMap((at) => of(NEAR, program).map(([file, reader]) => [`${at}/${file}`, reader])),
    ...of(FAR, program).map(([file, reader]) => [file.replace(/^~/, () => home), reader]),
  ];
  const found = await Promise.all([
    ...of(VARIABLES, program).map(async (name) => every(addressIn((await env(name)) ?? ""))),
    ...of(NAMING, program).map(named),
    ...files.map(read),
  ]);
  // The first one set counts.
  return Object.fromEntries(found.flat().reverse());
}

const ASSIGNED = new RegExp(`(?:^|[\\s;&|("'])(?:\\$env:)?(${VARIABLES.flatMap(([, names]) => names).join("|")})["']?\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"';&|)]+))`, "gi");
const CONFIGURED = /\b(npm|pnpm|yarn|bun|pip[\d.]*)\s+(?:config\s+)?set\s+(?:-\S+\s+)*["']?(?:(@[\w.-]+):)?(registry|npmRegistryServer|(?:global|install|site|user)\.index[-_]url)["']?[\s=]+["']?([^\s"';&|)]+)/gi;

// The registries that a command itself sets for `program`, in its environment or with `npm config set`.
export function registriesIn(command, program) {
  const found = [];
  const variables = of(VARIABLES, program).map((name) => name.toLowerCase());
  for (const [, name, ...values] of command.matchAll(ASSIGNED)) {
    const value = values.find((one) => one !== undefined);
    if (value && variables.includes(name.toLowerCase())) found.push(["", addressIn(value)]);
  }
  for (const [, setter, scope = "", , url] of command.matchAll(CONFIGURED)) {
    const own = setter.toLowerCase().replace(/^pip.*/, "pip");
    // pnpm, yarn and bun read npm's file too.
    if (own === program || (own === "npm" && NPM.test(program)) || (own === "pip" && PIP.test(program))) found.push([scope, url]);
  }
  return Object.fromEntries(found);
}

export function isOwn(name, registries) {
  const url = registries[`=${name}`] ?? registries[name.startsWith("@") ? name.split("/")[0] : ""] ?? registries[""];
  return url !== undefined && !isPublic(url);
}
