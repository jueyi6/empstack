// A `codex app-server`, the process that holds the person's ChatGPT sign-in, and its JSON-RPC calls.
import { spawn } from "node:child_process";

// `heard` gets its notifications and requests. `gone(reason)` is told once when it ends, after every open call failed.
export function appServer(program, args, { heard, gone }) {
  const codex = spawn(program, ["app-server", ...args], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  let lastId = 0;
  let isGone = false;
  const waiting = new Map();
  const send = (message) => codex.stdin.write(`${JSON.stringify(message)}\n`);
  const end = (reason) => {
    if (isGone) return;
    isGone = true;
    for (const { reject } of waiting.values()) reject(new Error(reason));
    gone(reason);
  };
  codex.on("error", (error) => end(`Codex did not start: ${error.message}`));
  codex.on("exit", (code) => end(`the Codex app-server ended (exit code ${code})`));
  codex.stdin.on("error", () => undefined);

  let rest = "";
  codex.stdout.setEncoding("utf8").on("data", (piece) => {
    const lines = (rest + piece).split("\n");
    rest = lines.pop();
    for (const line of lines) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.method !== undefined) {
        heard(message);
        continue;
      }
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) call?.reject(new Error(message.error.message));
      else call?.resolve(message.result);
    }
  });

  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      waiting.set(id, { resolve, reject });
      send({ id, method, params });
    });
  return {
    call,
    reply: (id, result) => send({ id, result }),
    async initialize() {
      await call("initialize", { clientInfo: { name: "empstack", title: "empstack", version: "1" }, capabilities: { experimentalApi: true } });
      send({ method: "initialized" });
    },
    kill: () => codex.kill(),
  };
}
