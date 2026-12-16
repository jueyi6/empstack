#!/usr/bin/env node
// Builds the prompt trim table from reviewed captures and the drafts picked for them.
//
//   node dev/tools/trim-table.mjs [<review folder>] [--out <table.json>]
//
// The folder (default .request-captures/review) holds captures (*.json, as dev/probes/request-capture saves them) and
// drafts/*.json ({id, draft}, ids as dev/tools/request-report.mjs names rows). A system draft is the section's new text;
// a tool draft is {description, params: {"dotted.path": text}}, the path naming properties with array levels skipped.
// The table keys each replacement by the sha256 of the text it replaces.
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
    if (d) pairs.push({ id: d.id, from: row.text, to: d.draft });
  }
  for (const tool of capture.tools ?? []) {
    const d = draftFor(drafts, capture, `tool ${tool.name}`);
    if (!d) continue;
    if (typeof d.draft.description === "string") pairs.push({ id: d.id, from: tool.description, to: d.draft.description });
    for (const [path, to] of Object.entries(d.draft.params ?? {})) pairs.push({ id: d.id, from: paramDescription(tool, path), to });
  }
  return pairs;
}

const surfaceOf = (capture) => {
  const header = JSON.stringify(capture.system ?? "");
  const version = /cc_version=([\w.-]+)/.exec(header)?.[1];
  return version && `${/cc_entrypoint=([\w-]+)/.exec(header)?.[1] ?? "unknown"} ${version}`;
};

export function tableOf(captures, drafts) {
  const byId = new Map(drafts.map((d) => [d.id, d]));
  const entries = new Map();
  const used = new Set();
  for (const capture of captures)
    for (const { id, from, to } of pairsOf(capture, byId)) {
      if (typeof from !== "string" || typeof to !== "string") throw new Error(`${id}: original and draft must be text`);
      used.add(id);
      const key = hash(from);
      if (entries.has(key) && entries.get(key) !== to) throw new Error(`${id}: two replacements for one original text`);
      entries.set(key, to);
    }
  const unused = drafts.filter((d) => !used.has(d.id)).map((d) => d.id);
  if (unused.length) throw new Error(`drafts that name no row: ${unused.join(", ")}`);
  return {
    captured: [...new Set(captures.map(surfaceOf).filter(Boolean))].sort(),
    entries: Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1))),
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
  const out = values.out ?? "plugin/hooks/lib/prompt-trim-table.json";
  const table = tableOf(jsonFiles(dir), jsonFiles(join(dir, "drafts")).flat());
  const text = `${JSON.stringify(table, null, 1)}\n`;
  writeFileSync(out, text);
  console.log(`${Object.keys(table.entries).length} entries, ${Buffer.byteLength(text)} bytes -> ${out}`);
}

if (isMain(import.meta.url)) main();
