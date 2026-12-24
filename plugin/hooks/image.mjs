// A process of its own, started by images.ts: draws one picture and writes it. Its input is JSON, { company, model, prompt, images, file, folder, program, limitMs }:
// `images` and `file` are absolute paths, `folder` empstack's data folder with the Gemini key, `program` the Codex program, `limitMs` how long it may take. The output is { file } or { reason }.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { appServer } from "./lib/app-server.mjs";
import { byCodex, byGoogle, mimeOf, named } from "./lib/draw.mjs";
import { google } from "./lib/google.mjs";
import { reasonOf } from "./lib/guest-messages.mjs";
import { keptKey } from "./lib/kept-key.mjs";

const read = (path) => readFile(path, "base64");

async function drawn({ company, model, prompt, images, folder, program }) {
  if (company === "gemini") {
    const key = (await keptKey(folder)) ?? process.env.GEMINI_API_KEY;
    if (!key) throw new Error("the kept Gemini API key cannot be opened");
    return byGoogle(google(key), { model, prompt, images: await Promise.all(images.map(async (path) => ({ mime: mimeOf(path) ?? "image/png", data: await read(path) }))) });
  }
  const cwd = await mkdtemp(join(tmpdir(), "empstack-image-"));
  try {
    return await byCodex((heard, gone) => appServer(program, [], { heard, gone }), { prompt, images, cwd, read });
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}

// A picture there already stays: the new one gets a number.
async function save(path, data, n = 1) {
  const file = n === 1 ? path : path.replace(/(\.[a-z]+)$/i, `-${n}$1`);
  try {
    await writeFile(file, data, { flag: "wx" });
    return file;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return save(path, data, n + 1);
  }
}

let text = "";
for await (const piece of process.stdin.setEncoding("utf8")) text += piece;
const asked = JSON.parse(text);
const tell = (told) => process.stdout.write(JSON.stringify(told), () => process.exit());
if (asked.limitMs) setTimeout(() => tell({ reason: `no picture came in ${asked.limitMs / 60_000} minutes` }), asked.limitMs);
let told;
try {
  const { mime, data } = await drawn(asked);
  await mkdir(dirname(asked.file), { recursive: true });
  told = { file: await save(named(asked.file, mime), Buffer.from(data, "base64")) };
} catch (error) {
  told = { reason: reasonOf(error.message, asked.company === "gemini" ? "Google" : undefined) };
}
tell(told);
