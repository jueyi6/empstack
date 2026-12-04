import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { docName, factParts, segment, sessionParts } from "./layout.mjs";

export function stateRoot(env = process.env) {
  return env.EMPSTACK_STATE_DIR || env.CLAUDE_PLUGIN_DATA || join(tmpdir(), "empstack");
}

// On Windows a rename onto a file fails with EPERM while another process renames onto or reads it. Retried up to a second, until it lands or another writer's file does (the later one):
// waiting for this one starved a writer under load.
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const RETRY_MS = 1000;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const fileId = (path) => statSync(path, { bigint: true, throwIfNoEntry: false })?.ino;

function rename(from, to) {
  const end = Date.now() + RETRY_MS;
  let held;
  for (let tries = 1; ; tries++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (!BUSY.has(error.code)) throw error;
      const id = fileId(to);
      if (tries === 1) held = id;
      else if (id !== held) return rmSync(from, { force: true });
      if (Date.now() > end) throw error;
      pause(Math.min(tries * 2, 20));
    }
  }
}

export function writeJson(file, value, space) {
  writeText(file, JSON.stringify(value, null, space) + (space ? "\n" : ""));
}

export function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
  writeFileSync(tmp, text);
  try {
    rename(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

export function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

// Claude Code deletes a transcript after 30 days (cleanupPeriodDays), so state no hook wrote to for that long goes: session folders and compaction digests.
// Runs at session start at most daily, by a marker's mtime.
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;

export function pruneState(keepId, env = process.env, now = Date.now()) {
  const root = stateRoot(env);
  const marker = join(root, "pruned");
  try {
    if (now - statSync(marker).mtimeMs < DAY_MS) return;
  } catch {}
  try {
    writeFileSync(marker, "");
  } catch {
    return;
  }
  pruneOld(join(root, "sessions"), now, segment(keepId));
  let projects = [];
  try {
    projects = readdirSync(join(root, "digests"));
  } catch {}
  for (const project of projects) {
    const dir = join(root, "digests", project);
    pruneOld(dir, now);
    try {
      rmdirSync(dir);
    } catch {}
  }
}

function pruneOld(dir, now, keep) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    try {
      if (name !== keep && now - statSync(path).mtimeMs > KEEP_MS) rmSync(path, { recursive: true, force: true });
    } catch {}
  }
}

export function openStore(sessionId, env = process.env) {
  const dir = join(stateRoot(env), ...sessionParts(sessionId));
  const factDir = (kind, key) => join(dir, ...factParts(kind, key));
  return {
    dir,
    fact(kind, key, id, value) {
      writeJson(join(factDir(kind, key), docName(id)), value);
    },
    hasFacts(kind) {
      return existsSync(join(dir, ...factParts(kind)));
    },
    claim(kind, id) {
      const d = join(dir, "claims", segment(kind));
      mkdirSync(d, { recursive: true });
      try {
        writeFileSync(join(d, segment(id)), "", { flag: "wx" });
        return true;
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
    },
    facts(kind, key) {
      const d = factDir(kind, key);
      let names;
      try {
        names = readdirSync(d);
      } catch {
        return [];
      }
      return names
        .filter((n) => n.endsWith(".json") && !n.startsWith("."))
        .sort()
        .map((n) => readJson(join(d, n)))
        .filter((v) => v !== undefined);
    },
    doc(name) {
      return readJson(join(dir, docName(name)));
    },
    save(name, value) {
      writeJson(join(dir, docName(name)), value);
    },
  };
}
