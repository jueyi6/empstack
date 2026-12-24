// A process of its own, started by connect.ts when the person presses Connect: signs in to Codex in their browser, first installing Codex where it is
// missing or renewing the one installed here, or takes a Gemini API key off their clipboard and keeps it. Arguments: `gpt`, empstack's data folder, the Codex program if there is one; or
// `gemini` and the folder; `forget` and the folder drops the kept key, `update` and the folder renews the Codex installed here. Each output line is JSON: where it stands, { at: "installing" | "browser" | "key" | "checking", … }, then { done: true, note } or
// { reason }. A line on its input is a key the person pasted. Ends with its input.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";

import { appServer } from "./lib/app-server.mjs";
import { isFar, openPage, watchClipboard } from "./lib/browser.mjs";
import { codexIn, isOurs } from "./lib/codex.mjs";
import { google, isKeyRefused, textOf } from "./lib/google.mjs";
import { reasonOf } from "./lib/guest-messages.mjs";
import { say } from "./lib/guest-server.mjs";
import { dropKey, isKeyText, keepKey, keptKey } from "./lib/kept-key.mjs";

const KEY_PAGE = "https://aistudio.google.com/apikey";
// A new key can take a minute to work, and Google refuses it until then.
const ACTIVATES_MS = 75_000;
const ASKS_EVERY_MS = 5_000;
const GIVES_UP_MS = 20 * 60_000;

const [company, folder, program] = process.argv.slice(2);
const stops = [];
const leave = () => {
  stops.forEach((stop) => stop?.());
  process.exit();
};
const finish = (line) => say(line, leave);
const JOBS = { gpt, gemini, forget: () => dropKey(folder), update: install };
// Only a person at the sidebar gives input; the other two end once they are done.
const typed = company !== "gpt" && company !== "gemini" ? undefined : createInterface({ input: process.stdin }).on("close", leave);
setTimeout(() => finish({ reason: "nothing came back from the browser" }), GIVES_UP_MS).unref();

// Into a folder of empstack's own, since npm's shared one can need an administrator. The sign-in is Codex's, so a Codex installed later has it too.
async function install() {
  const home = join(folder, "codex");
  const find = () => codexIn({ windows: process.platform === "win32", folder: home, exists: existsSync });
  const isUpdate = Boolean(await find());
  await mkdir(home, { recursive: true });
  const here = dirname(process.execPath);
  const npm = [join(here, "node_modules", "npm", "bin", "npm-cli.js"), join(here, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")].find(existsSync);
  const args = ["install", "--prefix", home, "--no-audit", "--no-fund", "--loglevel=error", ...(isUpdate ? ["--fetch-retries=1"] : []), "@openai/codex@latest"];
  const child = npm ? spawn(process.execPath, [npm, ...args], { cwd: home, stdio: ["ignore", "ignore", "pipe"], windowsHide: true }) : spawn("npm", args, { cwd: home, stdio: ["ignore", "ignore", "pipe"] });
  stops.push(() => child.kill());
  let said = "";
  child.stderr.setEncoding("utf8").on("data", (piece) => (said += piece));
  const code = await new Promise((resolve) => child.on("error", () => resolve("npm is not there")).on("close", resolve));
  const installed = code === 0 ? await find() : undefined;
  if (!installed) throw new Error(`Codex could not be ${isUpdate ? "updated" : "installed"}: ${said.split("\n").find((line) => line.trim())?.trim() ?? code}`);
  // The last try's time (guests.ts).
  await writeFile(join(home, "renewed"), "");
  return installed;
}

async function gpt() {
  let here = program;
  let note;
  if (!program || isOurs(program, folder)) {
    say({ at: "installing" });
    try {
      here = await install();
    } catch (error) {
      if (!program) throw error;
      note = error.message;
    }
  }
  const ends = Promise.withResolvers();
  const codex = appServer(here, [], {
    heard: ({ method, params }) => method === "account/login/completed" && ends.resolve(params),
    gone: (reason) => ends.resolve({ error: reason }),
  });
  stops.push(() => codex.kill());
  await codex.initialize();
  // A sign-in that has run out fails to refresh, and the person signs in again.
  const { account, requiresOpenaiAuth: needsLogin } = await codex.call("account/read", { refreshToken: true }).catch(() => ({ requiresOpenaiAuth: true }));
  if (account || !needsLogin) return note;
  const { authUrl, verificationUrl, userCode } = await codex.call("account/login/start", { type: isFar() ? "chatgptDeviceCode" : "chatgpt" });
  say({ at: "browser", url: authUrl ?? verificationUrl, ...(userCode && { code: userCode }) });
  if (authUrl) openPage(authUrl);
  const { success, error } = await ends.promise;
  if (!success) throw new Error(error || "the sign-in did not finish");
  return note;
}

// A key the person has for Google's libraries or the Gemini CLI. Looked for at their press alone, and kept like one they copy.
async function elsewhere() {
  const file = await readFile(join(process.env.GEMINI_CLI_HOME || homedir(), ".gemini", ".env"), "utf8").catch(() => "");
  const inFile = (name) => new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*["']?([^"'\\s#]+)`, "m").exec(file)?.[1];
  return [process.env.GOOGLE_API_KEY, inFile("GEMINI_API_KEY"), inFile("GOOGLE_API_KEY")].filter((key) => key && isKeyText(key));
}

const ask = (key) => google(key)("/v1beta/models?pageSize=1").then(textOf);

// Throws Google's reason when the key does not work, at once when a newer key came.
async function check(key, isNewest) {
  for (const end = Date.now() + ACTIVATES_MS; ; await wait(ASKS_EVERY_MS)) {
    try {
      return await ask(key);
    } catch (error) {
      if (error.status !== 401 || Date.now() > end || !isNewest()) throw error;
    }
  }
}

async function gemini() {
  const kept = await keptKey(folder);
  for (const key of [kept, process.env.GEMINI_API_KEY].filter(Boolean)) {
    const error = await ask(key).then(() => undefined, (error) => error);
    if (!error) return;
    if (!isKeyRefused(error)) throw error;
    // The bridge takes the kept one first.
    if (key === kept) await dropKey(folder);
  }
  for (const key of await elsewhere()) {
    // It can be for another of Google's services.
    if (await ask(key).then(() => true, () => false)) return await keepKey(folder, key);
  }
  const asks = (more) => say({ at: "key", url: KEY_PAGE, ...more });
  const isDone = Promise.withResolvers();
  let newest;
  let trying = Promise.resolve();
  // Nothing is said of a key that was on the clipboard before the page opened, since it may be an old one.
  const take = (key, { isOld = false } = {}) => {
    newest = key;
    trying = trying.then(async () => {
      if (newest !== key) return;
      const refuse = (refused) => asks({ watches, ...(!isOld && { refused }) });
      if (!isKeyText(key)) return refuse("this is not an API key");
      say({ at: "checking" });
      try {
        await check(key, () => newest === key);
        isDone.resolve(await keepKey(folder, key));
      } catch (error) {
        refuse(reasonOf(error.message, "Google"));
      }
    });
  };
  const opened = Date.now();
  const stop = isFar() ? undefined : await watchClipboard((key) => take(key, { isOld: Date.now() - opened < 1500 }));
  const watches = stop !== undefined;
  stops.push(stop);
  typed.on("line", (line) => line.trim() && take(line.trim()));
  asks({ watches });
  if (!isFar()) openPage(KEY_PAGE);
  return await isDone.promise;
}

try {
  const note = await JOBS[company]();
  finish({ done: true, ...((company === "gpt" || company === "gemini") && note && { note }) });
} catch (error) {
  finish({ reason: reasonOf(error.message, company === "gemini" ? "Google" : "Codex") });
}
