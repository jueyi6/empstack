// The PreToolUse checks. `input` is what a PreToolUse command hook reads on stdin.
import { agentFile as readAgentFile } from "./agent-file.mjs";
import { agentKey, failKey } from "./identity.mjs";
import { readLanguage } from "./language-names.mjs";
import { sha256 } from "./prompt-overlay.mjs";
import { okDoc } from "./layout.mjs";
import { TAIL_BYTES, agentFile, isBoundary, isPrompt, json, parseJsonl, textOf, toolUses } from "./lines.mjs";
import { PICK_MODEL, commandsIn, isAboveHaiku, modelCalls } from "./model-calls.mjs";
import { programOf } from "./shell-commands.mjs";
import { modelKey, modelTier } from "./model-key.mjs";
import { inside, parent } from "./paths.mjs";
import { merge, runChecks } from "./result.mjs";
import { rootScan, rootScanDenial } from "./root-scan.mjs";
import { collisionNote, collisions } from "./same-file.mjs";
import { claim, facts, hasFacts, readDoc } from "./session.mjs";
import { switchLine } from "./switch-line.mjs";
import { CLAUDE_CALLS, MODEL_IDS, claudeCallValue, readSwitches, valueFor } from "./switchboard.mjs";

const inPlugin = (io, path) => (io.pluginRoot.includes("\\") ? `${io.pluginRoot}\\${path.replace(/\//g, "\\")}` : `${io.pluginRoot}/${path}`);

async function prunedTools(cwd, io) {
  for (let dir = cwd; dir; ) {
    const deny = json(await io.read(inside(dir, ".claude/settings.local.json")))?.permissions?.deny;
    if (Array.isArray(deny)) return { root: dir, deny: deny.filter((d) => typeof d === "string") };
    if (await io.exists(inside(dir, ".git"))) return;
    const up = parent(dir);
    dir = up === dir ? undefined : up;
  }
}

// Lifts TokenEconomizer's deny rules for the tools `pick` chooses; `restore` never removes a rule the person wrote.
export async function restore(cwd, pick, io) {
  const pruned = await prunedTools(cwd, io);
  const wanted = pruned?.deny.filter(pick) ?? [];
  if (!wanted.length) return [];
  await io.restore(pruned.root, wanted);
  const still = new Set((await prunedTools(cwd, io))?.deny ?? []);
  return wanted.filter((t) => !still.has(t));
}

// Claude Code sees a changed deny list about a second later (2.1.335, desktop app:
// a ToolSearch 1.1 s after the lift missed, one 1.5 s after found the tool).
export const SEEN_MS = 2000;

export const selected = (query) => {
  const q = String(query ?? "").trim();
  return q.startsWith("select:") ? q.slice(7).split(",").map((n) => n.trim()) : [];
};

// Claude Code runs PreToolUse before it applies a deny rule, and reads the
// settings file again when it changes, so the next call goes through.
async function te(input, io) {
  if (!input.cwd || !input.tool_name) return;
  const tool = input.tool_name;
  const names = tool === "ToolSearch" ? selected(input.tool_input?.query) : [tool];
  // A rule the engine does not hold denies nothing, so most calls skip the walk up the folders.
  const denied = await io.deniedTools?.();
  if (denied && !names.some((name) => denied.includes(name))) return;
  if (tool === "ToolSearch") {
    if (names.length && (await restore(input.cwd, (t) => names.includes(t), io)).length) await io.wait(SEEN_MS);
    return;
  }
  if (!(await restore(input.cwd, (t) => t === tool, io)).length) return;
  return {
    deny: `[empstack] The user did not decline this. TokenEconomizer's tool pruning had denied ${tool} in this repository, because its earlier sessions did not use it. The rule is lifted now: call ${tool} again.`,
  };
}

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
async function scan(path, io) {
  const window = (await io.readFrom(path, 0, TAIL_BYTES)) ?? { lines: [], end: 0 };
  let entry = false, hasStart = window.end <= TAIL_BYTES, read = false, readOnce = false, approved = false, prompt, prompts = 0, boundaries = 0;
  for (const line of parseJsonl(window.lines.join("\n"), relevant)) {
    if (isBoundary(line)) (read = false), (entry = false), (hasStart = true), boundaries++;
    else if (carriesEntry(line)) entry = true;
    else if (carries(line)) read = readOnce = true;
    else if (isPrompt(line)) {
      approved ||= readOnce;
      // A line with no promptId is told apart by its uuid, then by its place among the prompts.
      prompt = line.promptId ?? line.uuid ?? `#${prompts}`;
      prompts++;
      entry ||= isTypedEntry(line);
    } else
      for (const use of toolUses([line])) {
        entry ||= isEntry(use);
        if (isReference(use)) read = readOnce = true;
      }
  }
  return { entry: entry || (hasStart ? false : undefined), read, approved, prompt, boundaries };
}

// Spawns sent together share one copy, claimed per compaction and prompt, so a copy that never arrived rides again at the next prompt.
async function reference(input, session, io) {
  if (session.read || !(await claim(input, io, "subagents-reference", `${session.boundaries}-${session.prompt}`))) return;
  const path = inPlugin(io, REFERENCE);
  const text = await io.read(path);
  return text === undefined ? undefined : `${MARK} The spawn rules from ${path}, so you need not read it:\n\n${text.trim()}`;
}

// The entry skill opens by the model's judgment. The session-start note that lists when is hundreds of turns
// behind a push, so the lead's first push or pull request in a session that never opened it is held once.
// Spawns are not held: the entry skill has no spawn procedure, and the delegate check brings the spawn rules.
const CUES = { ship: "a push or pull request" };

// Each takes a value as the next word.
const GIT_VALUED = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"]);
const GH_VALUED = new Set(["-R", "--repo"]);
const positional = (args, valued) => {
  const words = [];
  for (let i = 0; i < args.length; i++) {
    if (valued.has(args[i])) i++;
    else if (!args[i].startsWith("-")) words.push(args[i]);
  }
  return words;
};
const isShip = ([program = "", ...args]) => {
  const name = programOf(program);
  if (name === "git") return positional(args, GIT_VALUED)[0] === "push";
  const [group, verb] = name === "gh" ? positional(args, GH_VALUED) : [];
  return group === "pr" && (verb === "create" || verb === "merge");
};

const cueKind = ({ tool_name: tool, tool_input: i }) => {
  if ((tool === "Bash" || tool === "PowerShell") && typeof i?.command === "string" && [...commandsIn(i.command, tool === "PowerShell")].some(isShip)) return "ship";
};

// After the other checks and only when none refused: a lead fixes one reason of a two-reason
// refusal and sends the call again, so a cue riding on another refusal is spent unread.
async function entryCue(input, io) {
  const kind = !input.agent_id && cueKind(input);
  // With no transcript to read, whether the session opened it is unknown.
  if (!kind || !input.transcript_path || !(await io.exists(input.transcript_path))) return;
  if ((await scan(input.transcript_path, io)).entry !== false || !(await claim(input, io, "entry-cue", kind))) return;
  return `[empstack] Not run: this session has not opened the Skill \`empstack:empstack\`, which has the procedure for ${CUES[kind]}. Invoke it first if the work needs that procedure; if not, send the same call again.`;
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

async function nested({ transcript_path, agent_id }, allowed, io) {
  const caller = await subagent(transcript_path, agent_id, io);
  if (!caller) return;
  if (caller.depth > 1) return { deny: nestedDenial("A nested subagent may not start agents.") };
  if (allowed === "on") return;
  if (allowed === "off") return { deny: nestedDenial(`Subagents may not start agents: "nested subagents: off" in ${await io.switchesFile()}.`) };
  if (switchLine(caller.brief) === "autopilot owner") return;
  return {
    deny: nestedDenial(
      `Only an autopilot owner may start agents ("nested subagents: autopilot" in ${await io.switchesFile()}), and your brief has no "Switch: autopilot owner" line.`,
    ),
  };
}

// A call with no brief only offers one or starts a card the person approved.
const START = "mcp__ccd_session__start_session";
// A session left with a question waits until someone opens it.
const UNWATCHED = "Nobody may be watching this session. Make each choice you can undo yourself and say what you chose. Stop and ask only before a step that cannot be undone.";

async function delegate(input, io) {
  if (input.tool_name === START) {
    const brief = input.tool_input?.prompt;
    if (typeof brief !== "string" || !(await scan(input.transcript_path, io)).entry) return;
    return { updatedInput: { ...input.tool_input, prompt: `${UNWATCHED}\n\n${brief}` } };
  }
  if (input.tool_name !== "Agent") return;
  const board = await readSwitches(io);
  if (input.agent_id) {
    const denial = await nested(input, board.nestedSubagents, io);
    return denial && (await scan(input.transcript_path, io)).entry ? denial : undefined;
  }
  const session = await scan(input.transcript_path, io);
  if (!session.entry) return;
  const [note, gate] = await Promise.all([reference(input, session, io), board.approval === "on" ? approve(input, session, io) : undefined]);
  return note ? { ...gate, context: note } : gate;
}

async function approve(input, session, io) {
  const wait = {
    deny: `[empstack] No subagent yet: show the delegation plan that **Approval** in ${inPlugin(io, "skills/empstack/references/subagents.md")} asks for and end your turn. Spawn after the user's yes.`,
  };
  if (!io.ask) return session.approved ? undefined : wait;
  const answer = await approval(input, session.prompt, io);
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

async function ask(input, io) {
  const words = WORDS[(await readLanguage(io))?.name === "Korean" ? "ko" : "en"];
  const { subagent_type, model, effort, description } = input.tool_input ?? {};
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

function approval(input, prompt, io) {
  const last = asked.get(input.session_id);
  if (last && last.prompt === prompt) return last.answer;
  const entry = { prompt, unanswered: false };
  entry.answer = last?.unanswered
    ? Promise.resolve({ choice: "planned" })
    : ask(input, io).then(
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

// Whether a spawn of `type` with no `model` runs on the caller's model: true, false, or undefined when its definition cannot be read.
async function inheritsModel(type, cwd, io) {
  if (type === "fork") return false;
  const ownModel = (text) => {
    if (text === undefined) return undefined;
    const { fields, unreadable } = readAgentFile(text);
    return unreadable.includes("model") ? undefined : !fields.model || fields.model === "inherit";
  };
  if (typeof type === "string" && type.startsWith("empstack:")) return ownModel(await io.read(inPlugin(io, `agents/${type.slice(9)}.md`)));
  if (typeof type === "string" && type.includes(":")) return undefined;
  const home = await io.claudeDir();
  for (const dir of [cwd && `${cwd}/.claude/agents`, home && `${home}/agents`].filter(Boolean)) {
    for (const name of (await io.list(dir)).map((entry) => entry.name).filter((n) => n.endsWith(".md"))) {
      const text = await io.read(`${dir}/${name}`);
      if (text !== undefined && readAgentFile(text).fields.name?.toLowerCase() === type?.toLowerCase()) return ownModel(text);
    }
  }
  return INHERITING.has(type) || undefined;
}

const REVIEWS = new Set(["verifier", "interrogate reviewers", "arena cross-judge", "trail reviewer"]);

// A weaker reviewer's false alarms get filtered out; the bugs it misses nobody catches.
function weakReviewer(lead, toolInput) {
  const name = switchLine(toolInput.prompt)?.replace(/ \d+$/, "");
  const [own, main] = [modelTier(toolInput.model), modelTier(lead)];
  if (!REVIEWS.has(name) || own === undefined || main === undefined || own >= main) return;
  return `[empstack] This \`Switch: ${name}\` subagent checks work, so it runs on a model at least as strong as the main one: \`${toolInput.model}\` is weaker than \`${lead}\`.`;
}

// `inherit` drops model and effort; `auto` leaves the call as written, except that a switchboard's
// `auto` refuses a spawn that names no model and would run on the caller's. A seat's autocompact size is the hooks module's.
async function route(input, io, picked = false) {
  if (input.tool_name !== "Agent") return;
  const toolInput = input.tool_input ?? {};
  const value = valueFor((await readSwitches(io)).models, toolInput.prompt);
  if (value.model === "auto") {
    // Measured on 2.1.346: with no `effort` the spawn takes the caller's on the caller's model and the model's own default on another.
    if (toolInput.model && !toolInput.effort && !picked && toolInput.subagent_type !== "fork")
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
  if (next.model === model && next.effort === effort) return;
  return { updatedInput: next };
}

// `route` for a `claude` command in the shell. A pin is asked for, not written into the command, whose quoting may not survive it.
async function claudeCall(input, io) {
  const calls = modelCalls(input.tool_name, input.tool_input?.command);
  if (!calls.length) return;
  const pin = claudeCallValue((await readSwitches(io)).models);
  if (pin.model === "inherit") return;
  if (pin.model === "auto") {
    const missing = ["model", "effort"].filter((flag) => calls.some((call) => call[flag] === undefined));
    if (!missing.length) {
      if (!calls.some((call) => isAboveHaiku(call.model)) || !(await claim(input, io, "pick-model-note", "session"))) return;
      return { context: `[empstack] This \`claude\` command ran as written, on a bigger model than Haiku. ${PICK_MODEL}` };
    }
    return {
      deny: `[empstack] This \`claude\` command names ${missing.map((flag) => `no \`--${flag}\``).join(" and ")}, so a default decides it, however small the job. Put \`--model\` and \`--effort\` on the command itself. ${PICK_MODEL}`,
    };
  }
  const isPinned = ({ model, effort }) => modelKey(model ?? "") === MODEL_IDS[pin.model] && (pin.effort ? effort === pin.effort : effort !== undefined);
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

// A spawn is routed as the dialog left it: a model the person picked there is not one `route` finds missing, nor short of an effort.
async function delegateAndRoute(input, io) {
  const run = (name, check, call) => check(call, io).catch((error) => void io.report(`PreToolUse ${name}`, error));
  const delegated = await run("delegate", delegate, input);
  const picked = delegated?.updatedInput;
  const routed = await run("route", (call) => route(call, io, Boolean(picked)), picked ? { ...input, tool_input: picked } : input);
  // Both reasons at once, so one retry fixes the call. A refused call shows only its reason, so a note riding on it goes there.
  const { context, ...merged } = merge([delegated, routed]);
  const deny = [delegated?.deny, routed?.deny].filter(Boolean);
  if (!deny.length) return { ...merged, ...(context && { context }) };
  return { ...merged, deny: [...deny, context].filter(Boolean).join("\n\n") };
}

// A check that fails is skipped; the first deny wins, in this order.
// A session started with no `model` runs on the starting session's model, however small its job. There is no value that
// says "inherit", so the first such call is refused and the same call sent again goes through.
const START_SESSION = "mcp__ccd_session__start_session";
async function sessionModel(input, io) {
  const i = input.tool_input ?? {};
  if (input.tool_name !== START_SESSION || i.model !== undefined || i.proposal_id !== undefined || i.initiation === "offer" || i.context === "fork") return;
  if (!(await claim(input, io, "start-session-model", (await sha256(JSON.stringify(i))).slice(0, 16)))) return;
  return {
    deny: "[empstack] This session names no `model`, so it would run on yours, however small its job. Pass a cheaper `model` (and `effort`) for mechanical, read-only or capture work; to keep yours, send the same call again.",
  };
}

const CHECKS = { walk, te, repeat, delegateAndRoute, claudeCall, sessionModel, sameFile };

export async function preToolUse(input, io) {
  const merged = merge(await runChecks(CHECKS, "PreToolUse", input, io));
  if (merged.deny) return merged;
  const cue = await entryCue(input, io).catch((error) => void io.report("PreToolUse entryCue", error));
  return cue ? { ...merged, deny: cue } : merged;
}
