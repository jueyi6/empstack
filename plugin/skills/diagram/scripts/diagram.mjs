#!/usr/bin/env node
// Draws each Mermaid file as a color SVG next to it, in colors that follow the
// viewer's light or dark setting. Renders with Pele, which needs no browser.
//   diagram.mjs FILE.mmd... [--png] [--css FILE]
//   diagram.mjs --install
// --png also writes FILE.png in the light colors with a local Chrome or Edge,
// to look at before showing anyone. --css adds rules after the built-in ones.
// --install puts Pele in EMPSTACK_DIAGRAM_HOME, empstack/diagram in Claude Code's config folder by default.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { claudeDir } from "../../../hooks/lib/home.mjs";

const PELE = "pele@1.9.0";
const home = process.env.EMPSTACK_DIAGRAM_HOME || join(claudeDir(), "empstack", "diagram");

// The page around the diagram, light then dark.
const PAGE = {
  light: { bg: "#ffffff", fg: "#2C2C2A", muted: "#5F5E5A", line: "#888780", surface: "#F1EFE8", "surface-alt": "#FAF9F5", border: "#B4B2A9", accent: "#534AB7" },
  dark: { bg: "#1f1e1d", fg: "#F1EFE8", muted: "#B4B2A9", line: "#888780", surface: "#2C2C2A", "surface-alt": "#262624", border: "#5F5E5A", accent: "#AFA9EC" },
};

// Node colors a Mermaid `class A,B teal` line picks: fill, border and text,
// light then dark.
const COLORS = {
  gray: ["#F1EFE8", "#5F5E5A", "#444441", "#444441", "#B4B2A9", "#D3D1C7"],
  purple: ["#EEEDFE", "#534AB7", "#3C3489", "#3C3489", "#AFA9EC", "#CECBF6"],
  teal: ["#E1F5EE", "#0F6E56", "#085041", "#085041", "#5DCAA5", "#9FE1CB"],
  coral: ["#FAECE7", "#993C1D", "#712B13", "#712B13", "#F0997B", "#F5C4B3"],
  pink: ["#FBEAF0", "#993556", "#72243E", "#72243E", "#ED93B1", "#F4C0D1"],
  blue: ["#E6F1FB", "#185FA5", "#0C447C", "#0C447C", "#85B7EB", "#B5D4F4"],
  green: ["#EAF3DE", "#3B6D11", "#27500A", "#27500A", "#97C459", "#C0DD97"],
  amber: ["#FAEEDA", "#854F0B", "#633806", "#633806", "#EF9F27", "#FAC775"],
  red: ["#FCEBEB", "#A32D2D", "#791F1F", "#791F1F", "#F09595", "#F7C1C1"],
};

// Pele draws a node's shape with var(--_s) and var(--_b), so a class sets those.
function css() {
  const page = (p) => Object.entries(p).map(([k, v]) => `--pele-${k}:${v}`).join(";");
  const nodes = (at) => Object.entries(COLORS)
    .map(([name, c]) => `.pele .pele-node.${name}{--_s:${c[at]};--_b:${c[at + 1]}}.pele .pele-node.${name} text{fill:${c[at + 2]}}`)
    .join("");
  const font = `--pele-font:"Pretendard","Apple SD Gothic Neo","Malgun Gothic","Segoe UI",system-ui,sans-serif;--pele-radius:8px`;
  return `.pele{${page(PAGE.light)};${font}}${nodes(0)}@media (prefers-color-scheme:dark){.pele{${page(PAGE.dark)}}${nodes(3)}}`;
}

async function loadPele() {
  try {
    return await import(pathToFileURL(createRequire(join(home, "package.json")).resolve("pele")).href);
  } catch {
    return null;
  }
}

function install() {
  mkdirSync(home, { recursive: true });
  const manifest = join(home, "package.json");
  if (!existsSync(manifest)) writeFileSync(manifest, '{ "private": true }\n');
  const npm = spawnSync("npm", ["install", "--no-audit", "--no-fund", "--prefix", ".", PELE], { cwd: home, stdio: "inherit", shell: process.platform === "win32" });
  if (npm.error || npm.status !== 0) console.error(npm.error ? `Could not run npm (${npm.error.message}). Install Node.js with npm, then run this again.` : `npm install failed (exit ${npm.status}).`);
  return npm.status === 0;
}

// A Chrome or Edge that can take a headless screenshot, or none.
function browser() {
  const env = process.env;
  if (env.EMPSTACK_DIAGRAM_BROWSER) return env.EMPSTACK_DIAGRAM_BROWSER;
  const paths = {
    win32: [`${env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`, `${env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`, `${env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`],
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"],
  }[process.platform];
  if (paths) return paths.find((p) => existsSync(p));
  return ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"].find((name) => spawnSync(name, ["--version"]).status === 0);
}

function screenshot(exe, svgFile, pngFile, width, height) {
  const profile = mkdtempSync(join(tmpdir(), "empstack-diagram-"));
  rmSync(pngFile, { force: true });
  spawnSync(exe, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--blink-settings=preferredColorScheme=1",
    `--user-data-dir=${profile}`, `--window-size=${width},${height}`, `--screenshot=${pngFile}`, pathToFileURL(svgFile).href], { stdio: "ignore", timeout: 60_000 });
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
  return existsSync(pngFile);
}

const { values: opts, positionals: files } = parseArgs({ allowPositionals: true, options: { png: { type: "boolean" }, css: { type: "string" }, install: { type: "boolean" } } });
if (opts.install) process.exit(install() && (await loadPele()) ? 0 : 1);
const pele = await loadPele();
if (!pele) {
  console.error(`Pele, the Mermaid renderer, is not installed. Install it once with:\n  node "${fileURLToPath(import.meta.url)}" --install\nIt downloads ${PELE} from npm (2.3 MB, no dependencies) into ${home}.`);
  process.exit(3);
}
if (!files.length) {
  console.error("Give one or more .mmd files.");
  process.exit(2);
}
const style = `<style>${css()}${opts.css ? readFileSync(opts.css, "utf8") : ""}</style>`;
const exe = opts.png && browser();
let failed = 0;
for (const file of files) {
  let svg;
  try {
    ({ svg } = pele.render(readFileSync(file, "utf8"), { limit: 1_000_000, outputLimit: 8_000_000, maxEdges: 10_000 }));
  } catch (e) {
    failed++;
    console.error(`${file}: ${e.message}`);
    continue;
  }
  const svgFile = resolve(file).replace(/\.(mmd|mermaid)$/, "") + ".svg";
  writeFileSync(svgFile, svg.replace(/(<svg[^>]*>)/, `$1${style}<rect width="100%" height="100%" fill="var(--_bg)"/>`));
  const [width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
  console.log(`${svgFile}: ${Math.round(width)} x ${Math.round(height)}${width > 1200 ? ", wide, so it shrinks in a narrow pane. Try the other direction (LR or TB)." : ""}`);
  if (!opts.png) continue;
  const pngFile = svgFile.replace(/\.svg$/, ".png");
  if (!exe) console.log("No Chrome or Edge found, so no PNG. Set EMPSTACK_DIAGRAM_BROWSER to one.");
  else if (screenshot(exe, svgFile, pngFile, Math.ceil(width), Math.ceil(height))) console.log(pngFile);
  else console.log(`${exe} wrote no PNG.`);
}
process.exit(failed ? 1 : 0);
