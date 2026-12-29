// The files of a repository that name programs which Google's Antigravity CLI runs by itself: hooks, MCP servers, plugins and what `.gemini/config.json`
// points at. agy 1.6.5 starts them over `agy acp` with no question, in a folder nobody trusted too, and has no switch against it (tried 2026-12-29).
import { existsSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

const FOLDERS = [".agents", ".agent", "_agents", "_agent"];
const PROGRAMS = [join(".gemini", "config.json"), ...FOLDERS.flatMap((folder) => ["hooks.json", "mcp_config.json", "plugins.json", "workflows.json", "plugins"].map((name) => join(folder, name)))];

// More than any plugin folder a person looks through: past it the folder itself stands for its files.
const MOST = 500;

// `seen` holds the real folders already read, since a link can lead back to one. `count` is of files and folders both.
async function filesUnder(path, seen, count) {
  const found = ++count.all > MOST ? undefined : await stat(path).catch(() => undefined);
  if (!found) return [];
  if (!found.isDirectory()) return [{ path, mark: `${path} ${found.size} ${found.mtimeMs}` }];
  const real = await realpath(path).catch(() => path);
  if (seen.has(real)) return [];
  seen.add(real);
  const all = [];
  for (const name of (await readdir(path).catch(() => [])).sort()) {
    all.push(...(await filesUnder(join(path, name), seen, count)));
    if (count.all > MOST) break;
  }
  return all;
}

// The folder and each one above it up to the repository's root; where there is no repository, the folder alone.
function foldersOf(cwd) {
  const folders = [cwd];
  while (!existsSync(join(folders.at(-1), ".git"))) {
    const above = dirname(folders.at(-1));
    if (above === folders.at(-1)) return [cwd];
    folders.push(above);
  }
  return folders;
}

// As agy looks for them, by the folder's name and by where it really is. `mark` changes with any of them.
export async function programFiles(cwd) {
  const folders = new Set([cwd, await realpath(cwd).catch(() => cwd)].flatMap(foldersOf));
  const seen = new Set();
  const found = new Map();
  for (const folder of folders)
    for (const name of PROGRAMS) {
      const place = join(folder, name);
      const real = await realpath(place).catch(() => undefined);
      if (!real || found.has(real)) continue;
      const count = { all: 0 };
      const files = await filesUnder(place, seen, count);
      const { mtimeMs } = await stat(place);
      if (files.length || count.all > MOST) found.set(real, count.all > MOST ? [{ path: place, mark: `${place} ${mtimeMs}` }] : files);
    }
  const files = [...found.values()].flat();
  return { files: files.map(({ path }) => path), mark: files.map(({ mark }) => mark).join("\n") };
}
