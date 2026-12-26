// No file reads: the serial-reads check in posttool.mjs runs these on every tool call.
import { PLAN_TOOLS } from "./plan.mjs";

const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS"]);
export const SHELLS = new Set(["Bash", "PowerShell"]);
export const isPlanTool = (tool) => PLAN_TOOLS.includes(tool);

const words = (list) => new Set(list.split(" "));
const READERS = words(
  "cat head tail ls dir grep egrep fgrep rg find fd wc sed awk sort uniq cut tr jq yq diff cmp comm tree stat du df file echo printf pwd cd pushd popd which whereis type command realpath readlink dirname basename nl column tac rev fold paste od xxd hexdump strings md5sum sha1sum sha256sum test [ [[ true false date uname whoami hostname " +
    "get-content gc get-childitem gci get-item gi get-itemproperty select-string sls test-path resolve-path split-path join-path measure-object measure select-object select where-object where sort-object format-table ft format-list fl out-string write-output write-host get-location set-location get-command gcm get-filehash group-object compare-object convertfrom-json foreach-object %",
);
const KEYWORDS = words("if then else elif do while until ! time");
const OPENERS = words("for select case done fi esac");
const GIT_READS = words(
  "status log diff show blame rev-parse ls-files ls-tree grep shortlog describe rev-list cat-file reflog show-ref merge-base name-rev for-each-ref count-objects check-ignore help version",
);
const GIT_LISTS = { stash: ["list", "show"], worktree: ["list"], remote: [undefined, "-v", "show", "get-url"], config: ["--get", "--get-all", "--get-regexp", "--list", "-l"], tag: [undefined, "-l", "--list"], submodule: [undefined, "status"] };
const GH_VERBS = words("view list status diff checks");
const BRANCH_WRITES = /^-(?:[dDmMcCuf]|-(?:delete|move|copy|force|set-upstream-to|unset-upstream|edit-description))/;

function git(args) {
  let i = 0;
  while (/^(?:-C|-c)$/.test(args[i])) i += 2;
  while (args[i]?.startsWith("-")) i++;
  const [sub, next] = [args[i], args[i + 1]];
  if (args.some((a) => /^--output(?:=|$)/.test(a))) return false;
  if (GIT_READS.has(sub)) return true;
  if (sub === "branch") return args.slice(i + 1).every((a) => a.startsWith("-") && !BRANCH_WRITES.test(a));
  return Object.hasOwn(GIT_LISTS, sub) && GIT_LISTS[sub].includes(next);
}

function gh([noun, verb, ...rest]) {
  if (noun === "search") return true;
  if (noun === "api") return ![verb, ...rest].some((a) => /^(?:-[XfF]|--(?:method|field|raw-field|input))/.test(a ?? "")) || /-X\s*GET|--method[= ]GET/.test([verb, ...rest].join(" "));
  return GH_VERBS.has(verb);
}

function readsOnly(tokens) {
  let i = 0;
  while (KEYWORDS.has(tokens[i]) || /^[A-Za-z_]\w*=/.test(tokens[i] ?? "")) i++;
  if (i === tokens.length || OPENERS.has(tokens[i])) return true;
  const name = tokens[i].replace(/^.*[\\/]/, "").replace(/\.exe$/i, "").toLowerCase();
  const args = tokens.slice(i + 1);
  if (name === "git") return git(args);
  if (name === "gh") return gh(args);
  if (name === "xargs") {
    const k = args.findIndex((a) => !a.startsWith("-") && !/^\d+$/.test(a));
    return k >= 0 && readsOnly(args.slice(k));
  }
  if (!READERS.has(name)) return false;
  if (name === "find") return !args.some((a) => /^-(?:delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/.test(a));
  if (name === "sed") return !args.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a));
  if (name === "yq") return !args.some((a) => /^-[a-zA-Z]*i|^--inplace/.test(a));
  if (name === "fd") return !args.some((a) => /^-[xX]|^--exec/.test(a));
  if (name === "sort" || name === "tree") return !args.some((a) => /^-o|^--output/.test(a));
  return true;
}

// Quoted text goes first, so a `>` or `;` inside a pattern is not read as shell syntax.
const ALLOWED_REDIRECTS = /\d*>>?\s*(?:\/dev\/null|\$null|nul)\b|&>>?\s*\/dev\/null|\d*>&\d+/gi;

function isReadOnlyCommand(command, { powershell = false } = {}) {
  const text = String(command ?? "")
    .replace(/[\\`]\r?\n/g, " ")
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/\$\{[^}]*\}/g, "$v");
  const bare = text.replace(ALLOWED_REDIRECTS, " ");
  if (bare.includes("<<") || bare.includes(">")) return false;
  const segments = bare.split(powershell ? /&&|\|\||[;|&\n(){}]|\$\(/ : /&&|\|\||[;|&\n(){}`]|\$\(/);
  // PowerShell: `$x = <command>` runs the command, and a lone `$x` prints the variable.
  const unassigned = (s) => (powershell ? s.replace(/^\s*\$[\w:]+\s*(?:=|$)/, "") : s);
  return segments.every((s) => readsOnly(unassigned(s).trim().split(/\s+/).filter(Boolean)));
}

export function isReadOnly(tool, input) {
  if (READ_TOOLS.has(tool)) return true;
  if (!SHELLS.has(tool) || input?.run_in_background) return false;
  return isReadOnlyCommand(input?.command, { powershell: tool === "PowerShell" });
}

// The assistant message that holds this call, from the transcript's tail: Claude Code writes a line per content block, each with the message's id, before the calls run. Undefined when the call's line is not in the tail.
export function callMessage(tail, toolUseId) {
  const end = (at) => {
    const i = tail.indexOf("\n", at);
    return i < 0 ? tail.length : i;
  };
  const lineAt = (at) => tail.slice(tail.lastIndexOf("\n", at) + 1, end(at));
  const parse = (raw) => {
    try {
      const line = JSON.parse(raw);
      return line?.type === "assistant" && Array.isArray(line.message?.content) ? line.message : undefined;
    } catch {}
  };
  const holds = (message) => message?.content.some((b) => b?.type === "tool_use" && b.id === toolUseId);
  let own;
  for (let at = tail.lastIndexOf(`"${toolUseId}"`); at >= 0 && !own; at = at > 0 ? tail.lastIndexOf(`"${toolUseId}"`, at - 1) : -1) {
    const message = parse(lineAt(at));
    if (holds(message)) own = message;
  }
  if (typeof own?.id !== "string") return;
  const calls = [];
  for (let at = tail.indexOf(`"${own.id}"`); at >= 0; at = tail.indexOf(`"${own.id}"`, end(at))) {
    const message = parse(lineAt(at));
    if (message?.id === own.id) for (const b of message.content) if (b?.type === "tool_use") calls.push(b);
  }
  const u = own.usage ?? {};
  const tokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  return { id: own.id, calls: [...new Map(calls.map((c) => [c.id, c])).values()], tokens };
}

export const NO_RUN = { message: undefined, prompt: undefined, run: 0 };

// `run` counts the agent's messages in a row that made one read-only call; a message already counted is left as it is.
// A message that sent several reads together is what the note asks for, so it starts the run over.
// A new prompt starts it over: reads on either side of it could not have been batched.
export function nextRun(previous, message, prompt) {
  const calls = message.calls.filter((c) => !isPlanTool(c.name));
  if (calls.length > 1 || !calls.every((c) => isReadOnly(c.name, c.input))) return { message: message.id, prompt, run: 0 };
  if (message.id === previous.message) return previous;
  return { message: message.id, prompt, run: prompt === previous.prompt ? previous.run + 1 : 1 };
}
