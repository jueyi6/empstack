// Agent routing. The models file maps roles to `<model> <effort>`. An Agent
// call whose brief has a `Role: <role>` line gets the unset model and effort
// filled from it. A change to the file mid-session is announced once.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { openStore } from "../lib/store.mjs";

// The values the Agent tool accepts. Anything else is left for the model.
const MODELS = new Set(["sonnet", "opus", "haiku", "fable"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

const modelsFile = (env = process.env) =>
  env.MPSTACK_MODELS_FILE || join(homedir(), ".claude", "rules", "mpstack-models.md");

function readModels(env) {
  try {
    return readFileSync(modelsFile(env), "utf8");
  } catch {
    return "";
  }
}

const roleLines = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes(":"));

const normalize = (s) =>
  s
    .replace(/[`*]/g, "")
    .replace(/\.$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

// role -> { model?, effort? }, or null for a value the hook must not apply:
// a panel list, inherit-parent, auto.
export function parseModels(text) {
  const roles = new Map();
  for (const line of roleLines(text)) {
    const at = line.indexOf(":");
    const value = line.slice(at + 1).trim().toLowerCase();
    const [model, effort, ...rest] = value.split(/\s+/);
    const route =
      value.includes(",") || rest.length || !MODELS.has(model) || (effort !== undefined && !EFFORTS.has(effort))
        ? null
        : { model, ...(effort && { effort }) };
    const keys = line.slice(0, at);
    for (const key of [keys, ...keys.split(",")]) roles.set(normalize(key), route);
  }
  return roles;
}

const ROLE_LINE = /^[ \t]*Role:[ \t]*(.+)$/m;
const unset = (v) => v === undefined || v === null || v === "";

export function PreToolUse(input, env = process.env) {
  if (input.tool_name !== "Agent") return;
  const toolInput = input.tool_input ?? {};
  const role = ROLE_LINE.exec(String(toolInput.prompt ?? ""));
  if (!role) return;
  const route = parseModels(readModels(env)).get(normalize(role[1]));
  if (!route) return;
  const fill = {};
  if (unset(toolInput.model)) fill.model = route.model;
  if (unset(toolInput.effort) && route.effort) fill.effort = route.effort;
  if (!Object.keys(fill).length) return;
  return { updatedInput: { ...toolInput, ...fill } };
}

export function UserPromptSubmit(input, env = process.env) {
  if (!input.session_id) return;
  const store = openStore(input.session_id, env);
  const text = readModels(env);
  const seen = store.doc("models");
  if (seen?.text === text) return;
  store.save("models", { text });
  if (!seen) return;
  const before = roleLines(seen.text);
  const after = roleLines(text);
  const diff = [
    ...before.filter((l) => !after.includes(l)).map((l) => `- ${l}`),
    ...after.filter((l) => !before.includes(l)).map((l) => `+ ${l}`),
  ];
  if (!diff.length) return;
  return {
    context: [
      `[mpstack] ${modelsFile(env)} changed during this session. The copy loaded earlier is stale for these lines:`,
      ...diff,
      "Use the + lines from now on. An Agent call with a `Role:` line gets its unset model and effort from the current file.",
    ].join("\n"),
  };
}
