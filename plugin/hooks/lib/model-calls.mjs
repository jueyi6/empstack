import { fromPowerShell, programOf, shellCommands } from "./shell-commands.mjs";

const CLAUDE = /^(claude(-code(@.+)?)?(\.cmd|\.ps1)?|\$\{?(env:)?claude_code_execpath\}?)$/;
const STARTS = /^(-[a-z]*p[a-z]*|--print|--bg|--background)$/;
// A first word that is a prompt and no subcommand: a sentence, a variable or a substitution, but not a wrapper's `"$@"`. With no terminal it runs as `-p`.
const PROMPT = /^$|\s|^\$(?![@*])/;

const valueOf = (args, flag) => {
  const at = args.findLastIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (at >= 0) return args[at] === flag ? args[at + 1] : args[at].slice(flag.length + 1);
};

// The model calls a Bash or PowerShell call starts with the `claude` CLI, each with the model and effort it names.
export function modelCalls(tool, command) {
  if ((tool !== "Bash" && tool !== "PowerShell") || typeof command !== "string" || !/claude/i.test(command)) return [];
  const calls = [];
  for (const [program, ...words] of shellCommands(tool === "PowerShell" ? fromPowerShell(command) : command)) {
    if (!CLAUDE.test(programOf(program)) || !words.length) continue;
    const end = words.indexOf("--");
    const args = end < 0 ? words : words.slice(0, end);
    if (PROMPT.test(words[0]) || (words[0].startsWith("-") && args.some((a) => STARTS.test(a))))
      calls.push({ model: valueOf(args, "--model"), effort: valueOf(args, "--effort") });
  }
  return calls;
}
