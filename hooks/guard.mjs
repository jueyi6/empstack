#!/usr/bin/env node
// The one hook command. Runs the handlers registered for the event in order,
// merges their Results and prints one output. Any failure prints nothing.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { merge, format } from "./lib/result.mjs";
import { stateRoot } from "./lib/store.mjs";

// event -> handler modules under handlers/, in run order. Each module exports
// a function named after the event.
const HANDLERS = {
  SessionStart: ["entry", "compact", "te"],
  UserPromptSubmit: ["finish", "route", "language"],
  PreToolUse: ["te", "repeat", "delegate", "route"],
  PostToolUse: ["repeat", "throwaway", "te", "reread", "language"],
  PostToolUseFailure: ["repeat", "language"],
  Stop: ["finish", "language"],
  SubagentStart: ["contract"],
  SubagentStop: ["finish"],
  PreCompact: ["compact"],
  PostCompact: ["compact"],
};

// With EMPSTACK_DEBUG=1, each swallowed failure is appended to
// hook-errors.log in the state folder.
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
  for (const name of HANDLERS[event] ?? []) {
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
