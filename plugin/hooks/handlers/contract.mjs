import { fileURLToPath } from "node:url";

const WORKERS = new Set(["empstack:poteto-agent", "general-purpose", "Explore"]);
const COPY = /^empstack:poteto-agent-\d+[kM]?$/;

const reference = fileURLToPath(new URL("../../skills/empstack/references/worker-contract.md", import.meta.url));

const context = [
  "[empstack worker contract] Start your final report with a `Status: done|partial|blocked` line, then Result, Evidence and Open.",
  "When the same failure happens twice, spend one pass on its cause, then fix it or report a blocker.",
  `Full contract: ${reference}`,
].join(" ");

export function SubagentStart(input) {
  if (WORKERS.has(input.agent_type) || COPY.test(input.agent_type ?? "")) return { context };
}
