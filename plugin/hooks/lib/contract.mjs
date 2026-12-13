import { under } from "./paths.mjs";
import { switchLine } from "./switch-line.mjs";

const WORKERS = new Set(["empstack:poteto-agent", "general-purpose", "Explore"]);
const COPY = /^empstack:poteto-agent-\d+[kM]?$/;
export const isWorker = (agentType) => WORKERS.has(agentType) || COPY.test(agentType ?? "");

export function workerContract(agentType, pluginRoot) {
  if (!isWorker(agentType)) return undefined;
  return [
    "[empstack worker contract] Start your final report with a `Status: done|partial|blocked` line, then Result, Evidence and Open.",
    "When the same failure happens twice, spend one pass on its cause, then fix it or report a blocker.",
    `Full contract: ${under(pluginRoot, "skills", "empstack", "references", "worker-contract.md")}`,
  ].join(" ");
}

const RULES = "[empstack worker rules]";
// The first line leads wrote before the rules rode in. A path with spaces is often quoted.
const KICKOFF = /^\s*Read\s.*\bworker\.md["'`]?\s+before anything else\b\.?[ \t]*(\r?\n)*/;
const ANSWER = new Set(["explorer", "transcript reader", "history reader", "record investigator", "feature reader", "artifact parser", "upstream reader"]);
const REVIEW = new Set(["verifier", "trail reviewer"]);

function section(text, title) {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(`## ${title}`);
  if (start < 0) return undefined;
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start, end < 0 ? undefined : end).join("\n").trim();
}

const absolute = (text, folder) => text.replace(/\]\((?![a-z][a-z0-9+.-]*:|[\\/#])([^)\s]+)\)/gi, (_, path) => `](${under(folder, ...path.split("/"))})`);

// The brief a worker spawn gets: worker.md, the worker-contract.md section its role needs, then the kickoff.
// An arena runner sees only its task, which is how eval runs its candidates.
export function workerBrief(agentType, prompt, { folder, worker, contract }) {
  if (!isWorker(agentType) || typeof prompt !== "string" || prompt.startsWith(RULES)) return undefined;
  const seat = (switchLine(prompt) ?? "").replace(/ \d+$/, "");
  if (seat === "arena runners") return undefined;
  const role = agentType === "Explore" || ANSWER.has(seat) ? "Answer a question" : REVIEW.has(seat) ? "Review a change" : undefined;
  const contractPart = role && absolute(section(contract, role) ?? "", under(folder, "references"));
  const rules = [`${RULES} From ${under(folder, "worker.md")}:`, absolute(worker.trim(), folder), contractPart].filter(Boolean);
  return `${rules.join("\n\n")}\n\n---\n\nYour kickoff:\n\n${prompt.replace(KICKOFF, "")}`;
}
