#!/usr/bin/env node
// Claude Code is an upstream too: empstack defers, rewrites and holds the engine's own text
// through hooks-module events and calls its API, so an engine update can stale a rewrite or
// break a call. This lists what changed since dev/ENGINE.json recorded the engine; port only that.
//   node dev/tools/engine-drift.mjs                 compare this engine with the record; exit 1 on any finding
//   node dev/tools/engine-drift.mjs --write         print the findings, then record this engine
//   node dev/tools/engine-drift.mjs --show <entrypoint> <key>   print one item's text from the last run
// Readings:
// - the request, per entrypoint (cli, and claude-desktop as the app's CLAUDE_CODE_ENTRYPOINT):
//   one live-check session (haiku at effort low, no user settings, plugins or MCP servers) with
//   a probe plugin that records each tool.describe, prompt.section and prompt.attachment text,
//   deferred tools included, and the transcript's record of the request for loaded tools'
//   schemas and the system text no section holds. An item is `<kind>:<name>` with its chars and
//   a hash of its text, this run's paths, ids, dates, account and OS replaced; a change is a new
//   hash or deferral. `← empstack` marks what empstack's hooks touch.
// - types: `claude plugin validate plugin` checks plugin/hooks against the engine's own
//   declarations; dev/types/engine-known-errors.txt lists the errors that do not matter.
// Not covered: MCP servers' text, and the desktop app's own tools and appended prompt.
// The record is one machine's: another machine's platform, shell or account shows as changes.
// Needs a signed-in claude CLI; each run costs about $0.02. A failed run exits 2 and keeps its scratch folder.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { defers } from "../../plugin/hooks/tools.ts";
import { knownErrors, unexcused } from "./hooks-typecheck.mjs";
import { baseEnv, forget, hostPath, session, transcriptOf, which } from "./live-check.mjs";
import { isMain, root } from "./measure.mjs";

export const RECORD = join(root, "dev", "ENGINE.json");
export const KNOWN = join(root, "dev", "types", "engine-known-errors.txt");
const CACHE = join(tmpdir(), "empstack-engine-drift");
const ENTRYPOINTS = { cli: {}, "claude-desktop": { CLAUDE_CODE_ENTRYPOINT: "claude-desktop" } };

export function normalize(text, places) {
  let out = text;
  for (const place of [...places].filter(Boolean).sort((a, b) => b.length - a.length))
    for (const spelling of new Set([place, place.replace(/\\/g, "/")])) out = out.split(spelling).join("<path>");
  return out
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "<date>")
    .replace(/\b\d{9,}\b/g, "<n>")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/(OS Version: ).*/g, "$1<os>");
}

const item = (text, places) => ({ chars: text.length, hash: createHash("sha256").update(normalize(text, places)).digest("hex").slice(0, 16) });

// A hook event fires once per request, so a name comes back with the same text; another text of it is `<name>#2`.
export function partsOf(records, shape) {
  const distinct = (kind) => {
    const seen = new Map();
    const out = [];
    for (const r of records.filter((r) => r[kind] !== undefined)) {
      const texts = seen.get(r[kind]) ?? seen.set(r[kind], []).get(r[kind]);
      if (texts.includes(r.text)) continue;
      texts.push(r.text);
      out.push({ name: texts.length === 1 ? r[kind] : `${r[kind]}#${texts.length}`, text: r.text });
    }
    return out;
  };
  const loaded = new Map(shape.tools.map((t) => [t.name, t]));
  const tools = new Map(records.filter((r) => r.tool).map((r) => [r.tool, { name: r.tool, description: r.text, deferred: r.deferred }]));
  for (const t of shape.tools) if (!tools.has(t.name)) tools.set(t.name, { name: t.name, description: t.description ?? "", deferred: !!t.defer_loading });
  return {
    sections: distinct("section"),
    attachments: distinct("attachment").map(({ name, text }) => ({ type: name, text })),
    tools: [...tools.values()].map((t) => (loaded.has(t.name) ? { ...t, schema: loaded.get(t.name).input_schema ?? {} } : t)),
    system: shape.system.map((b) => b.text).join("\n"),
  };
}

export function textsOf(parts) {
  const texts = {};
  for (const s of parts.sections) texts[`section:${s.name}`] = s.text;
  for (const a of parts.attachments) texts[`attachment:${a.type}`] = a.text;
  for (const t of parts.tools) texts[`tool:${t.name}`] = t.schema ? `${t.description}\n${JSON.stringify(t.schema)}` : t.description;
  let rest = parts.system;
  for (const s of parts.sections) rest = rest.replace(s.text, "");
  texts["system:rest"] = rest;
  return texts;
}

// A tool's chars are its description's, the part a hook can rewrite.
export function itemsOf(parts, places) {
  const items = Object.fromEntries(Object.entries(textsOf(parts)).map(([key, text]) => [key, item(text, places)]));
  for (const t of parts.tools) Object.assign(items[`tool:${t.name}`], { chars: t.description.length }, t.deferred && { deferred: true });
  return items;
}

export function compare(pinned, now) {
  const keys = (o) => Object.keys(o).sort();
  return {
    added: keys(now).filter((k) => !(k in pinned)),
    removed: keys(pinned).filter((k) => !(k in now)),
    changed: keys(now).filter((k) => k in pinned && (pinned[k].hash !== now[k].hash || !!pinned[k].deferred !== !!now[k].deferred)),
  };
}

// What empstack's hooks defer or rewrite: plugin/hooks/tools.ts, and module.tsx's prompt.attachment.
const REWRITTEN = new Set(["attachment:skill_listing", "attachment:mcp_instructions_delta"]);
export const touches = (key) =>
  REWRITTEN.has(key.replace(/#\d+$/, "")) || (key.startsWith("tool:") && (defers(key.slice(5)) || key.slice(5) === "SendUserFile"));

// A message's first sentence, its long types as '…': the engine's declarations spell a type out, so an added key or
// overload would otherwise turn a known error into a new one. An apostrophe inside a word opens no quote.
const gist = (message) => /^(?:(?<!\w)'[^']*'|[^'.]|(?<=\w)')*\.?/.exec(message)[0].replace(/(?<!\w)'[^']{60,}'/g, "'…'");

export function parseValidate(text) {
  const errors = [];
  let file;
  for (const line of text.split(/\r?\n/)) {
    const head = /^Validating hooks: (.+)$/.exec(line);
    if (head) file = basename(head[1].trim().replace(/\\/g, "/"));
    // The mark before "line" depends on the terminal: ❯, or > where it has no Unicode.
    const m = /^\s*(?:\S\s+)?line (\d+), column \d+: error (TS\d+): (.*)$/.exec(line);
    if (m && file) errors.push({ file, line: Number(m[1]), code: m[2], message: gist(m[3]) });
  }
  return errors;
}

export function validateErrors(r) {
  if (r.error) throw new Error(`claude plugin validate: ${r.error.message}`);
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (!/^Validating hooks: /m.test(output)) throw new Error(`claude plugin validate checked no hooks (exit ${r.status}): ${output.trim().slice(0, 300)}`);
  const errors = parseValidate(output);
  const printed = output.match(/: error TS\d+: /g)?.length ?? 0;
  if (printed !== errors.length) throw new Error(`claude plugin validate printed ${printed} type error(s) and this tool could read ${errors.length} of them; its output changed`);
  return errors;
}

export function findings(record, now, errors, known) {
  if (!record) return ["no record: run with --write once to start one"];
  const lines = [];
  if (record.version !== now.version) lines.push(`version: ${record.version} → ${now.version}`);
  for (const [name, { items }] of Object.entries(now.entrypoints)) {
    const pinned = record.entrypoints?.[name]?.items ?? {};
    const mark = (k) => (touches(k) ? "  ← empstack" : "");
    const { added, removed, changed } = compare(pinned, items);
    for (const k of added) lines.push(`${name} added: ${k} ${items[k].chars} chars${mark(k)}`);
    for (const k of removed) lines.push(`${name} removed: ${k}${mark(k)}`);
    for (const k of changed) lines.push(`${name} changed: ${k} ${pinned[k].chars} → ${items[k].chars} chars${mark(k)}`);
  }
  for (const e of unexcused(errors, known)) lines.push(`types: ${e.file}:${e.line} ${e.code} ${e.message}`);
  return lines;
}

const PROBE = (out) => `const OUT = ${JSON.stringify(out.replace(/\\/g, "/"))}
let n = 0
const keep = async ($: any, record: object) => { n += 1; await $.fs.write(\`\${OUT}/\${String(n).padStart(5, '0')}.json\`, JSON.stringify(record)) }
export const register = (on: any) => {
  on('tool.describe', async ($: any, e: any, next: any) => { const r = await next(e); await keep($, { tool: e.tool, text: String(r?.description ?? e.description ?? ''), deferred: !!(r?.isDeferred ?? e.isDeferred) }); return r })
  on('prompt.section', async ($: any, e: any, next: any) => { const r = await next(e); if (typeof r?.text === 'string' && r.text) await keep($, { section: e.name, text: r.text }); return r })
  on('prompt.attachment', async ($: any, e: any, next: any) => { const r = await next(e); if (typeof r?.text === 'string' && r.text) await keep($, { attachment: e.type, text: r.text }); return r })
}
`;

function probePlugin(dir, out) {
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
  mkdirSync(join(dir, "hooks"), { recursive: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "engine-drift-probe", version: "0.0.0" }));
  writeFileSync(join(dir, "hooks", "hooks.json"), JSON.stringify({ modules: ["./register.ts"] }));
  writeFileSync(join(dir, "hooks", "register.ts"), PROBE(out));
  return dir;
}

const jsonLines = (text) => text.split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

// A claude.cmd runs only through cmd.exe, which takes one command line: each argument quoted, as live-check's session() does.
function runClaude(ctx, args) {
  const options = { env: ctx.env, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26 };
  return /\.(cmd|bat)$/i.test(ctx.claude)
    ? spawnSync([`"${ctx.claude}"`, ...args.map((a) => `"${a}"`)].join(" "), [], { ...options, shell: true })
    : spawnSync(ctx.claude, args, options);
}

async function readEngine(ctx, name, env) {
  const out = join(ctx.scratch, name, "probe-out");
  const plugin = probePlugin(join(ctx.scratch, name, "probe"), out);
  const run = await session(ctx, name, { prompt: "Reply with the single word ok.", plugin, env });
  if (!run.result) throw new Error(`${name}: no result (exit ${run.code}) ${run.err.trim().slice(0, 300)}`);
  const transcript = jsonLines(transcriptOf(run.sessionId));
  const shape = transcript.find((e) => e.type === "api-request-shape")?.shape;
  if (!shape) throw new Error(`${name}: the transcript records no api-request-shape`);
  const usage = transcript.find((e) => e.type === "assistant" && e.message?.usage)?.message.usage ?? {};
  const parts = partsOf(readdirSync(out).sort().map((f) => JSON.parse(readFileSync(join(out, f), "utf8"))), shape);
  const places = [run.cwd, run.dir, ctx.scratch, claudeDir(), homedir(), tmpdir(), run.cwd.replace(/[^a-zA-Z0-9]/g, "-")];
  const tokens = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  return { tokens, items: itemsOf(parts, places), texts: textsOf(parts) };
}

async function check(ctx, write) {
  const version = /\d+\.\d+\.\d+/.exec(runClaude(ctx, ["--version"]).stdout ?? "")?.[0];
  if (!version) throw new Error("claude --version printed no version");
  const now = { version, recorded: new Date().toISOString().slice(0, 10), entrypoints: {} };
  const texts = {};
  for (const [name, env] of Object.entries(ENTRYPOINTS)) {
    const read = await readEngine(ctx, name, env);
    now.entrypoints[name] = { tokens: read.tokens, items: read.items };
    texts[name] = read.texts;
  }
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(join(CACHE, "last.json"), JSON.stringify(texts));
  const errors = validateErrors(runClaude(ctx, ["plugin", "validate", join(root, "plugin")]));
  const record = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : undefined;
  console.log(`Claude Code ${version}; recorded ${record ? `${record.version} on ${record.recorded}` : "none"}`);
  for (const [name, { tokens }] of Object.entries(now.entrypoints))
    console.log(`  ${name} first request: ${tokens} tokens${record?.entrypoints?.[name] ? ` (recorded ${record.entrypoints[name].tokens})` : ""}`);
  const found = findings(record, now, errors, knownErrors(KNOWN));
  for (const line of found) console.log(line);
  if (write) {
    writeFileSync(RECORD, `${JSON.stringify(now, null, 1)}\n`);
    console.log(`wrote ${RECORD}`);
    return 0;
  }
  console.log(found.length ? `\n${found.length} finding(s); --show <entrypoint> <key> prints an item` : "no change");
  return found.length ? 1 : 0;
}

async function main() {
  const { values, positionals } = parseArgs({ options: { write: { type: "boolean" }, show: { type: "boolean" } }, allowPositionals: true });
  if (values.show) {
    const [entrypoint, key] = positionals;
    const file = join(CACHE, "last.json");
    const texts = existsSync(file) ? JSON.parse(readFileSync(file, "utf8"))[entrypoint] : undefined;
    if (!texts?.[key]) { console.error(`no ${entrypoint} ${key} in the last run (${file})`); return 2; }
    console.log(texts[key]);
    return 0;
  }
  const path = hostPath();
  const claude = which("claude", path);
  if (!claude) { console.error("claude is not on PATH"); return 2; }
  const ctx = { claude, scratch: mkdtempSync(join(tmpdir(), "empstack-engine-drift-")), env: baseEnv(path) };
  try {
    const code = await check(ctx, values.write);
    forget(ctx.scratch);
    return code;
  } catch (e) {
    console.error(`${e.message}\nscratch folder kept: ${ctx.scratch}`);
    return 2;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main();
