// Draws the README's first-request picture from the token table under it: node dev/readme-art/tokens.mjs
// Writes assets/tokens-<lang>-<theme>.svg. check.mjs fails when a picture and its table differ.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMain, root } from "../tools/measure.mjs";

const THEMES = {
  light: { card: "#ffffff", line: "#d1d9e0", text: "#1f2328", dim: "#59636e", plain: "#afb8c1", own: "#d4910a", less: "#1a7f37" },
  dark: { card: "#151b23", line: "#3d444d", text: "#f0f6fc", dim: "#9198a1", plain: "#57606a", own: "#e3b341", less: "#3fb950" },
};
const LANGS = {
  en: { readme: "README.md", title: "Prompt tokens of the first request", alone: "Claude Code alone", own: "with empstack", less: (n) => `${n}% less` },
  ko: { readme: "README.ko.md", title: "첫 요청의 프롬프트 토큰", alone: "Claude Code만", own: "empstack과 함께", less: (n) => `${n}% 적음` },
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans KR','Malgun Gothic','Apple SD Gothic Neo',Helvetica,Arial,sans-serif";
const WIDTH = 480, PAD = 22, TITLE = 44, GROUP = 148, BAR = WIDTH - 2 * PAD;

const numberOf = (cell) => Number(cell.replace(/,/g, "").match(/\d+/)?.[0]);

// The table whose rows are Claude Code alone and with empstack:slim, one column per place.
export function readTable(markdown) {
  const rows = markdown.split(/\r?\n/).filter((l) => l.startsWith("|")).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  const at = rows.findIndex((r) => r[0].includes("`empstack:slim`") && /%/.test(r[1] ?? ""));
  if (at < 3) throw new Error("no token table");
  const [head, , alone, own] = rows.slice(at - 3, at + 1);
  return head.slice(1).map((place, i) => {
    const [a, b] = [numberOf(alone[i + 1]), numberOf(own[i + 1])];
    const less = Math.round((1 - b / a) * 100);
    if (Number(/(\d+)%/.exec(own[i + 1])?.[1]) !== less) throw new Error(`${place}: ${own[i + 1]} is ${less}% below ${a}`);
    return { place, alone: a, own: b, less };
  });
}

export function draw(table, lang, theme) {
  const t = THEMES[theme], l = LANGS[lang], most = Math.max(...table.map((g) => g.alone)), height = TITLE + GROUP * table.length + 8;
  const say = (x, y, size, color, text, rest = "") => `<text x="${x}" y="${y}" font-size="${size}" fill="${color}"${rest}>${text}</text>`;
  const right = ' text-anchor="end"', bold = ' font-weight="600"';
  const groups = table.map((g, i) => {
    const y = TITLE + 12 + i * GROUP;
    const bar = (top, name, n, color, weight) => [
      say(PAD, top, 15, weight ? t.text : t.dim, name, weight),
      say(WIDTH - PAD, top, 15, weight ? t.text : t.dim, n.toLocaleString("en-US"), right + weight),
      `<rect x="${PAD}" y="${top + 8}" width="${Math.round((n / most) * BAR)}" height="10" rx="5" fill="${color}"/>`,
    ];
    return [
      `<path d="M0 ${y - 12}H${WIDTH}" stroke="${t.line}"/>`,
      say(PAD, y + 18, 17, t.text, g.place, bold),
      say(WIDTH - PAD, y + 20, 24, t.less, l.less(g.less), right + ' font-weight="700"'),
      ...bar(y + 52, l.alone, g.alone, t.plain, ""),
      ...bar(y + 98, l.own, g.own, t.own, bold),
    ].join("\n");
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="${FONT}">
<rect x=".5" y=".5" width="${WIDTH - 1}" height="${height - 1}" rx="10" fill="${t.card}" stroke="${t.line}"/>
${say(PAD, 28, 14, t.dim, l.title)}
${groups.join("\n")}
</svg>
`;
}

// Each picture's path and what it should hold.
export const pictures = (dir = root) =>
  Object.entries(LANGS).flatMap(([lang, { readme }]) => {
    const table = readTable(readFileSync(join(dir, readme), "utf8"));
    return Object.keys(THEMES).map((theme) => ({ path: `assets/tokens-${lang}-${theme}.svg`, svg: draw(table, lang, theme) }));
  });

if (isMain(import.meta.url)) for (const { path, svg } of pictures()) writeFileSync(join(root, path), svg);
