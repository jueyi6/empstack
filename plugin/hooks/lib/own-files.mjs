import { fromPowerShell, programOf, unwrapped, words } from "./shell-commands.mjs";

// Whether a tool call only reads files in a folder of empstack's: its skills or its memory. The session-start note sends the model to them, and in the default and acceptEdits modes
// Claude Code asks the person before any read outside the working folder.

// Git Bash writes C:/ as /c/. Where the plugin folder has no drive, a path is taken as it stands, since case and backslashes count there.
const DRIVE = /^(?:([A-Za-z]):[\\/]|\/([A-Za-z])\/)/;
function plain(path, hasDrive) {
  const drive = hasDrive && DRIVE.exec(path);
  return drive ? `${(drive[1] ?? drive[2]).toLowerCase()}:/${path.slice(3).replace(/\\/g, "/")}` : path;
}
function isIn(folder, path) {
  const hasDrive = /^[A-Za-z]:/.test(folder);
  return plain(path, hasDrive).startsWith(`${plain(folder, hasDrive)}/`) && !path.includes("..");
}

// The whole command must be one cat or head of .md files, each quoted or free of anything a shell expands, so no second command, expansion or redirect fits.
const PATH = /"[^"$`\\\n]+\.md"|'[^'\n]+\.md'|[\w:./-]+\.md/.source;
const PRINTS = new RegExp(`^(?:cat|head(?: -n ?\\d+| -\\d+)?)((?: (?:${PATH}))+)$`);

export const readsOwnSkills = (tool, input, root) => Boolean(root) && readsOnly(tool, input, `${root}/skills`);
export function readsOnly(tool, input, folder) {
  if (tool === "Read") return isIn(folder, String(input?.file_path ?? ""));
  if (tool !== "Bash") return false;
  const files = PRINTS.exec(String(input?.command ?? "").trim())?.[1];
  return files !== undefined && files.match(new RegExp(PATH, "g")).every((file) => isIn(folder, file.replace(/^["']|["']$/g, "")));
}

export const PLAYBOOKS = "skills/empstack/playbooks";

// One spelling per file: forward slashes, Git Bash's /c/ as c:/, no . or ..
// segments, and one case, since Windows paths ignore it.
function canonical(path) {
  const parts = [];
  for (const part of path.replace(/\\/g, "/").replace(/^\/([a-z])\//i, "$1:/").toLowerCase().split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

// The sidebar's key of a skill or playbook file of this plugin.
export function readKey(path, root) {
  const base = canonical(root).replace(/\/$/, "");
  const file = canonical(path);
  const playbook = file.startsWith(`${base}/${PLAYBOOKS}/`) && /^([^/]+)\.md$/.exec(file.slice(base.length + PLAYBOOKS.length + 2));
  if (playbook) return `playbook/${playbook[1]}`;
  const skill = file.startsWith(`${base}/skills/`) && /^([^/]+)\/skill\.md$/.exec(file.slice(base.length + "/skills/".length));
  return skill ? `skill/${skill[1]}` : undefined;
}

// A read from the first line on that shows this many counts as the whole file: most skills and playbooks are shorter.
const NEARLY_ALL = 40;
const countIn = (argv, option, fallback) => Number(option.exec(argv.join(" "))?.[1]?.replace("$", "Infinity") ?? fallback);

// How many lines, from the first on, a command passes on of what it reads.
const whole = () => Infinity;
const SHELL = {
  cat: whole,
  nl: whole,
  tr: whole,
  head: (argv) => countIn(argv, / -(?:n ?|-lines[ =])?(\d+)\b/, 10),
  sed: (argv) => (argv.includes("-n") ? countIn(argv, / 1,(\$|\d+)p(?: |$)/, 0) : 0),
};
const shown = (argv) => (/ -tail /i.test(argv.join(" ")) ? 0 : countIn(argv, / -(?:totalcount|head|first) (\d+)/i, Infinity));
const POWERSHELL = Object.fromEntries(["get-content", "gc", "cat", "type", "select-object", "select", "out-string", "out-host"].map((name) => [name, shown]));
const CHANGES_FOLDER = new Set(["cd", "pushd", "chdir", "set-location", "sl"]);
const isRooted = (path) => /^(?:\/|[A-Za-z]:)/.test(path);

// The .md files a shell command prints whole or nearly whole. What it only searches, captures or sends to a file does not count.
function shellReads(isPowerShell, command) {
  const printers = isPowerShell ? POWERSHELL : SHELL;
  const text = (isPowerShell ? fromPowerShell(command) : command).replace(/\d?>&\d/g, "");
  const found = [];
  let folder;
  let captures = 0;
  let line = [];
  let argv = [];
  const at = (path) => (folder === undefined || isRooted(path) ? path : `${folder}/${path}`);
  const endLine = () => {
    const [first, ...rest] = line.splice(0).map((words) => unwrapped(words));
    if (!first?.length || captures > 0) return;
    if (CHANGES_FOLDER.has(programOf(first[0]))) folder = at(first.find((word, i) => i > 0 && !word.startsWith("-")) ?? "~");
    // `||` leaves an empty command between its two bars: what follows it is no part of the pipe.
    const end = rest.findIndex((words) => words.length === 0);
    const pipe = [first, ...(end < 0 ? rest : rest.slice(0, end))];
    const isPrinted = pipe.every((words) => printers[programOf(words[0])]?.(words) >= NEARLY_ALL && !words.some((word) => /^[1&]?>/.test(word)));
    if (isPrinted) found.push(...first.slice(1).filter((word) => /\.md$/i.test(word)).map(at));
  };
  for (const word of [...words(text), { op: ";" }]) {
    if (typeof word === "string") {
      argv.push(word);
      continue;
    }
    line.push(argv);
    argv = [];
    if (word.op === "|") continue;
    endLine();
    if (!isPowerShell) captures += word.op === "$(" ? 1 : word.op === "$)" ? -1 : 0;
  }
  return found;
}

// The files a tool call opens, as the call names them.
export function openedFiles(tool, input) {
  if (tool === "Read") return typeof input?.file_path === "string" ? [input.file_path] : [];
  const isPowerShell = tool === "PowerShell";
  if ((tool !== "Bash" && !isPowerShell) || !/\.md\b/i.test(input?.command ?? "")) return [];
  return shellReads(isPowerShell, input.command);
}

export const readKeys = (tool, input, root) => openedFiles(tool, input).flatMap((path) => readKey(path, root) ?? []);
