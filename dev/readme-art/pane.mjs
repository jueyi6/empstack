// Mounts the real sidebar (plugin/hooks/module.tsx) through `claude plugin test`,
// plays scene.tsx on it and writes the element tree of each frame as JSON.
//   node dev/readme-art/pane.mjs <en|ko> <out.json>
// It borrows the stubbed engine of dev/tests/hooks/module.test.tsx, with the
// plugin's real playbooks and skill names in place of the test's short ones.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeSync, pluginRoot as plugin, root } from "../tools/routing/lib.mjs";

const [lang, out] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const entry = join(plugin, "skills", "empstack");
const read = (...path) => readFileSync(join(...path), "utf8").replace(/\r\n/g, "\n");

const books = Object.fromEntries(readdirSync(join(entry, "playbooks")).filter((f) => f.endsWith(".md")).map((f) => [f, read(entry, "playbooks", f)]));
const skills = readdirSync(join(plugin, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const { version } = JSON.parse(read(plugin, ".claude-plugin", "plugin.json"));

let source = read(root, "dev", "tests", "hooks", "module.test.tsx").split("../../../plugin/hooks/").join("../");
source = source.slice(0, source.indexOf("\ntest('"));
const swap = (from, to) => {
  if (!source.includes(from)) throw new Error(`module.test.tsx no longer has: ${from}`);
  source = source.replace(from, () => to);
};
const line = (start) => source.split("\n").find((l) => l.startsWith(start)) ?? start;
swap(line("const ENTRY = "), `const ENTRY = ${JSON.stringify(read(entry, "SKILL.md"))}\nconst BOOKS: Record<string, string> = ${JSON.stringify(books)}`);
swap(line("const FOLDERS = "), `const FOLDERS = ${JSON.stringify(skills)}`);
swap(line("const VERSION = "), `const VERSION = '${version}'`);
swap(String.raw`[/[\\/]skills[\\/]empstack[\\/]playbooks[\\/]bug-fix\.md$/, BUG_FIX],`, String.raw`...Object.entries(BOOKS).map(([name, text]): [RegExp, string] => [new RegExp('[\\\\/]playbooks[\\\\/]' + name + '$'), text]),`);
swap("isPlaybooks ? ['bug-fix.md']", "isPlaybooks ? Object.keys(BOOKS)");
swap("return { model: 'claude-opus-5-5', agentId", "return { model: e.model ?? 'claude-opus-5-5', agentId");
source += `\n${read(here, "scene.tsx").replace("'LANG'", `'${lang}' as string`)}`;

const copy = mkdtempSync(join(tmpdir(), "empstack-pane-"));
try {
  cpSync(join(plugin, ".claude-plugin", "plugin.json"), join(copy, ".claude-plugin", "plugin.json"));
  cpSync(join(plugin, "hooks"), join(copy, "hooks"), { recursive: true });
  mkdirSync(join(copy, "hooks", "test"));
  writeFileSync(join(copy, "hooks", "test", "pane.test.tsx"), source);
  const run = claudeSync(["plugin", "test", copy], { encoding: "utf8", maxBuffer: 1 << 28, timeout: 120_000 });
  if (run.error) throw run.error;
  const text = `${run.stdout}\n${run.stderr}`;
  // The test sandbox writes no files, so the scene hands its frames over in an error.
  const frames = /FRAMES<<([\s\S]*)>>FRAMES/.exec(text)?.[1];
  if (!frames) throw new Error(`no frames:\n${text.slice(0, 3000)}`);
  writeFileSync(out, frames);
} finally {
  rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
