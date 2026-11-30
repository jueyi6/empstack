#!/usr/bin/env node
// The one hook command. Runs the handlers registered for the event in order,
// merges their Results and prints one output. Any failure prints nothing.
import { merge, format } from "./lib/result.mjs";

// event -> handler modules under handlers/, in run order. Each module exports
// a function named after the event.
const HANDLERS = {
  SessionStart: ["entry", "compact", "te"],
  UserPromptSubmit: ["finish", "route", "language"],
  PreToolUse: ["repeat", "delegate", "route"],
  PostToolUse: ["repeat", "throwaway", "te", "reread"],
  PostToolUseFailure: ["repeat"],
  Stop: ["finish", "language"],
  SubagentStart: ["contract"],
  SubagentStop: ["finish"],
  PreCompact: ["compact"],
  PostCompact: ["compact"],
};

try {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw);
  const event = input.hook_event_name;
  const results = [];
  for (const name of HANDLERS[event] ?? []) {
    try {
      const handler = await import(`./handlers/${name}.mjs`);
      results.push(await handler[event](input));
    } catch {}
  }
  const out = format(event, merge(results));
  if (out) process.stdout.write(out);
} catch {}
