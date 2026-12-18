// Archive fork (`archive fork: on`): before an adaptive compaction, a background fork keeps the chat as it was, for the
// compacted session to ask. A fork's transcript opens with a fork-context-ref line that points into the parent's, and
// once the parent compacts, a resume of it sees only its own turns (anthropics/claude-code#118570). materialized()
// replaces that line with copies of the parent chain, as a fork with its own history is written.

export const ARCHIVE_PROMPT =
  "You are the archive of the conversation above. For now, reply only: READY. Later you will get questions about it: answer from it exactly, without tools, and say unknown when it is not there.";
// A tool result would grow the fork toward its own autocompact, which would leave it a summary too.
export const ARCHIVE_REFUSAL = "An archive fork answers from the conversation it holds, without tools.";
// A compacted fork would answer from a summary, or take up the parent's task (anthropics/claude-code#106015).
export const ARCHIVE_NO_COMPACT = "An archive fork never compacts: it would answer from a summary.";

// A fork's cache lasts 1h from its last call, so past this a question would write the whole chat to the cache again.
export const ARCHIVE_LIFE_MS = 55 * 60_000;
export const archiveExpired = (id) => `Archive fork ${id} has expired: its cache is gone, and a question now would write the whole chat to the cache again. Work from the summary and files.`;

export const archiveNote = (id) => `Your pre-compaction self is archive fork ${id}: SendMessage it for anything the summary lacks.`;

const parsed = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

// The fork's file with its reference line replaced, or why it stays as it is.
export function materialized(fork, parent, agentId) {
  const lines = fork.split("\n").filter((line) => line.trim());
  const ref = parsed(lines[0] ?? "");
  if (ref?.type !== "fork-context-ref" || typeof ref.parentLastUuid !== "string") return { reason: "its first line is not a fork-context-ref" };
  const own = lines.slice(1);
  const first = own.findIndex((line) => parsed(line)?.parentUuid === null);
  if (first < 0) return { reason: "it has no first line of its own" };
  const byUuid = new Map();
  for (const line of parent.split("\n")) {
    const row = line.trim() ? parsed(line) : undefined;
    if (typeof row?.uuid === "string") byUuid.set(row.uuid, row);
  }
  const chain = [];
  const seen = new Set();
  for (let uuid = ref.parentLastUuid; uuid !== null && uuid !== undefined; ) {
    if (seen.has(uuid)) return { reason: `the parent chain loops at ${uuid}` };
    const row = byUuid.get(uuid);
    if (!row) return { reason: `the parent chain breaks at ${uuid}` };
    seen.add(uuid);
    chain.push(row);
    uuid = row.parentUuid;
  }
  const copies = chain.reverse().map((row) => JSON.stringify({ ...row, isSidechain: true, agentId }));
  own[first] = JSON.stringify({ ...parsed(own[first]), parentUuid: ref.parentLastUuid });
  return { text: `${[...copies, ...own].join("\n")}\n` };
}
