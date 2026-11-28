import { createHash } from "node:crypto";
import { resolve } from "node:path";

export function agentKey(input) {
  return input.agent_id || "main";
}

const PATH_KEYS = new Set(["file_path", "notebook_path", "path"]);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = canonical(value[k]);
    return out;
  }
  return value;
}

// Two calls with the same signature do the same thing. The model rewrites
// `description` on every retry, so it is left out.
export function callSignature(toolName, toolInput, cwd) {
  const name = String(toolName).replace(/^mcp__.+?__/, "");
  const input = {};
  for (const [k, v] of Object.entries(toolInput ?? {})) {
    if (k === "description") continue;
    input[k] = PATH_KEYS.has(k) && typeof v === "string" && cwd ? resolve(cwd, v) : v;
  }
  return createHash("sha1").update(JSON.stringify([name, canonical(input)])).digest("hex");
}
