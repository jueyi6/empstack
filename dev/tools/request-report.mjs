#!/usr/bin/env node
// Turns what dev/probes/request-capture saved into one HTML page to read and pick cuts from.
//
//   node dev/tools/request-report.mjs <captures folder> [--out report.html]
//
// The system prompt is split at markdown headings and top-level <tags>; each tool is one row. Rows
// sort by size, open to their full text, and carry a checkbox; "Copy picks" copies the checked ids.
// Tokens are estimated at 4 characters each for ASCII and 1 per other character.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isMain } from "./measure.mjs";

export const tokens = (text) => {
  let ascii = 0;
  let other = 0;
  for (const ch of text) ch.charCodeAt(0) < 128 ? ascii++ : other++;
  return Math.round(ascii / 4 + other);
};

const systemText = (system) =>
  typeof system === "string" ? [system] : (system ?? []).map((b) => (typeof b === "string" ? b : (b.text ?? "")));

// Splits one system block at lines that open a markdown heading or a top-level <tag> block.
export function sections(text) {
  const out = [];
  let title = "(start)";
  let lines = [];
  const flush = () => {
    const body = lines.join("\n");
    if (body.trim()) out.push({ title, text: body });
  };
  for (const line of text.split("\n")) {
    const heading = /^#{1,3} (.+)/.exec(line)?.[1] ?? /^<([a-z_][\w-]*)[\s>]/i.exec(line)?.[1];
    if (heading && lines.some((l) => l.trim())) {
      flush();
      lines = [];
    }
    if (heading) title = heading;
    lines.push(line);
  }
  flush();
  return out;
}

export function rowsOf(capture) {
  const rows = [];
  systemText(capture.system).forEach((block, b) =>
    sections(block).forEach((s, i) => rows.push({ id: `system ${b + 1}.${i + 1} ${s.title}`, kind: "system", text: s.text })),
  );
  for (const tool of capture.tools ?? []) {
    const text = `${tool.description ?? ""}\n\n${JSON.stringify(tool.input_schema ?? {}, null, 1)}`;
    rows.push({ id: `tool ${tool.name}`, kind: tool.name?.startsWith("mcp__") ? "mcp tool" : "tool", text });
  }
  return rows.map((r) => ({ ...r, tokens: tokens(r.text) })).sort((a, b) => b.tokens - a.tokens);
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function html(captures) {
  const parts = captures.map(({ name, capture }) => {
    const rows = rowsOf(capture);
    const sum = (kind) => rows.filter((r) => r.kind === kind).reduce((n, r) => n + r.tokens, 0);
    const total = rows.reduce((n, r) => n + r.tokens, 0);
    const items = rows
      .map((r) => `<details><summary><input type="checkbox" value="${esc(r.id)}"> <b>${r.tokens.toLocaleString()}</b> <i>${r.kind}</i> ${esc(r.id)}</summary><pre>${esc(r.text)}</pre></details>`)
      .join("\n");
    return `<h2>${esc(name)} — ${esc(capture.model ?? "")}</h2><p>≈${total.toLocaleString()} tokens: system ${sum("system").toLocaleString()}, tools ${sum("tool").toLocaleString()}, MCP tools ${sum("mcp tool").toLocaleString()} (${(capture.tools ?? []).length} tools)</p>${items}`;
  });
  return `<!doctype html><meta charset="utf-8"><title>Request report</title>
<style>body{font:14px system-ui;margin:2em;max-width:1100px}details{border-bottom:1px solid #ddd;padding:4px 0}summary{cursor:pointer}pre{white-space:pre-wrap;background:#f6f6f6;padding:8px;font-size:12px}i{color:#888;margin:0 6px}#bar{position:sticky;top:0;background:#fff;padding:6px 0}</style>
<div id="bar"><button onclick="navigator.clipboard.writeText([...document.querySelectorAll('input:checked')].map(i=>i.value).join('\\n')).then(()=>this.textContent='Copied')">Copy picks</button></div>
${parts.join("\n")}`;
}

function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
  const dir = positionals[0];
  if (!dir) throw new Error("usage: request-report.mjs <captures folder> [--out report.html]");
  const captures = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((name) => ({ name, capture: JSON.parse(readFileSync(join(dir, name), "utf8")) }));
  const out = values.out ?? join(dir, "report.html");
  writeFileSync(out, html(captures));
  console.log(`${captures.length} capture(s) -> ${out}`);
}

if (isMain(import.meta.url)) main();
