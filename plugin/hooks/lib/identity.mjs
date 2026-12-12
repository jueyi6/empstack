export function agentKey(input) {
  return input.agent_id || "main";
}

const PATH_KEYS = new Set(["file_path", "notebook_path", "path"]);

export function resolvePath(cwd, path) {
  const full = /^([A-Za-z]:)?[\\/]/.test(path) ? path : `${cwd}/${path}`;
  const [, drive = "", rest] = /^([A-Za-z]:)?(.*)$/s.exec(full.replace(/\\/g, "/"));
  const parts = [];
  for (const part of rest.split("/"))
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  return `${drive}/${parts.join("/")}`;
}

// JSON data with every object's keys in order.
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  return value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
}

export async function sha1(text) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// The model rewrites `description` on every retry.
export function callSignature(toolName, toolInput, cwd) {
  const name = String(toolName).replace(/^mcp__.+?__/, "");
  const input = {};
  for (const [k, v] of Object.entries(toolInput ?? {})) {
    if (k === "description") continue;
    input[k] = PATH_KEYS.has(k) && typeof v === "string" && cwd ? resolvePath(cwd, v) : v;
  }
  return sha1(JSON.stringify([name, canonical(input)]));
}

export const failKey = async (input) => `${agentKey(input)}-${await callSignature(input.tool_name, input.tool_input, input.cwd)}`;
