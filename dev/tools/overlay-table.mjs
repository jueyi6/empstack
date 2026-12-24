#!/usr/bin/env node
// Builds the system prompt overlay table from reviewed captures and the drafts picked for them.
//
//   node dev/tools/overlay-table.mjs [<review folder>] [--out <table.json>]
//   node dev/tools/overlay-table.mjs --lines <line review folder> --capture <capture.json>... [--out <table.json>]
//     the captures (overlay off) are the requests the review read; a patch applies wherever its line is
//   node dev/tools/overlay-table.mjs --stale <capture.json>... [--out <table.json>]
//     lists the patches no capture matches; take the captures with the overlay off, or they hold its output
//
// The folder (default .request-captures/review) holds captures (*.json, as dev/probes/request-capture saves them) and
// drafts/*.json ({id, draft}, ids as dev/tools/request-report.mjs names rows). A system draft is the section's new text;
// a tool draft is {description, params: {"dotted.path": text}}, the path naming properties with array levels skipped.
// Each draft becomes a patch over its original's lines, named by sha256 (see plugin/hooks/lib/prompt-overlay.mjs).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { aroundOf, overlay, slotsOf } from "../../plugin/hooks/lib/prompt-overlay.mjs";
import { isMain } from "./measure.mjs";
import { draftFor, systemRows } from "./request-report.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");

const unwrap = (node) => {
  while (node && !node.properties && node.items && !Array.isArray(node.items)) node = node.items;
  return node;
};

function paramDescription(tool, path) {
  let prop = { properties: tool.input_schema?.properties };
  for (const name of path.split(".")) {
    const props = unwrap(prop)?.properties;
    prop = props && Object.hasOwn(props, name) ? props[name] : undefined;
    if (!prop) break;
  }
  if (typeof prop?.description !== "string") throw new Error(`tool ${tool.name}: no param description at ${path}`);
  return prop.description;
}

// Each original text with its replacement, for every row of `capture` that has a draft.
function pairsOf(capture, drafts) {
  const pairs = [];
  for (const row of systemRows(capture.system)) {
    const d = draftFor(drafts, capture, row.id);
    if (d) pairs.push({ id: d.id, at: "system", from: row.text, to: d.draft });
  }
  for (const tool of capture.tools ?? []) {
    const d = draftFor(drafts, capture, `tool ${tool.name}`);
    if (!d) continue;
    if (typeof d.draft.description === "string") pairs.push({ id: d.id, at: `tool ${tool.name}`, from: tool.description, to: d.draft.description });
    for (const [path, to] of Object.entries(d.draft.params ?? {})) pairs.push({ id: d.id, at: `tool ${tool.name} ${path}`, from: paramDescription(tool, path), to });
  }
  return pairs;
}

export const surfaceOf = (capture) => {
  const header = JSON.stringify(capture.system ?? "");
  const version = /cc_version=(\d+\.\d+\.\d+)/.exec(header)?.[1];
  return version && `${/cc_entrypoint=([\w-]+)/.exec(header)?.[1] ?? "unknown"} ${version}`;
};

// Longest patches first, so a run inside a longer one never takes its lines.
export function tableOf(captures, drafts) {
  const byId = new Map(drafts.map((d) => [d.id, d]));
  const patches = new Map();
  const used = new Set();
  for (const capture of captures)
    for (const { id, at, from, to } of pairsOf(capture, byId)) {
      if (typeof from !== "string" || typeof to !== "string") throw new Error(`${id}: original and draft must be text`);
      if (from.startsWith("x-anthropic-billing-header:")) throw new Error(`${id}: the billing header is never rewritten`);
      used.add(id);
      const lines = from.split("\n").map(hash);
      const key = `${at}\n${lines.join(",")}`;
      if (patches.has(key) && patches.get(key).to !== to) throw new Error(`${id}: two replacements for one original text`);
      patches.set(key, { at, lines, to });
    }
  const unused = drafts.filter((d) => !used.has(d.id)).map((d) => d.id);
  if (unused.length) throw new Error(`drafts that name no row: ${unused.join(", ")}`);
  return {
    captured: [...new Set(captures.map(surfaceOf).filter(Boolean))].sort(),
    patches: [...patches].sort(([a, p], [b, q]) => q.lines.length - p.lines.length || (a < b ? -1 : 1)).map(([, p]) => p),
  };
}

// From a line review (units.json: {n, at, text} per original line; tags.json: {n, sentences: [{tag, covers?}], proposed}),
// one patch per line whose proposed text differs (null deletes it). A line that loses a sentence tagged dup applies only
// where the line covering it is in the request. empstack's own tools are changed at their source, not here, and so are
// the lines of its agents (owned) unless a covering line makes the patch conditional. Refused: a patch on the billing
// header, and one that loses a guard sentence the review did not sign off as reworded. `moveTo: <tool>` takes a system line
// out into that tool's description (its proposed text), where the tool is in the request; the plan's split rows.
export function linesTable(units, tags, owned = new Set()) {
  const patches = [];
  for (const u of units) {
    const t = tags[u.n];
    if (!t || (t.proposed === u.text && !t.moveTo) || u.at.startsWith("tool mcp__empstack__")) continue;
    const refuse = (why) => {
      throw new Error(`#${u.n} ${why}: ${u.text.slice(0, 80)}`);
    };
    if (u.text.startsWith("x-anthropic-billing-header")) refuse("patches the billing header");
    const lost = t.sentences.find((s) => s.tag === "guard" && !s.reworded && !(t.proposed ?? "").includes(s.text.trim()));
    if (lost) refuse(`loses the guard sentence "${lost.text.trim()}"`);
    const covers = [...new Set(t.sentences.filter((s) => s.tag === "dup" && s.covers !== undefined && !(t.proposed ?? "").includes(s.text.trim())).map((s) => hash(units[s.covers].text)))];
    if (owned.has(u.text) && !covers.length) refuse("is empstack's own text in plugin/agents; change it there");
    if (t.moveTo && (u.at !== "system" || typeof t.proposed !== "string")) refuse("moves a line that is not a kept system line");
    patches.push({ at: u.at, lines: [hash(u.text)], to: t.moveTo ? null : t.proposed, ...(covers.length ? { if: covers } : {}), ...(t.moveTo ? { move: { tool: t.moveTo, ...(t.proposed !== u.text && { text: t.proposed }) } } : {}) });
  }
  return { patches };
}

// The table with each patch's `around`, its surroundings in the reviewed captures, so the overlay applies it only among
// the neighbours it was reviewed with (with `isByLine`, only a line rewritten two ways); and `captured`, those requests'
// Claude Code. A patch no capture has could never
// apply, and stops the build.
export async function withContexts(table, captures, { isByLine = false } = {}) {
  const around = new Map(table.patches.map((p) => [p, new Set()]));
  for (const capture of captures)
    for (const slot of slotsOf(structuredClone(capture))) {
      const lines = slot.text.split("\n");
      const hashes = lines.map(hash);
      for (const p of table.patches) {
        if (p.at !== slot.at) continue;
        for (let i = 0; i + p.lines.length <= lines.length; i++)
          if (p.lines.every((h, k) => hashes[i + k] === h)) around.get(p).add(await aroundOf(lines, hashes, i, i + p.lines.length));
      }
    }
  const missing = table.patches.filter((p) => !around.get(p).size);
  if (missing.length) throw new Error(`patches no capture has: ${missing.map((p) => `${p.at} ${JSON.stringify(p.to)?.slice(0, 60)}`).join("; ")}`);
  // A line review judged each line on its own, so its patch fits beside whatever a setting or a newer Claude Code puts next
  // to it; `around` stays only where the same line was rewritten two ways, to tell the places apart.
  const rewriteOf = (p) => JSON.stringify([p.to, p.move]);
  const isTwoWays = (p) => table.patches.some((q) => q.at === p.at && q.lines.join() === p.lines.join() && rewriteOf(q) !== rewriteOf(p));
  const patches = table.patches.map((p) => (isByLine && !isTwoWays(p) ? p : { ...p, around: [...around.get(p)].sort() }));
  return { ...table, captured: [...new Set(captures.map(surfaceOf).filter(Boolean))].sort(), patches };
}

// Indexes of the patches that apply to none of the requests: their original lines were reworded or are gone, so the
// review redrafts them. Captures of each kind of request (main, subagent) are needed, since some patches fit only one.
export async function stale(table, requests) {
  const out = [];
  for (const [i, patch] of table.patches.entries()) {
    let isLive = false;
    for (const r of requests) if ((await overlay(r, { patches: [patch] })).applied) isLive = true;
    if (!isLive) out.push(i);
  }
  return out;
}

// Every line of empstack's agent prompts, the text the overlay leaves to plugin/agents.
const agentLines = () =>
  new Set(
    readdirSync("plugin/agents")
      .filter((f) => f.endsWith(".md"))
      .flatMap((f) => readFileSync(join("plugin/agents", f), "utf8").split(/\r?\n/)),
  );

const jsonFiles = (dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { out: { type: "string" }, lines: { type: "string" }, capture: { type: "string", multiple: true }, stale: { type: "boolean" } } });
  const dir = positionals[0] ?? ".request-captures/review";
  const out = values.out ?? "plugin/hooks/lib/prompt-overlay.json";
  if (values.stale) {
    const table = JSON.parse(readFileSync(out, "utf8"));
    const found = await stale(table, positionals.map((f) => JSON.parse(readFileSync(f, "utf8"))));
    for (const i of found) console.log(`#${i} ${table.patches[i].at}: ${JSON.stringify(table.patches[i].to)?.slice(0, 100)}`);
    console.log(`${found.length} of ${table.patches.length} patches match no capture`);
    return;
  }
  const read = (name) => JSON.parse(readFileSync(join(values.lines ?? "", name), "utf8"));
  if (values.lines && !values.capture?.length) throw new Error("--lines needs the reviewed requests as --capture <capture.json>");
  const captures = values.lines ? values.capture.map((f) => JSON.parse(readFileSync(f, "utf8"))) : jsonFiles(dir);
  const table = await withContexts(values.lines ? linesTable(read("units.json"), read("tags.json"), agentLines()) : tableOf(captures, jsonFiles(join(dir, "drafts")).flat()), captures, { isByLine: Boolean(values.lines) });
  const text = `${JSON.stringify(table, null, 1)}\n`;
  writeFileSync(out, text);
  console.log(`${table.patches.length} patches, ${Buffer.byteLength(text)} bytes -> ${out}`);
}

if (isMain(import.meta.url)) await main();
