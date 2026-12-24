import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { checkView } from "../frontends/view.ts";
import { compile } from "../pipeline.ts";
import { random } from "./lean-facts.ts";
import { checked, explore, type Model, MODELS, type S } from "./models.ts";

const draw = (model: Model, view: { [name: string]: unknown }) => {
  const { files, report } = compile(checked(model), checkView(view, inspect));
  let chart = "";
  for (const part of files.get("chart.mmd") ?? []) chart += part;
  return { chart, report };
};

type Edge = { from?: string; to: string; label?: string };

// Reads chart.mmd back the way Mermaid draws it: an arrow out of a parent state leaves each child, and one into
// a parent goes on along the parent's own start arrows. Every name is the path of labels from the outermost parent.
const readChart = (chart: string) => {
  const names = new Map<string, string>();
  const inside = new Map<string, string[]>();
  const starts = new Map<string, Edge[]>([["", []]]);
  const edges: Edge[] = [];
  const classes = new Map<string, string[]>();
  const open: string[] = [];
  for (const line of chart.split("\n")) {
    const at = open.at(-1) ?? "";
    const path = (label: string) => (names.has(at) ? `${names.get(at)}/${label}` : label);
    let m: RegExpExecArray | null;
    if ((m = /^\s*state "(.*)" as (\w+) \{$/.exec(line))) {
      if (/^s\d/.test(m[2])) names.set(m[2], path(m[1]));
      starts.set(m[2], []);
      open.push(m[2]);
    } else if (/^\s*\}$/.test(line)) open.pop();
    else if ((m = /^\s*(s\d+): (.*)$/.exec(line))) {
      names.set(m[1], path(m[2]));
      for (const parent of open) inside.set(parent, [...(inside.get(parent) ?? []), m[1]]);
    } else if ((m = /^\s*(\[\*\]|s\d+) --> (s\d+)(?:: (.*))?$/.exec(line))) {
      if (m[1] === "[*]") starts.get(at)!.push({ to: m[2], label: m[3] });
      else edges.push({ from: m[1], to: m[2], label: m[3] });
    } else if ((m = /^\s*class (s\d+) (\w+)$/.exec(line))) classes.set(m[1], [...(classes.get(m[1]) ?? []), m[2]]);
  }
  const ends = ({ to, label }: Edge): Edge[] =>
    starts.has(to) ? starts.get(to)!.flatMap((s) => ends({ to: s.to, label: s.label ?? label })) : [{ to, label }];
  const moves = new Set<string>();
  for (const e of edges)
    for (const from of inside.get(e.from!) ?? [e.from!])
      for (const { to, label } of ends(e)) {
        const [, texts, when = ""] = /^(.*?)( \[.*\])?$/.exec(label ?? "")!;
        for (const text of texts.split(" or ")) moves.add(`${names.get(from)} --${text}${when}--> ${names.get(to)}`);
      }
  const startsIn = (id: string) => new Set(starts.get(id)?.flatMap(ends).map((e) => names.get(e.to)));
  return { names, moves, classes, startsIn };
};

const upTo = (r: () => number, n: number) => Math.floor(r() * n);

// 2 to 8 states joined at random by the steps A to D.
const randomModel = (r: () => number): Model => {
  const n = 2 + upTo(r, 7);
  const next: Model["next"] = {};
  for (const action of ["A", "B", "C", "D"]) {
    const to = Array.from({ length: n }, () => (r() < 0.6 ? upTo(r, n) : -1));
    next[action] = (s) => to[Number(s.n)] >= 0 && { n: to[Number(s.n)] };
  }
  const bad = new Set(Array.from({ length: upTo(r, 3) }, () => upTo(r, n)));
  return { init: r() < 0.3 ? [{ n: 0 }, { n: 1 }] : [{ n: 0 }], next, rules: { Good: (s) => !bad.has(Number(s.n)) } };
};

const movesOf = (model: Model, nameOf: (s: S) => string) => {
  const { nodes, steps } = explore(model);
  const at = new Map(nodes.map((s) => [s.id, nameOf(s.vars)]));
  const moves = new Set<string>();
  const stays = new Set<string>();
  for (const s of steps)
    (at.get(s.from) === at.get(s.to) ? stays : moves).add(`${at.get(s.from)} --${s.action}--> ${at.get(s.to)}`);
  return { nodes, moves, stays };
};

test("the chart has the model's states, start states, arrows and broken rules, no more and no fewer", () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const r = random(seed);
    const model = randomModel(r);
    // Half the views give parent states, and some give two model states one label.
    const shapes = Array.from({ length: 8 }, (_, i) => {
      const leaf = `s${r() < 0.2 ? 0 : i}`;
      return seed % 2 || r() < 0.3 ? [leaf] : [`p${upTo(r, 2)}`, leaf];
    });
    const { chart, report } = draw(model, { state: (v: S) => shapes[Number(v.n)] });
    const nameOf = (s: S) => shapes[Number(s.n)].join("/");
    const { nodes, moves, stays } = movesOf(model, nameOf);
    const drawn = readChart(chart);
    const why = `seed ${seed}:\n${chart}`;
    // A step that stays in one chart state is drawn only on a bug's path.
    assert.deepEqual([...drawn.moves].filter((m) => !stays.has(m)).sort(), [...moves].sort(), why);
    assert.deepEqual([...drawn.startsIn("")].sort(), [...new Set(nodes.filter((s) => s.start).map((s) => nameOf(s.vars)))].sort(), why);
    for (const [id, name] of drawn.names) {
      const behind = nodes.filter((s) => nameOf(s.vars) === name);
      const broken = behind.filter((s) => !model.rules!.Good(s.vars));
      const mark = broken.length === 0 ? [] : broken.length === behind.length ? ["breaks"] : ["mayBreak"];
      assert.deepEqual((drawn.classes.get(id) ?? []).filter((c) => /reaks?$/.test(c)), mark, `${name}, ${why}`);
    }
    const first = nodes.find((s) => !model.rules!.Good(s.vars));
    assert.equal(/^The shortest path has (\d+) step/m.exec(report)?.[1], first && String(first.depth), why);
    assert.deepEqual([...new Set(nodes.map((s) => nameOf(s.vars)))].filter((n) => ![...drawn.names.values()].includes(n)), [], why);
  }
});

test("each arrow of a regions chart says in which states of the other region it can be taken", () => {
  let conditions = 0;
  for (let seed = 1; seed <= 500; seed++) {
    const r = random(seed);
    const next: Model["next"] = {};
    for (const [mine, other] of [["a", "b"], ["b", "a"]])
      for (let k = 0; k < 4; k++) {
        const [from, to] = [`${mine}${upTo(r, 3)}`, `${mine}${upTo(r, 3)}`];
        const when = new Set(["0", "1", "2"].filter(() => r() < 0.6).map((v) => other + v));
        next[`${mine.toUpperCase()}${k}`] = (s) => s[mine] === from && when.has(String(s[other])) && { ...s, [mine]: to };
      }
    const model: Model = { init: [{ a: "a0", b: "b0" }], next };
    const { chart, report } = draw(model, { state: (v: S) => ({ Left: v.a, Right: v.b }) });
    assert.doesNotMatch(report, /in place of regions/, `seed ${seed}`);
    const { nodes, moves } = movesOf(model, (s) => `${s.a} ${s.b}`);
    const drawn = new Set<string>();
    for (const move of readChart(chart).moves) {
      const [, from, action, unless, values, to] = /^(\S+) --(\S+)(?: \[(?:when|(unless)) (.*)\])?--> (\S+)$/.exec(move)!;
      if (values) conditions++;
      for (const { vars } of nodes) {
        const [mine, other] = from[0] === "a" ? [vars.a, vars.b] : [vars.b, vars.a];
        if (mine !== from || (values && values.split(" or ").includes(String(other)) === !!unless)) continue;
        drawn.add(from[0] === "a" ? `${from} ${other} --${action}--> ${to} ${other}` : `${other} ${from} --${action}--> ${other} ${to}`);
      }
    }
    assert.deepEqual([...drawn].sort(), [...moves].sort(), `seed ${seed}:\n${chart}`);
  }
  assert.ok(conditions > 100, `${conditions} arrows had a condition`);
});

test("regions that would start where the model never starts become parent states, and the report says so", () => {
  const model: Model = {
    init: [{ door: "open", light: "on" }, { door: "shut", light: "off" }],
    next: { Shut: (s) => s.door === "open" && { door: "shut", light: "off" } },
  };
  const { chart, report } = draw(model, { state: (v: S) => ({ Door: v.door, Light: v.light }) });
  assert.match(report, /^The regions chart starts at Door open, Light off, where the model never starts\. So the chart draws parent states in place of regions\.$/m);
  assert.deepEqual([...readChart(chart).moves], ["Door open/Light on --Shut--> Door shut/Light off"]);
});

test("a condition the view writes in brackets stands beside the one the command adds", () => {
  const state = (v: S) => ({ Player: v.phase, Network: v.net });
  const label: { [action: string]: string } = { Play: "play [once loaded]", Load: "load track[1]" };
  const { chart } = draw(
    { ...MODELS.Player, next: { ...MODELS.Player.next, Load: (s) => s.phase === "idle" && s.net === "on" && { ...s, phase: "loaded" } } },
    { state, step: (action: string) => label[action] ?? action },
  );
  assert.match(chart, / --> s\d+: play \[once loaded, when on\]$/m);
  assert.match(chart, / --> s\d+: load track\[1\] \[when on\]$/m);
  assert.match(chart, / --> s\d+: Stop$/m);
});
