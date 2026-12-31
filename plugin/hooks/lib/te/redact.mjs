// redact.py: commands as TokenEconomizer keeps them, with no value a person typed into one.
import { SPACE } from "./patterns.mjs";
import { clip, strip } from "./py.mjs";

const MASK = "…";
const READ = 2000;
const SHOWN = 90;

const TOKEN = /(\\\r?\n|[ \t]+)|(\r?\n|\r)|([;|&()<>]+)|((?:"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?|\\[^\r\n]|\\(?!\r?\n)|[^ \t\r\n"'\\;|&()<>])+)/gu;
const PRINTS = /^(?:.*[/\\])?(?:echo|printf|setx|Write-Output|Write-Host)(?:\.exe)?$/is;
const FLAG = /^--?[A-Za-z][A-Za-z0-9_.-]*$/;
// Options that are switches, or whose value names a file, a module or a package.
const OPEN =
  /^(?:-(?:m|q+|v+|x|s|r|n|i|l|la|al|y|f|rf|C|E|o)|--(?:no-[a-z-]+|quiet|verbose|watch|fix|cached|staged|stat|name-only|oneline|frozen|all|yes|recursive|exact|workspace|run|test|project|package|extra|group|filter|prefix))$/;
const SECRET = "(?:pass(?:w|wd|word|phrase)?|pwd|secret|token|api[_-]?key|auth|authorization|credential|cookie)s?";
// A word that says the next one is a secret: `AUTH`, `user.password`, `API_KEY`, `login`.
const NAMES_ONE = new RegExp(`^[A-Za-z0-9_./:$-]*(?:${SECRET}|login|(?:^|[_.:/-])key)$`, "i");
// PowerShell's cmdlet that takes one, and the words another command can follow.
const TAKES_ONE = /^ConvertTo-SecureString$/i;
const LEADS = /^(?:then|do|else|if|elif|while|until|time|sudo|command|builtin|exec|nohup|env|[{!])$/;
const LABELLED = new RegExp(`^([A-Za-z_-]*${SECRET}[A-Za-z_-]*):[\\s\\S]+$`, "i");
const FILE = /^[A-Za-z0-9_./\\:@*-]+\.(?:py|js|mjs|cjs|ts|tsx|jsx|json|toml|yaml|yml|md|txt|go|rs|java|kt|rb|php|c|cc|cpp|h|hpp|cs|sh|ps1|sql|html|css|cfg|ini|lock|xml|proto)$/;
const USER = /(:\/\/)[^ \t\r\n/]*@|(?<![^/])[^ \t\r\n/@:]+:[^ \t\r\n/]+@/g;
export const KNOWN_KEY = /(?<![A-Za-z0-9])(?:(?:sk|pk|rk|gh[opsur]|github_pat|glpat|xox[abeprs]|hf)[-_]|npm_|pypi-|AKIA|AIza)[A-Za-z0-9_-]{8,}/g;
const LONG = /[A-Za-z0-9_+-]{20,}/g;
// A name made of words, such as `test_parse_config_v2` or `issue-412-long-lines`, is no key.
const PART = "(?:(?:[a-z]+|[A-Z]+|[A-Z][a-z]+)[0-9]{0,3}|[0-9]{1,4})";
const NAME = new RegExp(`^[_-]*${PART}(?:[_-]+${PART})+[_-]*$`);
const GAPS = new RegExp(`[${SPACE}]+`, "gu");

// `word` with the credentials and keys that show as such masked.
export function keys(word) {
  const shown = word.replace(USER, (_, scheme = "") => `${scheme}${MASK}@`).replace(KNOWN_KEY, MASK);
  return FILE.test(shown) ? shown : shown.replace(LONG, (w) => (/[0-9]/.test(w) && /[A-Za-z]/.test(w) && !NAME.test(w) ? MASK : w));
}

// A word with no quote in it.
function plain(word) {
  const at = word.indexOf("=");
  if (at > 0 && /[^=]/.test(word.slice(at))) return `${keys(word.slice(0, at))}=${MASK}`;
  const labelled = LABELLED.exec(word);
  if (labelled) return `${labelled[1]}:${MASK}`;
  if (/^-[pPu][^=]{3}/u.test(word)) return word.slice(0, 2) + MASK;
  return keys(word);
}

function masked(word) {
  const quote = word.search(/["']/);
  if (quote < 0) return plain(word);
  const q = word[0];
  if (quote === 0) {
    const body = word.length > 1 && word.at(-1) === q ? word.slice(1, -1) : word.slice(1);
    const at = body.indexOf("=");
    if (at > 0 && /^[A-Za-z0-9_.$:-]+$/.test(body.slice(0, at))) return q + plain(body) + q;
    return q + (/[ \t\r\n"'{]/.test(body) ? MASK : plain(body)) + q;
  }
  const before = word.slice(0, quote);
  const at = before.indexOf("=");
  return at > 0 ? `${keys(before.slice(0, at))}=${MASK}` : plain(before) + MASK;
}

// `command` with every value typed into it masked, and nothing from a here-document on.
export function redact(command) {
  const out = [];
  let head = true;
  let prints = false;
  let hide = false;
  for (const [, space, line, op, word] of command.matchAll(TOKEN)) {
    if (space !== undefined) out.push(space[0] === "\\" ? " " : space);
    else if (line !== undefined) {
      out.push(line);
      [head, prints, hide] = [true, false, false];
    } else if (op !== undefined) {
      if (op.startsWith("<<") && !op.startsWith("<<<")) {
        out.push(`<<${MASK}`);
        break;
      }
      out.push(op);
      [head, prints, hide] = [!/[<>]/.test(op), false, op.startsWith("<<<")];
    } else if (prints) {
      if (out.at(-1) !== MASK && out.at(-2) !== MASK) out.push(MASK);
    } else if (hide && ![FLAG, FILE, TAKES_ONE].some((kind) => kind.test(word))) {
      out.push(MASK);
      hide = false;
    } else {
      const shown = masked(word);
      out.push(shown);
      prints = head && PRINTS.test(word);
      hide = TAKES_ONE.test(word) || (!head && NAMES_ONE.test(word)) || (shown === word && (/^[+:?]?=$/.test(word) || (FLAG.test(word) && !OPEN.test(word))));
      head = head && (word.includes("=") || LEADS.test(word));
    }
  }
  return out.join("");
}

// A command as the loop guard's action log shows it: one short line.
export const commandLine = (command) => clip(strip(redact(clip(strip(command), READ))).replace(GAPS, " "), SHOWN);

// The action logs of a turn an earlier version stored.
export function redactTurn(turn) {
  for (const state of [turn?.st, turn?.whole])
    if (Array.isArray(state?.recent))
      state.recent = state.recent.map((entry) => String(entry).replace(/^( *\d+: \$ )([\s\S]*?)((?: {2}\[(?:err#[0-9a-f]+|edits [^\]]*)\])*)$/, (_, start, command, end) => start + redact(command) + end));
}
