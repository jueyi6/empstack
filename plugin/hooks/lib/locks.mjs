// The project a bare install works on, and the releases its lock file pins. Read as plain text.
import { spread } from "./shell-commands.mjs";
import { matchesGlob } from "./te/py.mjs";
import { readToml } from "./toml.mjs";

export function* upward(dir) {
  for (let at = dir; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) yield at;
}

// Each reader gives a release as `{ name, version, url }`, with the address it comes from where the lock names one, or undefined for a format it
// does not know. What no registry serves (a folder, a repository) is left out. npm's names the members of a workspace too, each with `isMember`.
function npmLock(text) {
  const { packages, dependencies, lockfileVersion = 1 } = JSON.parse(text);
  if (packages)
    return Object.entries(packages)
      .filter(([path, p]) => path.includes("node_modules/") && (p.version || p.link))
      .map(([path, p]) => ({ name: p.name ?? path.split("node_modules/").at(-1), version: p.version, url: p.resolved, ...(p.link && { isMember: true }) }));
  if (lockfileVersion !== 1) return undefined;
  const all = (deps = {}) =>
    Object.entries(deps).flatMap(([key, p]) => {
      const [, name = key, version] = /^(?:npm:(.+)@)?(\d[^:/]*)$/.exec(p.version) ?? [];
      return [...(version ? [{ name, version, url: p.resolved }] : []), ...all(p.dependencies)];
    });
  return all(dependencies);
}

function pnpmLock(text) {
  if (!/^lockfileVersion: ['"]?[69]\./m.test(text)) return undefined;
  const releases = [];
  let isInPackages = false;
  let release;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) isInPackages = line.startsWith("packages:");
    else if (isInPackages && /^ {2}\S/.test(line)) {
      const [, name, version] = /^ {2}(?:\? )?['"]?\/?((?:@[^/@\s]+\/)?[^/@\s]+)@(\d[^\s('":]*)/.exec(line) ?? [];
      release = name && { name, version };
      if (release) releases.push(release);
    } else if (isInPackages && release) release.url ??= /^ {4}resolution:.*\btarball: ([^,}\s]+)/.exec(line)?.[1];
  }
  return releases;
}

function yarnLock(text) {
  if (/^__metadata:/m.test(text))
    return [...text.matchAll(/^ {2}resolution: "((?:@[^/"]+\/)?[^@"]+)@npm:([^":]+)(?:::([^"]*))?"/gm)].map(([, name, version, bound = ""]) => ({
      name,
      version,
      url: decodeURIComponent(/__archiveUrl=([^&]+)/.exec(bound)?.[1] ?? "") || undefined,
    }));
  if (!text.includes("# yarn lockfile v1")) return undefined;
  return text.split(/\r?\n(?=\S)/).flatMap((block) => {
    const [, key, range] = /^"?((?:@[^/"]+\/)?[^@"]+)@([^",\r\n]*?):?(?=[",\r\n])/.exec(block) ?? [];
    const [, version] = /^ {2}version "([^"]+)"/m.exec(block) ?? [];
    if (!version || (range.includes(":") && !range.startsWith("npm:"))) return [];
    const [, alias] = /^npm:((?:@[^/]+\/)?[a-z\d][^@]*)/i.exec(range) ?? [];
    return [{ name: alias ?? key, version, url: /^ {2}resolved "([^"]+)"/m.exec(block)?.[1] }];
  });
}

function bunLock(text) {
  if (!/"lockfileVersion": [0-2]\b/.test(text)) return undefined;
  return [...text.matchAll(/^\s+"[^"]+": \["((?:@[^/"]+\/)?[^@"]+)@(\d[^"]*)", "([^"]*)"/gm)].map(([, name, version, url]) => ({ name, version, url: url || undefined }));
}

// uv.lock names each package's source, poetry.lock only one that is not PyPI.
function tomlLock(text) {
  return text.split(/^\[\[package\]\]\s*$/m).slice(1).flatMap((block) => {
    const [, name] = /^name = "([^"]+)"/m.exec(block);
    const [, version] = /^version = "([^"]+)"/m.exec(block) ?? [];
    const [, kind = "registry", url] = /^source = \{ (\w+) = "([^"]*)"/m.exec(block) ?? /^\[package\.source\]\s+type = "(\w+)"\s+url = "([^"]+)"/m.exec(block) ?? [];
    return version && (kind === "registry" || kind === "legacy") ? [{ name, version, url }] : [];
  });
}

// What PDM takes from no registry has its path, repository or address among its own lines.
const pdmLock = (text) => tomlLock(text.split(/^(?=\[\[package\]\])/m).filter((block) => !/^(?:path|git|url) = /m.test(block)).join(""));

function pipenvLock(text) {
  const { _meta, ...groups } = JSON.parse(text);
  const urls = new Map((_meta?.sources ?? []).map(({ name, url }) => [name, url]));
  return Object.values(groups).flatMap((group) => Object.entries(group).flatMap(([name, { version, index }]) => (/^==\d/.test(version) ? [{ name, version: version.slice(2), url: urls.get(index) }] : [])));
}

const LOCKS = {
  "npm-shrinkwrap.json": npmLock,
  "package-lock.json": npmLock,
  "pnpm-lock.yaml": pnpmLock,
  "yarn.lock": yarnLock,
  "bun.lock": bunLock,
  // Bun's older, binary lock.
  "bun.lockb": () => undefined,
  "uv.lock": tomlLock,
  "poetry.lock": tomlLock,
  "pdm.lock": pdmLock,
  "Pipfile.lock": pipenvLock,
};
// The locks a manager takes, first the one it prefers. Without a lock of its own Bun takes over another's.
const TAKEN = {
  npm: ["npm-shrinkwrap.json", "package-lock.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"],
  uv: ["uv.lock"],
  poetry: ["poetry.lock"],
  pdm: ["pdm.lock"],
  pipenv: ["Pipfile.lock"],
};

function releasesIn(file, text) {
  try {
    // A lock left in the middle of a merge holds both sides.
    return /^<{7} /m.test(text) ? undefined : LOCKS[file](text);
  } catch {
    return undefined;
  }
}

function workspacesOf(manifest) {
  try {
    const { workspaces } = JSON.parse(manifest);
    return Array.isArray(workspaces) ? workspaces : workspaces?.packages;
  } catch {
    return undefined;
  }
}

function listedIn(yaml) {
  const [, inline] = /^packages:\s*\[([^\]]*)\]/m.exec(yaml) ?? [];
  const items = inline?.split(/,(?![^{]*\})/).map((item) => `- ${item.trim()}`).join("\n") ?? yaml.split(/^packages:.*$/m)[1]?.split(/^[^\s#-]/m)[0] ?? "";
  return [...items.matchAll(/^\s*-\s*['"]?([^'"#\s]+)/gm)].map(([, pattern]) => pattern);
}

// `@(a|b)` is `{a,b}`, and the other groups are read as `*`.
const tidied = (patterns) =>
  patterns
    .filter((pattern) => typeof pattern === "string")
    .map((pattern) => pattern.replace(/@\(([^()]*)\)/g, (_, names) => (names.includes("|") ? `{${names.replaceAll("|", ",")}}` : names)).replace(/[?*+!@]\([^()]*\)/g, "*"))
    .flatMap(spread)
    .map((pattern) => pattern.replace(/^(!?)(?:\.?\/)+/, "$1").replace(/\/+$/, ""));

const isGlob = (part) => /[*?[]/.test(part);
// No folder has a name that long.
const isNamed = (name, part) => part.length <= 1000 && matchesGlob(name, part.replaceAll("[^", "[!"));

// Whether a folder's parts fit a pattern's, where `**` stands for any number of them.
function fits(pattern, parts) {
  let [at, star, from] = [0, -1, 0];
  for (let i = 0; i < parts.length; ) {
    if (at < pattern.length && pattern[at] === "**") [star, from] = [at++, i];
    else if (at < pattern.length && isNamed(parts[i], pattern[at])) [at, i] = [at + 1, i + 1];
    else if (star >= 0) [at, i] = [star + 1, ++from];
    else return false;
  }
  return pattern.slice(at).every((part) => part === "**");
}
// Tells whether these patterns take a folder in.
function coveredBy(patterns) {
  const reader = (all) => {
    const plain = new Set(all.filter((p) => !isGlob(p)));
    const globs = all.filter(isGlob).map((p) => p.split("/"));
    return (folder) => plain.has(folder) || globs.some((parts) => fits(parts, folder.split("/")));
  };
  const isIn = reader(patterns.filter((p) => !p.startsWith("!")));
  const isOut = reader(patterns.filter((p) => p.startsWith("!")).map((p) => p.slice(1)));
  return (folder) => isIn(folder) && !isOut(folder);
}

// 1,000 folders take the engine 1.4 s.
const MAX_LISTED = 1000;
const MAX_INSIDE = 200;

// The folders of a workspace's members, looked up on the disk level by level, and whether there were too many to look at. A package seldom
// holds another one, so fewer folders are looked at inside packages, and leaving some out there does not call the list cut.
async function memberFolders(root, patterns, io) {
  const found = new Set();
  const seen = new Set();
  const isCovered = coveredBy(patterns);
  let [listed, inside] = [0, 0];
  let isCut = false;
  const step = async ({ at, parts: [part, ...rest], isInside }) => {
    if (part === undefined) {
      if (at && isCovered(at.slice(1))) found.add(at);
      return [];
    }
    if (part === ".") return [{ at, parts: rest, isInside }];
    if (!isGlob(part)) return [{ at: `${at}/${part}`, parts: rest, isInside }];
    if (isInside ? ++inside > MAX_INSIDE : ++listed > MAX_LISTED) {
      isCut ||= !isInside;
      return [];
    }
    const entries = await io.entries(root + at);
    const folders = entries.filter(({ name, kind }) => kind === "dir" && name !== "node_modules" && !name.startsWith(".")).map(({ name }) => name);
    if (part !== "**") return folders.filter((name) => isNamed(name, part)).map((name) => ({ at: `${at}/${name}`, parts: rest, isInside }));
    const isPackage = at !== "" && entries.some(({ name }) => name === "package.json");
    return [...(rest.length || isPackage ? [{ at, parts: rest, isInside }] : []), ...folders.map((name) => ({ at: `${at}/${name}`, parts: [part, ...rest], isInside: isInside || isPackage }))];
  };
  let level = patterns.filter((p) => !p.startsWith("!")).map((p) => ({ at: "", parts: p.split("/"), isInside: false }));
  while (level.length) {
    const fresh = level.filter(({ at, parts }) => {
      const key = `${at}\n${parts.join("/")}`;
      return !seen.has(key) && seen.add(key);
    });
    level = (await Promise.all(fresh.map(step))).flat();
  }
  return { folders: [...found].map((at) => root + at), isCut };
}

// The patterns of the folders under `root` that its workspace takes in, or undefined where it is none.
async function membersOf(root, program, read) {
  if (program === "pnpm") return tidied(listedIn((await read(`${root}/pnpm-workspace.yaml`)) ?? ""));
  // A uv project below a workspace is a member unless the workspace says otherwise.
  if (program === "uv") return (await read(`${root}/pyproject.toml`))?.includes("[tool.uv.workspace]") ? ["**"] : undefined;
  const patterns = isPython(program) ? undefined : workspacesOf(await read(`${root}/package.json`));
  return Array.isArray(patterns) ? tidied(patterns) : undefined;
}

const readerOf = (io) => async (path) => {
  const bytes = await io.bytes(path);
  return bytes && new TextDecoder().decode(bytes);
};
const PYTHON_FILES = { uv: "pyproject.toml", poetry: "pyproject.toml", pdm: "pyproject.toml", pipenv: "Pipfile" };
const isPython = (program) => program in PYTHON_FILES;

// The nearest project above `dir`: the text of its manifest, its folders from the root of its workspace down, and the workspace's patterns.
async function projectNear(dir, program, read) {
  for (const at of upward(dir)) {
    const file = `${at}/${PYTHON_FILES[program] ?? "package.json"}`;
    const manifest = await read(file);
    if (manifest === undefined) continue;
    const folders = [at];
    let patterns = await membersOf(at, program, read);
    for (const root of upward(at.slice(0, Math.max(0, at.lastIndexOf("/"))))) {
      const members = await membersOf(root, program, read);
      if (!members || !coveredBy(members)(at.slice(root.length + 1))) continue;
      folders.unshift(root);
      patterns = members;
    }
    return { file, folders, patterns };
  }
  return undefined;
}

// The folders a project's settings lie in, from the root of its workspace down.
export const projectFolders = async (dir, program, io) => (await projectNear(dir, program, readerOf(io)))?.folders ?? [dir];

// The texts of all manifests of an npm workspace, or of the one project, and whether some were left out.
async function manifestsOf({ folders, patterns }, io) {
  const members = patterns?.length ? await memberFolders(folders[0], patterns, io) : { folders: [], isCut: false };
  const texts = await Promise.all([...new Set([...folders, ...members.folders])].map((folder) => readerOf(io)(`${folder}/package.json`)));
  return { manifests: texts.filter(Boolean), isCut: members.isCut };
}

// What a manifest calls itself. One left in the middle of a merge can hold several names.
export function namesIn(manifest) {
  try {
    return [JSON.parse(manifest)?.name];
  } catch {
    return [...manifest.matchAll(/"name"\s*:\s*"([^"]+)"/g)].map(([, name]) => name);
  }
}

// The names of the packages that lie in the same npm workspace as `dir`, or none where it is in no workspace.
export async function membersNear(dir, program, io) {
  const read = readerOf(io);
  const project = await projectNear(dir, program, read);
  if (program === "uv") {
    if (!project?.patterns) return [];
    const [root] = project.folders;
    const tables = async (at) => readToml((await read(`${at}/pyproject.toml`)) ?? "");
    const { members = [], exclude = [] } = (await tables(root)).tool?.uv?.workspace ?? {};
    const { folders } = await memberFolders(root, tidied([...members, ...[exclude].flat().map((pattern) => `!${pattern}`)]), io);
    return (await Promise.all([root, ...folders].map(tables))).map(({ project: own }) => own?.name).filter((name) => typeof name === "string");
  }
  return project?.patterns?.length ? (await manifestsOf(project, io)).manifests.flatMap(namesIn) : [];
}

// The project that an install in `dir` works on: the path of its manifest, and where there is a lock file, its path and the releases it pins, or no
// releases where it cannot be read. A workspace's lock lies at its root, and an npm install there takes what every member asks for: `manifests` holds
// the texts of all their manifests, `isCut` says that some were left out, and `members` holds the names that the lock knows them by.
export async function projectAt(dir, program, io) {
  const read = readerOf(io);
  const near = await projectNear(dir, program, read);
  if (!near) return undefined;
  const project = { file: near.file, members: [], ...(isPython(program) ? { manifests: [], isCut: false } : await manifestsOf(near, io)) };
  for (const folder of near.folders)
    for (const name of TAKEN[program]) {
      const text = await read(`${folder}/${name}`);
      // An empty yarn.lock only marks a project's root.
      if (!text?.trim()) continue;
      const releases = releasesIn(name, text);
      return { ...project, lock: `${folder}/${name}`, lockText: text, releases: releases?.filter((one) => !one.isMember), members: releases?.filter((one) => one.isMember).map((one) => one.name) ?? [] };
    }
  return project;
}
