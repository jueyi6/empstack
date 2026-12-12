// plugin/controller.py session_start: what TokenEconomizer says as a session starts. `seen` is the repository's notices.json, what the person was told already.
import { sha1 } from "../identity.mjs";
import { prunedLine } from "./toolprune.mjs";

const MAP_HEADER = "# Repository map\nRanked key files and symbols (signatures only) of this repository. Consult it to find where things are before searching.\n\n";

const length = (text) => [...text].length;
const few = (items) => items.slice(0, 4).join(", ") + (items.length > 4 ? "..." : "");
const say = (text) => `TokenEconomizer: ${text}`;

// Conversations that begin without what an earlier start added: a resumed or forked one still carries it.
export const isFresh = (source) => ["startup", "clear", "compact"].includes(source);

export const mapBlock = (doc) => (doc?.map?.trim() ? MAP_HEADER + doc.map : "");

export function withMap(block, session, seen, label) {
  session.repomap_chars = length(block);
  const isNews = !seen.repomap;
  seen.repomap = true;
  return { context: block, notice: isNews ? say(`added a map of ${label}'s key files and symbols to this session's context (~${Math.floor(length(block) / 4)} tokens; \`repomap=off\` to stop).`) : undefined };
}

export const factsIn = (text) => text.split(/\r?\n/).filter((line) => line.startsWith("- ")).length;

export async function withFacts({ rendered, rendered_ids }, session, seen, label) {
  Object.assign(session, { injected_chars: length(rendered), injected_text: rendered, ...(rendered_ids && { injected_ids: rendered_ids }) });
  const digest = await sha1(rendered);
  const isNews = seen.injection !== digest;
  seen.injection = digest;
  return { context: rendered, notice: isNews ? say(`added ${factsIn(rendered)} learned fact(s) about ${label} to this session's context (review with \`/empstack:te-microskills\`).`) : undefined };
}

export const prunedAtStart = (removed) => ({ context: prunedLine(removed, "Tool pruning left out tools this repository's sessions have not used lately") });

const PRUNE = "/empstack:te-toolprune";

// What `auto` took out of this checkout's sessions from this one on.
export function pruned(removed, seen) {
  const mine = [...removed].sort();
  if ((seen.untool_applied ?? "") === mine.join(",")) return;
  seen.untool_applied = mine.join(",");
  if (mine.length) return { notice: `TokenEconomizer removed ${mine.length} tool(s) this repository's sessions have not used lately (${few(mine)}). Review with \`${PRUNE}\`; \`${PRUNE} restore\` gives them back.` };
}

// A proposal the person has to apply: under `propose`, or when `auto` could not write the settings file.
export function proposed({ removed, kept }, { proposal = [], auto_apply_refused } = {}, mode, seen) {
  const refused = mode === "auto" && auto_apply_refused;
  if (mode === "auto" && !refused) return;
  const waiting = proposal.filter((tool) => !removed.includes(tool) && !kept.includes(tool));
  if (!waiting.length || seen.untool === waiting.join(",")) return;
  seen.untool = waiting.join(",");
  const next = refused ? `they could not be applied (${refused}), and \`${PRUNE} apply\` tries again.` : `nothing changes until you run \`${PRUNE} apply\`.`;
  return { notice: say(`${waiting.length} tool(s) went unused in this repository's recent sessions (${few(waiting)}). Review with \`${PRUNE}\`; ${next}`) };
}

export function paused(pausedAt, seen) {
  if (seen.sidecall_paused === pausedAt) return;
  seen.sidecall_paused = pausedAt;
  return {
    notice: say(
      "the plugin's own model calls go through `claude -p`, which answered that it is not signed in, so they are paused; facts that need no model call are still learned, and the loop guard redirects only at its backstop. `/empstack:te-config set microskills=on` (or `loopguard=on`) tries again.",
    ),
  };
}

export const migrated = ({ sessions = 0, merged = 0 }) => ({
  notice: say(`state recorded by an earlier version is now filed by repository (${sessions} session(s) moved, ${merged} directory(ies) merged; nothing deleted) -- see \`/empstack:te-repos\`.`),
});

export const imported = (count, label) => ({ notice: `TokenEconomizer read ${Math.floor(count)} earlier session(s) of ${label} from Claude Code's history.` });
