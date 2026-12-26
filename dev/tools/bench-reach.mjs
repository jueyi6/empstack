#!/usr/bin/env node
// Times the finish check's reach step on one synthetic long transcript, for the
// hooks in this tree and for the hooks at a git revision, and says whether both
// give the same answer. Run from the repo root:
//   node dev/tools/bench-reach.mjs [--base main] [--files 2000] [--mb 5] [--runs 5]
// The repo it builds lives in a temp folder whose path has spaces and Korean
// letters, and some of its file names do too.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { stats } from "./hook-bench.mjs";
import { buildRepo, buildTranscript } from "./long-session.mjs";
import { count } from "./measure.mjs";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { values: opt } = parseArgs({
  options: {
    base: { type: "string", default: "main" },
    files: { type: "string", default: "2000" },
    mb: { type: "string", default: "5" },
    runs: { type: "string", default: "5" },
  },
});
const FILES = count("files", opt.files);
const BYTES = count("mb", opt.mb) * 1024 * 1024;
const RUNS = count("runs", opt.runs);

const work = mkdtempSync(join(tmpdir(), "empstack bench 클로드 "));
const root = join(work, "repo");

function hooksAt(rev) {
  const dir = join(work, `hooks-${rev.replace(/[^\w.-]/g, "_")}`);
  const list = execFileSync("git", ["-C", here, "ls-tree", "-r", "--name-only", rev, "--", "plugin/hooks", "dev/tests/hooks/node-io.mjs", "dev/tests/no-git-env.mjs", "dev/tests/temp.mjs"], { encoding: "utf8" });
  for (const path of list.split("\n").filter((p) => p)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), execFileSync("git", ["-C", here, "show", `${rev}:${path}`]));
  }
  return join(dir, "plugin", "hooks");
}

const ms = (start) => Number(process.hrtime.bigint() - start) / 1e6;
const shown = (list) => (({ median, p90 }) => `median ${median.toFixed(0)} ms, p90 ${p90.toFixed(0)} ms`)(stats(list));

// The hooks of one tree: `uses` and `stop` each time one run.
async function side(hooks, lines, transcript) {
  const load = (name) => import(pathToFileURL(join(hooks, "lib", name)).href);
  const { unvisitedUses } = await load("reach.mjs");
  const nodeIo = (await load("../../../dev/tests/hooks/node-io.mjs").catch(() => undefined))?.nodeIo;
  const io = nodeIo?.();
  const handle = (await load("events.mjs").catch(() => undefined))?.handle;
  const inModule = !JSON.parse(readFileSync(join(hooks, "hooks.json"), "utf8")).hooks?.Stop;
  const got = { inProcess: [], hook: [] };
  const uses = async () => {
    const start = process.hrtime.bigint();
    got.found = await unvisitedUses(lines, io);
    got.inProcess.push(ms(start));
  };
  const stop = async () => {
    const env = {
      ...process.env,
      EMPSTACK_STATE_DIR: mkdtempSync(join(work, "state-")),
      EMPSTACK_SWITCHES_FILE: join(work, "no-switches.md"),
      EMPSTACK_LANGUAGE_FILE: join(work, "no-language.json"),
    };
    const input = { session_id: "bench", transcript_path: transcript, cwd: root, hook_event_name: "Stop", stop_hook_active: false };
    const moduleIo = inModule && nodeIo(env);
    const start = process.hrtime.bigint();
    if (inModule) got.context = (await handle(input, moduleIo)).map((answer) => answer.context).join("\n\n");
    else got.context = JSON.parse(spawnSync(process.execPath, [join(hooks, "guard.mjs")], { input: JSON.stringify(input), env, encoding: "utf8" }).stdout).hookSpecificOutput?.additionalContext;
    got.hook.push(ms(start));
  };
  return { got, uses, stop };
}

try {
  const files = buildRepo(root, FILES);
  const lines = buildTranscript(root, files, BYTES);
  const transcript = join(work, "transcript.jsonl");
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const grepArgs = ["-C", root, "grep", "--no-line-number", "--no-column", "--no-color", "-I", "-o", "-w", "-F", "-z", "-e", "greet", "--", "*.mjs"];
  const grepMs = [];
  for (let i = 0; i < RUNS; i++) {
    const start = process.hrtime.bigint();
    spawnSync("git", grepArgs, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    grepMs.push(ms(start));
  }

  const sides = [await side(hooksAt(opt.base), lines, transcript), await side(join(here, "plugin", "hooks"), lines, transcript)];
  // The trees take turns, and each starts every other round, so a machine that slows down or warms up slows both.
  for (const step of ["uses", "stop"]) for (let i = 0; i < RUNS; i++) for (const one of i % 2 ? [...sides].reverse() : sides) await one[step]();
  const [base, head] = sides.map(({ got }) => got);
  const mb = (Buffer.byteLength(lines.map((l) => JSON.stringify(l)).join("\n")) / 1024 / 1024).toFixed(1);
  console.log(`Input: ${mb} MB transcript, ${FILES} files that use the renamed name, ${RUNS} runs each.`);
  console.log(`git grep alone: ${shown(grepMs)}.`);
  console.log(`unvisitedUses   ${opt.base}: ${shown(base.inProcess)}   this tree: ${shown(head.inProcess)}`);
  console.log(`Stop hook       ${opt.base}: ${shown(base.hook)}   this tree: ${shown(head.hook)}`);
  console.log(`Unopened callers: ${head.found?.files.length ?? "none"} listed, ${head.found?.wide.map((w) => `${w.name} in ${w.count}`).join(", ") || "no wide name"}.`);
  const same = isDeepStrictEqual(base.found, head.found) && base.context === head.context;
  console.log(same ? "Same answer from both." : "The answers differ.");
  process.exitCode = same ? 0 : 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
