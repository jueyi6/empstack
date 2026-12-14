import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SUPPORTED_LEAN } from "../lean/ir.ts";
import { resolveToolchain } from "../lean/run.ts";

const ok = (stdout: string) => ({ status: 0, stdout, stderr: "", error: undefined });
const leanSays = (version: string) => ok(`Lean (version ${version.slice(1)}, x86_64-unknown-linux-gnu)\n`);

test("a Lean of another version on PATH is passed over for the pinned mise install", async () => {
  delete process.env.LEAN_SYSROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lean-mise-"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  for (const name of ["lean", "lake", "lean.exe", "lake.exe"]) fs.writeFileSync(path.join(bin, name), "");
  const run = async ({ file, args }: { file: string; args: string[] }) => {
    if (file === "lean") return leanSays("v4.30.0");
    if (file === "lake") return ok("Lake version 5.0.0\n");
    if (file === "mise" && args[0] === "where") return ok(`${root}\n`);
    if (path.dirname(file) === bin) return leanSays(SUPPORTED_LEAN);
    return { status: 1, stdout: "", stderr: `unexpected ${file} ${args.join(" ")}`, error: undefined };
  };
  const found = await resolveToolchain({ pkgDir: root, pinnedVersion: undefined, run, host: { platform: "linux", arch: "x64" } });
  assert.equal(path.dirname(found.lean), bin);
});

test("with no other Lean to fall back on, the error still names the one on PATH", async () => {
  delete process.env.LEAN_SYSROOT;
  const run = async ({ file }: { file: string }) => (file === "lean" ? leanSays("v4.30.0") : file === "lake" ? ok("Lake version 5.0.0\n") : { status: 1, stdout: "", stderr: "", error: undefined });
  await assert.rejects(resolveToolchain({ pkgDir: os.tmpdir(), pinnedVersion: undefined, run, host: { platform: "linux", arch: "x64" } }), /Lean on PATH is v4\.30\.0/);
});
