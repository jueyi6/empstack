// A stand-in for the claude command, for tests of tools that start it: `code` is the body of an ES
// module. Gives the environment that finds it first on PATH, so no paid session can start.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

export function fakeClaude(code, env = process.env) {
  const bin = mkdtempSync(join(tmpdir(), "empstack-fake-claude-"));
  process.on("exit", () => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, "fake-claude.mjs"), code);
  // On Windows an npm install leaves claude as claude.cmd.
  if (process.platform === "win32") writeFileSync(join(bin, "claude.cmd"), `@"${process.execPath}" "%~dp0fake-claude.mjs" %*\r\n`);
  else {
    writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, "fake-claude.mjs")}" "$@"\n`);
    chmodSync(join(bin, "claude"), 0o755);
  }
  const key = Object.keys(env).find((k) => /^path$/i.test(k)) ?? "PATH";
  return { ...env, [key]: `${bin}${delimiter}${env[key]}` };
}
