// The UserPromptSubmit checks, on posttool.mjs's async `io`. Same behavior as handlers/{entry,finish,route,language}.mjs.
import { HEAD, LANGUAGES, MINIMUM, REPLY_LETTERS, detect, share } from "./language.mjs";
import { docName, sessionParts } from "./layout.mjs";
import { opensTurn, parseJsonl, TAIL_BYTES } from "./lines.mjs";
import { under } from "./paths.mjs";
import { json } from "./pretool.mjs";
import { merge } from "./result.mjs";
import { settingLines } from "./switchboard.mjs";

const docPath = async (input, io, name) => [await io.stateRoot(), ...sessionParts(input.session_id), docName(name)].join("/");
const doc = async (input, io, name) => json(await io.read(await docPath(input, io, name)));
const save = async (input, io, name, value) => io.write(await docPath(input, io, name), JSON.stringify(value));
const isNotification = (prompt) => prompt.trimStart().startsWith("<task-notification>");

async function entry(input, io) {
  const skill = /^\s*\/empstack:([\w-]+)/.exec(input.prompt ?? "")?.[1];
  if (!skill || skill === "empstack") return;
  const file = under(io.pluginRoot, "skills", "empstack", "SKILL.md").replace(/\\/g, "/");
  return { context: `[empstack] In an unattended run ("don't stop", "run until done", "going to bed"), read and follow Unattended runs in \`${file}\`.` };
}

async function finish(input, io) {
  if (input.agent_id || isNotification(String(input.prompt ?? ""))) return;
  await save(input, io, "cycle", { id: input.prompt_id || "none" });
}

async function route(input, io) {
  if (!input.session_id) return;
  const file = await io.switchesFile();
  const [text = "", seen] = await Promise.all([io.read(file), doc(input, io, "switches")]);
  if (seen?.text === text) return;
  await save(input, io, "switches", { text });
  if (!seen) return;
  const before = settingLines(seen.text);
  const after = settingLines(text);
  const diff = [...before.filter((l) => !after.includes(l)).map((l) => `- ${l}`), ...after.filter((l) => !before.includes(l)).map((l) => `+ ${l}`)];
  if (!diff.length) return;
  return {
    context: [
      `[empstack] ${file} changed during this session. These lines changed:`,
      ...diff,
      "Use the + lines from now on. An Agent call's `Switch:` line reads the current file.",
    ].join("\n"),
  };
}

const PROMPT_LETTERS = 10;
const PROMPT_SHARE = 0.5;
const relevant = (raw) => raw.includes('"type":"text"') || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

async function lastReply(path, io) {
  const out = [""];
  for (const line of parseJsonl((await io.tail(path, TAIL_BYTES)) ?? "", relevant)) {
    if (opensTurn(line)) out.push("");
    else if (line?.type === "assistant" && Array.isArray(line.message?.content))
      for (const b of line.message.content) if (b?.type === "text" && typeof b.text === "string") out[out.length - 1] += `${b.text}\n`;
  }
  return out.findLast((t) => t.trim()) ?? "";
}

async function language(input, io) {
  if (input.agent_id) return;
  const prompt = String(input.prompt ?? "");
  if (isNotification(prompt) || (await io.exists(await io.languageFile()))) return;
  const written = detect(prompt);
  if (written.letters < PROMPT_LETTERS || written.ratio < PROMPT_SHARE) return;
  if (await doc(input, io, "language-offer")) return;
  const before = share(await lastReply(input.transcript_path, io), written.language);
  if (before.letters < REPLY_LETTERS || before.ratio >= MINIMUM) return;
  await save(input, io, "language-offer", { language: written.language.name });
  const { name, script } = written.language;
  const group = LANGUAGES.filter((l) => l.script === script);
  const one = group.length === 1;
  const it = one ? name : "their language";
  return {
    context: [
      `${HEAD} The user writes in ${one ? name : `a ${script}-script language (${group.map((l) => l.name).join(", ")})`}, but your last reply was in English. Answer in ${it} now.`,
      `In this reply, offer once, in ${it}, to turn on empstack's check that sends a reply written in English back to be rewritten in ${it}, in every session.`,
      `On their yes, read ${under(io.pluginRoot, "skills", "language", "SKILL.md")} and follow it with ${it}.`,
    ].join(" "),
  };
}

const CHECKS = { entry, finish, route, language };

export async function userPromptSubmit(input, io) {
  const results = Object.entries(CHECKS).map(([name, check]) => check(input, io).catch((error) => io.report(`UserPromptSubmit ${name}`, error)));
  return merge(await Promise.all(results));
}
