// Windows PowerShell for the few things Node cannot do there: the clipboard and the encryption tied to the person's Windows account.
import { spawn } from "node:child_process";

// PowerShell 7 leaves its own module folders in PSModulePath, and Windows PowerShell cannot load those.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
const program = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

export const startPowershell = (script) => spawn(program, ["-NoProfile", "-NonInteractive", "-Command", script], { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });

// Runs a program with `input` on its standard input and gives its output. Fails on any exit code but 0, and on no end within `timeoutMs`:
// a locked Keychain waits for a person forever, and a hosted macOS runner has none.
export function outputOf(child, input = "", timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => (child.kill(), reject(new Error(`${child.spawnfile} did not end in ${timeoutMs} ms`))), timeoutMs);
    child.stdin.on("error", () => undefined).end(input);
    child.stdout.setEncoding("utf8").on("data", (piece) => (text += piece));
    child.on("error", (error) => (clearTimeout(timer), reject(error))).on("close", (code) => (clearTimeout(timer), code === 0 ? resolve(text.trim()) : reject(new Error(`${child.spawnfile} ended with ${code}`))));
  });
}
