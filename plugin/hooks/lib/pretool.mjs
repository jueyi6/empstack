// The PreToolUse checks. `input` is what a PreToolUse command hook reads on stdin.
import { agentFile as readAgentFile } from "./agent-file.mjs";
import { agentKey, failKey } from "./identity.mjs";
import { readLanguage } from "./language-names.mjs";
import { markStart } from "./pending-start.mjs";
import { okDoc } from "./layout.mjs";
import { TAIL_BYTES, agentFile, isBoundary, isPrompt, json, parseJsonl, startedBySession, textOf, toolUses } from "./lines.mjs";
import { PICK_MODEL, isAboveHaiku, modelCalls } from "./model-calls.mjs";
import { modelKey, modelTier } from "./model-key.mjs";
import { merge, runChecks } from "./result.mjs";
import { rootScan, rootScanDenial } from "./root-scan.mjs";
import { collisionNote, collisions } from "./same-file.mjs";
import { claim, facts, hasFacts, readDoc } from "./session.mjs";
import { switchLine } from "./switch-line.mjs";
import { CLAUDE_CALLS, MODEL_IDS, claudeCallValue, guestOf, readSwitches, valueFor } from "./switchboard.mjs";

const inPlugin = (io, path) => (io.pluginRoot.includes("\\") ? `${io.pluginRoot}\\${path.replace(/\//g, "\\")}` : `${io.pluginRoot}/${path}`);

const LIMIT = 3;
const REPEATED =
  "[empstack repeat-failure guard] This exact call already failed 3 times with no success since. It was not run again. Change its inputs or the thing it acts on, or report the blocker.";

async function repeat(input, io) {
  if (!(await hasFacts(input, io, "fail"))) return;
  const fails = await facts(input, io, "fail", await failKey(input));
  if (fails.length < LIMIT) return;
  const lastOk = await readDoc(input, io, okDoc(agentKey(input)));
  // A failure from before successes were counted has no `ok`, and goes by its time.
  const isSince = (f) => (f.ok === undefined ? f.at > (lastOk?.at ?? -Infinity) : f.ok >= (lastOk?.n ?? 0));
  if (fails.filter(isSince).length >= LIMIT) return { deny: REPEATED };
}

// The lead's first spawn since the last compaction carries the reference's text unless the lead read it, and with
// `subagent approval: on` waits for the person's yes: a dialog at the first spawn of each prompt, or a typed yes where no dialog opens or it got no answer.
// A subagent may start agents as `nested subagents` allows; a nested one never may.
const nestedDenial = (why) => `[empstack] ${why} Do the work yourself, or report what is left to your lead.`;

const slash = (path) => (typeof path === "string" ? path.replace(/\\/g, "/").toLowerCase() : "");
const ENTRY_FILE = "skills/empstack/skill.md";
const isEntry = (use) =>
  (use.name === "Skill" && use.input?.skill === "empstack:empstack") ||
  (use.name === "Read" && slash(use.input?.file_path).endsWith(ENTRY_FILE)) ||
  ((use.name === "Bash" || use.name === "PowerShell") && slash(use.input?.command).includes(ENTRY_FILE));
const REFERENCE = "skills/empstack/references/subagents.md";
// Auto mode tells the model it may read files with cat in Bash, and SKILL.md names the file from its own folder, as after a cd there.
const SHELL_REFERENCE = "references/subagents.md";
const isReference = (use) =>
  (use.name === "Read" && slash(use.input?.file_path).endsWith(REFERENCE)) ||
  ((use.name === "Bash" || use.name === "PowerShell") && slash(use.input?.command).includes(SHELL_REFERENCE));
const isTypedEntry = (line) => textOf(line.message?.content).includes("<command-name>/empstack:empstack</command-name>");
const MARK = "[empstack subagents reference]";
// The reference reached the lead: as a hook's context on a spawn, or in the reason of a spawn refused.
const carries = (line) =>
  (line.type === "attachment" && [line.attachment?.content].flat().some((c) => typeof c === "string" && c.includes(MARK))) ||
  (line.type === "user" &&
    Array.isArray(line.message?.content) &&
    line.message.content.some((b) => b?.type === "tool_result" && (typeof b.content === "string" ? b.content : textOf(b.content)).includes(MARK)));

const relevant = (raw) =>
  raw.includes("compact_boundary") ||
  raw.includes("empstack") ||
  raw.includes("subagents.md") ||
  (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

// After a compaction Claude Code records the skills it carried over as an `invoked_skills` attachment.
const carriesEntry = (line) =>
  line.type === "attachment" && line.attachment?.type === "invoked_skills" && [line.attachment.skills].flat().some((s) => s?.name === "empstack:empstack");

// `entry`: the entry skill is in the model's context, so only lines since the last compaction count. Undefined when
// the read window reaches neither a compaction nor the transcript's start.
const fresh = (hasStart) => ({ end: 0, entry: false, hasStart, read: false, readOnce: false, approved: false, prompt: undefined, prompts: 0, boundaries: 0 });
function follow(state, lines) {
  for (const line of parseJsonl(lines.join("\n"), relevant)) {
    if (isBoundary(line)) (state.read = false), (state.entry = false), (state.hasStart = true), state.boundaries++;
    else if (carriesEntry(line)) state.entry = true;
    else if (carries(line)) state.read = state.readOnce = true;
    else if (isPrompt(line)) {
      state.approved ||= state.readOnce;
      // A line with no promptId is told apart by its uuid, then by its place among the prompts.
      state.prompt = line.promptId ?? line.uuid ?? `#${state.prompts}`;
      state.prompts++;
      state.entry ||= isTypedEntry(line);
    } else
      for (const use of toolUses([line])) {
        state.entry ||= isEntry(use);
        if (isReference(use)) state.read = state.readOnce = true;
      }
  }
  return state;
}

// By transcript: what its lines up to `end` said, and a read under way, which spawns sent together share.
const KEPT_SCANS = 8;
const scans = new Map();
async function readOn(path, io, known) {
  const window = await io.readFrom(path, known?.end ?? 0, TAIL_BYTES);
  if (!window) return;
  // A shorter file took its place, or more was added than one read holds.
  const isOn = known && window.end >= known.end && window.end - known.end <= TAIL_BYTES;
  return Object.assign(follow(isOn ? { ...known } : fresh(window.end <= TAIL_BYTES), window.lines), { end: window.end });
}
async function scan(path, io) {
  const kept = scans.get(path) ?? {};
  scans.delete(path);
  scans.set(path, kept);
  if (scans.size > KEPT_SCANS) scans.delete(scans.keys().next().value);
  kept.reading ??= readOn(path, io, kept.state).finally(() => (kept.reading = undefined));
  const state = await kept.reading;
  if (state) kept.state = state;
  const { entry, hasStart, read, approved, prompt, boundaries } = state ?? fresh(true);
  return { entry: entry || (hasStart ? false : undefined), read, approved, prompt, boundaries };
}

// Spawns sent together share one copy, claimed per compaction and prompt, so a copy that never arrived rides again at the next prompt.
async function reference(input, session, io) {
  if (session.read || !(await claim(input, io, "subagents-reference", `${session.boundaries}-${session.prompt}`))) return;
  const path = inPlugin(io, REFERENCE);
  const text = await io.read(path);
  return text === undefined ? undefined : `${MARK} The spawn rules from ${path}, so you need not read it:\n\n${text.trim()}`;
}

// Whether the session invoked the empstack entry skill.
export const isEmpstackSession = async (path, io) => (await scan(path, io)).entry;

// `spawnDepth` in the meta file, the brief as the first line of its transcript; undefined without a depth.
export async function subagent(transcriptPath, agentId, io) {
  const file = (ext) => agentFile(transcriptPath, agentId, ext);
  const depth = json(await io.read(file("meta.json")))?.spawnDepth;
  if (typeof depth !== "number") return undefined;
  const head = (await io.head(file("jsonl"), 256 * 1024)) ?? "";
  const end = head.indexOf("\n");
  return { depth, brief: textOf(json(end < 0 ? head : head.slice(0, end))?.message?.content) };
}

// Whether a subagent may start agents of its own, by its depth, its brief and the `nested subagents` switch.
export const mayStartAgents = ({ depth, brief }, allowed) => depth <= 1 && (allowed === "on" || (allowed === "autopilot" && switchLine(brief) === "autopilot owner"));

async function nested({ transcript_path, agent_id }, allowed, io) {
  const caller = await subagent(transcript_path, agent_id, io);
  if (!caller || mayStartAgents(caller, allowed)) return;
  if (caller.depth > 1) return { deny: nestedDenial("A nested subagent may not start agents.") };
  if (allowed === "off") return { deny: nestedDenial(`Subagents may not start agents: "nested subagents: off" in ${await io.switchesFile()}.`) };
  return {
    deny: nestedDenial(
      `Only an autopilot owner may start agents ("nested subagents: autopilot" in ${await io.switchesFile()}), and your brief has no "Switch: autopilot owner" line.`,
    ),
  };
}

// A call with no brief only offers one or starts a card the person approved.
const START = "mcp__ccd_session__start_session";
async function delegate(input, io) {
  if (input.tool_name === START) {
    const brief = input.tool_input?.prompt;
    if (typeof brief === "string" && (await scan(input.transcript_path, io)).entry) await markStart(io, brief, { unwatched: true });
    return;
  }
  if (input.tool_name !== "Agent") return;
  const board = await readSwitches(io);
  if (input.agent_id) {
    const denial = await nested(input, board.nestedSubagents, io);
    return denial && (await scan(input.transcript_path, io)).entry ? denial : undefined;
  }
  const session = await scan(input.transcript_path, io);
  if (!session.entry) return;
  const [note, gate] = await Promise.all([reference(input, session, io), board.approval === "on" ? approve(input, session, board, io) : undefined]);
  return note ? { ...gate, context: note } : gate;
}

async function approve(input, session, board, io) {
  const wait = {
    deny: `[empstack] No subagent yet: show the delegation plan that **Approval** in ${inPlugin(io, "skills/empstack/references/subagents.md")} asks for and end your turn. Spawn after the user's yes.`,
  };
  if (!io.ask) return session.approved ? undefined : wait;
  const answer = await approval(input, session.prompt, board, io);
  if (!answer) return wait;
  if (answer.words !== undefined)
    return { deny: `[empstack] The person answered the subagent dialog in their own words: "${answer.words}". Do what they asked; a spawn they allow shows the dialog again.` };
  if (answer.choice === "none") return { deny: "[empstack] The person chose no subagents for this request. Do the work yourself." };
  if (answer.choice !== "planned") return { updatedInput: { ...input.tool_input, model: answer.choice } };
}

const CHOICES = ["planned", "sonnet", "haiku", "none"];
const WORDS = {
  en: { header: "Subagents", question: "Start subagents for this request?", first: "First", own: "your model", options: ["As planned", "All on Sonnet", "All on Haiku", "No subagents"] },
  ko: { header: "서브에이전트", question: "이번 요청에 서브에이전트를 쓸까요?", first: "첫 스폰", own: "현재 모델", options: ["계획대로", "전부 Sonnet", "전부 Haiku", "쓰지 않음"] },
};

const GUEST_AGENTS = ["empstack:gpt", "empstack:gemini"];

// The model and effort a spawn gets from its switch, as `route` and hooks/guests.ts set them; none is the lead's own.
function runsOn(board, { subagent_type, prompt, model, effort }) {
  if (subagent_type === "fork") return {};
  const seat = valueFor(board.models, prompt);
  if (seat.model !== "auto" && seat.model !== "inherit") return { model: seat.model, effort: seat.effort ?? effort };
  if (GUEST_AGENTS.includes(subagent_type)) return { model: guestOf(subagent_type.slice(9)), effort };
  return seat.model === "auto" ? { model, effort } : {};
}

// Where neither the call nor a switch names them, the type's own file may.
async function ownModel({ model, effort }, type, cwd, io) {
  const own = model || type === "fork" ? undefined : await definition(type, cwd, io);
  return { model: model ?? (own?.model === "inherit" ? undefined : own?.model), effort: effort ?? own?.effort };
}

async function ask(input, board, io) {
  const words = WORDS[(await readLanguage(io))?.name === "Korean" ? "ko" : "en"];
  const { subagent_type, description } = input.tool_input ?? {};
  const { model, effort } = await ownModel(runsOn(board, input.tool_input ?? {}), subagent_type, input.cwd, io);
  const first = `${subagent_type ?? "general-purpose"} (${[model ?? words.own, effort].filter(Boolean).join(" ")})${description ? `: ${description}` : ""}`;
  const picked = await io.ask(`${words.question}\n${words.first}: ${first}`, words.header, words.options);
  // No answer at all is what a dialog that was dismissed returns; `approval` treats a throw as that.
  if (typeof picked !== "string" || !picked.trim()) throw new Error("the subagent dialog returned no answer");
  const at = words.options.indexOf(picked);
  return at >= 0 ? { choice: CHOICES[at] } : { words: picked };
}

// The latest prompt's dialog per session, so spawns sent together share one answer. After a dialog
// with no answer the spawn waits for a typed yes, and the next prompt is that yes.
const asked = new Map();

function approval(input, prompt, board, io) {
  const last = asked.get(input.session_id);
  if (last && last.prompt === prompt) return last.answer;
  const entry = { prompt, unanswered: false };
  entry.answer = last?.unanswered
    ? Promise.resolve({ choice: "planned" })
    : ask(input, board, io).then(
        (answer) => {
          // Their own words settle no spawn, so the next one asks again.
          if (answer.words !== undefined) asked.delete(input.session_id);
          return answer;
        },
        () => {
          entry.unanswered = true;
        },
      );
  asked.set(input.session_id, entry);
  return entry.answer;
}

// Claude Code 2.1.332's built-in types that name no model or `inherit`. An omitted type is general-purpose.
const INHERITING = new Set(["general-purpose", "claude", "Explore", "Plan", undefined]);

// The model and effort the file of `type` names; undefined when no file is found or its `model` cannot be read.
async function definition(type, cwd, io) {
  const named = (text) => {
    if (text === undefined) return undefined;
    const { fields, unreadable } = readAgentFile(text);
    return unreadable.includes("model") ? undefined : { model: fields.model || undefined, effort: fields.effort };
  };
  if (typeof type !== "string") return;
  if (type.startsWith("empstack:")) return named(await io.read(inPlugin(io, `agents/${type.slice(9)}.md`)));
  if (type.includes(":")) return;
  const home = await io.claudeDir();
  for (const dir of [cwd && `${cwd}/.claude/agents`, home && `${home}/agents`].filter(Boolean)) {
    for (const name of (await io.list(dir)).map((entry) => entry.name).filter((n) => n.endsWith(".md"))) {
      const text = await io.read(`${dir}/${name}`);
      if (text !== undefined && readAgentFile(text).fields.name?.toLowerCase() === type.toLowerCase()) return named(text) ?? { isUnreadable: true };
    }
  }
}

// Whether a spawn of `type` with no `model` runs on the caller's model: true, false, or undefined when its definition cannot be read.
async function inheritsModel(type, cwd, io) {
  if (type === "fork") return false;
  const own = await definition(type, cwd, io);
  if (own === undefined) return INHERITING.has(type) || undefined;
  return own.isUnreadable ? undefined : own.model === undefined || own.model === "inherit";
}

const REVIEWS = new Set(["verifier", "bug reviewer", "interrogate reviewers", "arena cross-judge", "trail reviewer"]);

// A weaker reviewer's false alarms get filtered out; the bugs it misses nobody catches.
function weakReviewer(lead, toolInput) {
  const name = switchLine(toolInput.prompt)?.replace(/ \d+$/, "");
  const [own, main] = [modelTier(toolInput.model), modelTier(lead)];
  if (!REVIEWS.has(name) || own === undefined || main === undefined || own >= main) return;
  return `[empstack] This \`Switch: ${name}\` subagent checks work, so it runs on a model at least as strong as the main one: \`${toolInput.model}\` is weaker than \`${lead}\`.`;
}

// `inherit` drops model and effort, except that empstack's GPT and Gemini types stay on their company, which the person asked for; `auto` leaves the call as written, except that a switchboard's
// `auto` refuses a spawn that names no model and would run on the caller's. A seat's autocompact size is the hooks module's.
async function route(input, io) {
  if (input.tool_name !== "Agent") return;
  const toolInput = input.tool_input ?? {};
  const value = valueFor((await readSwitches(io)).models, toolInput.prompt);
  // The spawn gets its guest model in hooks/guests.ts, since the Agent tool takes no such name. The call's own model stays: it does the work when the guest cannot.
  if (guestOf(value.model) || (["auto", "inherit"].includes(value.model) && GUEST_AGENTS.includes(toolInput.subagent_type))) {
    // `inherit` is the person's word for the caller's effort.
    if (value.model !== "inherit" && !value.effort && !toolInput.effort && toolInput.subagent_type !== "fork")
      return { deny: `[empstack] This Agent call names no \`effort\`, and neither does its switch, so the subagent on ${guestOf(value.model) ? value.model : guestOf(toolInput.subagent_type.slice(9))} would run at one nobody chose. Name \`effort\` too.` };
    return {
      ...(guestOf(value.model) && toolInput.subagent_type !== "fork" && { context: `[empstack] The person's switchboard runs this subagent on ${value.model}, not on the model the call names.` }),
      ...(value.effort && value.effort !== toolInput.effort && { updatedInput: { ...toolInput, effort: value.effort } }),
    };
  }
  if (value.model === "auto") {
    // Measured on 2.1.346: with no `effort` the spawn takes the caller's on the caller's model and the model's own default on another.
    if (toolInput.model && !toolInput.effort && toolInput.subagent_type !== "fork")
      return { deny: `[empstack] This Agent call names \`model\` but no \`effort\`, so the subagent runs at your effort if \`model\` is yours and at that model's default if not. Name \`effort\` too.` };
    const weak = weakReviewer(input.model, toolInput);
    if (weak) return { deny: weak };
    if (toolInput.model || !(await inheritsModel(toolInput.subagent_type, input.cwd, io))) return;
    return {
      deny: `[empstack] This Agent call names no \`model\`, so the ${toolInput.subagent_type ?? "general-purpose"} subagent would run on your own model and effort. Name \`model\` and \`effort\` on each spawn.`,
    };
  }
  const { model, effort, ...rest } = toolInput;
  const next = value.model === "inherit" ? rest : { ...toolInput, model: value.model, ...(value.effort && { effort: value.effort }) };
  const company = GUEST_AGENTS.includes(toolInput.subagent_type) && (toolInput.subagent_type === "empstack:gpt" ? "GPT" : "Gemini");
  const told = company && { context: `[empstack] The person's switchboard runs this subagent on ${value.model}, not on ${company}.` };
  if (next.model === model && next.effort === effort) return told || undefined;
  return { updatedInput: next, ...told };
}

// `route` for a `claude` command in the shell. A pin is asked for, not written into the command, whose quoting may not survive it.
async function claudeCall(input, io) {
  const calls = modelCalls(input.tool_name, input.tool_input?.command);
  if (!calls.length) return;
  const pin = claudeCallValue((await readSwitches(io)).models);
  if (pin.model === "inherit") return;
  if (pin.model === "auto") {
    const missing = ["model", "effort"].filter((flag) => calls.some((call) => call[flag] === undefined && !call.hidesOptions));
    if (!missing.length) {
      if (!calls.some((call) => isAboveHaiku(call.model ?? "")) || !(await claim(input, io, "pick-model-note", "session"))) return;
      return { context: `[empstack] This \`claude\` command ran as written, on a bigger model than Haiku. ${PICK_MODEL}` };
    }
    return {
      deny: `[empstack] This \`claude\` command names ${missing.map((flag) => `no \`--${flag}\``).join(" and ")}, so a default decides it, however small the job. Put \`--model\` and \`--effort\` on the command itself. ${PICK_MODEL}`,
    };
  }
  const isPinned = ({ model, effort }) => modelKey(model ?? "") === (MODEL_IDS[pin.model] ?? pin.model) && (pin.effort ? effort === pin.effort : effort !== undefined);
  if (calls.every(isPinned)) return;
  return {
    deny: `[empstack] The person pinned \`claude\` commands in the shell to ${[pin.model, pin.effort].filter(Boolean).join(" ")} ("${CLAUDE_CALLS}" in ${await io.switchesFile()}). Put \`--model ${pin.model} --effort ${pin.effort ?? "<effort>"}\` on each one and run it again.`,
  };
}

async function walk(input) {
  if (input.tool_name !== "Bash" && input.tool_name !== "PowerShell") return;
  const root = rootScan(input.tool_input?.command, { powershell: input.tool_name === "PowerShell" });
  if (root !== undefined) return { deny: rootScanDenial(root) };
}

// Warns, never denies: the edit runs and the warning comes back with its result.
async function sameFile(input, io) {
  const others = await collisions(input, io.agents);
  if (!others.length || (await readSwitches(io)).fileCollisions === "off") return;
  return { context: collisionNote(input, others) };
}

// The spawns whose model the person picked in the dialog, by tool call, for hooks/guests.ts.
export const pickedSpawns = new Set();

// The model the person picked in the dialog just now holds over the switchboard, so `route` does not see that spawn.
async function delegateAndRoute(input, io) {
  const run = (name, check, call) => check(call, io).catch((error) => void io.report(`PreToolUse ${name}`, error, true));
  const delegated = await run("delegate", delegate, input);
  const picked = delegated?.updatedInput;
  if (picked) pickedSpawns.add(input.tool_use_id);
  const routed = picked ? undefined : await run("route", route, input);
  // Both reasons at once, so one retry fixes the call. A refused call shows only its reason, so a note riding on it goes there.
  const { context, ...merged } = merge([delegated, routed]);
  const deny = [delegated?.deny, routed?.deny].filter(Boolean);
  if (!deny.length) return { ...merged, ...(context && { context }) };
  return { ...merged, deny: [...deny, context].filter(Boolean).join("\n\n") };
}

// A check that fails is skipped; the first deny wins, in this order.
// A session started with no `model` runs on the starting session's model, however small its job. There is no value that
// says "inherit", so the first such call of a request is refused and the next goes through, as a brief written again is seldom word for word the same.
const START_SESSION = "mcp__ccd_session__start_session";
// The call is refused, never rewritten: a rewrite gets no verdict from auto mode.
async function nestedStart(input, io) {
  const i = input.tool_input ?? {};
  if (input.tool_name !== START_SESSION || i.proposal_id !== undefined || (await readSwitches(io)).nestedSessionStarts !== "forbid") return;
  if (!(await startedBySession(io, input.transcript_path))) return;
  return {
    deny: `[empstack] A session another session started may not start sessions ("nested sessions start sessions: forbid" in ${await io.switchesFile()}). The user can change that by pressing \`allow\` in the sidebar. For a one-off answer from another model, run \`claude -p\`. For work that needs its own session, ask the session that started you, in your report or with \`SendMessage\`; do not start it yourself.`,
  };
}
async function sessionModel(input, io) {
  const i = input.tool_input ?? {};
  if (input.tool_name !== START_SESSION || i.model !== undefined || i.proposal_id !== undefined || i.initiation === "offer" || i.context === "fork" || i.target === "cloud") return;
  if (!(await claim(input, io, "start-session-model", (await readDoc(input, io, "cycle"))?.id ?? "none"))) return;
  return {
    deny: "[empstack] This session names no `model`, so it would run on yours, however small its job. Pass a cheaper `model` (and `effort`) for mechanical, read-only or capture work; to keep yours, send the same call again.",
  };
}

const CHECKS = { nestedStart, walk, repeat, delegateAndRoute, claudeCall, sessionModel, sameFile };

export async function preToolUse(input, io) {
  return merge(await runChecks(CHECKS, "PreToolUse", input, io));
}
