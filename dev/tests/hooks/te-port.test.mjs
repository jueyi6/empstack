// Fixes in the JavaScript port of TokenEconomizer (plugin/hooks/lib/te/), each against the Python it ports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolCall } from "../../../plugin/hooks/lib/te/call.mjs";
import { limits } from "../../../plugin/hooks/lib/te/envelope.mjs";
import { fold, openTurn } from "../../../plugin/hooks/lib/te/turn.mjs";

// A judge job is two model calls in a row, the verdict and then the redirect, each up to sidecall.TIMEOUT_S = 180.
test("a judge job inside its two 180 s calls is waited for, since asking again pays for the same verdict twice", () => {
  for (const [age, asks] of [[350, 0], [450, 1]]) {
    const g = openTurn("k");
    g.st.turns = 30;
    g.st.repeated_fail_sigs = 4;
    g.st.error_outputs = 6;
    g.judge_pending = { id: "J", since: 1000, segment: 0 };
    let asked = 0;
    const judge = { poll: () => undefined, start: () => (asked++, "J2") };
    fold(g, toolCall({ tool_name: "Bash", tool_input: { command: "npm test" }, error: "Exit code 1\nFAIL" }, []), { limits: limits({}, "default", {}), judge, now: 1000 + age });
    assert.equal(asked, asks, `a verdict ${age} s old`);
  }
});
