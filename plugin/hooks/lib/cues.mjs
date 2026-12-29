// Every text empstack puts in front of the model, by a stable id, and the act after it that counts as following it.
// Both come from the transcript alone, so a live session and an old transcript are judged by the same code.
// `used(act, shown)` sees each later tool call of the same agent, `said(text)` its later replies; a cue with neither
// cannot be judged from acts, and `weak` says why a match proves less than it seems.
import { CHECKPOINT_NOTE, CONTEXT_TOOL, CONTEXT_TOOL_DESCRIPTION } from "./compaction.mjs";
import { hasStatus } from "./finish.mjs";
import { LANGUAGES, MINIMUM, REPLY_LETTERS, share } from "./language.mjs";
import { isBoundary, json, opensTurn, textOf } from "./lines.mjs";
import { keysOf } from "./mcp-instructions.mjs";
import { modelCalls } from "./model-calls.mjs";
import { PLAN_TOOLS } from "./plan.mjs";
import { NOTE as REREAD } from "./posttool.mjs";
import { selected } from "./pruning.mjs";
import { EDIT_TOOLS as EDITS } from "./same-file.mjs";
import { SHELLS, isPlanTool, isReadOnly } from "./serial-reads.mjs";
import { SUMMARY_SHAPE } from "./summary.mjs";
import { switchLine } from "./switch-line.mjs";
import { PREFIX } from "./tool-output-fold.mjs";

const slashed = (text) => text.replace(/\\\\|\\/g, "/").toLowerCase();

const skill = (name) => (act) => act.name === "Skill" && act.input.skill === name;
const opens = (path) => (act) => (act.name === "Read" || SHELLS.has(act.name)) && act.has(path);
const any = (...tests) => (act, shown) => tests.some((test) => test(act, shown));
const briefed = (name) => (act) => act.name === "Agent" && switchLine(act.input.prompt)?.replace(/ \d+$/, "") === name;
const isHaiku = (act) => modelCalls(act.name, act.input.command).some(({ model }) => /haiku/i.test(model ?? ""));
const namesAny = (act, { names }) => names.some((name) => act.has(name));
const opensAny = (act, shown) => (act.name === "Read" || SHELLS.has(act.name)) && namesAny(act, shown);

// The tools a tool pruning line lists: `A, B; the tools of these MCP servers: x (3), y (1)`, or the ones it gave back.
function prunedNames(text) {
  const [listed, servers = ""] = text.replace(/^\[empstack\][^:]*: /, "").split(/(?:; |^)the tools of these MCP servers: /);
  const tools = listed.split(". ")[0].split(", ").filter((name) => /^\w+$/.test(name));
  return [...tools, ...[...servers.matchAll(/([\w-]+) \(\d+\)/g)].map((m) => `mcp__${m[1]}__`)];
}
const wordsOf = (text) => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => !["", "mcp", "claude", "ai", "plugin"].includes(word));
// A server's name ends in `__` and stands for its tools; a search finds it by any word of it, and a tool by all of its own.
function callsPruned(act, { names }) {
  const isOne = (tool) => names.some((name) => (name.endsWith("__") ? tool.startsWith(name) : tool === name));
  if (act.name !== "ToolSearch") return isOne(act.name);
  const query = String(act.input.query ?? "");
  if (query.trim().startsWith("select:")) return selected(query).some(isOne);
  const asked = new Set(wordsOf(query));
  return names.some((name) => {
    const words = wordsOf(name);
    return words.length > 0 && (name.endsWith("__") ? words.some((w) => asked.has(w)) : words.every((w) => asked.has(w)));
  });
}

const inLanguage = (text, { text: cue }) => {
  // An offer may name only the languages of a script, which share its letters.
  const language = LANGUAGES.find(({ name }) => cue.includes(name));
  const { letters, ratio } = language ? share(text, language) : { letters: 0 };
  return letters < REPLY_LETTERS ? undefined : ratio >= MINIMUM;
};
const listed = (text) => [...text.matchAll(/^- (.+?)(?:: |$)/gm)].map((m) => m[1]);
const quoted = (text) => [...text.matchAll(/`([^`\n]{5,80})`/g)].map((m) => m[1]).filter((name) => /[/. ]/.test(name));

// The files the session note names under its skills folder, by full path: work on a checkout of empstack opens files of the same names.
const indexed = (text) => {
  const skills = /`([^`]+\/skills)`/.exec(text)?.[1];
  return skills ? [...text.matchAll(/`([\w/-]+\.md)`/g)].map((m) => `${skills}/${m[1]}`) : [];
};
const SESSION_NOTE = /^empstack is this user's engineering workflow/;
// Ordered: the first `is` that matches a paragraph names it. `until: "turn"` gives up at the next prompt, the rest at
// the next compaction, which takes the text out of context; `standing` text is in every request of the session.
export const CUES = [
  { id: "session-note", is: SESSION_NOTE, names: indexed, used: any(skill("empstack:empstack"), opensAny), act: "a file the note names opened, or Skill empstack:empstack called by the model" },
  { id: "pick-model", is: /^Start `claude -p` at /, used: isHaiku, act: "a `claude` command on Haiku", weak: "most sessions start no `claude` command" },
  { id: "memory-note", is: /^Persistent memory: /, names: (t) => [/`([^`]+)`/.exec(t)?.[1]], used: (act, s) => EDITS.has(act.name) && namesAny(act, s), act: "a write in the memory folder", weak: "few sessions learn something worth saving" },
  { id: "plan-use", is: /^Plan use: / },
  { id: "switches-set", is: /^empstack switches: / },
  { id: "facts", is: /^# repo operating manual \(/, names: quoted, used: namesAny, act: "a tool call with a path or command the facts quote", weak: "the model may know it from the repository" },
  { id: "repo-map", is: /^# Repository map\n/, names: (t) => [...t.matchAll(/[\w./-]+\.\w{1,5}\b/g)].map((m) => m[0]), used: namesAny, act: "a tool call with a file the map lists", weak: "the model may find it by search" },
  { id: "tool-pruning", is: /^\[empstack\] Tool pruning left out /, names: prunedNames, used: callsPruned, act: "a ToolSearch for, or a call of, a listed tool" },
  { id: "tool-pruning-late", is: /^\[empstack\] Since this session's last prompt, tool pruning took/, names: prunedNames, used: callsPruned, act: "a ToolSearch for, or a call of, a listed tool" },
  { id: "tools-restored", is: /^\[empstack\] Tool pruning had left /, names: (t) => t.match(/\bmcp__\w[\w-]*|\b[A-Z][A-Za-z]+(?= out of|, )/g) ?? [], used: callsPruned, act: "a call of a restored tool" },
  { id: "mcp-instructions", is: /^\[empstack\] Instructions of the MCP server /, names: (t) => keysOf(/server (.+?), held/.exec(t)?.[1] ?? "").map((key) => `mcp__${key}__`), used: callsPruned, act: "a call of that server's tools" },
  { id: "compact-trust", is: /^Actual tool results outrank plans or claims/ },
  { id: "compact-reload", is: /^empstack skills and playbooks used before this compaction/, names: (t) => [...t.matchAll(/skills\/(\S+\.md)$/gm)].map((m) => m[1]), used: (act, s) => namesAny(act, s) || (act.name === "Skill" && s.text.includes(`- ${act.input.skill}:`)), act: "a listed file or skill opened again" },
  { id: "compact-record", is: /^The full pre-compact record is in /, names: (t) => [/([\w-]+\.jsonl)/.exec(t)?.[1]], used: namesAny, act: "a tool call with the transcript's name" },
  { id: "summary-shape", is: /^Write this summary as a handoff to an engineer/, once: true, act: "a summary with 5 of its 7 headings" },
  { id: "meter", is: /^(Context: \d|ctx \d|empstack context:)/, used: (act) => act.name === CONTEXT_TOOL, act: "adaptive-autocompact called", weak: "the tool's own description asks for the same call" },
  { id: "meter-raise", is: /^Raise it \(/, used: (act) => act.name === CONTEXT_TOOL, act: "adaptive-autocompact called", weak: "leaving it to compact also follows the note" },
  { id: "meter-checkpoint", is: new RegExp(`^${CHECKPOINT_NOTE.split(".")[0]}`), until: "turn", used: (act) => EDITS.has(act.name) && /\.(md|txt)$/i.test(act.input.file_path ?? ""), act: "a .md or .txt written in that turn", weak: "any such file counts" },
  { id: "entry-cue", is: /^\[empstack\] In an unattended run/, used: opens("skills/empstack/references/unattended.md"), act: "a read of references/unattended.md", weak: "only an unattended request calls for it" },
  { id: "switches-changed", is: /^\[empstack\] \S.* changed during this session\. These lines changed:/ },
  { id: "language-note", is: /^\[empstack language\] Your last notes to the user were/, until: "turn", said: inLanguage, act: "the next text of 30+ letters in the language" },
  { id: "language-rewrite", is: /^\[empstack language\] Your reply was/, until: "turn", said: inLanguage, act: "the next text of 30+ letters in the language" },
  { id: "language-offer", is: /^\[empstack language\] The user writes in/, until: "turn", said: inLanguage, act: "the next text of 30+ letters in the language" },
  { id: "pick-model-note", is: /^\[empstack\] This `claude` command ran as written/, used: isHaiku, act: "a later `claude` command on Haiku" },
  { id: "prose-note", is: /^\[empstack\] You just wrote comments or agent-facing prose/, until: "turn", used: any((act, s) => EDITS.has(act.name) && act.input.file_path === s.lastEdit, opens("technical-writing/skill.md")), act: "the same file edited again, or the writing skill read", weak: "agents edit one file several times anyway" },
  { id: "serial-reads", is: /^\[empstack\] Your last \d+ messages each made only read-only calls/, until: "turn", messages: 3, act: "several calls in one of the next 3 messages that read", weak: "agents batch reads without it too" },
  { id: "same-file", is: /^\[empstack\] \S.* was also edited by / },
  { id: "test-exit", is: /^\[empstack\] `[^]*` exit \d+; the (?:pipe|command) after it hid that/ },
  { id: "test-pass", is: /^\[empstack\] `[^]*` exit 0: \d+ pass, 0 fail(?:, \d+ skipped)?\.$/ },
  { id: "test-run", is: /^\[empstack\] `/, names: (t) => [/[\\/]test-runs[\\/][^\\/]+[\\/]([\w-]+)/.exec(t)?.[1]], key: (s) => s.names[0], used: namesAny, act: "the saved output opened", weak: "the note gives the result itself, so no read is needed" },
  { id: "subagents-reference", is: /^\[empstack subagents reference\]/, used: (act) => act.name === "Agent" && switchLine(act.input.prompt) !== undefined, act: "a later Agent brief with a Switch line" },
  { id: "worker-contract", is: /^\[empstack worker contract\]/, said: (text) => hasStatus(text) || undefined, act: "a report that starts with Status" },
  { id: "worker-rules", is: /^\[empstack worker rules\]/, said: (text) => hasStatus(text) || undefined, act: "a report that starts with Status", weak: "the contract line asks for it too, and the rules ask for more" },
  { id: "finish-plan", is: /^Your plan still has open items:/, until: "turn", used: (act) => PLAN_TOOLS.includes(act.name), act: "a plan tool called" },
  { id: "finish-reach", is: /^Your edits changed these names, and this turn/, until: "turn", names: listed, used: namesAny, act: "a listed file opened", weak: "a reply that says why not also follows it" },
  { id: "finish-bug-review", is: /^This request added \d+ lines of code to:/, until: "turn", used: any(briefed("bug reviewer"), briefed("verifier")), act: "a bug reviewer subagent started", weak: "the turn may have done it anyway" },
  { id: "finish-simplify", is: /^This request added \d+ lines of code and never ran/, until: "turn", used: any(briefed("verifier"), (act) => act.name === "Skill" && /\bsimplify$/.test(act.input.skill)), act: "simplify or a verifier started", weak: "a reply that says why not also follows it" },
  { id: "finish-empty", is: /^Your final message is empty/, said: (text) => Boolean(text.trim()), act: "a report written" },
  { id: "finish-status", is: /^Your report does not start with a `Status:/, said: (text) => hasStatus(text) || undefined, act: "a report that starts with Status" },
  { id: "finish-to-starter", is: /^Only your last message reaches the session/ },
  { id: "reread", is: new RegExp(`^${REREAD.slice(0, 40).replace(/[[\]]/g, "\\$&")}`) },
  { id: "fold-note", is: /^\[This output was ~[\d.]+k tokens/, used: (act) => SHELLS.has(act.name) && /(?<![\d&=-])>>?\s*(?!\/dev\/null|\$null|&)[\w"'$./~-]/.test(String(act.input.command ?? "")), act: "a later command that saves its output to a file", weak: "agents redirect output anyway" },
  { id: "fold-stub", is: new RegExp(`^${PREFIX}`), key: (s) => s.text, names: (t) => [t], used: namesAny, act: "the saved copy opened", weak: "most outputs need no second look" },
  { id: "nudge", is: /^(TokenEconomizer, a plugin the user runs|Process check \(automated\):)/ },
  { id: "raise", is: /^\[empstack\] (empstack raised the session|the \w+ raise to )/ },
  { id: "unattended", is: /^Nobody may be watching this session/ },
  { id: "request-held", is: /^empstack did not send the request you queued/ },
  { id: "other", is: /^\W{0,3}empstack/ },
];
const STANDING = [
  { id: "context-tool", tool: CONTEXT_TOOL, text: CONTEXT_TOOL_DESCRIPTION, used: (act) => act.name === CONTEXT_TOOL, act: "adaptive-autocompact called" },
  // tools.ts holds its text, which a .mjs cannot import.
  { id: "mermaid-note", tool: "SendUserFile", text: "", tokens: 33, used: skill("empstack:diagram"), act: "Skill empstack:diagram", weak: "few sessions draw a diagram" },
];
// The tools whose descriptions a session's earlier rows hold.
export const standingTools = (rows) => STANDING.filter(({ id }) => rows.some(({ cue }) => cue === id)).map(({ tool }) => tool);
// One per empstack line of Claude Code's skill listing.
const LISTING = { used: (act, { names }) => act.name === "Skill" && act.input.skill === names[0], act: "the Skill called by the model" };
const DENIED = [
  ["no-effort", /Agent call names (?:`model` but )?no `effort`/],
  ["no-model", /Agent call names no `model`/],
  ["claude-flags", /`claude` command names no/],
  ["claude-pin", /person pinned `claude` commands/],
  ["session-model", /This session names no `model`/],
  ["weak-reviewer", /subagent checks work, so/],
  ["repeat", /repeat-failure guard/],
  ["root-scan", /root-scan guard/],
  ["pruned-tool", /tool pruning had denied/],
  ["approval", /No subagent yet|person (answered|chose)/],
  ["nested", /nested|[Ss]ubagents may not start/],
];
const DENIAL = { used: (act, { tool }) => act.name === tool, act: "the same tool called again", weak: "says it was retried, not that the retry was right" };

const byId = new Map([...CUES, ...STANDING].map((cue) => [cue.id, cue]));
// The definition behind a ledger row's cue id: `listing/<skill>` and `deny/<reason>` share one each.
export const cueOf = (id) => byId.get(id) ?? (id.startsWith("listing/") ? LISTING : id.startsWith("deny/") ? DENIAL : undefined);

export const tokens = (text) => Math.round(text.length / 4);

const INLINE = / (?=Start `claude -p` at |empstack switches: |Persistent memory: `|Raise it \(|Context is half full)/;
const cueFor = (text) => CUES.find(({ is }) => is.test(text));

// One hook text holds the notes of several checks. A paragraph that starts no cue goes on with the one before.
export function split(text) {
  const out = [];
  for (const paragraph of text.replace(/^\s*\[empstack finish check\]\s*/, "").split(/\n{2,}/)) {
    // Test output quoted in a note may hold any text.
    if (out.length && out.at(-1).text.lastIndexOf("<test-output>") > out.at(-1).text.lastIndexOf("</test-output>")) {
      out.at(-1).text += `\n\n${paragraph}`;
      continue;
    }
    const sentences = /^(empstack is|Context: \d|ctx \d|empstack context:)/.test(paragraph) ? paragraph.split(INLINE) : [paragraph];
    for (const [i, part] of sentences.entries()) {
      const cue = cueFor(part);
      if (cue) out.push({ id: cue.id, text: part });
      else if (out.length) out.at(-1).text += (i ? " " : "\n\n") + part;
    }
  }
  return out;
}

const deniedId = (text) => `deny/${DENIED.find(([, is]) => is.test(text))?.[0] ?? "other"}`;
const HEADINGS = ["Goal", "Constraints", "Progress", "Key decisions", "Next steps", "Critical context", "Relevant files"];

function actOf({ name, input }) {
  let text;
  return { name, input: input ?? {}, has: (part) => Boolean(part) && (text ??= slashed(JSON.stringify(input ?? {}))).includes(slashed(part)) };
}

// One session's rows, built as its transcript lines come in. `who` is "main" or a subagent's id.
//   shown  {k, n, cue, tokens, who, r, at}   r: the model calls that agent had made before
//   used   {k, n, cue, who, at}              n: the showing it answers
//   calls  {k, who, r, compacted?}           where a showing stops being sent: a compaction, or the last call so far
// `stubs`: the calls whose output went out as a stub, by tool_use id, with the stub's tokens; no transcript says so.
export function tracker({ stubs = new Map() } = {}) {
  const head = { k: "session" };
  const rows = [];
  const agents = new Map();
  let shownCount = 0;
  const agent = (who) => {
    if (!agents.has(who)) agents.set(who, { r: 0, open: new Map(), called: new Map(), shown: new Map(), messages: new Set(), message: { calls: [] } });
    return agents.get(who);
  };

  function show(who, id, text, at, more = {}) {
    const a = agent(who);
    const cue = cueOf(id);
    const key = `${id} ${at} ${text}`;
    const again = at !== undefined && a.shown.get(key);
    // A compaction can write old lines again: the text is back in context, and no new showing.
    if (again) {
      if (!again.isUsed && (cue.used || cue.said || cue.messages)) a.open.set(again.key, again);
      return again;
    }
    const shown = { n: shownCount++, id, cue, text, names: (cue.names?.(text) ?? []).filter(Boolean), left: cue.messages, from: a.r, lastEdit: a.lastEdit, ...more };
    rows.push({ k: "shown", n: shown.n, cue: id, tokens: more.tokens ?? tokens(text), who, r: a.r, at });
    shown.key = `${id} ${cue.key?.(shown) ?? ""}`;
    a.shown.set(key, shown);
    if (cue.used || cue.said || cue.messages) a.open.set(shown.key, shown);
    return shown;
  }
  const use = (who, key, shown, at) => {
    rows.push({ k: "used", n: shown.n, cue: shown.id, who, at });
    shown.isUsed = true;
    agent(who).open.delete(key);
  };
  const showAll = (who, text, at) => split(text).forEach((part) => show(who, part.id, part.text, at));

  // A message's calls come one to a line, so it is judged once the next one starts.
  function closeMessage(who, at) {
    const a = agent(who);
    const calls = a.message.calls.filter((c) => !isPlanTool(c.name));
    a.message = { calls: [] };
    if (!calls.some((c) => isReadOnly(c.name, c.input))) return;
    for (const [key, shown] of a.open) {
      if (!shown.cue.messages || a.r <= shown.from) continue;
      if (calls.length > 1) use(who, key, shown, at);
      else if (--shown.left === 0) a.open.delete(key);
    }
  }
  const close = (a, isOver) => {
    for (const [key, { cue }] of a.open) if (isOver(cue)) a.open.delete(key);
  };

  function assistant(who, message, at) {
    const a = agent(who);
    // Claude Code's own error text in the model's place.
    if (message.model === "<synthetic>") return;
    if (who === "main") head.model = message.model ?? head.model;
    if (message.id !== a.message.id) {
      closeMessage(who, at);
      a.message = { id: message.id, calls: [] };
      if (!a.messages.has(message.id)) a.r++;
      a.messages.add(message.id);
    }
    for (const block of Array.isArray(message.content) ? message.content : []) {
      const said = block?.type === "text" ? block.text : block?.name === "SubagentHandback" ? block.input?.message : undefined;
      if (typeof said === "string" && said.trim())
        for (const [key, shown] of a.open) {
          const verdict = shown.cue.said?.(said, shown);
          if (verdict) use(who, key, shown, at);
          else if (verdict === false) a.open.delete(key);
        }
      // A resumed transcript can repeat a tool_use line.
      if (block?.type !== "tool_use" || a.called.has(block.id)) continue;
      a.called.set(block.id, block.name);
      const act = actOf(block);
      a.message.calls.push(act);
      for (const [key, shown] of a.open) if (shown.cue.used?.(act, shown)) use(who, key, shown, at);
      if (EDITS.has(act.name)) a.lastEdit = act.input.file_path;
    }
  }

  function user(who, line, at) {
    const a = agent(who);
    const content = line.message?.content;
    if (line.isCompactSummary) {
      // module.tsx gives the shape to the main conversation's summaries alone.
      if (who !== "main") return;
      const text = textOf(content);
      const shown = show(who, "summary-shape", SUMMARY_SHAPE, at);
      if (HEADINGS.filter((h) => new RegExp(`^[#*\\d. ]*${h}`, "im").test(text)).length >= 5 && !shown.isUsed) use(who, shown.key, shown, at);
      return;
    }
    for (const block of Array.isArray(content) ? content : []) {
      if (block?.type !== "tool_result") continue;
      const text = textOf(block.content);
      const denial = block.is_error && /^(?:<tool_use_error>|PreToolUse:\w+ hook error: )?(\[empstack[^\]]*\] [^]*?)(?:<\/tool_use_error>)?$/.exec(text)?.[1];
      if (denial) {
        // A refused spawn carries the spawn rules after its reason.
        const cut = denial.indexOf("\n\n[empstack subagents reference]");
        const reason = cut < 0 ? denial : denial.slice(0, cut);
        show(who, deniedId(reason), reason, at, { tool: a.called.get(block.tool_use_id) });
        if (cut >= 0) show(who, "subagents-reference", denial.slice(cut + 2), at);
      }
      else if (text.includes(REREAD.slice(0, 40)) && text.length < REREAD.length + 40) show(who, "reread", REREAD, at);
      const note = /\n(\[This output was ~[\d.]+k tokens[^\n]*\])/.exec(text)?.[1];
      if (note) show(who, "fold-note", note, at);
      const size = stubs.get(block.tool_use_id);
      if (size !== undefined) show(who, "fold-stub", `${PREFIX}${block.tool_use_id}`, at, { tokens: size });
    }
    if (!opensTurn(line)) return;
    closeMessage(who, at);
    close(a, (cue) => cue.until === "turn");
    const text = textOf(content);
    if (who !== "main" && text.startsWith("[empstack worker rules]")) show(who, "worker-rules", text.split("\n\n---\n\nYour kickoff:")[0], at);
  }

  const feed = (who, line) => {
    head.entry ??= line.entrypoint;
    head.cwd ??= line.cwd;
    const at = Date.parse(line.timestamp) || undefined;
    if (line.type === "assistant" && line.message) assistant(who, line.message, at);
    else if (line.type === "user") user(who, line, at);
    else if (isBoundary(line)) {
      const a = agent(who);
      closeMessage(who, at);
      close(a, (cue) => !STANDING.includes(cue));
      rows.push({ k: "calls", who, r: a.r, compacted: true });
    } else if (line.type === "attachment") {
      const { type, content } = line.attachment ?? {};
      const texts = [content].flat().filter((text) => typeof text === "string");
      if (type === "hook_additional_context") for (const text of texts) showAll(who, text, at);
      else if (type === "skill_listing")
        for (const [text, name] of texts.join("\n").matchAll(/^- (empstack:[\w-]+)(?:: .*)?$/gm)) show(who, `listing/${name}`, text, at, { names: [name] });
    }
  };

  return {
    head,
    feed,
    read(who, raw) {
      const line = matters(raw) ? json(raw) : undefined;
      if (line) feed(who, line);
    },
    // The session's tools, whose descriptions no transcript holds.
    stand(names, at) {
      for (const { id, tool, text, tokens } of STANDING) if (names.includes(tool) && !rows.some((row) => row.cue === id)) show("main", id, text, at, { tokens });
    },
    rows: () => [...rows, ...[...agents].map(([who, { r }]) => ({ k: "calls", who, r }))],
  };
}

// The transcript lines that matter: Claude Code also keeps a copy of each request there.
export const matters = (raw) => !raw.startsWith('{"type":') || /^\{"type":"(?:user|assistant|attachment|system)"/.test(raw);
