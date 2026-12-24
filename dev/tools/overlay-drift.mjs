#!/usr/bin/env node
// Release-time check of the system prompt overlay against this machine's Claude Code. It sends one `claude -p` request,
// with no plugin, to a server on 127.0.0.1 that keeps the body and answers with an error (no key, nothing leaves the machine),
// then says how many tokens the shipped table takes off it and which Claude Code the table was reviewed on. It warns when
// that is under 70% of the saving dev/ENGINE.json records, and never stops a release. The text the desktop app adds is
// not covered: capture it with dev/probes/request-capture.
//
//   node dev/tools/overlay-drift.mjs
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { overlay, promptTokens, WEAK_BELOW } from "../../plugin/hooks/lib/prompt-overlay.mjs";
import { isMain, root } from "./measure.mjs";
import { surfaceOf } from "./overlay-table.mjs";
import { claude } from "./routing/lib.mjs";

export const savedBy = async (table, request) => Math.round(promptTokens(request) - promptTokens((await overlay(request, table)).body));

// The sidebar warns a person only under WEAK_BELOW, since setups differ; one fixed request can be held closer to its record.
export function weakened(saved, recorded = 0) {
  const floor = Math.max(WEAK_BELOW, Math.round(recorded * 0.7));
  if (saved >= floor) return undefined;
  return `${saved} tokens off, under ${floor}${floor > WEAK_BELOW ? ` (70% of the ${recorded} recorded)` : ""}. Capture this Claude Code's requests and redraft: node dev/tools/overlay-table.mjs --stale <captures>`;
}

// The report lines for one raw request (overlay off) against `table`.
export async function driftReport(table, request, recorded) {
  const saved = await savedBy(table, request);
  const lines = [`system prompt overlay: ${surfaceOf(request) ?? "unknown Claude Code"} loses ${saved} tokens to the table (reviewed on ${(table.captured ?? []).join(", ") || "nothing recorded"})`];
  const weak = weakened(saved, recorded);
  if (weak) lines.push(`WARNING: ${weak}`);
  return lines;
}

export const shippedTable = () => JSON.parse(readFileSync(join(root, "plugin/hooks/lib/prompt-overlay.json"), "utf8"));

// The largest /v1/messages body one `claude -p` sends from an empty config folder, so with no plugin and no overlay.
export async function captureCli() {
  const bodies = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url?.startsWith("/v1/messages") && !req.url.includes("count_tokens")) bodies.push(JSON.parse(body));
      res.writeHead(500, { "content-type": "application/json" }).end('{"type":"error","error":{"type":"api_error","message":"captured"}}');
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const dir = mkdtempSync(join(tmpdir(), "overlay-drift-"));
  const env = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: "sk-capture", CLAUDE_CODE_MAX_RETRIES: "0", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CONFIG_DIR: dir };
  const kept = Object.fromEntries(Object.keys(env).concat("CLAUDE_CODE_ENTRYPOINT").map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  delete process.env.CLAUDE_CODE_ENTRYPOINT;
  try {
    await claude(["-p", "--model", "haiku", "--effort", "low"], "hi", { timeout: 120_000 });
  } finally {
    for (const [k, v] of Object.entries(kept)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return bodies.sort((a, b) => promptTokens(b) - promptTokens(a))[0];
}

async function main() {
  const request = await captureCli().catch((error) => console.log(`system prompt overlay: no capture (${error.message})`));
  if (!request) return console.log("system prompt overlay: claude -p sent no request to capture");
  const recorded = JSON.parse(readFileSync(join(root, "dev", "ENGINE.json"), "utf8")).offline?.overlay;
  for (const line of await driftReport(shippedTable(), request, recorded)) console.log(line);
}

if (isMain(import.meta.url)) await main();
