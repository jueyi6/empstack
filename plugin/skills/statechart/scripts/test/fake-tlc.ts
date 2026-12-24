// Stands in for `java -cp tla2tools.jar`: answers for the model named in FAKE_TLC_MODEL in the words
// of TLC 1.7.4's -tool mode. It checks what the config names, stops at the first broken rule and exits with TLC's codes.
import fs from "node:fs";
import { explore, MODELS, type S } from "./models.ts";

const args = process.argv.slice(2);
const after = (flag: string) => args[args.indexOf(flag) + 1];
const name = process.env.FAKE_TLC_MODEL ?? "";
const model = MODELS[name];
const names = Object.keys(model.init[0]);
// Java 11 to 17 writes in the system's code page unless file.encoding says otherwise. In Korean Windows'
// page a letter is two bytes that UTF-8 cannot read.
const codePage = process.env.FAKE_JAVA_17 && !args.includes("-Dfile.encoding=UTF-8");
const bytes = (text: string) =>
  codePage ? Buffer.from(text.replace(/[^\0-\x7f]/g, "\xb0\xa1"), "latin1") : Buffer.from(text);
const print = (text: string) => fs.writeSync(1, bytes(text));
const say = (code: number, level: number, text: string) =>
  print(`@!@!@STARTMSG ${code}:${level} @!@!@\n${text}\n@!@!@ENDMSG ${code} @!@!@\n`);
// TLC prints variables in an order of its own: for these models the reverse of the declaration.
const shown = (s: S) => [...names].reverse().map((n) => `/\\ ${n} = ${JSON.stringify(s[n])}`).join("\n");

if (!fs.existsSync(after("-cp"))) {
  fs.writeSync(2, "Error: Could not find or load main class tla2sany.xml.XMLExporter\n");
  process.exit(1);
}
if (args.includes("tla2sany.xml.XMLExporter")) {
  const refs = names.map((_, i) => `<OpDeclNodeRef><UID>${i + 2}</UID></OpDeclNodeRef>`);
  const vars = names.map(
    (n, i) => `<entry><UID>${i + 2}</UID><OpDeclNode><uniquename>${n}</uniquename><kind>3</kind></OpDeclNode></entry>`,
  );
  const module = `<entry><UID>1</UID><ModuleNode><uniquename>${name}</uniquename>${refs.join("")}</ModuleNode></entry>`;
  print(`<modules><RootModule>${name}</RootModule><context>${module}${vars.join("")}</context></modules>`);
  process.exit(0);
}

const { nodes, steps } = explore(model);
const config = fs.readFileSync(after("-config"), "utf8");
const invariants = [...config.matchAll(/^INVARIANT (.+)$/gm)].flatMap((m) => m[1].split(" "));
say(2190, 0, `Finished computing initial states: ${model.init.length} distinct state generated at 2026-01-01 00:00:00.`);

if (invariants.includes("ChartMark")) {
  const run = fs.readFileSync("ChartRun.tla", "utf8");
  const tag = /"(chart-\w+)"/.exec(run)?.[1];
  const marked = [...run.matchAll(/IF ~(\w+)/g)].map((m) => m[1]);
  for (const { vars } of nodes) {
    const broken = marked.filter((n) => !model.rules?.[n](vars)).map((n) => `"${n}"`);
    if (broken.length)
      print(`<<"${tag}", <<${names.map((n) => JSON.stringify(vars[n])).join(", ")}>>, {${broken.join(", ")}}>>\n`);
  }
  const dot = ["strict digraph DiskGraph {"];
  for (const { id, vars, start } of nodes)
    dot.push(`${id} [label="${shown(vars).replace(/["\\]/g, "\\$&").replaceAll("\n", "\\n")}"${start ? ",style = filled" : ""}]`);
  for (const s of steps) dot.push(`${s.from} -> ${s.to} [label="${s.action}",color="black",fontcolor="black"];`);
  fs.writeFileSync(`${after("dot,actionlabels")}.dot`, bytes(`${dot.join("\n")}\n}\n`));
}

if (process.env.FAKE_TLC_PAUSE) {
  say(2200, 0, "Progress(4) at 2026-01-01 00:00:03: 1,234 states generated (1,234 s/min), 567 distinct states found (567 ds/min), 89 states left on queue.");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_TLC_PAUSE));
}

let status = 0;
for (const node of nodes) {
  const broken = invariants.find((n) => n !== "ChartMark" && !model.rules?.[n](node.vars));
  const stuck = !args.includes("-deadlock") && !steps.some((s) => s.from === node.id);
  if (!broken && !stuck) continue;
  status = broken ? 12 : 11;
  if (broken) say(2110, 1, `Invariant ${broken} is violated.`);
  else say(2114, 1, "Deadlock reached.");
  say(2121, 1, "The behavior up to this point is:");
  const trace = [node];
  while (trace[0].via) trace.unshift(trace[0].via.from);
  for (const [i, s] of trace.entries())
    say(2217, 4, `${i + 1}: <${s.via ? `${s.via.action} line 1, col 1 to line 1, col 1 of module ${name}` : "Initial predicate"}>\n${shown(s.vars)}\n`);
  break;
}
say(2199, 0, `${steps.length + 1} states generated, ${nodes.length} distinct states found, 0 states left on queue.`);
process.exit(status);
