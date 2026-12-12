// plugin/controller.py: what TokenEconomizer does at each hook event, on the Python's own state files.
import { json } from "../pretool.mjs";
import { config } from "./config.mjs";
import { pinned, safe } from "./repo.mjs";
import { appliedIn, prunedLine } from "./toolprune.mjs";
import { openTurn, summary } from "./turn.mjs";

const TURN_HISTORY = 200;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const seconds = () => Date.now() / 1000;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// json.dumps(indent=2, sort_keys=True), as the Python writes a state file.
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, sorted(v[key])])) : v);
const dump = (v) => JSON.stringify(sorted(v), null, 2);

const newSession = (input) => ({ session_id: input.session_id, host: "claude", started: seconds(), cwd: input.cwd, turns: [], nudges: 0, aborts: 0, judge_tokens: 0, writer_tokens: 0 });

function closeTurn(session, stoppedNormally) {
  const g = session.turn;
  if (!isObject(g) || !Object.keys(g).length) return;
  const closed = summary(g, stoppedNormally);
  session.turns = [...(session.turns ?? []).slice(-(TURN_HISTORY - 1)), closed];
  for (const key of ["judge_tokens", "writer_tokens"]) session[key] = (Number(session[key]) || 0) + closed[key];
  session.closed_turn = g;
}

// A tool that tool pruning took from this running session fails with "do not call it again" before any hook runs, so the way back is said here.
async function newlyPruned(session, applied, root, io) {
  const { removed } = await appliedIn(applied, root, io);
  if (same(session.pruned_seen, removed)) return;
  const seen = session.pruned_seen;
  session.pruned_seen = removed;
  const fresh = seen && [...new Set(removed)].filter((tool) => !seen.includes(tool));
  return fresh && prunedLine(fresh, "Since this session's last prompt, tool pruning took these tools out of its list");
}

// The Python still runs for a session not pinned yet, a launcher of another version, calls left in its queue, a decision one of them left, and `repomap=on`.
export async function userPrompt(input, io) {
  const home = await io.te.home();
  if (home === undefined || !input.session_id) return;
  const python = async () => {
    const context = json((await io.te.run(input)).trim().split("\n").at(-1))?.hookSpecificOutput?.additionalContext;
    return context ? { context } : undefined;
  };
  const sid = safe(input.session_id);
  const locks = `${home}/locks/claude/${sid}`;
  const [repo, launcher, queue, globalFile, env] = await Promise.all([pinned(home, sid, io), io.read(`${home}/bin/te`), io.list(`${locks}.queue`), io.read(`${home}/config.json`), io.te.env()]);
  if (!repo) return config(json(globalFile), undefined, env).enabled ? python() : undefined;
  const dir = `${home}/repos/${repo.key}`;
  const file = `${dir}/claude/sessions/${sid}.json`;
  const [repoFile, saved, applied] = await Promise.all([io.read(`${dir}/config.json`), io.read(file), io.read(`${dir}/claude/untool_applied.json`)]);
  const cfg = config(json(globalFile), json(repoFile), env);
  if (!cfg.enabled) return;
  const session = json(saved) ?? newSession(input);
  if (!launcher?.includes(`${io.pluginRoot.replace(/\\/g, "/")}/te/`) || queue.some((name) => name.endsWith(".json")) || session.turn?.held || cfg.repomap === "on") return python();

  const before = JSON.stringify(session);
  const line = cfg.toolprune === "off" ? undefined : await newlyPruned(session, json(applied), repo.root, io);
  if (cfg.loopguard !== "off") {
    // A turn still open never reached Stop: the person interrupted it.
    closeTurn(session, false);
    session.turn = openTurn(String(input.prompt_id ?? ""));
    session.boundary = seconds();
  }
  const changed = before !== JSON.stringify(session);
  await io.later(() =>
    Promise.all([io.remove(`${locks}.hot`), changed && io.replace(file, dump({ ...session, ...(input.transcript_path && { transcript: input.transcript_path }), updated: seconds() }))]),
  );
  return line ? { context: line } : undefined;
}
