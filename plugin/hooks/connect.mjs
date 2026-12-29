// A process of its own, started by connect.ts when the person presses Connect: signs in to Codex in their browser, first installing Codex where it is
// missing or renewing the one installed here, or takes a Gemini API key off their clipboard and keeps it. Arguments: `gpt`, empstack's data folder, the Codex program if there is one; or
// `gemini` and the folder; or `antigravity`, the folder and Google's CLI if there is one, for a Google plan; `forget` and the folder drops the kept key, `update` and the folder renews the Codex installed here. Each output line is JSON: where it stands, { at: "installing" | "browser" | "key" | "checking", … }, then { done: true, note } or
// { reason }. A line on its input is a key the person pasted. Ends with its input.
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import https from "node:https";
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
const ANSWERS_MS = 10_000;
// A registry's time to answer counts from npm's request, since on a busy computer npm can take longer than that to start. This ends one that hangs.
const NPM_HANGS_MS = 60_000;

const [company, folder, program] = process.argv.slice(2);
const stops = [];
const leave = () => {
  stops.forEach((stop) => stop?.());
  process.exit();
};
const finish = (line) => say(line, leave);
const PEOPLES = ["gpt", "gemini", "antigravity"];
const JOBS = { gpt, gemini, antigravity, forget: () => dropKey(folder), update: () => install() };
// Only a person at the sidebar gives input; the other two end once they are done.
const typed = !PEOPLES.includes(company) ? undefined : createInterface({ input: process.stdin }).on("close", leave);
setTimeout(() => finish({ reason: "nothing came back from the browser" }), GIVES_UP_MS).unref();

async function npm(args, limit) {
  const here = dirname(process.execPath);
  const script = [join(here, "node_modules", "npm", "bin", "npm-cli.js"), join(here, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")].find(existsSync);
  const options = { cwd: join(folder, "codex"), stdio: ["ignore", "pipe", "pipe"], timeout: limit, windowsHide: true };
  const all = [...args, "--loglevel=error", "--no-update-notifier"];
  const child = script ? spawn(process.execPath, [script, ...all], options) : spawn("npm", all, options);
  stops.push(() => child.kill());
  const said = ["", ""];
  [child.stdout, child.stderr].forEach((stream, i) => stream.setEncoding("utf8").on("data", (piece) => (said[i] += piece)));
  const code = await new Promise((resolve) => child.on("error", () => resolve("npm is not there")).on("close", (code) => resolve(code ?? "npm's registry did not answer")));
  const reason = /network timeout at:|\bE[A-Z]*TIMED?OUT\b/.test(said[1]) ? "npm's registry did not answer" : said[1].split("\n").find((line) => line.trim())?.trim();
  return { text: said[0].trim(), failure: code === 0 ? undefined : (reason ?? code) };
}

// npm can end well without the platform's part of Codex, which leaves a `codex` that does not start.
const runs = (codex) => ends(codex, ["--version"], { timeout: ANSWERS_MS }).then((code) => code === 0, () => false);

// Into a folder of empstack's own, since npm's shared one can need an administrator. The sign-in is Codex's, so a Codex installed later has it too.
// With a `limit` the registry is asked for the newest version first, so that a person with a Codex that works waits no longer than that for one that never answers,
// or NPM_HANGS_MS where the TLS handshake hangs, which npm's own limit leaves out.
async function install(limit) {
  const home = join(folder, "codex");
  const find = () => codexIn({ windows: process.platform === "win32", folder: home, exists: existsSync });
  const before = await find();
  await mkdir(home, { recursive: true });
  const newest = limit === undefined ? {} : await npm(["view", "@openai/codex@latest", "version", `--fetch-timeout=${limit}`, "--fetch-retries=0"], NPM_HANGS_MS);
  const mine = await readFile(join(home, "node_modules", "@openai", "codex", "package.json"), "utf8").then((text) => JSON.parse(text).version).catch(() => undefined);
  const isNewest = before !== undefined && mine !== undefined && newest.text === mine && (await runs(program));
  const { failure } = newest.failure || isNewest ? newest : await npm(["install", "--prefix", home, "--no-audit", "--no-fund", ...(before ? ["--fetch-retries=1"] : []), "@openai/codex@latest"]);
  const installed = failure === undefined ? await find() : undefined;
  if (!installed) throw new Error(`Codex could not be ${before ? "updated" : "installed"}: ${failure ?? "npm left no program"}`);
  // The last try's time (guests.ts).
  await writeFile(join(home, "renewed"), "");
  return isNewest ? program : installed;
}

async function gpt() {
  let here = program;
  let note;
  if (!program || isOurs(program, folder)) {
    say({ at: "installing" });
    try {
      here = await install(program && ANSWERS_MS);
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

const ends = (program, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(program, args, { stdio: "ignore", windowsHide: true, ...options });
    stops.push(() => child.kill());
    child.on("error", () => resolve(-1)).on("close", resolve);
  });

// Google's own installer, which checks what it downloads, into a folder of empstack's: a program the desktop app starts on Windows has an AppData of its own,
// so what it puts there no terminal sees.
// fetch passes over HTTPS_PROXY.
const download = (url, hops = 5) =>
  new Promise((resolve, reject) => {
    const asking = https.get(url, { agent: new https.Agent({ proxyEnv: process.env }), signal: AbortSignal.timeout(ANSWERS_MS) }, (response) => {
      const { statusCode: status, headers } = response;
      if (status === 200) return resolve(textOf(response));
      response.resume();
      if (status >= 300 && status < 400 && headers.location && hops > 0) return resolve(download(new URL(headers.location, url), hops - 1));
      reject(new Error(`Google's installer did not come (HTTP ${status})`));
    });
    asking.on("error", reject);
  });
const INSTALLS_MS = 15 * 60_000;
async function installAgy() {
  const isWindows = process.platform === "win32";
  const home = join(folder, "agy");
  // Another session can install at the same time.
  const script = join(folder, `agy-install-${process.pid}.${isWindows ? "ps1" : "sh"}`);
  stops.push(() => rmSync(script, { force: true }));
  const text = await download(`https://antigravity.google/cli/install.${isWindows ? "ps1" : "sh"}`);
  await mkdir(home, { recursive: true });
  await writeFile(script, text);
  const options = { timeout: INSTALLS_MS };
  await (isWindows ? ends("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "--dir", home, "--skip-path"], options) : ends("bash", [script, "--dir", home], options));
  await rm(script, { force: true });
  const agy = join(home, isWindows ? "agy.exe" : "agy");
  if (!existsSync(agy)) throw new Error("Google's installer left no Antigravity CLI");
  return agy;
}

async function antigravity() {
  if (!program) say({ at: "installing" });
  const agy = program || (await installAgy());
  if ((await ends(agy, ["login", "--status"], { timeout: 4 * ANSWERS_MS })) === 0) return;
  if (isFar()) throw new Error(`sign in once in a terminal on that computer: ${agy} login`);
  // It opens the page itself.
  const login = spawn(agy, ["login"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  stops.push(() => login.kill());
  let said = "";
  let isTold = false;
  for (const stream of [login.stdout, login.stderr])
    stream.setEncoding("utf8").on("data", (piece) => {
      said += piece;
      const url = /https:\/\/accounts\.google\.com\/\S+(?=\s)/.exec(said)?.[0];
      if (!url || isTold) return;
      isTold = true;
      say({ at: "browser", url });
    });
  const code = await new Promise((resolve) => login.on("error", () => resolve(-1)).on("close", resolve));
  if (code !== 0) throw new Error("the sign-in did not finish");
}

try {
  const note = await JOBS[company]();
  finish({ done: true, ...(PEOPLES.includes(company) && note && { note }) });
} catch (error) {
  finish({ reason: reasonOf(error.message, company === "gpt" || company === "update" ? "Codex" : "Google") });
}
