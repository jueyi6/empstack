// A test command's output goes to a log; what it prints is the verdict: one line when it passes, and the
// counts, the name of every failure, their causes and the log's path when it does not. A `| tail` or
// `| grep` after it then loses nothing.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { counts, failures } from "../../plugin/hooks/lib/test-runs.mjs";

const NAME = /^\s*(?:✖|not ok \d+ -|\(fail\)|FAILED|--- FAIL:)\s*(.+?)(?:\s+\([\d.]+m?s\))?\s*$/;
const MAX_NAMES = 50;

// Each failing test once, in order, from the lines runners mark failures with.
function names(text) {
  const out = new Set();
  for (const line of text.split("\n")) {
    const name = line.match(NAME)?.[1];
    if (name && name !== "failing tests:") out.add(name);
  }
  return [...out];
}

export function verdict(label, status, text, log) {
  const c = counts(text);
  const tally = c ? `${c.pass} pass, ${c.fail} fail${c.skip ? `, ${c.skip} skipped` : ""}` : `exit ${status}`;
  if (status === 0 && !c?.fail) return `✓ ${label}: ${tally}`;
  const failed = names(text);
  const list = failed.length ? `failed: ${failed.slice(0, MAX_NAMES).join(" | ")}${failed.length > MAX_NAMES ? ` | and ${failed.length - MAX_NAMES} more` : ""}\n` : "";
  return `✗ ${label}: ${tally}\n${list}${failures(text)}\nwhole log: ${log}`;
}

// `node --test` leaves its test files running when it is ended, so each process below `pid` ends with it.
function endTree(pid) {
  if (process.platform === "win32") return spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
  const all = (spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).stdout ?? "").trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number));
  const tree = [pid];
  for (const above of tree) tree.push(...all.filter(([, parent]) => parent === above).map(([child]) => child));
  for (const each of tree) {
    try {
      process.kill(each, "SIGKILL");
    } catch {}
  }
}

// `signal`, an AbortSignal, ends the run; spawnSync would let nobody stop it and clean up.
// `announce` prints the log's path first, so a run that hangs can be read while it runs.
export async function quietRun(label, command, args, { signal, ...options } = {}, logDir = mkdtempSync(join(tmpdir(), "empstack-check-")), announce = false) {
  mkdirSync(logDir, { recursive: true });
  const log = join(logDir, `${label.replace(/[^\w.-]+/g, "-")}.log`);
  if (announce) console.log(`… ${label}: ${log}`);
  const fd = openSync(log, "w");
  let run;
  try {
    run = await new Promise((done) => {
      let error;
      const child = spawn(command, args, { ...options, stdio: ["ignore", fd, fd] });
      signal?.addEventListener("abort", () => endTree(child.pid));
      child.on("error", (e) => (error = e));
      child.on("close", (status) => done({ status, error }));
    });
  } finally {
    closeSync(fd);
  }
  if (run.error) return { status: run.status, log, verdict: `✗ ${label}: ${run.error.message}` };
  const text = readFileSync(log, "utf8").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  return { status: run.status, log, verdict: verdict(label, run.status, text, log) };
}
