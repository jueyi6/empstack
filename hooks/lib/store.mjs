import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function stateRoot(env = process.env) {
  return env.EMPSTACK_STATE_DIR || env.CLAUDE_PLUGIN_DATA || join(tmpdir(), "empstack");
}

export const segment = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_") || "_";

function writeAtomic(dir, file, value) {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${file}.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, join(dir, file));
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
      writeAtomic(factDir(kind, key), `${segment(id)}.json`, value);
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
      writeAtomic(dir, `${segment(name)}.json`, value);
    },
  };
}
