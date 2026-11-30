import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

export function stateRoot(env = process.env) {
  return env.EMPSTACK_STATE_DIR || env.CLAUDE_PLUGIN_DATA || join(tmpdir(), "empstack");
}

export const segment = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_") || "_";

// On Windows, a rename onto a file fails with EPERM while another process
// renames onto it, as the hooks of parallel tool calls do. It is tried again
// for up to a second.
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const RETRY_MS = 1000;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function rename(from, to) {
  const end = Date.now() + RETRY_MS;
  for (let tries = 1; ; tries++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (!BUSY.has(error.code) || Date.now() > end) throw error;
      pause(Math.min(tries * 2, 20));
    }
  }
}

// A reader sees the old file or the new one, never half of one, and a failed
// write leaves no temp file behind.
export function writeJson(file, value, space) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(value, null, space) + (space ? "\n" : ""));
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

// Claude Code deletes a transcript after 30 days by default (cleanupPeriodDays),
// so a session folder that no hook has written to for that long is removed.
// Each prompt saves the session's cycle doc, which moves the folder's mtime.
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export function pruneSessions(keepId, env = process.env, now = Date.now()) {
  const root = join(stateRoot(env), "sessions");
  let names;
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    const dir = join(root, name);
    try {
      if (name !== segment(keepId) && now - statSync(dir).mtimeMs > KEEP_MS) rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

export function openStore(sessionId, env = process.env) {
  const dir = join(stateRoot(env), "sessions", segment(sessionId));
  const factDir = (kind, key) => join(dir, "facts", segment(kind), segment(key));
  return {
    dir,
    fact(kind, key, id, value) {
      writeJson(join(factDir(kind, key), `${segment(id)}.json`), value);
    },
    hasFacts(kind) {
      return existsSync(join(dir, "facts", segment(kind)));
    },
    // True for the first caller with this id only, even when hooks run at the same time.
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
      return readJson(join(dir, `${segment(name)}.json`));
    },
    save(name, value) {
      writeJson(join(dir, `${segment(name)}.json`), value);
    },
  };
}
