#!/usr/bin/env node
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { merge, format } from "./lib/result.mjs";
import { stateRoot } from "./lib/store.mjs";

// event -> handler modules under handlers/, in run order. PreToolUse, PostToolUse and PostToolUseFailure run in the hooks module (pretool.ts, posttool.ts).
const HANDLERS = {
  SessionStart: ["entry", "compact", "te"],
  UserPromptSubmit: ["entry", "finish", "route", "language"],
  Stop: ["finish", "language"],
  SubagentStart: ["contract"],
  SubagentStop: ["finish"],
  PreCompact: ["compact"],
  PostCompact: ["compact"],
};

// A Stop check that sent an adaptive-compaction turn back would make the Lead go on with the old work first; the hooks module marks that turn in the session's environment.
const isCompacting = () => process.env.EMPSTACK_COMPACTING === "1";

function report(where, error) {
  if (process.env.EMPSTACK_DEBUG !== "1") return;
  try {
    const dir = stateRoot();
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "hook-errors.log"), `${new Date().toISOString()} ${where}\n${error?.stack ?? error}\n\n`);
  } catch {}
}

try {
  const input = await json(process.stdin);
  const event = input.hook_event_name;
  const results = [];
  const names = event === "Stop" && isCompacting() ? [] : (HANDLERS[event] ?? []);
  for (const name of names) {
    try {
      const handler = await import(`./handlers/${name}.mjs`);
      results.push(await handler[event](input));
    } catch (error) {
      report(`${event} ${name}`, error);
    }
  }
  const out = format(event, merge(results));
  if (out) process.stdout.write(out);
} catch (error) {
  report("guard", error);
}
