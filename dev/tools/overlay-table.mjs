#!/usr/bin/env node
// Builds the system prompt overlay table from reviewed captures and the drafts picked for them.
//
//   node dev/tools/overlay-table.mjs [<review folder>] [--out <table.json>]
//
// The folder (default .request-captures/review) holds captures (*.json, as dev/probes/request-capture saves them) and
// drafts/*.json ({id, draft}, ids as dev/tools/request-report.mjs names rows). A system draft is the section's new text;
// a tool draft is {description, params: {"dotted.path": text}}, the path naming properties with array levels skipped.
// Each draft becomes a patch over its original's lines, named by sha256 (see plugin/hooks/lib/prompt-overlay.mjs).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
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

const surfaceOf = (capture) => {
  const header = JSON.stringify(capture.system ?? "");
  const version = /cc_version=([\w.-]+)/.exec(header)?.[1];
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

const jsonFiles = (dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));

function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
  const dir = positionals[0] ?? ".request-captures/review";
  const out = values.out ?? "plugin/hooks/lib/prompt-overlay.json";
  const table = tableOf(jsonFiles(dir), jsonFiles(join(dir, "drafts")).flat());
  const text = `${JSON.stringify(table, null, 1)}\n`;
  writeFileSync(out, text);
  console.log(`${table.patches.length} patches, ${Buffer.byteLength(text)} bytes -> ${out}`);
}

if (isMain(import.meta.url)) main();
