// The UserPromptSubmit checks.
import { HEAD, LANGUAGES, MINIMUM, REPLY_LETTERS, detect, share } from "./language.mjs";
import { agentKey } from "./identity.mjs";
import { okDoc } from "./layout.mjs";
import { isAppEvent, readLines } from "./lines.mjs";
import { under } from "./paths.mjs";
import { merge, runChecks } from "./result.mjs";
import { hasFacts, readDoc, saveDoc } from "./session.mjs";
import { settingLines } from "./switchboard.mjs";
import { replies } from "./transcript.mjs";

const isNotification = (prompt) => prompt.trimStart().startsWith("<task-notification>");
// Claude Code opens a subagent's report with this mark, at the start of a line or after its own words, and indents the report.
const HAND_BACK = /^(?:Another Claude session sent a message[^\n]*:\s*)?(?:<[^<>\n]*>\s*)*\[Subagent hand-back\]/m;

async function entry(input, io) {
  const skill = /^\s*\/empstack:([\w-]+)/.exec(input.prompt ?? "")?.[1];
  if (!skill || skill === "empstack") return;
  const file = under(io.pluginRoot, "skills", "empstack", "references", "unattended.md").replace(/\\/g, "/");
  return { context: `[empstack] In an unattended run ("don't stop", "run until done", "going to bed"), read and follow \`${file}\`.` };
}

async function finish(input, io) {
  const prompt = String(input.prompt ?? "");
  if (input.agent_id || isNotification(prompt)) return;
  // `request`: the one whose running work the turn still waits for.
  const before = isAppEvent(prompt) || HAND_BACK.test(prompt) ? await readDoc(input, io, "cycle") : undefined;
  await saveDoc(input, io, "cycle", { id: input.prompt_id || "none", ...(before && { request: before.request ?? before.id }) });
}

// A prompt typed over a turn has that turn's id as it comes in. One the turn ends without starts a turn of its own later, with a new id.
export async function turnStart(input, io) {
  if (input.prompt && input.prompt_id && (await readDoc(input, io, "cycle"))?.id !== input.prompt_id) await finish(input, io);
}

// The person's word may follow a fix the session cannot see, such as Docker started, so it lifts the repeat-failure guard as a success does (posttool.mjs).
async function repeat(input, io) {
  if (input.agent_id || isNotification(String(input.prompt ?? "")) || !(await hasFacts(input, io, "fail"))) return;
  const doc = okDoc(agentKey(input));
  await saveDoc(input, io, doc, { at: Date.now(), n: ((await readDoc(input, io, doc))?.n ?? 0) + 1 });
}

async function route(input, io) {
  if (!input.session_id) return;
  const file = await io.switchesFile();
  const [text = "", seen] = await Promise.all([io.read(file), readDoc(input, io, "switches")]);
  if (seen?.text === text) return;
  await saveDoc(input, io, "switches", { text });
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

async function language(input, io) {
  if (input.agent_id) return;
  const prompt = String(input.prompt ?? "");
  if (isNotification(prompt) || (await io.exists(await io.languageFile()))) return;
  const written = detect(prompt);
  if (written.letters < PROMPT_LETTERS || written.ratio < PROMPT_SHARE) return;
  if (await readDoc(input, io, "language-offer")) return;
  const said = replies(await readLines(input.transcript_path, io, relevant));
  const before = share(said.findLast((text) => text.trim()) ?? "", written.language);
  if (before.letters < REPLY_LETTERS || before.ratio >= MINIMUM) return;
  await saveDoc(input, io, "language-offer", { language: written.language.name });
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

const CHECKS = { entry, finish, repeat, route, language };

export const userPromptSubmit = async (input, io) => merge(await runChecks(CHECKS, "UserPromptSubmit", input, io));
