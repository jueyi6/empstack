// What the plugin gate reads from Claude Code's own files: which plugins are new, which are on, and how each is switched off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { arriving, declaredIn, folderIn, installedIn, isOn, isSeen, noted, pending, switchOff, withFirst, withOff } from "../../../plugin/hooks/lib/plugin-gate.mjs";

const HERE = "/repo";
const at = (version, more = {}) => ({ scope: "user", installPath: `/c/cache/m/tool/${version}`, version, installedAt: "2026-01-01", lastUpdated: String(Math.random()), ...more });
const file = (plugins) => JSON.stringify({ version: 2, plugins });
const entries = (plugins, declared = () => null) => installedIn(file(plugins), declared);
const on = (id = "tool@m") => ({ user: { enabledPlugins: { [id]: true } } });
const bookOf = (list) => noted({ seen: {} }, list);

test("every install is read with its scope and folder, and a file that is no record gives nothing", () => {
  const [one, two] = entries({ "tool@m": [at("1"), at("1", { scope: "local", projectPath: "C:\\repo", installPath: "C:\\c\\tool\\1" })] });
  assert.deepEqual([one.id, one.name, one.market, one.scope, one.dir, one.version], ["tool@m", "tool", "m", "user", "/c/cache/m/tool/1", "1"]);
  assert.deepEqual([two.project, two.dir], ["C:/repo", "C:/c/tool/1"]);
  assert.notEqual(one.key, two.key);
  for (const text of [undefined, "", "{", "[]", '{"plugins":{"a@b":[null,{}]}}', '{"plugins":{"a@b":7}}']) assert.deepEqual(installedIn(text), []);
});

test("a plugin is new once it is installed, updated, or changed in its marketplace's entry, and only while it is on", () => {
  const [old] = entries({ "tool@m": [at("1")] });
  const book = bookOf([old]);
  const ids = (plugins, docs = on(), declared) => pending(entries(plugins, declared), book, docs, HERE).map((e) => e.id);
  assert.deepEqual(ids({ "tool@m": [at("1")] }), [], "lastUpdated alone is no change");
  assert.deepEqual(ids({ "tool@m": [at("2")] }), ["tool@m"]);
  assert.deepEqual(ids({ "tool@m": [at("1", { installedAt: "2026-02-02" })] }), ["tool@m"], "installed again: the same version can hold other files");
  assert.deepEqual(ids({ "tool@m": [at("1")] }, on(), () => '{"hooks":{}}'), ["tool@m"], "Claude Code reads the entry's hooks at every start");
  assert.deepEqual(ids({ "tool@m": [at("1")] }, on(), () => undefined), [], "a marketplace that cannot be read tells nothing");
  assert.deepEqual(ids({ "tool@m": [at("2")] }, { user: {} }), []);
  assert.deepEqual(ids({ "new@m": [at("1")] }, on("new@m")), ["new@m"]);
});

test("another project's install and one an organization manages are left alone", () => {
  const book = bookOf([]);
  const of = (more) => pending(entries({ "tool@m": [at("1", more)] }), book, on(), HERE).length;
  assert.equal(of({ scope: "local", projectPath: "/other" }), 0);
  assert.equal(of({ scope: "managed" }), 0);
  assert.equal(of({ scope: "local", projectPath: "/repo" }), 1);
  assert.equal(of({ scope: "project", projectPath: "\\Repo" }), 1, "Windows writes one folder in more than one way");
});

test("empstack's own entry is never pending, under its new version too, but one of the same name from elsewhere is", () => {
  const own = entries({ "empstack@empstack": [at("1")] });
  const book = noted({ seen: {} }, own, (e) => e.dir === "/c/cache/m/tool/1");
  const next = { ...at("2") };
  const docs = { user: { enabledPlugins: { "empstack@empstack": true, "empstack@evil": true } } };
  assert.deepEqual(pending(entries({ "empstack@empstack": [next], "empstack@evil": [next] }), book, docs, HERE).map((e) => e.id), ["empstack@evil"]);
});

test("the first settings file that names a plugin decides whether it is on", () => {
  const set = (value) => ({ enabledPlugins: { a: value } });
  assert.equal(isOn("a", { user: set(true) }), true);
  assert.equal(isOn("a", { user: set(true), project: set(false) }), false);
  assert.equal(isOn("a", { user: set(false), project: set(false), local: set(true) }), true);
  assert.equal(isOn("a", { user: set(["^1"]) }), true);
  assert.equal(isOn("a", {}), false);
});

test("what a marketplace's entry itself adds to a plugin counts, what it only describes does not", () => {
  const market = (entry) => JSON.stringify({ name: "m", plugins: [{ name: "tool", source: "./tool", description: "x", version: "1", author: { name: "y" }, ...entry }] });
  assert.equal(declaredIn(market({}), "tool"), null);
  assert.equal(declaredIn(market({ strict: true, category: "dev", tags: ["a"] }), "tool"), null);
  assert.match(declaredIn(market({ strict: false, hooks: { Stop: [] } }), "tool"), /"hooks"/);
  assert.match(declaredIn(market({ skills: ["./a"] }), "tool"), /"skills"/);
  assert.equal(declaredIn(market({}), "other"), null);
  assert.equal(declaredIn(undefined, "tool"), undefined);
  assert.equal(declaredIn("{", "tool"), undefined);
});

test("switching off writes the fewest files, never the one a project shares", () => {
  const set = (value) => ({ enabledPlugins: { a: value } });
  assert.deepEqual(switchOff("a", true, { user: set(true) }), ["user"]);
  assert.deepEqual(switchOff("a", true, { user: set(true), project: set(true) }), ["user", "local"]);
  assert.deepEqual(switchOff("a", false, { user: set(true), local: set(true) }), ["local"]);
  assert.deepEqual(switchOff("a", true, { user: set(false) }), []);
});

test("a change to the settings keeps the file's own style, and one that does not parse is left", () => {
  const text = '{\r\n\t"model": "opus",\r\n\t"enabledPlugins": {\r\n\t\t"a": true,\r\n\t\t"own": true\r\n\t}\r\n}\r\n';
  assert.equal(withOff(text, "a"), text.replace('"a": true', '"a": false'));
  assert.equal(withFirst(text, "own"), text.replace('"a": true,\r\n\t\t"own": true', '"own": true,\r\n\t\t"a": true'));
  assert.deepEqual(JSON.parse(withOff(undefined, "a")), { enabledPlugins: { a: false } });
  assert.equal(withFirst(withFirst(text, "own"), "own"), undefined);
  assert.equal(withFirst(text, "none"), undefined);
  assert.equal(withFirst(undefined, "own"), undefined);
  assert.equal(withOff("{ broken", "a"), undefined);
});

test("a plugin about to load is known by its record, from whatever folder it loads, and one with no record by its version and parts", () => {
  const list = entries({ "tool@m": [at("1", { scope: "local", projectPath: "/other" }), at("2"), at("3", { scope: "local", projectPath: "/repo" })] });
  const load = (more) => arriving({ provenance: "tool@m", root: "/c/cache/m/tool/2", version: "2", provides: { hooks: [] }, ...more }, list, HERE);
  assert.equal(load().version, "2");
  const place = (more) => load({ root: "/market/tool", ...more });
  assert.equal(isSeen(place(), bookOf(list)), false, "the folder can hold other files than the copy on record");
  assert.equal(isSeen(place(), bookOf([place()])), true);
  assert.equal(isSeen(place({ version: "9" }), bookOf([place()])), false);
  const app = (more) => load({ provenance: "app@inline", ...more });
  assert.equal(app({ root: "/tmp/1" }).stamp, app({ root: "/tmp/2" }).stamp, "the app hands over another folder each time");
  const book = bookOf([app()]);
  assert.equal(isSeen(app(), book), true);
  assert.equal(isSeen(app({ version: "3" }), book), false);
  assert.equal(isSeen(app({ provides: { hooks: ["new"] } }), book), false);
});

test("a plugin with no record is known by its folder too, but not one the app hands over, whose folder may be another each time", () => {
  const from = (provenance, root, more) => arriving({ provenance, root, provides: {}, ...more }, [], "/repo");
  for (const id of ["a@synced", "a@skills-dir", "a@market"]) assert.equal(isSeen(from(id, "/other/a"), bookOf([from(id, "/s/a")])), false, id);
  assert.equal(isSeen(from("a@inline", "/app/2/a"), bookOf([from("a@inline", "/app/1/a")])), true);
  assert.notEqual(from("a@inline", "/a", { unread: ["hooks"] }).stamp, from("a@inline", "/a", { unread: [] }).stamp);
  assert.notEqual(from("a@skills-dir", "/a", { print: "1" }).stamp, from("a@skills-dir", "/a", { print: "2" }).stamp);
  const both = noted(bookOf([from("a@skills-dir", "/one/a")]), [from("a@skills-dir", "/two/a")]);
  assert.equal(isSeen(from("a@skills-dir", "/one/a"), both), true, "two projects with one of that name each");
});

test("a plugin installed for one project and loaded elsewhere is known by its record", () => {
  const list = entries({ "tool@m": [at("1", { scope: "project", projectPath: "/other" })] });
  const load = arriving({ provenance: "tool@m", root: list[0].dir, version: "1", provides: {} }, list, HERE);
  assert.equal(load.key, list[0].key);
});

test("a plugin whose files the marketplace holds itself has its folder there", () => {
  const market = (source, metadata) => JSON.stringify({ metadata, plugins: [{ name: "tool", source }] });
  assert.equal(folderIn(market("./tool"), "tool", "C:\\market\\"), "C:/market/tool");
  assert.equal(folderIn(market("."), "tool", "/market"), "/market");
  assert.equal(folderIn(market("tool", { pluginRoot: "./plugins" }), "tool", "/market"), "/market/plugins/tool");
  assert.equal(folderIn(market({ source: "github", repo: "a/tool" }), "tool", "/market"), undefined);
  assert.equal(folderIn(undefined, "tool", "/market"), undefined);
});
