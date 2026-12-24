// The project a bare install works on, and the releases its lock file pins. Read as plain text: the hooks ship with no YAML or TOML reader.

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
      url: new URLSearchParams(bound).get("__archiveUrl") ?? undefined,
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

const LOCKS = {
  "npm-shrinkwrap.json": npmLock,
  "package-lock.json": npmLock,
  "pnpm-lock.yaml": pnpmLock,
  "yarn.lock": yarnLock,
  "bun.lock": bunLock,
  // Bun's older, binary lock.
  "bun.lockb": () => undefined,
};
// The locks a manager takes, first the one it prefers. Without a lock of its own Bun takes over another's.
const TAKEN = {
  npm: ["npm-shrinkwrap.json", "package-lock.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"],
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

const listedIn = (yaml) => [...(yaml.split(/^packages:.*$/m)[1]?.split(/^[^\s#-]/m)[0] ?? "").matchAll(/^\s*-\s*['"]?([^'"#\s]+)/gm)].map(([, pattern]) => pattern);

function isCovered(folder, patterns) {
  const matches = (pattern) => {
    const source = pattern
      .replace(/^\.\/|\/+$/g, "")
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*\/?|\*/g, (stars) => (stars === "*" ? "[^/]*" : ".*"));
    return new RegExp(`^${source}$`).test(folder);
  };
  return patterns.some((p) => !p.startsWith("!") && matches(p)) && !patterns.some((p) => p.startsWith("!") && matches(p.slice(1)));
}

// The project that an install in `dir` works on: its package.json's text, and where there is a lock file, its path and the releases it pins, or
// no releases where it cannot be read. A workspace's lock lies at its root.
export async function projectAt(dir, program, io) {
  const read = async (path) => {
    const bytes = await io.bytes(path);
    return bytes && new TextDecoder().decode(bytes);
  };
  for (const at of upward(dir)) {
    const manifest = await read(`${at}/package.json`);
    if (manifest === undefined) continue;
    const folders = [at];
    for (const root of upward(at.slice(0, Math.max(0, at.lastIndexOf("/"))))) {
      const patterns = program === "pnpm" ? listedIn((await read(`${root}/pnpm-workspace.yaml`)) ?? "") : workspacesOf(await read(`${root}/package.json`));
      if (patterns && isCovered(at.slice(root.length + 1), patterns)) folders.unshift(root);
    }
    for (const folder of folders)
      for (const file of TAKEN[program]) {
        const text = await read(`${folder}/${file}`);
        // An empty yarn.lock only marks a project's root.
        if (text?.trim()) return { manifest, lock: `${folder}/${file}`, releases: releasesIn(file, text), isWorkspace: folders.length > 1 || workspacesOf(manifest) !== undefined };
      }
    return { manifest };
  }
  return undefined;
}
