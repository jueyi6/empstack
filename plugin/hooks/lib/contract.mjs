import { under } from "./paths.mjs";

const WORKERS = new Set(["empstack:poteto-agent", "general-purpose", "Explore"]);
const COPY = /^empstack:poteto-agent-\d+[kM]?$/;

export function workerContract(agentType, pluginRoot) {
  if (!WORKERS.has(agentType) && !COPY.test(agentType ?? "")) return undefined;
  return [
    "[empstack worker contract] Start your final report with a `Status: done|partial|blocked` line, then Result, Evidence and Open.",
    "When the same failure happens twice, spend one pass on its cause, then fix it or report a blocker.",
    `Full contract: ${under(pluginRoot, "skills", "empstack", "references", "worker-contract.md")}`,
  ].join(" ");
}
