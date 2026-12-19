// What TokenEconomizer does at each hook event, from upstream's plugin/controller.py, on the state files its Python (te/lib) reads and writes.
import { canonical } from "../identity.mjs";
import { json } from "../lines.mjs";
import { merge } from "../result.mjs";
import { toolCall } from "./call.mjs";
import { config, isHeadless } from "./config.mjs";
import { writeDefaults } from "./defaults.mjs";
import { limits, withTurn } from "./envelope.mjs";
import { isObject } from "./py.mjs";
import { identity, isElsewhere, pin, pinned, safe } from "./repo.mjs";
import * as start from "./start.mjs";
import { appliedIn, prunedLine } from "./toolprune.mjs";
import { fold, nudge, openTurn, summary } from "./turn.mjs";

const TURN_HISTORY = 200;
const LOG_KEPT = 200;
// A module that goes away loses the calls of an open turn since its document was last written, this many at most.
const CALLS_UNSAVED = 64;
const seconds = () => Date.now() / 1000;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// json.dumps(indent=2, sort_keys=True), as the Python writes a state file.
const dump = (v) => JSON.stringify(canonical(v), null, 2);

// The session's repository (`found`, else the one it is pinned to, if any), its settings, and what its turns are measured against. Undefined when TokenEconomizer is off.
async function look(input, io, found) {
  const home = await io.te.home();
  if (home === undefined || !input.session_id) return;
  const sid = safe(input.session_id);
  const [repo, globalFile, env, pause] = await Promise.all([found ?? pinned(home, sid, io), io.read(`${home}/config.json`), io.te.env(), io.read(`${home}/hosts/claude/sidecall.json`)]);
  const dir = repo && `${home}/repos/${repo.key}`;
  const store = `${dir}/claude`;
  const [repoFile, envelope] = repo ? await Promise.all([`${dir}/config.json`, `${store}/envelope.json`].map((path) => io.read(path))) : [];
  const cfg = config(json(globalFile), json(repoFile), env);
  if (!cfg.enabled) return;
  const hasLocalJudge = cfg.local_model === "fm" && cfg.local_roles.includes("judge") && (await io.isMac());
  const pausedAt = json(pause)?.at;
  return { home, sid, repo, dir, store, cfg, env, limits: limits(json(envelope), cfg.loopguard_aggr, cfg.loopguard_thresholds), pausedAt, hasJudge: !pausedAt || hasLocalJudge };
}

// The tool call waits for its hooks, so `look` is for the prompt: a call goes by what it found, and past this age has it look again for the calls after it.
const FRESH_MS = 10_000;
const looked = new Map();

function lookAgain(input, io, found) {
  const entry = { since: Date.now(), at: look(input, io, found) };
  looked.set(safe(input.session_id), entry);
  entry.at.catch(() => looked.delete(safe(input.session_id)));
  return entry.at;
}

function lastLook(input, io) {
  const entry = looked.get(safe(input.session_id));
  if (!entry) return lookAgain(input, io);
  if (Date.now() - entry.since > FRESH_MS) {
    entry.since = Date.now();
    look(input, io).then((at) => (entry.at = at)).catch((error) => io.report("TokenEconomizer's settings", error));
  }
  return entry.at;
}

// Pins a session to the repository it is in at its first event.
async function arrive(input, io) {
  const before = await lookAgain(input, io);
  if (!before || before.repo) return before;
  const repo = await identity(input.cwd, before.env, io);
  const at = await lookAgain(input, io, repo);
  if (!at) return;
  const isMoved = await isElsewhere(at.home, repo, io);
  if (isMoved) await io.te.run(upkeep(input), repo.root).catch((error) => io.report("te upkeep", error));
  await io.later(() => pin(at.home, at.sid, repo, input.cwd, io));
  // What was carried over may hold the repository's settings.
  return isMoved ? lookAgain(input, io, repo) : at;
}

// The command that does what a session start can leave for later: bin/te, the index, the import of earlier sessions, and sessions not folded yet.
const upkeep = (input, shown = []) => ["upkeep", "--session", input.session_id, ...shown.flatMap((notice) => ["--shown", notice])];
const keptUp = new Set();
function keepUp(input, io, { home, repo, store }, shown) {
  keptUp.add(home);
  return io.later(() => io.te.start(upkeep(input, shown), repo.root, `${store}/upkeep.log`));
}

// The documents of this process's sessions, so that a call waits for no read or write of one.
const held = new Map();

const newSession = (input) => ({ session_id: input.session_id, host: "claude", started: seconds(), cwd: input.cwd, turns: [], nudges: 0, aborts: 0, judge_tokens: 0, writer_tokens: 0 });
const isOpen = (g) => isObject(g) && Object.keys(g).length > 0;

// A document that exists but cannot be read is not the start of a new session, which would write over it.
async function readSession(file, input, io) {
  const text = await io.read(file);
  if (text === undefined && (await io.exists(file))) throw new Error(`${file} could not be read`);
  return json(text) ?? newSession(input);
}

// `isNew`: a fold or another process may have written the document since, so it is read again.
function hold(input, io, { sid, store }, isNew = false) {
  let entry = held.get(sid);
  if (!entry || (isNew && !entry.unsaved && !entry.saves)) {
    const file = `${store}/sessions/${sid}.json`;
    entry = { file, unsaved: 0, saves: 0, session: readSession(file, input, io) };
    held.set(sid, entry);
    // A document that cannot be read is not held, so the next event reads it again.
    entry.session.catch(() => held.get(sid) === entry && held.delete(sid));
  }
  return entry;
}

// Calls the write did not reach the disk with stay counted, so the next write or the end of the session saves them.
function save(input, io, entry) {
  const calls = entry.unsaved;
  entry.unsaved = 0;
  entry.saves++;
  return io.later(async () => {
    try {
      const session = await entry.session;
      if (input.transcript_path) session.transcript = input.transcript_path;
      session.updated = seconds();
      await io.replace(entry.file, dump(session));
    } catch (error) {
      entry.unsaved += calls;
      throw error;
    } finally {
      entry.saves--;
    }
  });
}

// Leaves the session's document to whoever reads and writes it next.
export async function release(input, io) {
  const sid = safe(input.session_id);
  const entry = held.get(sid);
  held.delete(sid);
  looked.delete(sid);
  if (entry?.unsaved) await save(input, io, entry);
}

function closeTurn(session, stoppedNormally) {
  const g = session.turn;
  if (!isOpen(g)) return;
  const closed = summary(g, stoppedNormally);
  session.turns = [...(session.turns ?? []).slice(-(TURN_HISTORY - 1)), closed];
  for (const key of ["judge_tokens", "writer_tokens"]) session[key] = (Number(session[key]) || 0) + closed[key];
  session.turn = null;
  session.closed_turn = g;
  return closed;
}

// The turn the last Stop closed, for a call under its prompt: a Stop hook sent the agent back, or a background task woke it. It is counted again when it closes.
function reopened(session, key) {
  const g = session.closed_turn;
  if (!key || g?.turn_key !== key || session.turns?.at(-1)?.turn_key !== key) return;
  const closed = session.turns.pop();
  for (const part of ["judge_tokens", "writer_tokens"]) session[part] = (Number(session[part]) || 0) - (Number(closed[part]) || 0);
  session.closed_turn = null;
  return g;
}

function turnOf(session, key) {
  const g = session.turn;
  // A turn whose end never came.
  if (isOpen(g) && key && g.turn_key && g.turn_key !== key) closeTurn(session, false);
  return isOpen(session.turn) ? session.turn : (reopened(session, key) ?? openTurn(key));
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

const logged = (session, cfg, entry) => void (session.log = [...(session.log ?? []), { ...entry, at: seconds(), shadow: cfg.shadow }].slice(-LOG_KEPT));

function addMap(block, how, session, seen, { repo, cfg }) {
  session.repomap_done = true;
  logged(session, cfg, { kind: "repomap", chars: block.length, how });
  return block && !cfg.shadow ? start.withMap(block, session, seen, repo.label) : undefined;
}

export async function sessionStart(input, io) {
  const teHome = await io.te.home();
  if (teHome !== undefined) await writeDefaults(teHome, io).catch((error) => io.report("TokenEconomizer's defaults", error));
  const at = await arrive(input, io);
  if (!at) return;
  const { home, repo, dir, store, cfg, pausedAt } = at;
  const files = [`${store}/notices.json`, `${store}/injection.json`, `${store}/untool_applied.json`, `${store}/untool.json`, `${store}/history.json`, `${home}/index.json`, `${dir}/repomap.json`];
  const [told, injection, applied, untool, history, index, map] = (await Promise.all(files.map((path) => io.read(path)))).map(json);
  const entry = hold(input, io, at, true);
  const session = await entry.session;
  const source = input.source || "startup";
  const isFresh = start.isFresh(source);
  Object.assign(session, { source, cwd: session.cwd ?? input.cwd });

  const seen = { ...told };
  const answers = [];
  if (cfg.microskills !== "off" && injection?.rendered && isFresh) {
    logged(session, cfg, { kind: "inject", chars: injection.rendered.length, facts: start.factsIn(injection.rendered), source });
    if (!cfg.shadow) answers.push(await start.withFacts(injection, session, seen, repo.label));
  }
  const here = await appliedIn(applied, repo.root, io);
  if (cfg.toolprune !== "off" && !cfg.shadow) answers.push(start.proposed(here, untool, cfg.toolprune, seen));
  if (isFresh) {
    answers.push(start.prunedAtStart(here.removed));
    session.pruned_seen = here.removed;
  }
  const shown = [];
  if (!cfg.shadow) {
    if (pausedAt && (cfg.microskills.includes("distiller") || cfg.loopguard !== "off")) answers.push(start.paused(pausedAt, seen));
    // Python marks these two as shown, as it alone writes their files.
    if (index?.migration && !index.migration.noticed) {
      shown.push("migration");
      answers.push(start.migrated(index.migration));
    }
    if (history?.state === "done" && !history.noticed && history.imported >= 1) {
      shown.push("history");
      answers.push(start.imported(history.imported, repo.label));
    }
  }
  if (cfg.repomap === "start" && isFresh) answers.push(addMap(start.mapBlock(map), "cached", session, seen, at));

  if (!same(seen, told ?? {})) await io.later(() => io.replace(`${store}/notices.json`, dump(seen)));
  await save(input, io, entry);
  await keepUp(input, io, at, shown);
  return merge(answers);
}

// A map ranked by what the prompt names, which takes the Python up to `repomap_timeout` seconds.
async function firstMap(input, io, at, session) {
  const made = await io.te.run(["repomap", "for-prompt"], at.repo.root, input.prompt ?? "").catch((error) => void io.report("te repomap", error));
  const { block = "", how = "none" } = json(made) ?? {};
  const file = `${at.store}/notices.json`;
  const seen = json(await io.read(file)) ?? {};
  const answer = addMap(block, how, session, seen, at);
  if (answer?.notice) await io.replace(file, dump(seen));
  return answer;
}

// The deny rules tool pruning wrote for this checkout that its settings still hold.
export async function prunedRules(input, io) {
  const at = await lastLook(input, io);
  if (!at?.repo) return [];
  const [doc, denied] = await Promise.all([io.read(`${at.store}/untool_applied.json`), io.deniedTools()]);
  const { removed } = await appliedIn(json(doc), at.repo.root, io);
  return denied ? removed.filter((rule) => denied.includes(rule)) : removed;
}

export async function userPrompt(input, io) {
  const at = await arrive(input, io);
  if (!at) return;
  const { home, repo, store, cfg } = at;
  const [applied, launcher] = await Promise.all([`${store}/untool_applied.json`, `${home}/bin/te`].map((path) => io.read(path)));
  const entry = hold(input, io, at, true);
  const session = await entry.session;
  const before = JSON.stringify(session);
  const line = cfg.toolprune === "off" ? undefined : await newlyPruned(session, json(applied), repo.root, io);
  const map = cfg.repomap === "on" && !session.repomap_done ? await firstMap(input, io, at, session) : undefined;
  if (cfg.loopguard !== "off") {
    // A turn still open never reached Stop: the person interrupted it.
    closeTurn(session, false);
    session.turn = openTurn(String(input.prompt_id ?? ""));
  }
  if (before !== JSON.stringify(session)) await save(input, io, entry);
  // The plugin was updated under a running session.
  if (!keptUp.has(home) && !launcher?.includes(`${io.pluginRoot.replace(/\\/g, "/")}/te/`)) await keepUp(input, io, at);
  return merge([{ context: line }, map]);
}

// A judge's answer is a paid call of some seconds, so `te judge` runs in the background and a later call finds its verdict. While Claude Code's
// side calls are paused it gives none, which spares the turn. A repository with no envelope yet asks no judge.
function judgeOf({ limits: { envelope, thr }, hasJudge }, answer, input) {
  if (envelope === undefined) return {};
  if (!hasJudge) return { judge: { poll: () => {}, start: () => {} } };
  const asked = {
    judge: {
      poll: (pending) => (pending?.id && answer?.id === pending.id ? { verdict: answer.verdict || undefined } : undefined),
      start: (g, digest) => {
        const at = seconds();
        asked.request = { id: `${g.turn_key}:${g.segment}:${g.judge_calls}:${at.toFixed(3)}`, session_id: input.session_id, turn_key: g.turn_key, segment: g.segment, digest, threshold: thr.judge_confidence, at };
        return asked.request.id;
      },
    },
  };
  return asked;
}

// Claude Code shows a hook's notice as a toast at most, and `claude -p` not at all, so the model passes it on.
const relay = (notice) =>
  `TokenEconomizer, a plugin the user runs, has a notice for them, and their main view does not show plugin messages. Put this line, word for word, in your next message to the user, and again in your final reply:\n\n${notice}\n\nIt is for the user to act on; it does not change your task.`;

function act({ action, reason }, session, g, { cfg, env }) {
  logged(session, cfg, { kind: action, reason, turn_key: g.turn_key, tool_calls: g.cum_turns });
  const short = reason.split(":")[0];
  if (action === "nudge") {
    session.nudges = (Number(session.nudges) || 0) + 1;
    return { context: nudge(g), notice: `TokenEconomizer nudged this turn (${short}): the same failure kept recurring.` };
  }
  g.abort_delivered = true;
  session.aborts = (Number(session.aborts) || 0) + 1;
  const hint = isHeadless(cfg, env) ? "Press Ctrl+C to end the run." : "Press Esc to interrupt it.";
  const notice = `TokenEconomizer: this turn still looks stuck after a redirect (${short}, ${g.cum_turns} tool calls). ${hint}`;
  return { context: relay(notice), notice };
}

export async function postTool(input, io) {
  if (input.agent_id) return;
  const at = await lastLook(input, io);
  if (!at?.repo || at.cfg.loopguard === "off") return;
  const { sid, repo, store, cfg } = at;
  const entry = hold(input, io, at);
  const session = await entry.session;
  const asked = judgeOf(at, session.turn?.judge_pending && json(await io.read(`${store}/judge/${sid}.result.json`)), input);

  // Calls that end together change the one document, so nothing waits from here on.
  const g = (session.turn = turnOf(session, String(input.prompt_id ?? "")));
  const decision = fold(g, toolCall(input, cfg.tool_roles), { limits: at.limits, judge: asked.judge, nudges: cfg.loopguard_nudges });
  const answer = decision && act(decision, session, g, at);
  entry.unsaved++;
  if (decision || asked.request || entry.unsaved >= CALLS_UNSAVED) await save(input, io, entry);
  if (asked.request)
    await io.later(async () => {
      await io.replace(`${store}/judge/${sid}.request.json`, dump(asked.request));
      await io.te.start(["judge", "--session", input.session_id, "--job", asked.request.id], repo.root, `${store}/judge.log`);
    });
  return cfg.shadow ? undefined : answer;
}

const CLAIM_STALE_MS = 10_000;
const CLAIM_WAIT_MS = 5000;

// Sessions in one repository share the file. A claim left by a process that went away is taken over.
async function learn(file, level, g, io) {
  const claim = `${file}.claim`;
  const end = Date.now() + CLAIM_WAIT_MS;
  while (!(await io.create(claim))) {
    if (Date.now() > end) throw new Error(`${claim} stayed taken`);
    const made = await io.mtime(claim);
    if (made !== undefined && Date.now() - made > CLAIM_STALE_MS) await io.remove(claim);
    else await io.wait(20);
  }
  try {
    const text = await io.read(file);
    if (text === undefined && (await io.exists(file))) throw new Error(`${file} could not be read`);
    await io.replace(file, dump(withTurn(json(text), level, g)));
  } finally {
    await io.remove(claim);
  }
}

export async function stop(input, io) {
  const at = await lastLook(input, io);
  if (!at?.repo || at.cfg.loopguard === "off") return;
  const entry = hold(input, io, at);
  const session = await entry.session;
  const g = session.turn;
  const closed = closeTurn(session, true);
  if (!closed) return;
  // A turn opened again after it closed is learned from once.
  if (closed.resolved_proxy && !(g.turn_key && session.fed_turn === g.turn_key)) {
    session.fed_turn = g.turn_key;
    await io.later(() => learn(`${at.store}/envelope.json`, at.cfg.loopguard_aggr, g, io));
  }
  await save(input, io, entry);
}

export async function sessionEnd(input, io) {
  const hasTranscript = Boolean(input.transcript_path) && (await io.exists(input.transcript_path));
  const at = await (hasTranscript ? arrive : lookAgain)(input, io);
  if (!at?.repo) return;
  const entry = hold(input, io, at, true);
  // With neither a document nor a transcript there is nothing to learn from.
  if (!hasTranscript && !entry.unsaved && !entry.saves && !(await io.exists(entry.file))) return;
  const session = await entry.session;
  closeTurn(session, false);
  Object.assign(session, { ended: seconds(), end_reason: input.reason });
  entry.unsaved++;
  await release(input, io);
  await io.later(() => io.te.start(["fold", "--session", input.session_id], at.repo.root, `${at.store}/fold.log`));
}
