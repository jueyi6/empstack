// Whether a shell command's output may hold text from outside this machine: a page, an issue, another model's answer.
import { fromPowerShell, programOf, shellCommands } from "./shell-commands.mjs";

const FETCHERS = new Set(
  ("curl wget http https xh aria2c lynx w3m links invoke-webrequest iwr invoke-restmethod irm start-bitstransfer " +
    "ssh scp sftp rsync ftp telnet nc ncat gh glab az aws gcloud kubectl yt-dlp claude codex").split(" "),
);
// Programs that fetch only with one of these words.
const FETCHING = new Map([
  ["git", new Set(["clone", "fetch", "pull", "push", "ls-remote"])],
  ...["npm", "pnpm", "yarn"].map((name) => [name, new Set(["view", "info", "show", "search", "audit"])]),
]);
// A fetch inside a script (`node -e`, `python <<EOF`) shows only by its address.
const ADDRESS = /\bhttps?:\/\/(?!localhost\b|127\.|\[::1\]|0\.0\.0\.0)/i;

function runsFetcher(argv) {
  const program = programOf(argv[0] ?? "");
  if (program === "cmd") return fetches({ command: argv.slice(1).filter((a) => !a.startsWith("/")).join(" ") });
  if (program === "powershell" || program === "pwsh") return fetches({ tool: "PowerShell", command: argv.slice(1).filter((a) => !a.startsWith("-")).join(" ") });
  return FETCHERS.has(program) || argv.some((a) => FETCHING.get(program)?.has(a));
}

export function fetches({ tool, command }) {
  if (typeof command !== "string") return false;
  if (ADDRESS.test(command)) return true;
  for (const argv of shellCommands(tool === "PowerShell" ? fromPowerShell(command) : command)) if (runsFetcher(argv)) return true;
  return false;
}
