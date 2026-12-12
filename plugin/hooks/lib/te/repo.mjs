// plugin/repos.py and paths.py: which repository's state a session belongs to.
import { resolvePath, sha1 } from "../identity.mjs";
import { json } from "../lines.mjs";
import { inside, isAbsolute, parent } from "../paths.mjs";

export const safe = (text) => String(text || "unknown").replace(/[^A-Za-z0-9._-]/gu, "_").slice(0, 200) || "unknown";

const pinFile = (home, sid) => `${home}/sessions/claude/${sid}.json`;
const HOPS = 8;

// The repository the session's first hook pinned it to, or undefined. A merge of that repository's state made after the pin is followed.
export async function pinned(home, sid, io) {
  const doc = json(await io.read(pinFile(home, sid)));
  if (!doc?.key || !doc.root) return;
  const { root, key, label = "", remote = "", how = "" } = doc;
  if (await io.exists(`${home}/repos/${key}`)) return { root, key, label, remote, how };
  const redirects = json(await io.read(`${home}/index.json`))?.redirects ?? {};
  let to = key;
  for (let hop = 0; hop < HOPS && redirects[to] && (Number(redirects[to].at) || 0) >= (Number(doc.at) || 0); hop++) to = redirects[to].to;
  return { root, key: to || key, label, remote, how };
}

export const pin = (home, sid, repo, cwd, io) => io.replace(pinFile(home, sid), JSON.stringify({ ...repo, cwd, at: Date.now() / 1000 }, null, 2));

const name = (path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1);
const real = async (path, io) => (await io.realPath(path)) ?? path;
const same = (a, b) => resolvePath("", a) === resolvePath("", b);
const joined = (dir, path) => resolvePath(dir, path);

// The folder a `.git` FILE (a linked worktree, a submodule) points at.
async function gitdirOf(dot, io) {
  const line = (await io.read(dot))?.trim();
  if (!line?.startsWith("gitdir:")) return;
  return joined(parent(dot), line.slice("gitdir:".length).trim());
}

// As git takes it: an empty `.git` folder, left by a tool or an undone `git init`, makes no checkout.
async function isGitEntry(dot, io) {
  if (await io.exists(`${dot}/HEAD`)) return true;
  const gitdir = await gitdirOf(dot, io);
  return gitdir !== undefined && io.exists(gitdir);
}

// The nearest checkout at or above `start`. The home folder, as a checkout of its own, is not that of every project below it.
async function checkoutOf(start, env, io) {
  const ceilings = (env.GIT_CEILING_DIRECTORIES ?? "").split((await io.isWindows()) ? ";" : ":").filter(Boolean);
  const home = env.HOME || env.USERPROFILE;
  const realHome = home && (await real(home, io));
  for (let dir = start; ; ) {
    if (await isGitEntry(inside(dir, ".git"), io)) return dir;
    const up = parent(dir);
    if (up === dir || ceilings.some((ceiling) => same(ceiling, up)) || (realHome && (await real(up, io)) === realHome)) return;
    dir = up;
  }
}

// The git folder that holds `config`: a linked worktree's `commondir` points back at its clone's.
async function commonDir(root, io) {
  const dot = inside(root, ".git");
  const gitdir = await gitdirOf(dot, io);
  if (!gitdir) return (await io.exists(dot)) ? dot : undefined;
  const common = (await io.read(`${gitdir}/commondir`))?.trim();
  return common ? joined(gitdir, common) : gitdir;
}

async function originUrl(gitdir, io) {
  const remotes = new Map();
  let current;
  for (const line of ((gitdir && (await io.read(`${gitdir}/config`))) ?? "").split(/\r?\n/)) {
    const section = /^\s*\[remote\s+"([^"]+)"\]\s*$/.exec(line);
    if (section || /^\s*\[/.test(line)) {
      current = section?.[1];
      continue;
    }
    const url = /^\s*url\s*=\s*(\S+)\s*$/.exec(line)?.[1];
    if (current && url && !remotes.has(current)) remotes.set(current, url);
  }
  return remotes.get("origin") ?? remotes.values().next().value;
}

// `git@github.com:Owner/Repo.git` and `https://github.com/owner/repo` become one spelling.
export function normalRemote(url) {
  const text = (url ?? "").trim();
  const scheme = /^[a-z+]+:\/\//.exec(text)?.[0] ?? "";
  let rest = text.slice(scheme.length).replace(/^[^@/]+@/, "").replace(/\\/g, "/").replace(/\/+/g, "/");
  // `host:port/...` only after a scheme: in git's `host:owner/repo` the path may start with a digit.
  const hasPath = scheme ? /^[^/]+:[^/\d]/ : /^[^/]+:[^/]/;
  if (!/^[a-zA-Z]:\//.test(rest) && hasPath.test(rest)) rest = rest.replace(":", "/");
  return rest.replace(/\/+$/, "").replace(/\.git$/, "").toLowerCase();
}

const slug = (text) => (text || "repo").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "repo";
const keyOf = async (text, canon) => `${slug(text)}-${(await sha1(canon)).slice(0, 10)}`;

// One repository has one key however it is checked out: its `origin`, else the real path of its main checkout, else the folder itself.
// $TOKENECONOMIZER_REPO names the remote where git names none.
export async function identity(cwd, env, io) {
  const found = await checkoutOf(cwd, env, io);
  const root = found ?? cwd;
  const gitdir = found && (await commonDir(root, io));
  const remote = normalRemote(await originUrl(gitdir, io)) || normalRemote(env.TOKENECONOMIZER_REPO);
  if (remote) return { root, key: await keyOf(remote.split("/").at(-1), remote), label: remote.split("/").slice(-2).join("/"), remote, how: "remote" };
  const main = !gitdir ? root : name(gitdir) === ".git" ? parent(gitdir) : gitdir;
  return { root, key: await keyOf(name(main), await real(main, io)), label: name(main) || "repo", remote: "", how: found ? "path" : "dir" };
}

// Whether the checkout's state is still filed under another key: an older one of its folder or remote, or the one it had when it was last seen.
export async function isElsewhere(home, { root, key }, io) {
  if (await io.exists(`${home}/repos/${key}`)) return false;
  const others = (await io.list(`${home}/repos`)).map((entry) => entry.name);
  if (others.some((other) => other.endsWith(key.slice(key.lastIndexOf("-"))))) return true;
  const before = others.length ? json(await io.read(`${home}/index.json`))?.checkouts?.[await real(root, io)]?.key : undefined;
  return before !== undefined && others.includes(before);
}
