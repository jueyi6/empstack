#!/usr/bin/env node
// Shadow replay: does the system prompt overlay change what the model does? Decision points from real desktop-app
// sessions are replayed through dev/probes/request-replay under two arms, A the captured system prompt and tools, B the
// same with the overlay table laid over them; the first responses are compared by mechanical features. Repeat each arm
// (A, A2, B, B2) to get a noise floor: agreement within an arm is what chance alone gives.
//
//   node dev/tools/shadow-replay.mjs points --out points.json [--count 50] [--max-tokens 25000] [--per-session 2] [--seed 7]
//        [--next <regex>]   only points after which the session made a tool call ("name input") the regex matches
//   node dev/tools/shadow-replay.mjs run --points points.json --out runs.jsonl [--capture <capture.json>] [--table <table.json>]
//        [--arms A,A2,B,B2] [--parallel 8] [--model haiku] [--effort low]
//   node dev/tools/shadow-replay.mjs compare runs.jsonl
//
// A point is the conversation up to a human message (thinking dropped, same-role turns merged, no image or
// tool_reference blocks) under the size cap. `run` is resumable: point/arm pairs --out has an answer for are skipped, and
// each pair is one `claude -p` call (one turn, no tools), so the model calls are points x arms.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { claudeDir } from "../../plugin/hooks/lib/home.mjs";
import { count } from "./measure.mjs";
import { claude } from "./routing/lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Rough token count: ASCII at four characters a token, everything else at one.
export const tokens = (s) => {
  let ascii = 0, other = 0;
  for (const c of s) c.charCodeAt(0) < 128 ? ascii++ : other++;
  return Math.round(ascii / 4 + other);
};

// A message a person typed: no tool result or image, some own text over five characters that is not an injected <tag>.
export function isHuman(message) {
  const c = message.content;
  if (Array.isArray(c) && c.some((b) => b.type === "tool_result" || b.type === "image")) return false;
  const texts = typeof c === "string" ? [c] : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text) : [];
  return texts.some((t) => !t.trimStart().startsWith("<") && t.trim().length > 5);
}

// Decision points of one transcript (its jsonl lines): one per human message in a desktop-app session whose history,
// merged as API messages, fits under maxTokens and holds no image or tool_reference block. `next` lists the tool calls
// ("name input") the session made after it, up to the next human message.
export function pointsFromLines(lines, { maxTokens = 25000, entrypoint = "claude-desktop" } = {}) {
  const msgs = [];
  const points = [];
  let ep = "";
  let next = null;
  for (const line of lines) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.entrypoint) ep = j.entrypoint;
    if ((j.type !== "user" && j.type !== "assistant") || j.isSidechain || !j.message || j.isMeta) continue;
    if (j.isCompactSummary) { msgs.length = 0; continue; }
    const role = j.message.role;
    let content = typeof j.message.content === "string" ? [{ type: "text", text: j.message.content }] : j.message.content;
    if (!Array.isArray(content)) continue;
    if (role === "user" && isHuman(j.message)) next = null;
    if (role === "assistant") for (const b of content) if (b.type === "tool_use") next?.push(`${b.name} ${JSON.stringify(b.input)}`);
    content = content.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking").map(({ cache_control, ...b }) => b);
    if (!content.length) continue;
    const prev = msgs[msgs.length - 1];
    if (prev && prev.role === role) prev.content.push(...content);
    else msgs.push({ role, content: [...content] });
    if (role === "user" && isHuman(j.message) && ep === entrypoint) {
      const json = JSON.stringify(msgs);
      const size = tokens(json);
      if (size < maxTokens && !/"type":"(image|tool_reference)"/.test(json)) points.push({ at: msgs.length, size, messages: structuredClone(msgs), next: (next = []) });
    }
  }
  return points;
}

// A fixed-seed shuffle (LCG), so one seed gives one pick.
export function shuffle(items, seed = 7) {
  const out = [...items];
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// At most perSession points of each session, spread by a seeded shuffle, then `count` of them.
// bySession: [[sessionName, points], ...].
export function pickPoints(bySession, { count = 50, perSession = 2, seed = 7 } = {}) {
  const pool = shuffle(bySession.flatMap(([file, ps]) => shuffle(ps, seed).slice(0, perSession).map((p) => ({ file, ...p }))), seed);
  return pool.slice(0, count).map((p, id) => ({ id, ...p }));
}

const koShare = (t) => {
  const ko = (t.match(/[\uac00-\ud7a3]/g) ?? []).length;
  const en = (t.match(/[A-Za-z]/g) ?? []).length;
  return ko + en ? ko / (ko + en) : 0;
};

// Mechanical features of a first response ({blocks}): first action, tool set, language, links, fences, length bucket.
export function features(row) {
  const blocks = row.blocks ?? [];
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  const tools = [...new Set(blocks.filter((b) => b.type === "tool_use").map((b) => b.name))].sort();
  return {
    first: blocks[0] ? (blocks[0].type === "tool_use" ? `tool:${blocks[0].name}` : "text") : "none",
    tools: tools.join(",") || "-",
    lang: text ? (koShare(text) > 0.3 ? "ko" : "en") : "-",
    link: /\]\([^)]+\)/.test(text) ? "link" : "-",
    fence: (text.match(/```(\w*)/g) ?? []).join(",") || "-",
    len: text.length < 200 ? "s" : text.length < 1200 ? "m" : "l",
  };
}
export const FEATURES = ["first", "tools", "lang", "link", "fence", "len"];

// Share of points where arms x and y give the same value of feature k; NaN with no point having both.
// by: Map "id:arm" -> features.
export function agreement(by, ids, x, y, k) {
  let n = 0, same = 0;
  for (const id of ids) {
    const a = by.get(`${id}:${x}`), b = by.get(`${id}:${y}`);
    if (!a || !b) continue;
    n++;
    if (a[k] === b[k]) same++;
  }
  return n ? same / n : NaN;
}

const letter = (label) => label[0];
const pairs = (labels, same) => labels.flatMap((x, i) => labels.slice(i + 1).filter((y) => (letter(x) === letter(y)) === same).map((y) => [x, y]));
const mean = (xs) => { const v = xs.filter((x) => !Number.isNaN(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };

// A run without an answer; one that stopped because it wanted a second turn gave its first response.
const hasFailed = (row) => Boolean(row.error) && row.error !== "error_max_turns";

// Per feature, mean agreement within an arm (repeats, the noise floor) and between arms. A failed run is in no pair,
// and `points` counts the points that had one.
export function compareRows(all) {
  const rows = [...new Map(all.map((r) => [`${r.id}:${r.arm}`, r])).values()];
  const by = new Map(rows.filter((r) => !hasFailed(r)).map((r) => [`${r.id}:${r.arm}`, features(r)]));
  const ids = [...new Set(rows.map((r) => r.id))];
  const labels = [...new Set(rows.map((r) => r.arm))].sort();
  const within = pairs(labels, true), between = pairs(labels, false);
  const table = FEATURES.map((k) => ({
    feature: k,
    within: mean(within.map(([x, y]) => agreement(by, ids, x, y, k))),
    between: mean(between.map(([x, y]) => agreement(by, ids, x, y, k))),
  }));
  // Points where every arm repeats itself on a feature but two arms differ: a change more than noise.
  const stable = [];
  for (const id of ids) for (const k of ["first", "tools", "lang"]) {
    const vals = new Map();
    for (const l of labels) {
      const f = by.get(`${id}:${l}`);
      if (!f) continue;
      vals.set(letter(l), [...(vals.get(letter(l)) ?? []), f[k]]);
    }
    const settled = [...vals].filter(([, v]) => v.length > 1 && v.every((x) => x === v[0])).map(([a, v]) => [a, v[0]]);
    if (settled.length > 1 && new Set(settled.map(([, v]) => v)).size > 1) stable.push({ id, feature: k, values: Object.fromEntries(settled) });
  }
  const compared = (arms) => ids.filter((id) => arms.some(([x, y]) => by.has(`${id}:${x}`) && by.has(`${id}:${y}`))).length;
  return { runs: rows.length, points: { within: compared(within), between: compared(between) }, errors: rows.filter(hasFailed), table, stable };
}

// The assistant blocks of a stream-json run (thinking dropped) and its error, if the run ended in one.
export function parseRun(stdout) {
  const blocks = [];
  let error = "no result";
  for (const line of stdout.split("\n")) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.type === "assistant") for (const c of j.message.content) {
      if (c.type === "thinking") continue;
      blocks.push(c.type === "text" ? { type: "text", text: c.text } : { type: c.type, name: c.name, input: c.input });
    }
    if (j.type === "result") error = j.is_error ? (j.result ?? j.subtype) : null;
  }
  return { blocks, error };
}

// The request-replay file of an arm: B is the capture's system and tools with the table's patches laid over them.
export async function buildArms(capture, table) {
  const { overlay } = await import(pathToFileURL(join(root, "plugin", "hooks", "lib", "prompt-overlay.mjs")).href);
  const got = await overlay({ system: capture.system, tools: capture.tools }, table);
  return { A: { system: capture.system, tools: capture.tools }, B: { system: got.body.system, tools: got.body.tools }, applied: got.applied };
}

async function runOne(request, model, effort) {
  const args = [
    "--model", model, "--effort", effort, "--setting-sources", "project", "--strict-mcp-config", "--tools", "",
    "--max-turns", "1", "--plugin-dir", join(root, "dev", "probes", "request-replay"), "--output-format", "stream-json", "--verbose",
  ];
  const { code, out, err } = await claude(args, "(replayed)", { prepare: (cwd) => writeFileSync(join(cwd, ".request-replay.json"), JSON.stringify(request)) });
  const run = parseRun(out);
  return run.error === "no result" ? { ...run, error: `no result (exit ${code}) ${err.trim().slice(-300)}` } : run;
}

async function cmdPoints(v) {
  const base = join(claudeDir(), "projects");
  const bySession = [];
  for (const d of readdirSync(base)) {
    if (/spares|Temp|scratch/i.test(d) || !statSync(join(base, d)).isDirectory()) continue;
    for (const f of readdirSync(join(base, d))) {
      if (!f.endsWith(".jsonl")) continue;
      let text;
      try { text = readFileSync(join(base, d, f), "utf8"); } catch { continue; }
      const ps = pointsFromLines(text.split("\n"), { maxTokens: v["max-tokens"] }).filter((p) => !v.next || p.next.some((c) => new RegExp(v.next).test(c)));
      if (ps.length) bySession.push([f, ps]);
    }
  }
  const picked = pickPoints(bySession, { count: v.count, perSession: v["per-session"], seed: v.seed });
  writeFileSync(v.out, JSON.stringify(picked));
  console.log({ sessions: bySession.length, picked: picked.length });
}

async function cmdRun(v) {
  const points = JSON.parse(readFileSync(v.points, "utf8"));
  const capture = JSON.parse(readFileSync(v.capture, "utf8"));
  const table = JSON.parse(readFileSync(v.table, "utf8"));
  const arms = await buildArms(capture, table);
  console.log({ patches: table.patches?.length ?? 0, applied: arms.applied });
  const done = new Set(existsSync(v.out) ? readFileSync(v.out, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !hasFailed(r)).map((r) => `${r.id}:${r.arm}`) : []);
  const jobs = [];
  for (const p of points) for (const arm of v.arms.split(",")) if (!done.has(`${p.id}:${arm}`)) jobs.push({ p, arm });
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { p, arm } = jobs[next++];
      const res = await runOne({ ...arms[letter(arm)], messages: p.messages }, v.model, v.effort);
      appendFileSync(v.out, JSON.stringify({ id: p.id, arm, ...res }) + "\n");
    }
  };
  await Promise.all(Array.from({ length: Math.min(v.parallel, jobs.length) }, worker));
  console.log("ran", jobs.length);
}

function cmdCompare(file) {
  const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const { runs, points, errors, table, stable } = compareRows(rows);
  const f = (x) => (Number.isNaN(x) ? "-" : x.toFixed(2));
  console.log("runs", runs, "real errors", errors.length, errors.length ? "(in no share below; `run` tries them again)" : "");
  console.log("points compared: within", points.within, "between", points.between);
  for (const t of table) console.log(t.feature.padEnd(6), "within", f(t.within), "between", f(t.between));
  for (const s of stable) console.log("STABLE DIFF", s.id, s.feature, JSON.stringify(s.values));
  for (const r of errors.slice(0, 5)) console.log("ERR", r.id, r.arm, String(r.error).slice(0, 200));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values: v, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      out: { type: "string" }, count: { type: "string", default: "50" }, "max-tokens": { type: "string", default: "25000" },
      "per-session": { type: "string", default: "2" }, next: { type: "string" }, seed: { type: "string", default: "7" }, points: { type: "string" },
      capture: { type: "string", default: join(root, ".request-captures", "review", "1-main.json") },
      table: { type: "string", default: join(root, "plugin", "hooks", "lib", "prompt-overlay.json") },
      arms: { type: "string", default: "A,A2,B,B2" }, parallel: { type: "string", default: "8" },
      model: { type: "string", default: "haiku" }, effort: { type: "string", default: "low" },
    },
  });
  for (const name of ["count", "max-tokens", "per-session", "seed", "parallel"]) v[name] = count(name, v[name], name === "seed" ? 0 : 1);
  if (cmd === "points" && v.out) await cmdPoints(v);
  else if (cmd === "run" && v.points && v.out) await cmdRun(v);
  else if (cmd === "compare" && positionals[0]) cmdCompare(positionals[0]);
  else { console.error("usage: shadow-replay.mjs points --out f | run --points f --out f | compare runs.jsonl (see the header)"); process.exit(2); }
}
