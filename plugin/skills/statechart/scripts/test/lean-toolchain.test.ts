import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SUPPORTED_LEAN } from "../lean/ir.ts";
import { extractFactsBatch, resolveToolchain } from "../lean/run.ts";

const ok = (stdout: string) => ({ status: 0, stdout, stderr: "", error: undefined });
const leanSays = (version: string) => ok(`Lean (version ${version.slice(1)}, x86_64-unknown-linux-gnu)\n`);

test("a Lean of another version on PATH is passed over for the pinned mise install", async (t) => {
  delete process.env.LEAN_SYSROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lean-mise-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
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

// elan's own `lean` and `lake`: they run the default toolchain unless ELAN_TOOLCHAIN names one.
const elan = (byDefault: string | undefined) => async ({ file, env }: { file: string; env: NodeJS.ProcessEnv }) => {
  const failed = { status: 1, stdout: "", stderr: "error: no default toolchain configured", error: undefined };
  if (file !== "lean" && file !== "lake") return failed;
  const version = env.ELAN_TOOLCHAIN?.replace("leanprover/lean4:", "") ?? byDefault;
  if (version === undefined) return failed;
  return file === "lean" ? leanSays(version) : ok("Lake version 5.0.0\n");
};

for (const [what, byDefault] of [["another version as", "v4.30.0"], ["no", undefined]] as const) {
  test(`the Lean that elan installed is used with ${what} default`, async () => {
    delete process.env.LEAN_SYSROOT;
    const run = elan(byDefault);
    // No mise build exists for Windows, so elan is what the error tells its users to install.
    const found = await resolveToolchain({ pkgDir: os.tmpdir(), pinnedVersion: undefined, run, host: { platform: "win32", arch: "x64" } });
    assert.match((await run({ file: found.lean, env: found.env })).stdout, new RegExp(`version ${SUPPORTED_LEAN.slice(1)}`));
  });
}

test("a LEAN_SYSROOT that holds another version is refused", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lean-sysroot-"));
  const before = process.env.LEAN_SYSROOT;
  t.after(() => {
    if (before === undefined) delete process.env.LEAN_SYSROOT;
    else process.env.LEAN_SYSROOT = before;
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(root, "bin"));
  for (const name of ["lean", "lake", "lean.exe", "lake.exe"]) fs.writeFileSync(path.join(root, "bin", name), "");
  process.env.LEAN_SYSROOT = root;
  const find = (version: string) => resolveToolchain({ pkgDir: root, pinnedVersion: undefined, run: async () => leanSays(version) });
  await assert.rejects(find("v4.30.0"), /LEAN_SYSROOT=.* is Lean v4\.30\.0, but statechart requires/);
  assert.equal(path.dirname((await find(SUPPORTED_LEAN)).lean), path.join(root, "bin"));
});

// Windows cannot start a script as lean.exe.
test("facts that a failed Extract.lean left behind are not used", { skip: process.platform === "win32" }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lean-failed-"));
  const before = process.env.LEAN_SYSROOT;
  t.after(() => {
    if (before === undefined) delete process.env.LEAN_SYSROOT;
    else process.env.LEAN_SYSROOT = before;
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(root, "bin"));
  const facts = path.join(import.meta.dirname, "cases", "Clean.json");
  const lean = `#!/bin/sh
if [ "$1" = --version ]; then echo "Lean (version ${SUPPORTED_LEAN.slice(1)}, x)"; exit 0; fi
cat '${facts}' > "$4"
echo "the extractor broke" >&2
exit 1
`;
  for (const name of ["lean", "lake"]) fs.writeFileSync(path.join(root, "bin", name), lean, { mode: 0o755 });
  process.env.LEAN_SYSROOT = root;
  const file = path.join(root, "Cases.lean");
  fs.writeFileSync(file, "");
  await assert.rejects(extractFactsBatch({ file, theorems: ["Clean"] }), /^Error: the extractor broke$/);
});
