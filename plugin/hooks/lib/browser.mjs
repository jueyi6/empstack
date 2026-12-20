// The person's browser and clipboard, from a process of its own.
import { spawn } from "node:child_process";

import { outputOf, startPowershell } from "./powershell.mjs";

const { env, platform } = process;

// Where the person sits elsewhere, a browser opened here is not theirs to see. BROWSER is the program an editor's remote window sets to open a page at the person's end.
export const isFar = () => !env.BROWSER && (Boolean(env.SSH_CONNECTION || env.SSH_TTY) || (platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY));

export function openPage(url) {
  const [program, ...args] = env.BROWSER ? [env.BROWSER, url] : platform === "win32" ? [`${env.SystemRoot ?? "C:\\Windows"}\\System32\\rundll32.exe`, "url.dll,FileProtocolHandler", url] : [platform === "darwin" ? "open" : "xdg-open", url];
  // The sidebar shows the address too, for when nothing opens.
  spawn(program, args, { stdio: "ignore", detached: platform !== "win32" }).on("error", () => undefined).unref();
}

// A Google AI Studio key: `AIza…` until May 2026, `AQ.…` since.
const KEY = String.raw`(?:AIza[\w-]{35}|AQ\.[\w.-]{20,200})`;
const WHOLE = new RegExp(`^\\s*(${KEY})\\s*$`);

// The process filters, so nothing else on the clipboard leaves it. It ends with this one, even when that is killed.
const WINDOWS = `$last=''; while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { $t=''; try { $t=[string](Get-Clipboard -Raw) } catch {}; if ($t -cne $last) { $last=$t; if ($t -cmatch '^\\s*(${KEY})\\s*$') { [Console]::Out.WriteLine($Matches[1]) } }; Start-Sleep -Milliseconds 500 }`;
export const clipboardReaders = (platform, env) => (platform === "darwin" ? [["pbpaste"]] : [...(env.WAYLAND_DISPLAY ? [["wl-paste", "-n"]] : []), ["xclip", "-selection", "clipboard", "-o"], ["xsel", "-b"]]);
const EVERY_MS = 700;

const pasted = ([program, ...args]) => outputOf(spawn(program, args, { stdio: ["pipe", "pipe", "ignore"] }));

// Tells `found(key)` each key that comes onto the clipboard, the one there now included. Gives what stops it, or undefined where the clipboard cannot be read.
export async function watchClipboard(found) {
  if (platform === "win32") {
    const child = startPowershell(WINDOWS);
    let rest = "";
    child.on("error", () => undefined);
    child.stdout.setEncoding("utf8").on("data", (piece) => {
      const lines = (rest + piece).split(/\r?\n/);
      rest = lines.pop();
      lines.forEach(found);
    });
    return () => child.kill();
  }
  let reader;
  // An empty clipboard fails as a missing program does, but with an exit code.
  for (const way of clipboardReaders(platform, env)) if ((reader ??= await pasted(way).then(() => way, (error) => (error.code === "ENOENT" ? undefined : way)))) break;
  if (!reader || (platform === "linux" && isFar())) return undefined;
  let last;
  let isReading = false;
  const look = async () => {
    if (isReading) return;
    isReading = true;
    const text = await pasted(reader).catch(() => "");
    isReading = false;
    if (text === last) return;
    last = text;
    const key = WHOLE.exec(text)?.[1];
    if (key) found(key);
  };
  const timer = setInterval(look, EVERY_MS);
  void look();
  return () => clearInterval(timer);
}
