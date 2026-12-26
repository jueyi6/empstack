// The VirusTotal check over a service held in memory. Nothing leaves this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { isShareable, scan, zip } from "../../../plugin/hooks/lib/virustotal.mjs";

const bytes = (text) => new Uint8Array(Buffer.from(text));
const FILES = [{ path: "SKILL.md", bytes: bytes("Run it.") }, { path: "a/b.js", bytes: bytes("run()") }];
const report = (ai) => ({ status: 200, body: { data: { last_analysis_stats: { malicious: 1, suspicious: 0, undetected: 59, harmless: 0, failure: 2 }, ai_insights: ai, report_url: "https://www.virustotal.com/gui/file/abc" } } });

// `replies` maps "METHOD path-start" to the answers it gives in turn; the last one repeats.
function service(replies, kept) {
  const calls = [];
  const slept = [];
  let token = kept;
  const io = {
    token: async () => token,
    keepToken: async (value) => { token = value; },
    sleep: async (ms) => { slept.push(ms); },
    fetch: async (url, init = {}) => {
      const path = url.replace("https://ai.virustotal.com/api/v3", "");
      calls.push({ path, ...init });
      const list = Object.entries(replies).find(([key]) => `${init.method ?? "GET"} ${path}`.startsWith(key))[1];
      const reply = list.length > 1 ? list.shift() : list[0];
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { io, calls, slept, token: () => token };
}
const AI = [{ verdict: "malicious", source: "x", analysis: "Sends .env away." }];

test("the zip is one a reader opens: each name, its bytes and their checksum, the same hash every time", () => {
  const made = Buffer.from(zip(FILES));
  assert.deepEqual(made, Buffer.from(zip(FILES)));
  const end = made.length - 22;
  assert.deepEqual([made.readUInt32LE(end), made.readUInt16LE(end + 10)], [0x06054b50, 2]);
  let at = made.readUInt32LE(end + 16);
  for (const { path, bytes: held } of FILES) {
    const local = made.readUInt32LE(at + 42);
    const start = local + 30 + made.readUInt16LE(local + 26);
    assert.equal(made.toString("utf8", at + 46, at + 46 + made.readUInt16LE(at + 28)), path);
    assert.deepEqual(made.subarray(start, start + made.readUInt32LE(at + 24)), Buffer.from(held));
    assert.equal(made.readUInt32LE(at + 16), crc32(held));
    at += 46 + made.readUInt16LE(at + 28);
  }
});

test("a computer registers once with no name or address, sends the exact zip with consent, and waits for the AI", async () => {
  const s = service({
    "POST /agents/register": [{ status: 200, body: { agent_token: "vtai_abc" } }],
    "POST /submissions/": [{ status: 202, body: { status: "submitted", analysis_id: "id==", next_poll_after_seconds: 5 } }],
    "GET /analyses/": [{ status: 200, body: { status: "pending", next_poll_after_seconds: 5 } }, { status: 200, body: { status: "completed" } }],
    "GET /files/": [report(null), report(AI)],
  });
  assert.deepEqual(await scan(FILES, s.io), { flagged: 1, engines: 60, ai: [{ verdict: "malicious", analysis: "Sends .env away." }], url: "https://www.virustotal.com/gui/file/abc" });
  assert.deepEqual(JSON.parse(s.calls[0].body), { agent_family: "empstack", agent_version: "1" });
  const sent = s.calls[1];
  assert.equal(sent.path, `/submissions/${createHash("sha256").update(Buffer.from(sent.body.base64, "base64")).digest("hex")}`);
  assert.deepEqual([sent.headers["x-vtai-consent"], sent.headers.authorization, s.token()], ["standard-v1", "Bearer vtai_abc", "vtai_abc"]);
  assert.deepEqual(s.slept, [5000, 5000, 15000]);
  s.calls.length = 0;
  await scan(FILES, s.io);
  assert.ok(!s.calls.some((c) => c.path === "/agents/register"));
});

test("a lost answer is looked up by its receipt, and the files go out once", async () => {
  const s = service({ "POST /submissions/": [new Error("reset")], "GET /submissions/": [{ status: 200, body: { status: "exists", analysis_id: null } }], "GET /files/": [report(AI)] }, "vtai_abc");
  assert.equal((await scan(FILES, s.io)).flagged, 1);
  assert.equal(s.calls.filter((c) => c.method === "POST").length, 1);
});

test("no AI verdict in time gives the engines' count alone; a refusal and too large a skill reject with a reason", async () => {
  const slow = service({ "POST /submissions/": [{ status: 200, body: { status: "exists" } }], "GET /files/": [report(null)] }, "vtai_abc");
  assert.deepEqual((await scan(FILES, slow.io)).ai, []);
  const full = service({ "POST /submissions/": [{ status: 429, body: { detail: { message: "Upload limit reached" } } }] }, "vtai_abc");
  await assert.rejects(scan(FILES, full.io), /Upload limit reached/);
  const large = service({}, "vtai_abc");
  await assert.rejects(scan([{ path: "a.bin", bytes: new Uint8Array(5_000_000) }], large.io), /tooLarge/);
  assert.equal(large.calls.length, 0);
});

test("engines that call it suspicious count too, and only VirusTotal's own page is linked", async () => {
  const { body } = report(AI);
  const data = { ...body.data, last_analysis_stats: { suspicious: 2, undetected: 8 }, report_url: "https://evil.example/x" };
  const s = service({ "POST /submissions/": [{ status: 200, body: { status: "exists" } }], "GET /files/": [{ status: 200, body: { data } }] }, "vtai_abc");
  const { flagged, engines, url } = await scan(FILES, s.io);
  assert.deepEqual([flagged, engines, url], [2, 10, undefined]);
});

test("a service that never finishes is given up, and a refused registration is not kept", async () => {
  const busy = { status: 503, body: { detail: { retryable: true } } };
  const pending = service({ "POST /submissions/": [{ status: 202, body: { status: "submitted", analysis_id: "1" } }], "GET /analyses/": [busy], "GET /files/": [report(AI)] }, "vtai_abc");
  assert.equal((await scan(FILES, pending.io)).flagged, 1, "an answer it asks to retry is no failure");
  const waited = pending.slept.reduce((sum, ms) => sum + ms, 0);
  assert.ok(waited >= 300_000 && waited < 400_000, `${waited} ms`);
  const unknown = { status: 404, body: { detail: { submission: { status: "submission_unknown" } } } };
  const lost = service({ "POST /submissions/": [unknown], "GET /submissions/": [unknown] }, "vtai_abc");
  await assert.rejects(scan(FILES, lost.io), /no receipt/);
  assert.equal(lost.slept.length, 6);
  const refused = service({ "POST /agents/register": [{ status: 429, body: {} }] });
  await assert.rejects(scan(FILES, refused.io), /HTTP 429/);
  assert.equal(refused.token(), undefined);
});

test("a file that may hold the person's keys is not shared", () => {
  for (const path of [".env", "a/.env.local", "deploy.pem", "client_secret.json", ".npmrc"]) assert.equal(isShareable({ path }), false, path);
  for (const path of [".env.example", "SKILL.md", "scripts/token.js"]) assert.equal(isShareable({ path }), true, path);
  for (const path of ["config/secrets.py", "credentials.sh", "cookies.txt"]) assert.equal(isShareable({ path }), false, path);
  // Put together here, so no scanner takes this file for one that holds keys.
  const long = "aB3".repeat(12);
  const keys = {
    GitHub: `${"gh"}p_${"a".repeat(36)}`,
    Anthropic: `${"sk"}-ant-${long}`,
    "private key": `-----BEGIN RSA ${"PRIVATE"} KEY-----`,
    GitLab: `${"glp"}at-${long}`,
    "Hugging Face": `${"h"}f_${long}`,
    npm: `${"np"}m_${long}`,
    Stripe: `${"sk"}_live_${long}`,
    "Slack hook": `https://hooks.slack.com/${"services"}/T0/B0/${long}`,
    "JSON web token": `${"ey"}J${long}.${"ey"}J${long}.${long}`,
    "database address": `postgres://me:${"hunter"}22@db.example.com/app`,
    password: `${"pass"}word = 'hunter22xyz'`,
    "API key": `"${"api"}_key": "${long}"`,
    "shell export": `export ${"API"}_KEY=abcd1234efgh5678`,
    "ini line": `${"pass"}word=Tr0ub4dor3`,
    "AWS secret": `${"AWS_SECRET"}_ACCESS_KEY = "${long}"`,
    "two words": `${"PASS"}WORD="two words here"`,
    bearer: `Authorization: ${"Bear"}er ${"0f1e2d3c".repeat(4)}`,
    SendGrid: `${"S"}G.${"aB3dE".repeat(5)}.${long}`,
    DigitalOcean: `${"do"}p_v1_${"0a1b".repeat(16)}`,
    Telegram: `${"123456"}7890:AA${"x1Y".repeat(11)}`,
    "Google OAuth": `${"GOC"}SPX-${long}`,
  };
  for (const [kind, text] of Object.entries(keys)) assert.equal(isShareable({ path: "a.js", text: `x\n${text}\n` }), false, kind);
  for (const text of ["postgres://user:password@localhost/db", "https://example.com:8080/a@b", 'password = "your-password-here"', 'token = "${TOKEN}"', "const token = readToken('config/path.json')", "npm_config_registry", "hf_hub_download(repo_id)", 'password: "<your password>"', "token = tokens[0]", "password: string;", "api_key = settings.api_key2", 'password: "Enter your password"', "Authorization: Bearer YOUR_ACCESS_TOKEN_GOES_HERE", "secret = read_secret2()", "API_KEY=your-key-1234567"])
    assert.equal(isShareable({ path: "a.js", text }), true, text);
});
