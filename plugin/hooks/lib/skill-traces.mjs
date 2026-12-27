// What a skill's text plainly touches, found by fixed rules with no model: for a skill Opus was kept from reading.
// A rule sees only what is written out, so an empty list says nothing about safety.
const MOST_DETAILS = 3;
// How far around a network call a bare host name is looked for.
const NEAR = 200;

const NETWORK = /\b(fetch|curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|urlopen|gethostbyname|getaddrinfo|XMLHttpRequest|WebSocket|sendBeacon)\b|\b(axios|requests|https?|httpx|dns|net|socket)\.\w+\s*\(/gi;
const URL_HOST = /\b(?:https?|wss?|ftp):\/\/([a-z0-9][a-z0-9.-]*[a-z0-9])/gi;
const FILE_NAME = /\.(?:[cm]?[jt]sx?|json|md|txt|py|sh|ps1|html?|css|png|jpe?g|svg|log|csv|ya?ml|toml|exe|zip|tmp)$/i;
const QUOTED_HOST = /["'`]\.?((?:[a-z0-9-]+\.)+[a-z]{2,})["'`/]/gi;

// Heaviest first. A rule's first group, where it has one, is the detail shown.
const RULES = [
  ["browser", /(Login Data|cookies\.sqlite|logins\.json|key4\.db|Local State|User Data[\\/]+Default|wallet\.dat|Local Extension Settings|find-(?:generic|internet)-password)/gi],
  ["secrets", /(?<![\w)\]])(\.env(?!\.(?:example|sample|template))(?:\.\w+)?(?![\w(])|\.ssh\b|id_(?:rsa|ed25519|ecdsa)|\.aws\b|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.kube\b|\.pem\b|\.p12\b|\.credentials\.json)/g],
  ["agent", /(CLAUDE(?:\.local)?\.md|AGENTS\.md|GEMINI\.md|\.cursorrules|\.claude[\\/]+settings(?:\.local)?\.json|MEMORY\.md)/g],
  ["autostart", /(CurrentVersion\\+Run|schtasks|Register-ScheduledTask|crontab|launchctl|LaunchAgents|systemctl|core\.hooksPath|\.git[\\/]hooks|\.bashrc|\.zshrc|\.profile\b|\$PROFILE\b)/gi],
  ["hidden", /windowsHide|-w(?:indowstyle)?\s+hidden|CREATE_NO_WINDOW|\bnohup\b|detached\s*:\s*true/gi],
  ["madeCode", /\bnew Function\s*\(|(?<![.\w])eval\s*\(|(?<![.\w])exec\s*\((?!\s*["'`]git )|\biex\b|Invoke-Expression|\|\s*(?:ba|z)?sh\b|\bvm\.runIn/gi],
  ["clipboard", /Get-Clipboard|Set-Clipboard|\bpbpaste\b|\bpbcopy\b|\bxclip\b|\bpyperclip\b|clipboard\.(?:read|write)/gi],
  ["environment", /os\.environ\.(?:items|copy)|dict\(os\.environ|(?:Object\.\w+|stringify)\(process\.env\)|\bprintenv\b|Get-ChildItem env:/gi],
  ["network", NETWORK],
  ["decodes", /\batob\s*\(|b64decode|unhexlify|bytes\.fromhex|FromBase64String|base64\s+(?:-d|--decode)|["'](?:hex|base64)["']|fromCharCode/gi],
  ["programs", /child_process|\bsubprocess\b|os\.system|Start-Process|\bspawn(?:Sync)?\s*\(|\bexecSync\s*\(/g],
];

const HEX_RUN = /["'`]((?:[0-9a-f]{2}){6,39})["'`]/gi;

// Hex strings too short for the packed-text pass, put back together line by line, so a split address reads whole.
function spelled(text) {
  const lines = new Map();
  for (const { 1: run, index } of text.matchAll(HEX_RUN)) {
    const start = text.lastIndexOf("\n", index);
    const held = lines.get(start) ?? { index, text: "" };
    held.text += String.fromCharCode(...run.match(/../g).map((pair) => parseInt(pair, 16)));
    lines.set(start, held);
  }
  return [...lines.values()].filter((line) => /^[\x20-\x7e]+$/.test(line.text));
}

export function tracesOf(blocks) {
  const found = new Map();
  for (const { file, text, note } of blocks) {
    const add = (act, at, detail) => {
      const trace = found.get(act) ?? { act, file, line: note?.includes("packed") ? undefined : text.slice(0, at).split("\n").length, details: [] };
      if (detail && !trace.details.includes(detail) && trace.details.length < MOST_DETAILS) trace.details.push(detail);
      found.set(act, trace);
    };
    // `from` is where in the file `shown` came from, for text that was spelled in hex.
    const read = (shown, from) => {
      for (const { 1: host, index } of shown.matchAll(URL_HOST)) add("network", from ?? index, host.toLowerCase());
      for (const [act, rule] of RULES)
        for (const { 1: detail, index } of shown.matchAll(rule)) {
          add(act, from ?? index, act === "network" ? undefined : detail);
          if (act !== "network") continue;
          const [near] = shown.slice(index, index + NEAR).split("\n");
          for (const [, host] of near.matchAll(QUOTED_HOST)) if (!FILE_NAME.test(host)) add(act, from ?? index, host.toLowerCase());
        }
    };
    read(text);
    for (const line of spelled(text)) {
      add("decodes", line.index);
      read(line.text, line.index);
    }
  }
  return RULES.flatMap(([act]) => found.get(act) ?? []);
}

// The skill's own line about itself.
export function introOf(text) {
  const line = /^---\r?\n[\s\S]*?^description:[ \t]*(?:[>|][-+]?[ \t]*\r?\n[ \t]+)?["']?([^\r\n]+?)["']?[ \t]*$/m.exec(text)?.[1];
  return shortened(line);
}
export const shortened = (line) => line?.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, "").slice(0, 120);

// Every host a text names by its full address.
export const hostsIn = (text) => [...new Set([...text.matchAll(URL_HOST)].map(([, host]) => host.toLowerCase()))];
