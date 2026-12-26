// Sends a skill's files to VirusTotal's service for agents and reads back what its engines and its AI say.
// Files sent there are shared with security companies, so this runs only when the person presses the button.
const BASE = "https://ai.virustotal.com/api/v3";
// The engine's fetch sends at most 4 MiB.
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_WAIT_S = 300;
const AI_POLL_S = 15;

const SECRET_NAME =
  /(?:^|\/)(?:\.env(?!\.(?:example|sample|template)$)[^/]*|\.npmrc|\.netrc|\.pypirc|\.git-credentials|auth\.json|id_(?:rsa|ed25519|ecdsa)[^/]*|[^/]*\.(?:pem|key|p12|pfx)|[^/]*(?:credential|secret|token)[^/]*\.(?:json|ya?ml|toml|txt|ini)|(?:secrets?|credentials?|passwords?)\.\w+|cookies?\.(?:txt|json|sqlite))$/i;
// A sample value, such as `your-password` or `${TOKEN}`, is no key.
const SAMPLE = /^(?:your|my|change|example|placeholder|password|passwd|secret|xxx|\*\*\*|\.\.\.)/i;
const KEYS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\bsk-[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_\w{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[a-z]-[\w-]{10,}|\bAIza[\w-]{35}/,
  /\bglpat-[\w-]{20,}|\bhf_[A-Za-z0-9]{30,}|\bnpm_[A-Za-z0-9]{36}|\b[sr]k_live_[A-Za-z0-9]{16,}|\bhooks\.slack\.com\/services\/\w/,
  /\bSG\.[\w-]{16,}\.[\w-]{16,}|\bdo[opr]_v1_[a-f0-9]{64}|\b\d{8,10}:[\w-]{35}\b|\bya29\.[\w-]{20,}|\bGOCSPX-[\w-]{20,}|\bBearer\s+(?=[\w.~+/-]*\d)[\w.~+/-]{24,}/,
  /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
];
// A password in an address, one written out beside its name, and a line of an .env or .ini. Without quotes, or with a space in them, only what code hardly holds.
const VALUES = [
  /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@"'`]{0,100}:([^\s/@"'`<>${}]{3,200})@/gi,
  /(?:password|passwd|secret|token|(?:api|access)_?key)(?:(?:_access)?_key|_id)?["']?\s{0,5}[:=]\s{0,5}["']([^\s"'<>${}]{8,})["']/gi,
  /^[ \t]{0,20}(?:export[ \t]+|set[ \t]+)?[A-Z\d_]{0,40}(?:PASSWORD|PASSWD|SECRET|TOKEN|KEY)[A-Z\d_]{0,40}[ \t]{0,5}=[ \t]{0,5}["']([^"'<>${}\r\n]{8,200})["']/gm,
  /^[ \t]{0,20}(?:export[ \t]+|set[ \t]+)?[\w-]{0,40}(?:password|passwd|secret|token|(?:api|access)_?key)[\w-]{0,40}[ \t]{0,5}[:=][ \t]{0,5}(?=\S*\d)(?![a-z_]\w*(?:\.\w+)+\s*$)([^\s"'`<>${}()[\];,]{8,})[ \t]*\r?$/gim,
];
const holdsKeys = (text) => KEYS.some((key) => key.test(text)) || VALUES.some((rule) => [...text.matchAll(rule)].some(([, value]) => !SAMPLE.test(value)));

// False for a file that looks like it holds the person's own keys.
export const isShareable = ({ path, text = "" }) => !SECRET_NAME.test(path) && !holdsKeys(text);

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const u16 = (n) => [n & 0xff, (n >>> 8) & 0xff];
const u32 = (n) => [...u16(n & 0xffff), ...u16(n >>> 16)];

function joined(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// An uncompressed zip with one fixed date, so the same files always give the same hash.
export function zip(files) {
  const local = [];
  const central = [];
  let at = 0;
  for (const { path, bytes } of files) {
    const name = new TextEncoder().encode(path);
    const head = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc32(bytes)), ...u32(bytes.length), ...u32(bytes.length), ...u16(name.length), ...u16(0)];
    const entry = joined([[...u32(0x04034b50), ...head], name, bytes]);
    central.push(joined([[...u32(0x02014b50), ...u16(20), ...head, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(at)], name]));
    local.push(entry);
    at += entry.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  return joined([...local, ...central, [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(at), ...u16(0)]]);
}

function base64(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

const failure = ({ status, body }) => new Error(body?.detail?.message ?? `HTTP ${status}`);

// One nameless registration for this computer, kept and used again.
async function tokenOf(io) {
  const kept = await io.token();
  if (kept) return kept;
  const reply = await io.fetch(`${BASE}/agents/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agent_family: "empstack", agent_version: "1" }) });
  const token = reply.body?.agent_token;
  if (reply.status !== 200 || !/^vtai_[\w-]+$/.test(token ?? "")) throw failure(reply);
  await io.keepToken(token);
  return token;
}

const insights = (list) => (Array.isArray(list) ? list.filter((i) => i?.verdict || i?.analysis).map((i) => ({ verdict: String(i.verdict ?? ""), analysis: String(i.analysis ?? "") })) : []);

function resultOf({ last_analysis_stats: stats, ai_insights, report_url }) {
  const count = (key) => Number(stats?.[key]) || 0;
  const flagged = count("malicious") + count("suspicious");
  const url = /^https:\/\/www\.virustotal\.com\/[\w/.-]+$/.test(report_url ?? "") ? report_url : undefined;
  return { flagged, engines: flagged + count("undetected") + count("harmless"), ai: insights(ai_insights), url };
}

// Rejects with a plain reason. `tooLarge` is the check's own.
export async function scan(files, io) {
  const bytes = files.reduce((sum, f) => sum + f.bytes.length, 0) < MAX_BYTES ? zip(files) : undefined;
  if (!bytes || bytes.length > MAX_BYTES) throw new Error("tooLarge");
  const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const authorization = `Bearer ${await tokenOf(io)}`;
  const get = (path) => io.fetch(`${BASE}${path}`, { headers: { authorization } });
  let waited = 0;
  const wait = async (seconds) => {
    const s = Math.min(Math.max(Number(seconds) || 5, 1), 60);
    waited += s;
    await io.sleep(s * 1000);
  };
  const send = { method: "POST", headers: { authorization, "content-type": "application/octet-stream", "x-vtai-consent": "standard-v1" }, body: { base64: base64(bytes) } };
  // A lost answer is looked up by its receipt; the files are never sent twice.
  let sent = await io.fetch(`${BASE}/submissions/${sha}`, send).catch(() => undefined);
  while (!sent || sent.body?.status === "submission_unknown" || sent.body?.detail?.submission?.status === "submission_unknown") {
    if (waited >= 60) throw new Error("no receipt");
    await wait(10);
    sent = await get(`/submissions/${sha}`);
  }
  if (sent.status !== 200 && sent.status !== 202) throw failure(sent);
  const { analysis_id: analysis, next_poll_after_seconds: first } = sent.body;
  for (let next = first, isDone = sent.body.status === "exists"; !isDone && waited < MAX_WAIT_S; ) {
    await wait(next);
    const reply = await get(`/analyses/${encodeURIComponent(analysis)}`);
    if (reply.status !== 200 && !reply.body?.detail?.retryable) throw failure(reply);
    next = reply.body?.next_poll_after_seconds;
    isDone = reply.body?.status === "completed";
  }
  // The AI's verdict lands a minute or more after the engines'.
  let result;
  for (;;) {
    const reply = await get(`/files/${sha}`);
    if (reply.status === 200) result = resultOf(reply.body.data);
    if (result?.ai.length || waited >= MAX_WAIT_S) break;
    await wait(AI_POLL_S);
  }
  if (!result) throw new Error("no report");
  return result;
}
