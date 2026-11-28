// The worker report contract, given to every worker agent as it starts.
import { fileURLToPath } from "node:url";

const WORKERS = new Set(["mpstack:poteto-agent", "general-purpose", "Explore"]);

const reference = fileURLToPath(new URL("../../skills/mpstack/references/worker-contract.md", import.meta.url));

const context = [
  "[mpstack worker contract] Start your final report with a `Status: done|partial|blocked` line, then Result, Evidence and Open.",
  "When the same failure happens twice, stop and report it as a blocker.",
  `Full contract: ${reference}`,
].join(" ");

export function SubagentStart(input) {
  if (WORKERS.has(input.agent_type)) return { context };
}
