#!/usr/bin/env node
// What a session asked its archive forks (`archive fork: on`) and what each answer cost, from the session's
// transcript and its subagents'. An archive that compacted itself answers from a summary from then on, so its
// answers after that are no better than the session's own.
//   node dev/tools/archive-questions.mjs <session.jsonl> [--json]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ARCHIVE_PROMPT } from "../../plugin/hooks/lib/archive-fork.mjs";
import { isMain } from "./measure.mjs";

const rowsOf = (text) =>
  text.split("\n").flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.filter((b) => b?.type === "text").map((b) => b.text).join("\n") : "");

// The SendMessage calls of the session, by the agent they went to.
export function sentTo(mainText) {
  const counts = new Map();
  for (const row of rowsOf(mainText)) {
    if (row.type !== "assistant" || !Array.isArray(row.message?.content)) continue;
    for (const block of row.message.content) {
      const to = block?.type === "tool_use" && block.name === "SendMessage" ? block.input?.to : undefined;
      if (typeof to === "string") counts.set(to, (counts.get(to) ?? 0) + 1);
    }
  }
  return counts;
}

// Question and answer turns: each question, its answer's usage, and whether the archive had compacted by then.
export function turnsOf(rows) {
  const questions = [];
  const counted = new Set();
  let isCompacted = false;
  for (const row of rows) {
    if (row.type === "system" && row.subtype === "compact_boundary") isCompacted = true;
    // A SendMessage reaches the fork as a meta line.
    else if (row.type === "user" && !row.isCompactSummary) {
      const text = textOf(row.message?.content);
      if (text) questions.push({ question: text, cacheRead: 0, cacheWrite: 0, output: 0, isAfterCompaction: isCompacted });
    } else if (row.type === "assistant" && questions.length > 0) {
      // A reply written in several lines repeats its usage on each.
      const id = row.message?.id;
      const usage = row.message?.usage;
      if (!usage || (id && counted.has(id))) continue;
      if (id) counted.add(id);
      const last = questions.at(-1);
      last.cacheRead += usage.cache_read_input_tokens ?? 0;
      last.cacheWrite += usage.cache_creation_input_tokens ?? 0;
      last.output += usage.output_tokens ?? 0;
    }
  }
  return { questions, isCompacted };
}

// An archive fork's questions. empstack puts its file back to the snapshot before each question and keeps the
// turns it took out in `.answers`; one that never got a snapshot holds its turns after the archive prompt.
export function archiveOf(fork, snapshot, answers = "") {
  if (snapshot !== undefined && fork.startsWith(snapshot)) return turnsOf(rowsOf(answers + fork.slice(snapshot.length)));
  const rows = rowsOf(fork);
  const start = rows.findIndex((row) => row.type === "user" && textOf(row.message?.content) === ARCHIVE_PROMPT);
  return start < 0 ? undefined : turnsOf(rows.slice(start + 1));
}

export function report(sessionPath) {
  const dir = join(sessionPath.replace(/\.jsonl$/, ""), "subagents");
  const sent = sentTo(readFileSync(sessionPath, "utf8"));
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => /^agent-.+\.jsonl$/.test(name)) : [];
  const beside = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
  return files.flatMap((name) => {
    const path = join(dir, name);
    const archive = archiveOf(readFileSync(path, "utf8"), beside(`${path}.snapshot`), beside(`${path}.answers`));
    const id = name.slice("agent-".length, -".jsonl".length);
    return archive ? [{ id, sent: sent.get(id) ?? 0, ...archive }] : [];
  });
}

const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

if (isMain(import.meta.url)) {
  const { values, positionals } = parseArgs({ options: { json: { type: "boolean" } }, allowPositionals: true });
  if (positionals.length !== 1) {
    console.error("usage: node dev/tools/archive-questions.mjs <session.jsonl> [--json]");
    process.exit(2);
  }
  const archives = report(positionals[0]);
  if (values.json) console.log(JSON.stringify(archives, null, 2));
  else if (archives.length === 0) console.log("no archive fork in this session");
  else
    for (const a of archives) {
      console.log(`archive ${a.id}: ${a.sent} sent, ${a.questions.length} answered${a.isCompacted ? ", archive compacted" : ""}`);
      for (const [i, q] of a.questions.entries())
        console.log(`  ${i + 1}. read ${k(q.cacheRead)}, write ${k(q.cacheWrite)}, out ${k(q.output)}${q.isAfterCompaction ? " (after archive compacted)" : ""}  ${q.question.replace(/\s+/g, " ").slice(0, 80)}`);
    }
}
