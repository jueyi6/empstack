#!/usr/bin/env node
// Live check: real Claude Code sessions with this checkout as the plugin, run
// the way the person's own machine runs them, to catch what offline tests mock.
// Each session is `claude -p` on haiku at effort low, with the host's own PATH
// (on Windows the Machine and User Path from the registry: Git's cmd folder and
// no `sh`, unlike Git Bash's PATH), its own scratch EMPSTACK_STATE_DIR and
// TOKENECONOMIZER_HOME, EMPSTACK_DEBUG=1, no switches or language file, no
// user settings, no other plugins or MCP servers, and hook events in the stream.
//   node dev/tools/live-check.mjs                   checks a, b, c, d, f and g
//   node dev/tools/live-check.mjs --base <ref>      b compares the note with <ref>'s
//   node dev/tools/live-check.mjs --skill a,b       and e for those follow.jsonl lines
//   node dev/tools/live-check.mjs --follow          and e for every line
//   node dev/tools/live-check.mjs --installed       the installed plugin, not this checkout
//   --keep   keep the scratch folders (they are kept anyway when a check fails), with each
//            session's stream.jsonl, and Claude Code's transcripts of them; a clean run
//            removes both
// a  TokenEconomizer counted every tool call of the session, failed ones as failures, in a turn it
//    closed: <TE home>/repos/*/claude/sessions/<session>.json.
// b  the session-start note (the context of every SessionStart hook, as Claude Code's transcript
//    of the session has it) is there, and at most 10% longer than at --base, which runs one session from a
//    temporary `git worktree add` of <ref>; with no --base, at most NOTE_BUDGET characters.
// c  the hooks module ran in every session (its daily clean-up left its mark in the state folder), every command hook exits 0, and no
//    session's hook-errors.log has a line.
// d  the sessions change nothing in the plugin folder (no __pycache__, no state file): every
//    path, size and mtime is the same before and after. The plugin is a copy of this
//    checkout's plugin/ files (`git ls-files -co --exclude-standard -- plugin`), laid out as an install is, in a scratch folder whose name
//    has a space and Korean, as this checkout's has, so other work in the checkout during
//    the run neither changes what runs nor shows up here.
// e  for each dev/tools/routing/follow.jsonl line {skill, request, expect, files?}: the session
//    loaded the skill's file (a Read of it, a Skill call, or a /empstack:<skill> request),
//    and `expect`, a regex, matches the session's trace: one line per tool call
//    (`Read: <path>`, `Skill: <name>`, `Bash: <command>`, paths with forward slashes),
//    then `text: <final reply>`. `skill` is a skill folder (no-prose) or a file under
//    skills/ without .md (empstack/playbooks/eval). `files` seeds the session's folder.
//    --skill matches the whole name, its first or its last part.
// f  an MCP server in --mcp-config, wrapped as the mcp idle switch wraps one (node with
//    NODE_FLAGS, plugin/mcp-proxy/proxy.mjs, then a bare command name the proxy finds through
//    PATH and PATHEXT), answers a 15 MB tool result, and the result reaches the session.
// g  the line setup writes, "agent": "empstack:slim", here in a --settings file, runs the main
//    session as empstack:slim: the transcript of session a records that agent setting.
// --installed loads the copy that installed_plugins.json records for empstack@empstack
// (the one /reload-plugins refreshes) with --plugin-dir, so it runs under the same
// isolation. Loading it as installed would need --setting-sources user, which brings the
// person's settings, hooks, permissions and every other plugin along.
// Sessions run at once. The total cost comes from the stream's result events, about
// $0.02 for a run with --follow. Needs a signed-in claude CLI.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { json } from "../../plugin/hooks/lib/lines.mjs";
import { NODE_FLAGS } from "../../plugin/hooks/lib/mcp-idle.mjs";
import { safe } from "../../plugin/hooks/lib/te/repo.mjs";
import { isMain } from "./measure.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WIN = process.platform === "win32";
// Live sessions have auto memory on, so the note carries the memory rules that empstack:slim's prompt leaves out.
export const NOTE_BUDGET = 2000;
export const NOTE_GROWTH = 0.1;
const SESSION_TIMEOUT_MS = 300_000;
const SESSION_BUDGET_USD = "0.30";
// Claude Code's stdio MCP client drops a server that writes one message over 16 MB
// ("wrote >16MB to stdout without a JSON-RPC message boundary"), proxy or not, so the
// live call stays under it; proxy.test.mjs relays 20 MB without Claude Code.
const BIG_BYTES = 15_000_000;


export function parseRegPath(text) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/i.exec(line);
    if (m) return m[1];
  }
  return "";
}

// %NAME% expanded from `env`, names matched without case as Windows does. An
// unknown name stays as written.
export function expandEnv(text, env) {
  const keys = new Map(Object.keys(env).map((k) => [k.toLowerCase(), k]));
  return String(text).replace(/%([^%;]+)%/g, (whole, name) => {
    const key = keys.get(name.toLowerCase());
    return key === undefined ? whole : env[key];
  });
}

// A session's PATH as Windows builds it: Machine, then User, empty entries dropped.
export const joinPath = (machine, user, env) =>
  [machine, user].flatMap((p) => expandEnv(p, env).split(";")).map((p) => p.trim()).filter(Boolean).join(";");

const jsonLines = (text) => String(text).split("\n").flatMap((line) => json(line) ?? []);

export function parseStream(text) {
  const run = { hooks: [], calls: [], results: [], text: "", cost: 0, sessionId: undefined, slashCommands: [], mcpServers: [], result: undefined, apiCalls: 0, models: [], context: { last: 0, peak: 0 } };
  // Prompt tokens of each main-session API call, by response id, in call order.
  const messages = new Map();
  for (const e of jsonLines(text)) {
    run.sessionId ??= e.session_id;
    if (e.type === "system" && e.subtype === "init") {
      run.slashCommands = e.slash_commands ?? [];
      run.mcpServers = e.mcp_servers ?? [];
    }
    if (e.type === "system" && e.subtype === "hook_response")
      run.hooks.push({ event: e.hook_event, name: e.hook_name, exitCode: e.exit_code, outcome: e.outcome, stdout: e.stdout ?? e.output ?? "", stderr: e.stderr ?? "" });
    if (e.type === "assistant") {
      // A response streams one event per content block, each with the response's id; a subagent's carry its parent tool call.
      const u = e.message?.usage;
      if (!e.parent_tool_use_id && e.message?.id)
        messages.set(e.message.id, (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0));
      const model = e.message?.model;
      // The main session's; Claude Code writes an error of its own as a "<synthetic>" message.
      if (!e.parent_tool_use_id && model && model !== "<synthetic>" && !run.models.includes(model)) run.models.push(model);
      for (const b of e.message?.content ?? []) if (b.type === "tool_use") run.calls.push({ id: b.id, name: b.name, input: b.input ?? {} });
    }
    if (e.type === "user" && Array.isArray(e.message?.content))
      for (const b of e.message.content)
        if (b.type === "tool_result") {
          const content = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
          run.results.push({ id: b.tool_use_id, isError: b.is_error === true, content, raw: e.tool_use_result });
        }
    if (e.type === "result") {
      run.result = e;
      run.cost += e.total_cost_usd ?? 0;
      run.text = typeof e.result === "string" ? e.result : run.text;
    }
  }
  run.apiCalls = messages.size;
  // What the session carried at its end and at its fullest: the main context a tool output fold shrinks.
  const prompts = [...messages.values()];
  run.context = { last: prompts.at(-1) ?? 0, peak: Math.max(0, ...prompts) };
  return run;
}

export const sessionNote = (transcript) =>
  jsonLines(transcript)
    .map((e) => e.attachment)
    .filter((a) => a?.type === "hook_additional_context" && a.hookEvent === "SessionStart")
    .flatMap((a) => a.content)
    .join("\n");

export const mainAgent = (transcript) => jsonLines(transcript).filter((e) => e.type === "agent-setting").at(-1)?.agentSetting;

export function noteVerdict(chars, base) {
  const limit = base === undefined ? NOTE_BUDGET : Math.floor(base * (1 + NOTE_GROWTH));
  return { ok: chars > 0 && chars <= limit, limit };
}

export const followFile = (skill) => (skill.includes("/") ? `skills/${skill}.md` : `skills/${skill}/SKILL.md`);

export function pickFollow(lines, names, all) {
  if (all) return lines;
  return lines.filter((l) => {
    const parts = l.skill.split("/");
    return names.some((n) => n === l.skill || n === parts[0] || n === parts.at(-1));
  });
}

const slashed = (p) => String(p).replace(/\\+/g, "/");

export function trace(run) {
  const shown = (c) => {
    const i = c.input;
    const value = i.file_path ?? i.skill ?? i.command ?? i.pattern ?? i.path ?? JSON.stringify(i);
    return `${c.name}: ${c.name === "Read" || c.name === "Glob" ? slashed(value) : value}`;
  };
  return [...run.calls.map(shown), `text: ${run.text}`].join("\n");
}

export function loadedBy(line, run) {
  const file = followFile(line.skill);
  const read = run.calls.find((c) => c.name === "Read" && slashed(c.input.file_path ?? "").endsWith(`/${file}`));
  if (read) return `Read ${file}`;
  if (line.skill.includes("/")) return undefined;
  if (run.calls.some((c) => c.name === "Skill" && String(c.input.skill).replace(/^\//, "") === `empstack:${line.skill}`)) return `Skill empstack:${line.skill}`;
  const command = `empstack:${line.skill}`;
  if (line.request.trim().startsWith(`/${command}`) && run.slashCommands.includes(command)) return `/${command}`;
  return undefined;
}

export const added = (before, after) => {
  const had = new Set(before);
  return after.filter((l) => !had.has(l));
};


export function hostPath() {
  if (!WIN) return process.env.PATH ?? "";
  const read = (key) => {
    const r = spawnSync("reg", ["query", key, "/v", "Path"], { encoding: "utf8", windowsHide: true });
    return r.status === 0 ? parseRegPath(r.stdout) : "";
  };
  const machine = read("HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment");
  const user = read("HKCU\\Environment");
  // reg.exe writes the OEM code page into a pipe: a non-ASCII entry comes out mangled.
  if (/\uFFFD/.test(machine + user)) console.error("warning: a registry Path entry has non-ASCII characters, which reg.exe output mangles");
  return joinPath(machine, user, process.env);
}

export function which(name, path) {
  const exts = WIN ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  for (const dir of path.split(WIN ? ";" : ":").filter(Boolean))
    for (const ext of exts) {
      const file = join(dir.replace(/^"|"$/g, ""), name + ext.toLowerCase());
      try {
        if (statSync(file).isFile()) return file;
      } catch {}
    }
  return undefined;
}

// The variables that tie a process to the Claude Code session or shell it runs
// in, or that this check sets itself. A live session gets none of them.
const DROP = new RegExp(
  "^(path|claudecode|claude_pid|claude_effort|claude_env_file|claude_plugin_.*|claude_code_(session_id|host_session_id|remote_session_id|messaging_.*|child_.*|" +
    "session_attended|entrypoint|sdk_has_host_auth_refresh|emit_.*|startup_failure_results|terminal_mcp_tools)|empstack_.*|te_disable|te_sidecall|" +
    "tokeneconomizer_home|msystem|msys|shell|pwd|oldpwd|shlvl|_|exepath|original_path|pythondontwritebytecode|ai_agent)$",
  "i",
);

export function baseEnv(path) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !DROP.test(k)));
  // TokenEconomizer's import of earlier sessions opens every transcript on the computer (4 s, 86 s seen on a busy disk), with lock files
  // open in the scratch folder all that time, so the folder could not be removed.
  return { ...env, PATH: path, TE_HISTORY_IMPORT: "0" };
}

function installedPlugin() {
  const config = claudeDir();
  const file = join(config, "plugins", "installed_plugins.json");
  const all = JSON.parse(readFileSync(file, "utf8"));
  const entries = (all.plugins ?? all)["empstack@empstack"] ?? [];
  const entry = entries.find((e) => e.installPath && existsSync(e.installPath) && !existsSync(join(e.installPath, ".orphaned_at")));
  if (!entry) throw new Error(`${file} records no live install of empstack@empstack`);
  return { dir: entry.installPath, version: entry.version };
}


const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 28 });

export function session(ctx, name, { prompt, args = [], plugin = ctx.plugin, files = {}, env = {} }) {
  const dir = join(ctx.scratch, name);
  const cwd = join(dir, "work");
  const state = join(dir, "state");
  const te = join(dir, "te");
  mkdirSync(cwd, { recursive: true });
  git(["init", "-q"], cwd);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  const fullEnv = {
    ...ctx.env,
    EMPSTACK_STATE_DIR: state,
    TOKENECONOMIZER_HOME: te,
    EMPSTACK_DEBUG: "1",
    EMPSTACK_SWITCHES_FILE: join(dir, "no-switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "no-language.json"),
    ...env,
  };
  const argv = [
    "-p", "--model", "haiku", "--effort", "low", "--setting-sources", "project,local", "--strict-mcp-config",
    "--output-format", "stream-json", "--verbose", "--include-hook-events", "--permission-mode", "dontAsk",
    "--max-budget-usd", SESSION_BUDGET_USD, ...(plugin ? ["--plugin-dir", plugin] : []), ...args,
  ];
  // A claude.cmd only cmd.exe runs; claude.exe runs as it is. The prompt goes on stdin.
  const viaCmd = WIN && /\.(cmd|bat)$/i.test(ctx.claude);
  const [file, list, extra] = viaCmd
    ? [[`"${ctx.claude}"`, ...argv.map((a) => `"${a}"`)].join(" "), [], { shell: true }]
    : [ctx.claude, argv, {}];
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(file, list, { cwd, env: fullEnv, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], ...extra });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      err += `timed out after ${SESSION_TIMEOUT_MS / 1000} s. `;
      if (WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
      else child.kill("SIGKILL");
    }, SESSION_TIMEOUT_MS);
    let resultAt;
    let exit;
    child.stdout.setEncoding("utf8").on("data", (c) => {
      out += c;
      if (resultAt === undefined && out.slice(-c.length - 20).includes('"type":"result"')) resultAt = performance.now();
    });
    // Not "close", which waits for a background child that holds the output open.
    child.on("exit", () => (exit = resultAt === undefined ? undefined : performance.now() - resultAt));
    child.stderr.setEncoding("utf8").on("data", (c) => (err += c));
    child.stdin.on("error", () => {});
    child.on("error", (e) => (err += e.message));
    child.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(join(dir, "stream.jsonl"), out);
      done({ name, code, err, dir, cwd, state, te, seconds: (Date.now() - started) / 1000, exit, ...parseStream(out) });
    });
    child.stdin.end(prompt);
  });
}

const failed = (run) => (run.result ? undefined : `${run.name}: no result event (exit ${run.code}) ${run.err.trim().slice(0, 300)}`);
const listDir = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

// `.in_use/` is where Claude Code marks an installed copy as in use by a process.
function snapshot(dir) {
  const entries = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const rel = relative(dir, p).split("\\").join("/");
      if (rel === ".in_use") continue;
      if (e.isDirectory()) {
        entries.push(`${rel}/`);
        walk(p);
      } else {
        const s = statSync(p);
        entries.push(`${rel} ${s.size} ${s.mtimeMs}`);
      }
    }
  };
  walk(dir);
  return entries;
}

export function copyCheckout(to) {
  const files = git(["ls-files", "-z", "-c", "-o", "--exclude-standard", "--", "plugin"], root).stdout.split("\0").filter(Boolean);
  for (const file of new Set(files)) {
    const from = join(root, file);
    if (!existsSync(from)) continue;
    const dest = join(to, file.slice("plugin/".length));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(from, dest);
  }
  return to;
}


function checkTe(run) {
  if (failed(run)) return [false, failed(run)];
  const repos = join(run.te, "repos");
  const file = listDir(repos).map((repo) => join(repos, repo, "claude", "sessions", `${safe(run.sessionId)}.json`)).find((path) => existsSync(path));
  const { turns = [], turn, closed_turn } = file ? JSON.parse(readFileSync(file, "utf8")) : {};
  const counted = turns.reduce((n, t) => n + t.tool_calls, 0);
  const failures = closed_turn?.whole.error_outputs ?? 0;
  const errors = run.results.filter((r) => r.isError).length;
  const ok = errors > 0 && counted === run.calls.length && failures >= errors && !turn;
  return [ok, `${run.calls.length} calls, ${errors} failed; ${file ? `${counted} counted, ${failures} as failures, the turn ${turn ? "open" : "closed"} in ${file}` : `no session document under ${repos}`}`];
}

// Claude Code's transcript of a session, "" when it kept none.
export function transcriptOf(sessionId) {
  const projects = join(claudeDir(), "projects");
  const file = listDir(projects).map((dir) => join(projects, dir, `${sessionId}.jsonl`)).find((path) => existsSync(path));
  return file ? readFileSync(file, "utf8") : "";
}

const noteOf = (run) => sessionNote(transcriptOf(run.sessionId));

function checkNote(run, base, ref) {
  if (failed(run)) return [false, failed(run)];
  if (base && failed(base)) return [false, failed(base)];
  const now = noteOf(run).length;
  const was = base ? noteOf(base).length : undefined;
  const { ok, limit } = noteVerdict(now, was);
  const from = base ? `${ref}: ${was}, limit +${NOTE_GROWTH * 100}% = ${limit}` : `budget ${limit}`;
  return [ok, `${now} characters (~${Math.round(now / 4)} tokens); ${from}`];
}

function checkAgent(run) {
  if (failed(run)) return [false, failed(run)];
  const agent = mainAgent(transcriptOf(run.sessionId));
  return [agent === "empstack:slim", agent ?? "Claude Code's default prompt"];
}

function checkHooks(runs) {
  const missing = runs.map(failed).filter(Boolean);
  const hooks = runs.flatMap((r) => r.hooks.map((h) => ({ ...h, session: r.name })));
  const bad = hooks.filter((h) => h.exitCode !== 0 || (h.outcome && h.outcome !== "success"));
  const logs = runs.map((r) => [r.name, join(r.state, "hook-errors.log")]).filter(([, f]) => existsSync(f) && readFileSync(f, "utf8").trim());
  const events = [...new Set(hooks.map((h) => h.event))].join(", ");
  const idle = runs.filter((r) => !existsSync(join(r.state, "pruned"))).map((r) => `${r.name}: the hooks module left nothing in ${r.state}`);
  const ok = !missing.length && !idle.length && !bad.length && !logs.length;
  const lines = [
    `the hooks module ran in ${runs.length - idle.length} of ${runs.length} sessions; ${hooks.length} command hook runs (${events || "none"}), ${bad.length} not exit 0; hook-errors.log ${logs.length ? "written" : "empty or absent"} in every state folder`,
    ...missing,
    ...idle,
    ...bad.map((h) => `${h.session} ${h.name}: exit ${h.exitCode} ${h.outcome} ${h.stderr.trim().slice(0, 200)}`),
    ...logs.map(([name, f]) => `${name} ${f}:\n${readFileSync(f, "utf8").trim().slice(0, 1500)}`),
  ];
  return [ok, lines.join("\n     ")];
}

export function checkFolder(before, after) {
  const gained = added(before, after);
  const lost = added(after, before);
  const ok = !gained.length && !lost.length;
  const lines = [`${before.length} entries before, ${after.length} after`, ...gained.map((l) => `new: ${l}`), ...lost.map((l) => `gone: ${l}`)];
  return [ok, lines.join("\n     ")];
}

function checkFollow(line, run) {
  if (failed(run)) return [false, failed(run)];
  const by = loadedBy(line, run);
  const t = trace(run);
  const hit = new RegExp(line.expect, "im").exec(t);
  const ok = Boolean(by) && Boolean(hit);
  const lines = [
    `${by ? `loaded by ${by}` : `never loaded ${followFile(line.skill)}`}; /${line.expect}/ ${hit ? `matched "${hit[0].slice(0, 120)}"` : "did not match"}`,
    ...(ok ? [] : t.split("\n").map((l) => `| ${l.slice(0, 200)}`)),
  ];
  return [ok, lines.join("\n     ")];
}

function checkMcp(run, calls) {
  if (failed(run)) return [false, failed(run)];
  const call = run.calls.find((c) => c.name === "mcp__fake__big");
  const result = call && run.results.find((r) => r.id === call.id);
  const served = existsSync(calls) && readFileSync(calls, "utf8").split("\n").includes("big");
  const broken = /MCP error|Connection closed|not connected|timed? ?out|-3200\d/i;
  const size = result ? Math.max(result.content.length, JSON.stringify(result.raw ?? "").length) : 0;
  const ok = Boolean(result) && served && !broken.test(result.content);
  const what = result ? `${result.isError ? "an error" : "a result"} of ${size} characters: ${result.content.slice(0, 160)}` : "no tool result";
  const status = run.mcpServers.find((s) => s.name === "fake")?.status ?? "missing";
  return [ok, `server fake ${status}; ${call ? "called mcp__fake__big" : "never called mcp__fake__big"}; fake server ${served ? "served it" : "never served it"}; ${what}`];
}


async function main() {
  const { values: opts } = parseArgs({
    options: { base: { type: "string" }, skill: { type: "string" }, follow: { type: "boolean" }, installed: { type: "boolean" }, keep: { type: "boolean" } },
  });
  const path = hostPath();
  const claude = which("claude", path);
  if (!claude) throw new Error("claude is not on the host PATH");
  const installed = opts.installed ? installedPlugin() : undefined;
  const scratch = mkdtempSync(join(tmpdir(), "empstack-live-"));
  const plugin = installed?.dir ?? copyCheckout(join(scratch, "클로드 plugin", "empstack"));
  const ctx = { claude, plugin, scratch, env: baseEnv(path) };
  const sh = which("sh", path);
  console.log(`live check of ${installed ? `the installed empstack ${installed.version}` : "a copy of this checkout"} (${plugin}), haiku at effort low`);
  console.log(`host PATH: ${path.split(WIN ? ";" : ":").length} entries, sh ${sh ? `at ${sh}` : "not on it"}, claude at ${claude}`);

  const lines = readFileSync(join(root, "dev", "tools", "routing", "follow.jsonl"), "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
  const follow = opts.follow || opts.skill ? pickFollow(lines, (opts.skill ?? "").split(",").filter(Boolean), opts.follow) : [];
  if (opts.skill && !follow.length) throw new Error(`no follow.jsonl line for --skill ${opts.skill}`);

  let worktree;
  if (opts.base) {
    worktree = join(scratch, "base-plugin");
    const r = git(["worktree", "add", "--detach", worktree, opts.base], root);
    if (r.status !== 0) throw new Error(`git worktree add ${opts.base}: ${r.stderr.trim()}`);
  }

  const mcp = join(scratch, "mcp");
  const bin = join(mcp, "bin");
  mkdirSync(bin, { recursive: true });
  // The launcher runs a copy beside it: cmd.exe reads a .cmd in the OEM code page, so a
  // path with Korean in it, as this checkout's, would not survive inside the file.
  copyFileSync(join(root, "dev", "tests", "mcp-proxy", "fake-server.mjs"), join(bin, "fake-server.mjs"));
  if (WIN) writeFileSync(join(bin, "fakemcp.cmd"), '@node "%~dp0fake-server.mjs" %*\r\n');
  else writeFileSync(join(bin, "fakemcp"), `#!/bin/sh\nexec node "${join(bin, "fake-server.mjs")}" "$@"\n`, { mode: 0o755 });
  writeFileSync(join(mcp, "tools.txt"), "echo,big");
  const calls = join(mcp, "calls.txt");
  const config = join(mcp, "mcp.json");
  writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        fake: {
          command: process.execPath,
          args: [...NODE_FLAGS, join(root, "plugin", "mcp-proxy", "proxy.mjs"), "--idle-minutes", "1", "--name", "live-check", "--", "fakemcp"],
          env: {
            PATH: [bin, path].join(WIN ? ";" : ":"),
            FAKE_LOG: join(mcp, "log.txt"),
            FAKE_TOOLS: join(mcp, "tools.txt"),
            FAKE_CALLS: calls,
            EMPSTACK_MCP_PROXY_CACHE: join(mcp, "cache"),
          },
        },
      },
    }),
  );

  const slim = join(scratch, "slim-settings.json");
  writeFileSync(slim, JSON.stringify({ agent: "empstack:slim" }));

  const before = snapshot(plugin);
  const [te, mcpRun, base, ...followRuns] = await Promise.all([
    session(ctx, "te", {
      prompt:
        "Run exactly these two Bash commands, one tool call each, in this order, and nothing else:\n" +
        "1. echo live-check-ok\n" +
        "2. node -e \"throw new Error('live-check')\"\n" +
        "The second one fails on purpose. Then reply with the one word: done.",
      args: ["--tools", "Bash", "--allowedTools", "Bash", "--max-turns", "4", "--settings", slim],
    }),
    session(ctx, "mcp", {
      prompt: `Call the tool mcp__fake__big once with bytes set to ${BIG_BYTES}. Then reply in one line with what came back: its content type and size, or the error text.`,
      args: ["--tools", "", "--mcp-config", config, "--allowedTools", "mcp__fake__big", "--max-turns", "3"],
    }),
    // Under te's agent and tools: the note holds the memory rules only for empstack:slim.
    worktree
      ? session(ctx, "base", { plugin: join(worktree, "plugin"), prompt: "Reply with the one word: ok.", args: ["--tools", "Bash", "--max-turns", "1", "--settings", slim] })
      : undefined,
    ...follow.map((line, i) =>
      session(ctx, `follow-${i + 1}`, {
        prompt: line.request,
        files: line.files,
        args: ["--tools", "Skill,Read,Glob,Grep", "--allowedTools", "Skill", "Read", "Glob", "Grep", "--add-dir", plugin, "--max-turns", "8"],
      }),
    ),
  ]);
  const after = snapshot(plugin);
  if (worktree) {
    const r = git(["worktree", "remove", "--force", worktree], root);
    if (r.status !== 0) console.error(`warning: git worktree remove ${worktree}: ${r.stderr.trim()}`);
    git(["worktree", "prune"], root);
  }

  const results = [
    ["a", "TokenEconomizer counts the calls", checkTe(te)],
    ["b", "session-start note", checkNote(te, base, opts.base)],
    ["c", "hooks", checkHooks([te, mcpRun, ...followRuns])],
    ["d", "plugin folder unchanged", checkFolder(before, after)],
    ...follow.map((line, i) => ["e", `follow ${line.skill}`, checkFollow(line, followRuns[i])]),
    ["f", "MCP proxy, 15 MB result", checkMcp(mcpRun, calls)],
    ["g", "setup's agent line runs the main session as empstack:slim", checkAgent(te)],
  ];
  for (const [id, title, [ok, evidence]] of results) console.log(`${ok ? "ok  " : "FAIL"} ${id} ${title}: ${evidence}`);
  const runs = [te, mcpRun, base, ...followRuns].filter(Boolean);
  const cost = runs.reduce((n, r) => n + r.cost, 0);
  console.log(`cost $${cost.toFixed(4)} over ${runs.length} sessions (${runs.map((r) => `${r.name} $${r.cost.toFixed(4)} ${Math.round(r.seconds)}s`).join(", ")})`);
  const allOk = results.every(([, , [ok]]) => ok);
  if (opts.keep || !allOk) console.log(`scratch folders kept: ${scratch}`);
  else forget(scratch);
  return allOk;
}

// Removes the scratch folder, and the transcripts and MCP logs Claude Code kept for
// the sessions in it: folders named after their working folders, which hold the
// scratch folder's random name.
export function forget(scratch) {
  const id = scratch.split(/[\\/]/).at(-1);
  const config = claudeDir();
  const kept = [join(config, "projects"), ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "claude-cli-nodejs", "Cache")] : [])];
  const gone = (dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  for (const dir of kept) for (const name of listDir(dir)) if (name.includes(id)) gone(join(dir, name));
  gone(scratch);
}

if (isMain(import.meta.url))
  main().then(
    (ok) => process.exit(ok ? 0 : 1),
    (e) => {
      console.error(e?.stack ?? e);
      process.exit(2);
    },
  );
