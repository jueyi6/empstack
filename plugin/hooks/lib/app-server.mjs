// A `codex app-server`, the process that holds the person's ChatGPT sign-in, and its JSON-RPC calls.
import { rpcProcess } from "./rpc-process.mjs";

export function appServer(program, args, { heard, gone }) {
  const codex = rpcProcess(program, ["app-server", ...args], { heard, gone, name: { short: "Codex", long: "Codex app-server" } });
  return {
    ...codex,
    async initialize() {
      await codex.call("initialize", { clientInfo: { name: "empstack", title: "empstack", version: "1" }, capabilities: { experimentalApi: true } });
      codex.tell("initialized");
    },
  };
}
