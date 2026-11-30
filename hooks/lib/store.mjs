import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

export function stateRoot(env = process.env) {
  return env.EMPSTACK_STATE_DIR || env.CLAUDE_PLUGIN_DATA || join(tmpdir(), "empstack");
}

export const segment = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_") || "_";

// On Windows, a rename onto a file fails with EPERM while another process
// renames onto it, as the hooks of parallel tool calls do. It is tried again.
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function rename(from, to) {
  for (let tries = 1; ; tries++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (!BUSY.has(error.code) || tries === 10) throw error;
      pause(tries * 2);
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
