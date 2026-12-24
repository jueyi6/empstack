import { test } from "node:test";
import assert from "node:assert/strict";
import { agentFile } from "../../../plugin/hooks/lib/agent-file.mjs";

const file = (head) => `---\n${head}\n---\n\nReview it.\n`;

test("a list field reads as a block of `- item` lines, `[a, b]`, or one line with commas, quotes and comments taken off", () => {
  const block = agentFile(file('name: reviewer\ntools:\n  - Read\n  # the rest\n  - "Bash(git log:*)"   # read-only\n- Grep\nmodel: opus'));
  assert.deepEqual(block, { fields: { name: "reviewer", tools: ["Read", "Bash(git log:*)", "Grep"], model: "opus" }, prompt: "Review it.", unreadable: [] });
  assert.deepEqual(agentFile(file(`tools: [Read, 'Gr''ep', "A, B"]  # c`)).fields.tools, ["Read", "Gr'ep", "A, B"]);
  assert.deepEqual(agentFile(file("tools: Read, Grep # c")).fields.tools, ["Read", "Grep"]);
  assert.deepEqual(agentFile(file('skills: "a, b"')).fields.skills, ["a", "b"]);
  assert.deepEqual(agentFile(file("tools: []")).fields.tools, []);
  assert.deepEqual(agentFile(file("tools: Bash(git log:*)")).fields.tools, ["Bash(git log:*)"]);
  assert.deepEqual(agentFile(file("tools: Read, Bash(git log:*), Bash(git diff:*)")).fields.tools, ["Read", "Bash(git log:*)", "Bash(git diff:*)"]);
});

test("a comment after a `[a, b]` list that has brackets of its own is not part of the list", () => {
  assert.deepEqual(agentFile(file("tools: [Read, Grep] # not [Bash]")), { fields: { tools: ["Read", "Grep"] }, prompt: "Review it.", unreadable: [] });
  assert.deepEqual(agentFile(file('tools: [Read, "G]rep"] # not [Bash]')).fields.tools, ["Read", "G]rep"]);
  assert.deepEqual(agentFile(file("tools: [Read, Grep]] # one too many")).unreadable, ["tools"]);
});

test("a quoted scalar reads without its quotes, maxTurns and an all-digit effort as numbers, and an empty or null field as none", () => {
  const { fields, unreadable } = agentFile(file(`name: "AAA-agent"\nmodel: 'opus'\nmaxTurns: 12\ninitialPrompt: "Say \\"hi\\"."\neffort:\ntools: ~\nmemory: # later`));
  assert.deepEqual(fields, { name: "AAA-agent", model: "opus", maxTurns: 12, initialPrompt: 'Say "hi".' });
  assert.deepEqual(unreadable, []);
  assert.deepEqual([agentFile(file("effort: 5000")).fields.effort, agentFile(file("effort: high")).fields.effort], [5000, "high"]);
});

test("a field a copy keeps that does not read with confidence is named, and left out", () => {
  const cases = [
    ["tools:\n  Read: yes", "tools"],
    ["tools: [Read, [Grep]]", "tools"],
    ["tools: [Read, 'Grep]", "tools"],
    ['tools: "Read", Grep', "tools"],
    ["tools:Read", "tools"],
    ["model: [opus]", "model"],
    ["initialPrompt: |\n  Start here.", "initialPrompt"],
    ["initialPrompt: one\n  two", "initialPrompt"],
    ["maxTurns: lots", "maxTurns"],
    ['model: "opus', "model"],
    ["model: *alias", "model"],
    ["permissionMode: a: b", "permissionMode"],
    // A quoted, indented or repeated key, which YAML reads otherwise or refuses.
    ['"tools": Read', "tools"],
    ["'model': opus", "model"],
    ["description: one\n  tools: Bash", "tools"],
    ["tools: Read\ntools: Bash", "tools"],
    // A comma inside parentheses splits where only Claude Code knows.
    ["tools: Bash(git add, git commit), Read", "tools"],
    ['tools: "Bash(git add, git commit), Read"', "tools"],
    ["tools: Bash(git (x) add, git commit), Read", "tools"],
    ["isolation: sandbox", "isolation"],
    ["background: yes", "background"],
    ["omitClaudeMd: 1", "omitClaudeMd"],
  ];
  for (const [head, field] of cases) {
    const { fields, unreadable } = agentFile(file(`name: r\n${head}`));
    assert.deepEqual([unreadable, field in fields], [[field], false], head);
  }
  // A block scalar's text may hold what reads as a key.
  assert.deepEqual(agentFile(file("name: r\ndescription: |\n  tools: Bash\ntools: Read")), { fields: { name: "r", tools: ["Read"] }, prompt: "Review it.", unreadable: [] });
});

test("isolation, background and omitClaudeMd read as an agent definition takes them, and a switch written false as none", () => {
  const { fields, unreadable } = agentFile(file("name: r\nisolation: worktree\nbackground: true\nomitClaudeMd: true"));
  assert.deepEqual([fields, unreadable], [{ name: "r", isolation: "worktree", background: true, omitClaudeMd: true }, []]);
  assert.deepEqual(agentFile(file("name: r\nbackground: false\nisolation: remote")).fields, { name: "r", isolation: "remote" });
});

test("hooks and mcpServers, which a copy cannot carry, are named however they are written", () => {
  const { fields, unreadable } = agentFile(file("name: r\nhooks:\n  PreToolUse:\n    - matcher: Bash\nmcpServers: [a, [b]]\ntools: Read"));
  assert.deepEqual([fields, unreadable], [{ name: "r", tools: ["Read"] }, ["hooks", "mcpServers"]]);
  assert.deepEqual(agentFile(file("name: r\nmcpServers:\n  - github")).unreadable, ["mcpServers"]);
});

test("a field no copy keeps is never named, however it is written, and a file with no frontmatter is all prompt", () => {
  const { fields, unreadable } = agentFile(file("name: r\ndescription: >\n  Reviews.\n  Carefully.\ncolor: red"));
  assert.deepEqual([fields.name, fields.color, unreadable], ["r", "red", []]);
  assert.deepEqual(agentFile("Just a prompt.\n"), { fields: {}, prompt: "Just a prompt.", unreadable: [] });
  assert.deepEqual(agentFile("---\r\nname: r\r\ntools:\r\n  - Read\r\n---\r\nBody\r\n").fields, { name: "r", tools: ["Read"] });
});

test("a byte order mark, trailing spaces on a --- line, and a closing --- at the file's end all read", () => {
  const ro = { fields: { name: "ro", tools: ["Read"] }, prompt: "Body.", unreadable: [] };
  assert.deepEqual(agentFile("﻿---\nname: ro\ntools: Read\n---\nBody.\n"), ro);
  assert.deepEqual(agentFile("--- \nname: ro\ntools: Read\n---  \nBody.\n"), ro);
  assert.deepEqual(agentFile("---\nname: ro\ntools: Read\n---"), { ...ro, prompt: "" });
});

test("a frontmatter that does not close reads as none of the file: no prompt, and named", () => {
  assert.deepEqual(agentFile("---\nname: ro\ntools: Read\nBody.\n"), { fields: {}, prompt: "", unreadable: ["frontmatter"] });
  assert.deepEqual(agentFile("---\nname: ro\n---x\nBody.\n").unreadable, ["frontmatter"]);
});
