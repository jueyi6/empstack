// No file reads: the prose check in posttool.mjs runs these on every edit.

const added = (from, to) => {
  const old = new Set(String(from ?? "").split("\n").map((l) => l.trim()));
  return String(to ?? "").split("\n").filter((l) => !old.has(l.trim())).join("\n");
};

// `original`: the text a Write replaced, when known.
export function addedText(tool, input, original) {
  if (tool === "Write") return typeof original === "string" ? added(original, input?.content) : String(input?.content ?? "");
  if (tool === "Edit") return added(input?.old_string, input?.new_string);
  if (tool === "MultiEdit" && Array.isArray(input?.edits)) return input.edits.map((e) => added(e?.old_string, e?.new_string)).join("\n");
  return "";
}

const posix = (path) => String(path ?? "").replace(/\\/g, "/").toLowerCase();

export function isAgentProse(path) {
  const p = posix(path);
  const name = p.slice(p.lastIndexOf("/") + 1);
  if (["claude.md", "claude.local.md", "agents.md"].includes(name)) return true;
  if (/(^|\/)\.claude\/(rules|commands)\//.test(p)) return true;
  return name.endsWith(".md") && (/(^|\/)skills\//.test(p) || /(^|\/)agents\/[^/]+$/.test(p));
}

// The OS temp folder (Windows AppData\Local\Temp, /tmp, macOS /var/folders) or .empstack/ holds scratch work nobody reads.
export const isThrowaway = (path) => /(^|\/)appdata\/local\/temp\/|^(\/private)?\/(tmp|var\/folders)\/|(^|\/)\.empstack\//.test(posix(path));

const kinds = (list) => new Set(list.split(" "));
const SLASH = kinds("js jsx mjs cjs ts tsx mts cts c h cc cpp cxx hpp hh cs java kt kts go rs swift scala dart php css scss less vue svelte groovy gradle zig proto jsonc");
const HASH = kinds("py pyi sh bash zsh fish rb pl pm r yaml yml toml ps1 psm1 gd nim cmake mk ex exs tf hcl jl cr coffee php dockerfile makefile");
const DASH = kinds("sql lua hs elm ada");
const ANGLE = kinds("html htm xml svg vue svelte md mdx");
const DOCSTRING = kinds("py pyi");

const DIRECTIVE =
  /^(?:eslint|@ts-|@type\b|@typedef|@satisfies|@import|@flow|@jsx|@refresh|@vitest-|@jest-|prettier-ignore|biome-ignore|deno-lint-ignore|tslint:|jshint|istanbul |[cv]8 |type:|noqa|pylint:|pyright:|mypy:|ruff:|fmt:|isort:|nolint|go:|\+build|shellcheck |rubocop:|frozen_string_literal|coding[:=]|vim?:|spdx-license-identifier|cspell:|clang-format|#?(?:end)?region\b|<reference )/i;
const isProse = (body) => {
  const text = body.replace(/^[\s/*!#=-]+/, "");
  return /\p{L}{2}/u.test(text) && !DIRECTIVE.test(text);
};

function comments(text, ext) {
  const out = [];
  const lines = text.split("\n");
  const each = (full, trailing) => {
    for (const line of lines) {
      const m = full.exec(line) ?? trailing.exec(line);
      if (m) out.push(m[1]);
    }
  };
  if (SLASH.has(ext)) {
    for (const m of text.matchAll(/(?:^|[\s{(])\/\*([\s\S]*?)(?:\*\/|$)/g)) out.push(m[1]);
    each(/^\s*\/\/(.*)$/, /\s\/\/(.*)$/);
  }
  if (HASH.has(ext)) each(/^\s*#(?![!{[])(.*)$/, /\s#\s(.*)$/);
  if (DASH.has(ext)) each(/^\s*--(?!-)(.*)$/, /\s--\s(.*)$/);
  if (ANGLE.has(ext)) for (const m of text.matchAll(/<!--([\s\S]*?)(?:-->|$)/g)) out.push(m[1]);
  if (DOCSTRING.has(ext)) for (const m of text.matchAll(/("""|''')([\s\S]*?)(?:\1|$)/g)) out.push(m[2]);
  return out;
}

export function hasComment(text, path) {
  const p = posix(path);
  const name = p.slice(p.lastIndexOf("/") + 1);
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : name;
  return comments(text, ext).some(isProse);
}
