// The project a bare install works on, and the releases its lock file pins. Read as plain text: the hooks ship with no YAML or TOML reader.
import { spread } from "./shell-commands.mjs";

export function* upward(dir) {
  for (let at = dir; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) yield at;
}

// Each reader gives a release as `{ name, version, url }`, with the address it comes from where the lock names one, or undefined for a format it
// does not know. What no registry serves (a folder, a repository) is left out.
function npmLock(text) {
  const { packages, dependencies, lockfileVersion = 1 } = JSON.parse(text);
  if (packages)
    return Object.entries(packages)
      .filter(([path, p]) => path.includes("node_modules/") && p.version && !p.link)
      .map(([path, p]) => ({ name: p.name ?? path.split("node_modules/").at(-1), version: p.version, url: p.resolved }));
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
};
// The locks a manager takes, first the one it prefers. Without a lock of its own Bun takes over another's.
const TAKEN = {
  npm: ["npm-shrinkwrap.json", "package-lock.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"],
  uv: ["uv.lock"],
  poetry: ["poetry.lock"],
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

const tidied = (patterns) => patterns.flatMap(spread).map((pattern) => pattern.replace(/^(!?)(?:\.\/)+/, "$1").replace(/\/+$/, ""));
const patternOf = (part) => new RegExp(`^${part.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*\*\/?|\*/g, (stars) => (stars === "*" ? "[^/]*" : ".*"))}$`);

function isCovered(folder, patterns) {
  const matches = (pattern) => patternOf(pattern).test(folder);
  return patterns.some((p) => !p.startsWith("!") && matches(p)) && !patterns.some((p) => p.startsWith("!") && matches(p.slice(1)));
}

const MAX_LISTED = 1000;

// The folders of a workspace's members, looked up on the disk, and whether there were too many to look at.
async function memberFolders(root, patterns, io) {
  const found = new Set();
  let listed = 0;
  const foldersIn = async (at) => {
    if (++listed > MAX_LISTED) return [];
    const entries = await io.entries(root + at);
    return entries.filter(({ name, kind }) => kind === "dir" && name !== "node_modules" && !name.startsWith(".")).map(({ name }) => `${at}/${name}`);
  };
  const go = async (at, [part, ...rest]) => {
    if (part === undefined) {
      if (at && isCovered(at.slice(1), patterns)) found.add(at);
    } else if (part === "**") {
      await Promise.all([go(at, rest), foldersIn(at).then((all) => Promise.all(all.map((one) => go(one, [part, ...rest]))))]);
    } else if (part.includes("*")) {
      const pattern = patternOf(part);
      await foldersIn(at).then((all) => Promise.all(all.filter((one) => pattern.test(one.slice(at.length + 1))).map((one) => go(one, rest))));
    } else await go(part === "." ? at : `${at}/${part}`, rest);
  };
  await Promise.all(patterns.filter((p) => !p.startsWith("!")).map((p) => go("", p.split("/"))));
  return { folders: [...found].map((at) => root + at), isCut: listed > MAX_LISTED };
}

// The patterns of the folders under `root` that its workspace takes in, or undefined where it is none.
async function membersOf(root, program, read) {
  if (program === "pnpm") return tidied(listedIn((await read(`${root}/pnpm-workspace.yaml`)) ?? ""));
  // A uv project below a workspace is a member unless the workspace says otherwise.
  if (program === "uv") return (await read(`${root}/pyproject.toml`))?.includes("[tool.uv.workspace]") ? ["**"] : undefined;
  const patterns = program === "poetry" ? undefined : workspacesOf(await read(`${root}/package.json`));
  return Array.isArray(patterns) ? tidied(patterns) : undefined;
}

// The project that an install in `dir` works on: the path and text of its manifest, and where there is a lock file, its path and the releases it
// pins, or no releases where it cannot be read. A workspace's lock lies at its root, and an npm install there takes what every member asks for:
// `manifests` holds the texts of all their manifests, and `isCut` says that some were left out.
export async function projectAt(dir, program, io) {
  const read = async (path) => {
    const bytes = await io.bytes(path);
    return bytes && new TextDecoder().decode(bytes);
  };
  for (const at of upward(dir)) {
    const file = `${at}/${program === "uv" || program === "poetry" ? "pyproject.toml" : "package.json"}`;
    const manifest = await read(file);
    if (manifest === undefined) continue;
    const folders = [at];
    let patterns = await membersOf(at, program, read);
    for (const root of upward(at.slice(0, Math.max(0, at.lastIndexOf("/"))))) {
      const members = await membersOf(root, program, read);
      if (!members || !isCovered(at.slice(root.length + 1), members)) continue;
      folders.unshift(root);
      patterns = members;
    }
    const isNpm = file.endsWith(".json");
    const members = isNpm && patterns?.length ? await memberFolders(folders[0], patterns, io) : { folders: [], isCut: false };
    const manifests = isNpm ? (await Promise.all([...new Set([...folders, ...members.folders])].map((folder) => read(`${folder}/package.json`)))).filter(Boolean) : [];
    const project = { file, manifests, isCut: members.isCut };
    for (const folder of folders)
      for (const name of TAKEN[program]) {
        const text = await read(`${folder}/${name}`);
        // An empty yarn.lock only marks a project's root.
        if (text?.trim()) return { ...project, lock: `${folder}/${name}`, lockText: text, releases: releasesIn(name, text) };
      }
    return project;
  }
  return undefined;
}
