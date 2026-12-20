// Windows PowerShell for the few things Node cannot do there: the clipboard and the encryption tied to the person's Windows account.
import { spawn } from "node:child_process";

// PowerShell 7 leaves its own module folders in PSModulePath, and Windows PowerShell cannot load those.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
const program = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

export const startPowershell = (script) => spawn(program, ["-NoProfile", "-NonInteractive", "-Command", script], { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });

// Runs a program with `input` on its standard input and gives its output. Fails on any exit code but 0.
export function outputOf(child, input = "") {
  return new Promise((resolve, reject) => {
    let text = "";
    child.stdin.on("error", () => undefined).end(input);
    child.stdout.setEncoding("utf8").on("data", (piece) => (text += piece));
    child.on("error", reject).on("close", (code) => (code === 0 ? resolve(text.trim()) : reject(new Error(`${child.spawnfile} ended with ${code}`))));
  });
}
