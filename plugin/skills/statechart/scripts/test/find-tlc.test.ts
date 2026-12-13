import assert from "node:assert/strict";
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
  assert.equal(found.java, "/opt/jdk/bin/java");
  assert.ok(calls.length > 0);
  assert.deepEqual(calls.filter((args) => args.some((a) => a.startsWith("java"))), []);
});

test("with neither named, mise supplies TLC and a JDK", async () => {
  const { calls, run } = fakeMise();
  const found = await findTlc("/tmp", run, {});
  assert.equal(found.java, "/mise/tool");
  assert.ok(calls.some((args) => args.some((a) => a.startsWith("java"))));
});
