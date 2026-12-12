// SPIKE: TokenEconomizer's UserPromptSubmit hook (controller.py `user_prompt`) in the hooks module, on the Python's own state files.
// What only the Python can do yet goes to it: a session not pinned, a repository whose state moved, calls left in the queue,
// `repomap=on`, TokenEconomizer turned off in its config, a launcher of another version, a nudge or stop the last turn left undelivered, a Claude Code that cannot write a file in one step.
import { json } from "./pretool.mjs";

const TURN_HISTORY = 200;
const safe = (text) => String(text || "unknown").replace(/[^A-Za-z0-9._-]/gu, "_").slice(0, 200) || "unknown";
const slashed = (path) => path.replace(/\\/g, "/");
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const seconds = () => Date.now() / 1000;

// json.dumps(indent=2, sort_keys=True), which the Python reads back.
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const dump = (v) => JSON.stringify(sorted(v), null, 2);

// config.py, for the settings a prompt reads: global file, repository file, environment; in each, an old name before the new one.
const ON = new Set(["on", "true", "yes", "1", "enable", "enabled"]);
const OFF = new Set(["off", "false", "no", "0", "disable", "disabled"]);
const truthy = (v) => (typeof v === "boolean" ? v : ["1", "true", "yes", "on"].includes(String(v).trim().toLowerCase()));
const MECHANISMS = {
  loopguard: { old: "spiral", on: "nudge", values: ["off", "nudge", "stop"], alias: { guard: "stop" }, fallback: "nudge" },
  toolprune: { old: "untool", on: "auto", values: ["off", "propose", "auto"], fallback: "auto" },
  repomap: { on: "on", values: ["off", "on", "start"], fallback: "off" },
};
export function settings(...sources) {
  const out = { enabled: true, ...Object.fromEntries(Object.entries(MECHANISMS).map(([k, m]) => [k, m.fallback])) };
  for (const source of sources.filter(isObject)) {
    if (source.enabled !== undefined) out.enabled = truthy(source.enabled);
    for (const [key, m] of Object.entries(MECHANISMS))
      for (const raw of [source[m.old], source[key]]) {
        if (!["string", "boolean", "number"].includes(typeof raw)) continue;
        const word = String(raw).trim().toLowerCase();
        const value = ON.has(word) ? m.on : OFF.has(word) ? "off" : (m.alias?.[word] ?? String(raw).trim());
        if (m.values.includes(value)) out[key] = value;
      }
  }
  return out;
}

const spiral = () => ({ turns: 0, edit_counts: {}, edit_order: [], error_outputs: 0, test_runs: 0, fail_sigs: {}, repeated_fail_sigs: 0, recent: [] });
const turn = (key) => ({
  turn_key: key, st: spiral(), whole: spiral(), cum_turns: 0, segment: 0, nudges_done: 0, aborted: false, abort_delivered: false, events: [],
  judge_last: -999, judge_gap: 5, judge_calls: 0, judge_tokens: 0, writer_tokens: 0, last_edit: 0, last_verify: 0, last_verify_failed: false,
  edits: 0, verifications: 0, judge_pending: null, nudge_ready: null, held: null,
});

// controller.py `_close_turn` for a turn that never reached Stop: recorded, and kept out of the envelope.
function closeTurn(s) {
  const t = s.turn;
  if (!isObject(t) || !Object.keys(t).length) return;
  const summary = {
    turn_key: t.turn_key ?? "", tool_calls: t.cum_turns ?? 0, nudges: t.nudges_done ?? 0, aborted: Boolean(t.aborted), resolved_proxy: false,
    edits: t.edits ?? 0, verifications: t.verifications ?? 0, judge_tokens: t.judge_tokens || 0, writer_tokens: t.writer_tokens || 0,
  };
  s.turns = [...(s.turns ?? []).slice(-(TURN_HISTORY - 1)), summary];
  for (const k of ["judge_tokens", "writer_tokens"]) s[k] = (Number(s[k]) || 0) + summary[k];
  s.closed_turn = t;
}

// denylist.py `applied_for`: what tool pruning took out of this checkout.
async function pruned(doc, root, io) {
  const by = isObject(doc?.by_path) ? Object.entries(doc.by_path) : doc?.tools ? [[doc.path ?? "", doc.tools]] : [];
  if (!by.length) return [];
  const real = async (path) => path && slashed((await io.realPath(path)) ?? path);
  const mine = `${await real(root)}/.claude/settings.local.json`;
  const paths = await Promise.all(by.map(([path]) => real(path)));
  return [...(by[paths.indexOf(mine)]?.[1] ?? by[paths.indexOf("")]?.[1] ?? [])];
}

function prunedLine(tools) {
  const servers = new Map();
  const named = [];
  for (const t of [...tools].sort()) {
    const bits = t.split("__");
    if (bits[0] === "mcp" && bits.length > 2) servers.set(bits[1], (servers.get(bits[1]) ?? 0) + 1);
    else named.push(t);
  }
  const parts = [...(named.length ? [named.join(", ")] : []), ...(servers.size ? [`the tools of these MCP servers: ${[...servers].map(([s, n]) => `${s} (${n})`).join(", ")}`] : [])];
  return (
    `[empstack] Since this session's last prompt, tool pruning took these tools out of its list: ${parts.join("; ")}. A ToolSearch with the server's name, plus words from a ` +
    "tool's name if you know them, gives the tools back; then search again."
  );
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function tePrompt(input, io) {
  const home = await io.te.home();
  if (home === undefined || !input.session_id) return;
  const python = async () => {
    const context = json((await io.te.run(input)).trim().split("\n").at(-1))?.hookSpecificOutput?.additionalContext;
    return context ? { context } : undefined;
  };
  if (!(await io.canReplace())) return python();
  const sid = safe(input.session_id);
  const locks = `${home}/locks/claude/${sid}`;
  const [pin, launcher, queue, globalConfig, env] = await Promise.all([
    io.read(`${home}/sessions/claude/${sid}.json`), io.read(`${home}/bin/te`), io.list(`${locks}.queue`), io.read(`${home}/config.json`), io.te.env(),
  ]);
  const repo = json(pin);
  if (!repo?.key || !repo.root) return python();
  if (!launcher?.includes(`${slashed(io.pluginRoot)}/te/`)) return python();
  if (queue.some((name) => name.endsWith(".json"))) return python();

  const repoDir = `${home}/repos/${repo.key}`;
  const file = `${repoDir}/claude/sessions/${input.session_id}.json`;
  const [known, repoConfig, saved, applied] = await Promise.all([
    io.exists(repoDir), io.read(`${repoDir}/config.json`), io.read(file), io.read(`${repoDir}/claude/untool_applied.json`),
  ]);
  if (!known) return python();
  const cfg = settings(json(globalConfig), json(repoConfig), env);
  if (!cfg.enabled || cfg.repomap === "on") return python();

  const s = json(saved) ?? { session_id: input.session_id, host: "claude", started: seconds(), cwd: input.cwd, turns: [], nudges: 0, aborts: 0, judge_tokens: 0, writer_tokens: 0 };
  if (s.turn?.held) return python();
  const before = JSON.stringify(s);
  let line;
  if (cfg.toolprune !== "off") {
    const now = await pruned(json(applied), repo.root, io);
    if (!same(s.pruned_seen, now)) {
      const fresh = [...new Set(now)].filter((t) => !s.pruned_seen?.includes(t));
      if (s.pruned_seen && fresh.length) line = prunedLine(fresh);
      s.pruned_seen = now;
    }
  }
  if (cfg.loopguard !== "off") {
    closeTurn(s);
    s.turn = turn(String(input.prompt_id ?? ""));
    s.boundary = seconds();
  }
  const text = before !== JSON.stringify(s) && dump({ ...s, ...(input.transcript_path && { transcript: input.transcript_path }), updated: seconds() });
  await io.later(() => Promise.all([io.remove(`${locks}.hot`), text && io.replace(file, text)]));
  return line ? { context: line } : undefined;
}
