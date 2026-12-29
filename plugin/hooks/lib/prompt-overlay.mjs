// System prompt overlay: each patch in the table (prompt-overlay.json, built by dev/tools/overlay-table.mjs) rewrites one run of
// lines in a system block, a tool description or a param description. A patch names its lines by sha256, holds no
// original text, and applies wherever the live text has the whole run (and, for one with `around`, the neighbours it was
// reviewed among), so a line a setting or the engine changes goes as is while the other patches still apply. The output
// depends only on the request's system and tools and the table, so an overlaid request keeps every cache hit the original
// would get.

const BILLING = "x-anthropic-billing-header:";

// A request's system prompt and tools in tokens, at about four characters to a token.
export const promptTokens = (body) => JSON.stringify([body.system ?? "", body.tools ?? []]).length / 4;

// Characters of the system prompt and of each tool by name, before and after: the sidebar scales the engine's counts,
// which it takes from its own copy, by these.
export function shrinkOf(original, sent) {
  const toolsOf = (body) => new Map((Array.isArray(body.tools) ? body.tools : []).filter((t) => typeof t?.name === "string").map((t) => [t.name, JSON.stringify(t).length]));
  const after = toolsOf(sent);
  return {
    system: [JSON.stringify(original.system ?? "").length, JSON.stringify(sent.system ?? "").length],
    tools: Object.fromEntries([...toolsOf(original)].map(([name, size]) => [name, [size, after.get(name) ?? size]])),
  };
}

// What the sidebar keeps once `original` went out as `tabled` (the table alone) and `sent`. A thread's later requests carry
// the billing header alone, so only one with system prompt text counts: `fullest` is the largest prompt and what the
// table took off it, `main` the largest system prompt's shrink, the main thread's.
export function seenOf(seen, original, tabled, sent) {
  if (!slotsOf(original).some((s) => s.at === "system")) return seen;
  const size = promptTokens(original);
  const shrink = shrinkOf(original, sent);
  return {
    fullest: size > (seen.fullest?.size ?? -1) ? { size, saved: size - promptTokens(tabled) } : seen.fullest,
    main: shrink.system[0] >= (seen.main?.system[0] ?? 0) ? shrink : seen.main,
  };
}

// Under this many tokens off a session's largest request, the table barely matches that Claude Code and setup (where it
// matches it takes about 0.9k-1.4k off in a terminal and 2.8k in the desktop app): the sidebar and the release check warn.
export const WEAK_BELOW = 500;

// Splits one system block at lines that open a markdown heading or a top-level <tag> block. The segments' texts joined
// with "\n" give the block back byte for byte.
export function sections(text) {
  const out = [];
  let title = "(start)";
  let lines = [];
  for (const line of text.split("\n")) {
    const heading = /^#{1,3} (.+)/.exec(line)?.[1] ?? /^<([a-z_][\w-]*)[\s>]/i.exec(line)?.[1];
    if (heading && lines.some((l) => l.trim())) {
      out.push({ title, text: lines.join("\n") });
      lines = [];
    }
    if (heading) title = heading;
    lines.push(line);
  }
  out.push({ title, text: lines.join("\n") });
  return out;
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Every rewritable text of a parsed body, as {at, text, set}; `set` writes into `body`, so pass a copy. `at` is
// "system", "tool <name>" or "tool <name> <param path>", the path naming properties with array and union levels skipped.
export function slotsOf(body) {
  const slots = [];
  if (typeof body.system === "string") {
    if (!body.system.startsWith(BILLING)) slots.push({ at: "system", text: body.system, set: (t) => (body.system = t) });
  } else if (Array.isArray(body.system))
    for (const block of body.system)
      if (block?.type === "text" && typeof block.text === "string" && !block.text.startsWith(BILLING))
        slots.push({ at: "system", text: block.text, set: (t) => (block.text = t) });
  for (const tool of Array.isArray(body.tools) ? body.tools : []) {
    if (!tool || typeof tool !== "object" || typeof tool.name !== "string") continue;
    const at = `tool ${tool.name}`;
    if (typeof tool.description === "string") slots.push({ at, text: tool.description, set: (t) => (tool.description = t) });
    paramSlots(tool.input_schema, "", at, slots);
  }
  return slots;
}

function paramSlots(node, path, at, slots) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return;
  if (node.properties && typeof node.properties === "object")
    for (const [name, prop] of Object.entries(node.properties)) {
      const p = path ? `${path}.${name}` : name;
      if (typeof prop?.description === "string") slots.push({ at: `${at} ${p}`, text: prop.description, set: (t) => (prop.description = t) });
      paramSlots(prop, p, at, slots);
    }
  for (const child of [node.items ?? []].flat()) paramSlots(child, path, at, slots);
  for (const key of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(node[key])) for (const child of node[key]) paramSlots(child, path, at, slots);
}

// Non-blank lines on each side of a run that must read as they did in review.
const CONTEXT = 2;

// The hash of the run from `start` to `end` with up to CONTEXT non-blank lines on each side: one entry of `around`.
export function aroundOf(lines, hashes, start, end) {
  const side = (from, step) => {
    const out = [];
    for (let k = from; k >= 0 && k < lines.length && out.length < CONTEXT; k += step) if (lines[k].trim()) out.push(hashes[k]);
    return out;
  };
  return sha256([...side(start - 1, -1).reverse(), ...hashes.slice(start, end), ...side(end, 1)].join(","));
}

// The runs of `lines` (with their `hashes`) that `patches` match, in line order, none overlapping: a patch matches
// every run that has its lines in order, whose surroundings are one of its `around` (when it has them) and whose
// `if` lines are all in `present`; where runs overlap, the earlier patch wins.
export async function matches(lines, hashes, patches, present) {
  const taken = new Array(lines.length).fill(false);
  const found = [];
  for (const patch of patches) {
    const n = patch.lines.length;
    if (!n || patch.if?.some((h) => !present.has(h))) continue;
    for (let i = 0; i + n <= lines.length; i++) {
      if (!patch.lines.every((h, k) => hashes[i + k] === h && !taken[i + k])) continue;
      if (patch.around && !patch.around.includes(await aroundOf(lines, hashes, i, i + n))) continue;
      taken.fill(true, i, i + n);
      found.push({ start: i, end: i + n, patch });
      i += n - 1;
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

const seen = new Map();
// The promise is kept, so requests sent together share it.
const hashOf = (line) => {
  let h = seen.get(line);
  if (h === undefined) {
    if (seen.size > 50000) seen.clear();
    h = sha256(line);
    seen.set(line, h);
    h.catch(() => seen.get(line) === h && seen.delete(line));
  }
  return h;
};

// A copy of a parsed /v1/messages body with the table's patches applied; `applied` counts the runs rewritten. Messages
// are shared with the input, not copied. A patch whose `move.tool` is in the request leaves the system prompt and adds
// `move.text`, or the lines as they are when it has none, to that tool's description; otherwise its `to` stands in place
// (null deletes the lines).
export async function overlay(body, table) {
  const patches = Array.isArray(table?.patches) ? table.patches : [];
  const out = { ...body, system: structuredClone(body.system), tools: structuredClone(body.tools) };
  if (body.system === undefined) delete out.system;
  if (body.tools === undefined) delete out.tools;
  if (!patches.length) return { body: out, applied: 0 };
  const slots = slotsOf(out);
  const split = await Promise.all(
    slots.map(async (s) => {
      const lines = s.text.split("\n");
      return { lines, hashes: await Promise.all(lines.map(hashOf)) };
    }),
  );
  const present = new Set(split.flatMap((s) => s.hashes));
  const tools = new Map((Array.isArray(out.tools) ? out.tools : []).filter((t) => typeof t?.name === "string").map((t) => [t.name, t]));
  const byAt = new Map();
  for (const p of patches) byAt.set(p.at, [...(byAt.get(p.at) ?? []), p]);
  const added = new Map();
  let applied = 0;
  for (const [n, slot] of slots.entries()) {
    const { lines, hashes } = split[n];
    const found = await matches(lines, hashes, byAt.get(slot.at) ?? [], present);
    if (!found.length) continue;
    const kept = [];
    let i = 0;
    for (const { start, end, patch } of found) {
      kept.push(...lines.slice(i, start));
      const into = patch.move && tools.get(patch.move.tool);
      if (into) added.set(into, [...(added.get(into) ?? []), patch.move.text ?? lines.slice(start, end).join("\n")]);
      else if (typeof patch.to === "string") kept.push(patch.to);
      i = end;
    }
    kept.push(...lines.slice(i));
    slot.set(kept.join("\n"));
    applied += found.length;
  }
  for (const [tool, texts] of added) tool.description = [tool.description, ...texts].filter((t) => typeof t === "string").join("\n\n");
  return { body: out, applied };
}

// The desktop app's start_session (v19.39161) says a model or effort above the caller's is ignored; empstack's raise
// (hooks/raise.ts) sets it, and the names say the rest, so both texts go.
export const RAISE_RULES = [
  { find: `"fresh" only, optional: a cheaper model id for mechanical or read-only pieces (e.g. a Sonnet or Haiku id). Same family or cheaper than yours; anything higher is ignored. Omit for yours, or the user's cheaper subagent model.`, replace: "" },
  { find: `"fresh" only, optional: reasoning effort at or below yours. Omit to inherit.`, replace: "" },
];

// Claude Code 2.1.354 stopped telling Opus 5.6 and Sonnet 5.6 to confirm hard-to-undo actions first and still tells every
// other model, so empstack:slim's own sentence goes for those two.
const UNASKED = /claude-(?:opus|sonnet)-5-6(?!\d)/;
const ASK_RULE = { find: "Ask before actions that are hard to undo or reach outside this machine: deleting data, force-pushing, deploying, sending messages, publishing. ", replace: "" };

// empstack's own rules for a request to `model`, laid before the person's.
export const rulesFor = (model) => (UNASKED.test(model ?? "") ? [...RAISE_RULES, ASK_RULE] : RAISE_RULES);

const isRefusal = (got) => !("deny" in got) && got.value?.status === 400;

// Sends the overlaid request; after a 400 sends the original once, and calls `refused` when only the overlaid one got it.
export async function sendOverlaid(send, original, overlaid, refused) {
  const got = await send(overlaid);
  if (!isRefusal(got)) return got;
  const again = await send(original);
  if (!isRefusal(again) && !("deny" in again)) refused();
  return again;
}

// The person's own rules (~/.claude/empstack/prompt-overlay.md): each is a line `find:` and a fenced block, then a line
// `replace:` and a fenced block; an empty replace deletes. A fence closes on the same run of ``` or ~~~ that opened it,
// so a longer fence holds text with ``` in it. Anything else in the file is the person's notes.
export function parseRules(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const rules = [];
  const errors = [];
  let find;
  for (let i = 0; i < lines.length; i++) {
    const label = /^(find|replace):\s*$/i.exec(lines[i].trim())?.[1].toLowerCase();
    if (!label) continue;
    const fence = /^(`{3,}|~{3,})[^`~]*$/.exec(lines[i + 1] ?? "")?.[1];
    const end = fence === undefined ? -1 : lines.findIndex((l, k) => k > i + 1 && l.trim() === fence);
    if (end < 0) {
      errors.push(`line ${i + 1}: "${label}:" needs a fenced block that closes`);
      find = undefined;
      continue;
    }
    const block = lines.slice(i + 2, end).join("\n");
    i = end;
    if (label === "find") {
      if (find !== undefined) errors.push(`a find with no replace: ${JSON.stringify(find.slice(0, 60))}`);
      find = block;
      if (!block) errors.push(`line ${i + 1}: an empty find`), (find = undefined);
    } else if (find === undefined) errors.push(`line ${i + 1}: a replace with no find before it`);
    else rules.push({ find, replace: block }), (find = undefined);
  }
  if (find !== undefined) errors.push(`a find with no replace: ${JSON.stringify(find.slice(0, 60))}`);
  return { rules, errors };
}

// The rules laid over a body (after the table): every occurrence of each find, in system blocks and tool texts, the
// billing header aside. A pure function of the body and the rules, so caching holds as for the table. `applied` counts
// the rules that matched.
export function applyRules(body, rules) {
  const out = { ...body, system: structuredClone(body.system), tools: structuredClone(body.tools) };
  if (body.system === undefined) delete out.system;
  if (body.tools === undefined) delete out.tools;
  const slots = slotsOf(out);
  let applied = 0;
  for (const { find, replace } of rules) {
    let hit = false;
    for (const slot of slots)
      if (slot.text.includes(find)) {
        slot.text = slot.text.split(find).join(replace);
        slot.set(slot.text);
        hit = true;
      }
    if (hit) applied++;
  }
  return { body: out, applied };
}
