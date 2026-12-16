#!/usr/bin/env node
// Turns what dev/probes/request-capture saved into one HTML page to read and pick cuts from.
//
//   node dev/tools/request-report.mjs <captures folder> [--out report.html]
//
// The system prompt is split at markdown headings and top-level <tags>; each tool is one row. Rows
// sort by size, open to their full text, and carry a choice; "Copy choices" copies them as JSON.
// Drafts in <captures>/drafts/*.json ({id, tokensAfter, ko, draft, draftKo, dropped}) show beside their row.
// Tokens are estimated at 4 characters each for ASCII and 1 per other character.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

const draftText = (d) => (typeof d === "string" ? d : [d.description, ...Object.entries(d.params ?? {}).map(([k, v]) => `${k}: ${v}`)].join("\n\n"));

function rowHtml(r, d) {
  const choice = `<select data-id="${esc(r.id)}">${d ? '<option value="draft">축약안</option>' : ""}<option value="original">원문 유지</option><option value="delete">삭제</option></select>`;
  const after = d ? ` (축약 대상 ${d.tokensBefore.toLocaleString()} → <b>${d.tokensAfter.toLocaleString()}</b>)` : "";
  const body = d
    ? `<h4>원문 번역</h4><pre>${esc(d.ko)}</pre><h4>축약안 번역</h4><pre>${esc(d.draftKo)}</pre><h4>빠지는 것</h4><ul>${(d.dropped ?? []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul><h4>축약안 (모델이 읽는 영어)</h4><pre>${esc(draftText(d.draft))}</pre><h4>원문</h4><pre>${esc(r.text)}</pre>`
    : `<pre>${esc(r.text)}</pre>`;
  return `<details><summary>${choice} <b>${r.tokens.toLocaleString()}</b>${after} <i>${r.kind}</i> ${esc(r.id)}</summary>${body}</details>`;
}

export function html(captures, drafts = new Map()) {
  const parts = captures.map(({ name, capture }) => {
    const rows = rowsOf(capture);
    const sum = (kind) => rows.filter((r) => r.kind === kind).reduce((n, r) => n + r.tokens, 0);
    const total = rows.reduce((n, r) => n + r.tokens, 0);
    const isSubagent = JSON.stringify(capture.system ?? "").includes("cc_is_subagent=true");
    const items = rows.map((r) => rowHtml(r, (isSubagent && drafts.get(`subagent ${r.id}`)) || drafts.get(r.id))).join("\n");
    return `<h2>${esc(name)} — ${esc(capture.model ?? "")}</h2><p>≈${total.toLocaleString()} tokens: system ${sum("system").toLocaleString()}, tools ${sum("tool").toLocaleString()}, MCP tools ${sum("mcp tool").toLocaleString()} (${(capture.tools ?? []).length} tools)</p>${items}`;
  });
  return `<!doctype html><meta charset="utf-8"><title>Request report</title>
<style>body{font:14px system-ui;margin:2em;max-width:1100px}h4{margin:8px 0 2px}details{border-bottom:1px solid #ddd;padding:4px 0}summary{cursor:pointer}pre{white-space:pre-wrap;background:#f6f6f6;padding:8px;font-size:12px}i{color:#888;margin:0 6px}#bar{position:sticky;top:0;background:#fff;padding:6px 0}</style>
<div id="bar"><button onclick="navigator.clipboard.writeText(JSON.stringify(Object.fromEntries([...document.querySelectorAll('select')].map(s=>[s.dataset.id,s.value])),null,1)).then(()=>this.textContent='Copied')">Copy choices</button></div>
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
  const draftDir = join(dir, "drafts");
  const drafts = new Map(
    existsSync(draftDir)
      ? readdirSync(draftDir).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(readFileSync(join(draftDir, f), "utf8")).map((d) => [d.id, d]))
      : [],
  );
  const out = values.out ?? join(dir, "report.html");
  writeFileSync(out, html(captures, drafts));
  console.log(`${captures.length} capture(s) -> ${out}`);
}

if (isMain(import.meta.url)) main();
