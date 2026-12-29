// A program that talks JSON-RPC, a message a line, over its input and output.
import { spawn } from "node:child_process";

// `heard` gets its notifications and requests. `gone(reason)` is told once when it ends, after every open call failed. `base` opens every message sent.
export function rpcProcess(program, args, { heard, gone, name, base = {}, options = {} }) {
  const child = spawn(program, args, { ...options, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  let lastId = 0;
  let isGone = false;
  const waiting = new Map();
  const send = (message) => child.stdin.write(`${JSON.stringify({ ...base, ...message })}\n`);
  const end = (reason) => {
    if (isGone) return;
    isGone = true;
    for (const { reject } of waiting.values()) reject(new Error(reason));
    gone(reason);
  };
  child.on("error", (error) => end(`${name.short} did not start: ${error.message}`));
  child.on("exit", (code) => end(`the ${name.long} ended (exit code ${code})`));
  child.stdin.on("error", () => undefined);

  let rest = "";
  child.stdout.setEncoding("utf8").on("data", (piece) => {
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
      if (message.error) call?.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
      else call?.resolve(message.result);
    }
  });

  return {
    call: (method, params) =>
      new Promise((resolve, reject) => {
        if (isGone) return reject(new Error(`the ${name.long} has ended`));
        const id = ++lastId;
        waiting.set(id, { resolve, reject });
        send({ id, method, params });
      }),
    tell: (method, params) => send({ method, ...(params && { params }) }),
    reply: (id, result) => send({ id, result }),
    refuse: (id, message) => send({ id, error: { code: -32601, message } }),
    // Its input ends first, so that it can end what it started itself.
    close: (ms) => {
      child.stdin.end();
      setTimeout(() => child.kill(), ms).unref();
    },
    kill: () => child.kill(),
  };
}
