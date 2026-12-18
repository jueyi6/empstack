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
  const rows = parent.split("\n").map((line) => (line.trim() ? parsed(line) : undefined)).filter((row) => typeof row?.uuid === "string");
  const byUuid = new Map(rows.map((row) => [row.uuid, row]));
  const chain = new Set();
  for (let uuid = ref.parentLastUuid; uuid !== null && uuid !== undefined; ) {
    if (chain.has(uuid)) return { reason: `the parent chain loops at ${uuid}` };
    const row = byUuid.get(uuid);
    if (!row) return { reason: `the parent chain breaks at ${uuid}` };
    chain.add(uuid);
    uuid = row.parentUuid;
  }
  // Each result of parallel tool calls hangs under its own tool_use, off the chain; loading the parent puts it back.
  // Other side branches, rewinds and retries, stay out.
  const answers = (row) => (Array.isArray(row.message?.content) ? row.message.content : []).filter((block) => block?.type === "tool_result").map((block) => block.tool_use_id);
  const answered = new Set(rows.filter((row) => chain.has(row.uuid)).flatMap(answers));
  const kept = rows.filter((row) => chain.has(row.uuid) || (row.type === "user" && chain.has(row.parentUuid) && answers(row).some((id) => !answered.has(id))));
  let previous = null;
  const copies = kept.map((row) => {
    const copy = JSON.stringify({ ...row, parentUuid: row.parentUuid === null ? null : previous, isSidechain: true, agentId });
    previous = row.uuid;
    return copy;
  });
  own[first] = JSON.stringify({ ...parsed(own[first]), parentUuid: previous });
  return { text: `${[...copies, ...own].join("\n")}\n` };
}
