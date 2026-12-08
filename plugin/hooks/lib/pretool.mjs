// `io` reaches the files and TokenEconomizer, from the module's `$` or Node (node-io.mjs):
//   read(path)            the file's text; undefined when it cannot be read
//   exists(path)
//   list(path)            the names in a folder; [] when it cannot be read
//   head(path, bytes)     the text of the file's first `bytes`; undefined when it cannot be read
//   tail(path, bytes)     the whole lines among its last `bytes`; undefined when it cannot be read
//   restore(root, tools)  runs TokenEconomizer's `toolprune restore` in `root`, 4 s at most
//   report(where, error)  a swallowed failure, logged with EMPSTACK_DEBUG=1
//   stateRoot(), switchesFile()  where those are, found only when a check needs them
//   pluginRoot            the plugin's folder
// `input` is what a PreToolUse command hook reads on stdin.
import { agentFile as readAgentFile } from "./agent-file.mjs";
import { agentKey, failKey } from "./identity.mjs";
import { docName, factParts, sessionParts } from "./layout.mjs";
import { agentFile, isBoundary, isPrompt, parseJsonl, TAIL_BYTES, textOf, toolUses } from "./lines.mjs";
import { merge } from "./result.mjs";
import { rootScan, rootScanDenial } from "./root-scan.mjs";
import { switchLine } from "./switch-line.mjs";
import { parseSwitches, valueFor } from "./switchboard.mjs";

export const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const readSwitches = async (io) => parseSwitches((await io.read(await io.switchesFile())) ?? "");

const inPlugin = (io, path) => (io.pluginRoot.includes("\\") ? `${io.pluginRoot}\\${path.replace(/\//g, "\\")}` : `${io.pluginRoot}/${path}`);

export const inside = (dir, name) => (/[\\/]$/.test(dir) ? `${dir}${name}` : `${dir}/${name}`);

export function parent(dir) {
  const path = /^([A-Za-z]:)?[\\/]+$/.test(dir) ? dir : dir.replace(/[\\/]+$/, "");
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (at < 0) return dir;
  const head = path.slice(0, at);
  return head === "" || /^[A-Za-z]:$/.test(head) ? path.slice(0, at + 1) : head;
}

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

// Claude Code runs PreToolUse before it applies a deny rule, and reads the
// settings file again when it changes, so the next call goes through.
async function te(input, io) {
  if (!input.cwd || !input.tool_name) return;
  const tool = input.tool_name;
  if (!(await restore(input.cwd, (t) => t === tool, io)).length) return;
  return {
    deny: `[empstack] The user did not decline this. TokenEconomizer's tool pruning had denied ${tool} in this repository, because its earlier sessions did not use it. The rule is lifted now: call ${tool} again.`,
  };
}

const LIMIT = 3;
const REPEATED =
  "[empstack repeat-failure guard] This exact call already failed 3 times with no success since. It was not run again. Change its inputs or the thing it acts on, or report the blocker.";

export async function facts(io, dir) {
  const names = (await io.list(dir)).filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort();
  const values = await Promise.all(names.map(async (n) => json(await io.read(`${dir}/${n}`))));
  return values.filter((v) => v !== undefined);
}

async function repeat(input, io) {
  const session = [await io.stateRoot(), ...sessionParts(input.session_id)].join("/");
  if (!(await io.exists([session, ...factParts("fail")].join("/")))) return;
  const fails = await facts(io, [session, ...factParts("fail", await failKey(input))].join("/"));
  if (fails.length < LIMIT) return;
  const lastOk = json(await io.read(`${session}/${docName(`ok-${agentKey(input)}`)}`))?.at ?? -Infinity;
  if (fails.filter((f) => f.at > lastOk).length >= LIMIT) return { deny: REPEATED };
}

// The lead's first spawn waits for the reference read since the last compaction, and with `subagent approval: on` for the person's yes.
// A subagent may start agents as `nested subagents` allows; a nested one never may.
const nestedDenial = (why) => `[empstack] ${why} Do the work yourself, or report what is left to your lead.`;

const slash = (path) => (typeof path === "string" ? path.replace(/\\/g, "/").toLowerCase() : "");
const isEntry = (use) =>
  (use.name === "Skill" && use.input?.skill === "empstack:empstack") ||
  (use.name === "Read" && slash(use.input?.file_path).endsWith("skills/empstack/skill.md"));
const REFERENCE = "skills/empstack/references/subagents.md";
// Auto mode tells the model it may read files with cat in Bash.
const isReference = (use) =>
  (use.name === "Read" && slash(use.input?.file_path).endsWith(REFERENCE)) ||
  ((use.name === "Bash" || use.name === "PowerShell") && slash(use.input?.command).includes(REFERENCE));
const isTypedEntry = (line) => textOf(line.message?.content).includes("<command-name>/empstack:empstack</command-name>");

const relevant = (raw) =>
  raw.includes("compact_boundary") || raw.includes("empstack") || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

async function scan(path, io) {
  let entry = false, read = false, readOnce = false, approved = false;
  for (const line of parseJsonl((await io.tail(path, TAIL_BYTES)) ?? "", relevant)) {
    if (isBoundary(line)) read = false;
    else if (isPrompt(line)) {
      approved ||= readOnce;
      entry ||= isTypedEntry(line);
    } else
      for (const use of toolUses([line])) {
        entry ||= isEntry(use);
        if (isReference(use)) read = readOnce = true;
      }
  }
  return { entry, read, approved };
}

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
// A path with spaces is often quoted: `Read "C:/My Docs/.../worker.md" before ...`.
const KICKOFF = /^\s*Read\s.*\bworker\.md["'`]?\s+before anything else\b/;

async function delegate(input, io) {
  if (input.tool_name === START) {
    const brief = input.tool_input?.prompt;
    if (typeof brief !== "string" || KICKOFF.test(brief)) return;
    const worker = inPlugin(io, "skills/empstack/worker.md");
    const unbriefed = `[empstack] Nobody watches a session you start, so it follows the worker rules. Make the brief's first line \`Read ${worker} before anything else.\`, follow "Sessions you start" in ${inPlugin(io, "skills/empstack/references/subagents.md")}, then call start_session again.`;
    return (await scan(input.transcript_path, io)).entry ? { deny: unbriefed } : undefined;
  }
  if (input.tool_name !== "Agent") return;
  const board = await readSwitches(io);
  if (input.agent_id) {
    const denial = await nested(input, board.nestedSubagents, io);
    return denial && (await scan(input.transcript_path, io)).entry ? denial : undefined;
  }
  const session = await scan(input.transcript_path, io);
  if (!session.entry) return;
  if (!session.read)
    return { deny: `[empstack] Read ${inPlugin(io, "skills/empstack/references/subagents.md")} before this session's first subagent, then call Agent again.` };
  if (board.approval === "on" && !session.approved)
    return {
      deny: `[empstack] No subagent yet: show the delegation plan that **Approval** in ${inPlugin(io, "skills/empstack/SKILL.md")} asks for and end your turn. Spawn after the user's yes.`,
    };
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
    for (const name of (await io.list(dir)).filter((n) => n.endsWith(".md"))) {
      const text = await io.read(`${dir}/${name}`);
      if (text !== undefined && readAgentFile(text).fields.name?.toLowerCase() === type?.toLowerCase()) return ownModel(text);
    }
  }
  return INHERITING.has(type) || undefined;
}

// `inherit` drops model and effort; `auto` leaves the call as written, except that a switchboard's
// `auto` refuses a spawn that names no model and would run on the caller's. A seat's autocompact size is the hooks module's.
async function route(input, io) {
  if (input.tool_name !== "Agent") return;
  const toolInput = input.tool_input ?? {};
  const board = await io.read(await io.switchesFile());
  const value = valueFor(parseSwitches(board ?? "").models, toolInput.prompt);
  if (value.model === "auto") {
    if (board === undefined || toolInput.model || !(await inheritsModel(toolInput.subagent_type, input.cwd, io))) return;
    return {
      deny: `[empstack] This Agent call names no \`model\`, so the ${toolInput.subagent_type ?? "general-purpose"} subagent would run on your own model and effort. Name \`model\` and \`effort\` on each spawn.`,
    };
  }
  const { model, effort, ...rest } = toolInput;
  const next = value.model === "inherit" ? rest : { ...toolInput, model: value.model, ...(value.effort && { effort: value.effort }) };
  if (next.model === model && next.effort === effort) return;
  return { updatedInput: next };
}

async function walk(input) {
  if (input.tool_name !== "Bash") return;
  const root = rootScan(input.tool_input?.command);
  if (root !== undefined) return { deny: rootScanDenial(root) };
}

// A check that fails is skipped; the first deny wins, in this order.
const CHECKS = { walk, te, repeat, delegate, route };

export async function preToolUse(input, io) {
  const results = await Promise.all(
    Object.entries(CHECKS).map(([name, check]) =>
      check(input, io).catch((error) => {
        io.report(`PreToolUse ${name}`, error);
      }),
    ),
  );
  return merge(results);
}
