import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findTlc } from "../run.ts";

type Call = string[];
// A mise that has installed nothing until `install` runs.
const fakeMise = () => {
  const calls: Call[] = [];
  let installed = false;
  const run = async (_file: string, args: string[]) => {
    calls.push(args);
    if (args[0] === "install") installed = true;
    const ok = installed && args[0] !== "install" ? 0 : args[0] === "install" ? 0 : 1;
    return { status: ok, stdout: ok === 0 ? "/mise/tool\n" : "", stderr: "", error: undefined };
  };
  return { calls, run };
};

test("a java the person names is used, and mise installs no JDK for it", async () => {
  const { calls, run } = fakeMise();
  const found = await findTlc("/tmp", run, { JAVA: "/opt/jdk/bin/java" });
  assert.equal(found.java, path.resolve("/opt/jdk/bin/java"));
  assert.ok(calls.length > 0);
  assert.deepEqual(calls.filter((args) => args.some((a) => a.startsWith("java"))), []);
});

test("with neither named, mise supplies TLC and a JDK", async () => {
  const { calls, run } = fakeMise();
  const found = await findTlc("/tmp", run, {});
  assert.equal(found.java, "/mise/tool");
  assert.ok(calls.some((args) => args.some((a) => a.startsWith("java"))));
});

test("a relative TLA2TOOLS or JAVA counts from the folder the command runs in, and a bare java from PATH", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-jar-"));
  try {
    const jar = path.join(dir, "tla2tools.jar");
    fs.writeFileSync(jar, "");
    const { run } = fakeMise();
    const TLA2TOOLS = path.relative(process.cwd(), jar);
    assert.deepEqual(await findTlc("/tmp", run, { TLA2TOOLS, JAVA: "./jdk/bin/java" }), { jar, java: path.resolve("jdk/bin/java") });
    assert.deepEqual(await findTlc("/tmp", run, { TLA2TOOLS: jar, JAVA: "java17" }), { jar, java: "java17" });
    assert.equal((await findTlc("/tmp", run, { JAVA: "jdk/bin/java" })).java, path.resolve("jdk/bin/java"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("TLA2TOOLS may name several jars, as java's -cp does", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-jars-"));
  try {
    const jars = ["tla2tools.jar", "CommunityModules.jar"].map((name) => path.join(dir, name));
    for (const jar of jars) fs.writeFileSync(jar, "");
    const TLA2TOOLS = jars.join(path.delimiter);
    assert.equal((await findTlc(dir, undefined, { TLA2TOOLS })).jar, TLA2TOOLS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
