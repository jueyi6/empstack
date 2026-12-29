import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { MARK, SAYS, TEMPLATE, guard, isModelCall, masker, parseRules, valuesOf, wholeOf } from "../../../plugin/hooks/lib/secret-masking.mjs";

const SECRET = "hunter2-9fK3xQ";
const INI = `[db]\nhost=db.example.com\nport=5432\npassword=${SECRET}\npin=4821\n`;

// A zip whose entries are stored or deflated, as an .xlsx is.
function zip(files, isPacked = true) {
  const [body, list] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [title, raw] = [Buffer.from(name), Buffer.from(text)];
    const data = isPacked ? deflateRawSync(raw) : raw;
    const [local, entry] = [Buffer.alloc(30), Buffer.alloc(46)];
    local.writeUInt32LE(0x04034b50, 0), local.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0), entry.writeUInt16LE(isPacked ? 8 : 0, 10), entry.writeUInt32LE(data.length, 20), entry.writeUInt32LE(raw.length, 24), entry.writeUInt16LE(title.length, 28), entry.writeUInt32LE(at, 42);
    body.push(local, title, data), list.push(entry, title);
    at += 30 + title.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0), end.writeUInt16LE(Object.keys(files).length, 10), end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...body, ...list, end]));
}

// Files in memory, "/" paths, with the kinds Claude Code's own files answer: "file", "dir" and "other". `reads` counts what was read.
// `links` are folders that are symbolic links.
function disk(files, links = []) {
  const reads = [];
  return {
    reads,
    files,
    read: async (path) => {
      reads.push(path);
      if (!(path in files)) throw new Error(`fs.read of ${path} failed: ENOENT`);
      return typeof files[path] === "string" ? new TextEncoder().encode(files[path]) : files[path];
    },
    stat: async (path) => {
      if (path in files) return { kind: "file", mtimeMs: files[path].length, size: files[path].length };
      if (Object.keys(files).some((file) => file.startsWith(`${path}/`))) return { kind: "dir", mtimeMs: 0, size: 0 };
      throw new Error(`fs.stat of ${path} failed: ENOENT`);
    },
    list: async (dir) => {
      const names = new Map();
      for (const path of Object.keys(files)) if (path.startsWith(`${dir}/`)) {
        const [name, ...rest] = path.slice(dir.length + 1).split("/");
        names.set(name, rest.length ? "dir" : "file");
      }
      return [...names].map(([name, kind]) => (links.includes(`${dir}/${name}`) ? { name, kind: "other", isLink: true } : { name, kind }));
    },
  };
}
const call = (id, name, input) => ({ role: "assistant", content: [{ type: "tool_use", id, name, input }] });
const result = (id, content, more) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...more }] });
const OURS = { root: "/w", home: "/home/u", isWindows: false };

async function sent(rules, files, messages, more = {}) {
  const made = masker(disk(files));
  const body = { model: "m", messages, ...more };
  return (await made.mask(body, parseRules(rules), OURS)) ?? body;
}

test("the template turns nothing on: what to hide is the person's to write", () => {
  for (const text of Object.values(TEMPLATE)) assert.equal(parseRules(text).count, 0);
});

test("a rule is a file, a folder or an item name; notes and blank lines are none", () => {
  const { files, items, count } = parseRules("\uFEFF# note\n\n*.ini\r\n  customers/  \npassword=\napi_key:\n");
  assert.deepEqual([files, items, count], [["*.ini", "customers/"], ["password", "api_key"], 4]);
});

test("a hidden file's value never reaches the model, whichever way it was read, and its names do", async () => {
  const ways = [
    ["Read", { file_path: "/w/config.ini" }, INI.split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n")],
    ["Bash", { command: "cat config.ini" }, INI],
    ["PowerShell", { command: "Get-Content config.ini" }, INI.replaceAll("\n", "\r\n")],
    ["Bash", { command: "python show.py" }, SECRET],
    ["Bash", { command: "python show.py" }, JSON.stringify({ password: SECRET })],
  ];
  for (const [name, input, out] of ways) {
    const got = JSON.stringify(await sent("*.ini", { "/w/config.ini": INI }, [call("t", name, input), result("t", out)]));
    assert.ok(!got.includes(SECRET), `${name} ${JSON.stringify(input)}: ${got}`);
    assert.ok(got.includes(MARK));
    if (out.includes("password=")) assert.ok(got.includes(`password=${MARK}`), got);
  }
});

test("a failed command, a subagent's report, an attached file and the system prompt are hidden too", async () => {
  const got = JSON.stringify(await sent("*.ini", { "/w/config.ini": INI }, [
    { role: "user", content: `see ${SECRET}` },
    { role: "assistant", content: [{ type: "text", text: `it is ${SECRET}` }] },
    result("t", [{ type: "text", text: `Error: login with ${SECRET} failed` }], { is_error: true }),
  ], { system: [{ type: "text", text: `key ${SECRET}` }] }));
  assert.ok(!got.includes(SECRET), got);
});

test("a short value or a plain word is hidden beside its name and in a direct read, and stays elsewhere, so other text still reads", async () => {
  const files = { "/w/a.ini": `${INI}mode=debug\non=true\nempty=\n; set for tests, please\n` };
  for (const [name, input] of [["Read", { file_path: "/w/a.ini" }], ["Bash", { command: "cat a.ini" }]]) {
    const got = (await sent("*.ini", files, [call("t", name, input), result("t", files["/w/a.ini"])])).messages[1].content[0].content;
    assert.ok(!/4821|5432|debug|true/.test(got), got);
    assert.match(got, /^\[db\]\nhost=\[MASKED/);
  }
  const plain = "please debug: return true; const n = 4821; mode=debugger; empty=";
  assert.equal(JSON.stringify(await sent("*.ini", files, [result("t", plain)])).includes(plain), true);
});

test("settings any code holds, code lines and the session's own path stay readable, and are hidden beside their name", async () => {
  const env = "# Database\nREGION=ap-northeast-2\nZONE=us-central1-a\nAPI=http://localhost:3000/api\nTTL=86400\nVERSION=1.2.3\nTZ=Asia/Seoul\nLANG=ko_KR.UTF-8\nMODEL=gpt-4o-mini\nDB_USER=dev0123\nSHOP=my-shop2\n# old: 010-1234-5678\nHOST=203.0.113.5\nPIN=48213377\nDAY=1990-01-01\n";
  const code = 'import os\nfrom kit import run\nTOKEN = "correct horse battery"\nkey = """\nhorse battery staple\n"""\n';
  const text = '/home/dev0123/my-shop2/src/a.ts\n# Database\nnew S3("ap-northeast-2") us-central1-a\nfetch("http://localhost:3000/api")\nconst day = 86400\n"typescript": "1.2.3"\n"Asia/Seoul" ko_KR.UTF-8 gpt-4o-mini\nimport os\nfrom kit import run';
  const files = { "/home/dev0123/my-shop2/.env": env, "/home/dev0123/my-shop2/settings.py": code };
  const run = async (said) => {
    const body = { messages: [{ role: "user", content: said }] };
    return ((await masker(disk(files)).mask(body, parseRules(".env\nsettings.py"), { root: "/home/dev0123/my-shop2", home: "/home/dev0123", isWindows: false })) ?? body).messages[0].content;
  };
  assert.equal(await run(text), text);
  assert.equal(await run("REGION=ap-northeast-2 TTL=86400 DB_USER=dev0123"), `REGION=${MARK} TTL=${MARK} DB_USER=${MARK}`);
  for (const secret of ["203.0.113.5", "48213377", "1990-01-01", "010-1234-5678", "correct horse battery", "horse battery staple"]) assert.equal(await run(secret), MARK, secret);
});

test("a table's number and a login on localhost are hidden wherever they stand", async () => {
  const files = { "/w/c.csv": "name,zip\nKim,48213\n", "/w/.env": "DB=postgres://root:hunter22@localhost:5432/db\n" };
  assert.equal(JSON.stringify(await sent("*.csv\n.env", files, [{ role: "user", content: "48213 postgres://root:hunter22@localhost:5432/db hunter22" }])).includes("48213"), false);
  assert.doesNotMatch(JSON.stringify(await sent("*.csv\n.env", files, [{ role: "user", content: "postgres://root:hunter22@localhost:5432/db hunter22" }])), /hunter22/);
});

test("an item rule leaves code that only refers to a value", async () => {
  const code = "const password = req.body.password;\npassword: string;\ninterface A { password: string }\npassword: string[] // all\npassword = process.env.DB_PASSWORD\npassword = os.environ['X']";
  assert.equal((await sent("password=", {}, [{ role: "user", content: code }])).messages[0].content, code);
  assert.equal((await sent("password=", {}, [{ role: "user", content: "password=req7body\npassword: stringent9" }])).messages[0].content, `password=${MARK}\npassword: ${MARK}`);
  // A value written beside the reference is one.
  for (const code of [
    'os.environ.get("DB_PASSWORD", "Zx81fallback99")', 'os.getenv("DB_PASSWORD") or "Zx81fallback99"', 'process.env.PASSWORD || "Zx81fallback99"; // note', "process.env.PASSWORD ?? 48213377", 'process.env.X || "Zx81\\"tail99fallback"',
    'process.env.X || "Zx81fallback99', 'str = "Zx81fallback99"', "string = 'Zx81fallback99';", 'str = "" + "Zx81fallback99"', "str|Zx81fallback", "str;Zx81fallback", "string/Zx81fallback", "string#Zx81fallback", "request.a8Zx81fallback", "process.env-Zx81fallback",
    'request.form.get("password", "Zx81fallback99")', 'os.environ.get(KEY, "Zx81fallback99")', 'os.environ.get("X") or os.environ.get("Y", "Zx81fallback99")', "string; // it was Zx81fallback99",
  ]) assert.equal((await sent("password=", {}, [{ role: "user", content: `password = ${code}` }])).messages[0].content, `password = ${MARK}`, code);
  for (const text of ["password: string | null = null", "password: str = None", "login(password: string): void", '{ password: process.env.PASSWORD, host: "db.local" }', "const password = os.environ.get('DB_PASSWORD')", '{"code":"password: string;\\nname: string"}'])
    assert.equal((await sent("password=", {}, [{ role: "user", content: text }])).messages[0].content, text, text);
});

test("text around a value hidden in another form stays as it was written", async () => {
  const files = { "/w/.env": "KEY=hunter@7Blue#42\nCITY=비밀번호열쇠값\nSEP=%20%20%20\nLOGIN=%61b%63\nM=gpt-hunter2pass\nHOOK=http://localhost:3000/hooks/zx81fallback99\nN=gpt-oss-120b\n" };
  for (const [text, shown] of [
    ["http://h/a%20b%2Fc?k=hunter%407Blue%2342&z=%ED%95%9C", `http://h/a%20b%2Fc?k=${MARK}&z=%ED%95%9C`],
    ['한글 é {"a":"\\uae40","city":"\\ube44\\ubc00\\ubc88\\ud638\\uc5f4\\uc1e0\\uac12"} 끝', `한글 é {"a":"\\uae40","city":"${MARK}"} 끝`],
    ["def f():\n   return abc", "def f():\n   return abc"],
    ["model gpt-oss-120b", "model gpt-oss-120b"],
    ["it is gpt-hunter2pass", `it is ${MARK}`],
    ["see http://localhost:3000/hooks/zx81fallback99", `see ${MARK}`],
  ]) assert.equal((await sent(".env", files, [{ role: "user", content: text }])).messages[0].content, shown, text);
});

test("a line of prose in a hidden settings file is hidden, a note or an import that names nothing is not", async () => {
  const files = { "/w/a.conf": "use the correct horse\n", "/w/b.yml": "# password for bob is swordfish\n# the main settings file\n# Database password\n", "/w/c.py": "import settings_mod\n" };
  const text = "use the correct horse / # password for bob is swordfish / # the main settings file / # Database password / import settings_mod";
  assert.equal((await sent("a.conf\nb.yml\nc.py", files, [{ role: "user", content: text }])).messages[0].content, `${MARK} / ${MARK} / # the main settings file / # Database password / import settings_mod`);
});

test("long lines with many cut-off marks or items take no longer than others", async () => {
  const files = { "/w/.env": "KEY=Zx81fallback99abcdef\n" };
  const start = Date.now();
  for (const word of ["the quick brown fox... ", "a... "]) await sent(".env", files, [{ role: "user", content: word.repeat(3_000_000 / word.length) }]);
  await sent("password=", files, [{ role: "user", content: '{"password":"x","port":"10800"},'.repeat(90_000) }]);
  await sent("password=", files, [{ role: "user", content: `log: ${"password=process.env.X password=x ".repeat(40_000)}` }]);
  await sent(".env", files, [{ role: "user", content: [..."Zx81fallback99abcdef "].map((c) => `%${c.charCodeAt(0).toString(16)}`).join("").repeat(20_000) }]);
  assert.ok(Date.now() - start < 8_000, `${Date.now() - start} ms`);
});

test("a read whose call is not in the request is still known by its id", async () => {
  const made = masker(disk({ "/w/a.ini": INI }));
  made.saw({ tool: "Read", tool_use_id: "t", file_path: "/w/a.ini" });
  const got = JSON.stringify(await made.mask({ messages: [result("t", "5\t4821")] }, parseRules("*.ini"), OURS));
  assert.ok(!got.includes("4821"), got);
});

test("a hidden file outside the project is found by the path in the call or in the output", async () => {
  const files = { "/other/x.ini": INI, "/w/a.js": "" };
  for (const messages of [
    [call("t", "Bash", { command: "cat /other/x.ini" }), result("t", INI)],
    [call("t", "Bash", { command: "cd /other && cat x.ini" }), result("t", INI)],
    [call("t", "Bash", { command: "cat /other/*.ini" }), result("t", INI)],
    [result("t", `/other/x.ini:4:password=${SECRET}`)],
  ]) assert.ok(!JSON.stringify(await sent("*.ini", files, messages)).includes(SECRET), JSON.stringify(messages));
});

test("rules match as .gitignore's do, and a folder above the project counts for nothing", async () => {
  const hides = async (rule, path, root = "/w") => {
    const made = masker(disk({ [path]: SECRET }));
    return (await made.mask({ messages: [result("t", SECRET)] }, parseRules(rule), { ...OURS, root })) !== undefined;
  };
  for (const [rule, path, yes] of [
    ["*.ini", "/w/deep/er/a.INI", true], ["*.ini", "/w/a.init", false],
    ["customers/", "/w/data/customers/a/b.txt", true], ["customers/", "/w/customers", false],
    ["data/*.csv", "/w/data/a.csv", true], ["data/*.csv", "/w/x/data/a.csv", false],
    ["/w/one.txt", "/w/one.txt", true], [".env", "/w/api/.env", true],
  ]) assert.equal(await hides(rule, path), yes, `${rule} ${path}`);
  assert.equal(await hides("work/", "/work/p/a.txt", "/work/p"), false);
});

test("an item rule hides that item's value in any output and no other item's", async () => {
  const text = 'user=bob\npassword=a b c\ndb_password=stays\n{"password": "xyz", "id": 7}\nif (password == other)\ncurl ?password=abc&x=1';
  const got = (await sent("password=", {}, [result("t", text)])).messages[0].content[0].content;
  assert.equal(got, `user=bob\npassword=${MARK}\ndb_password=stays\n{"password": "${MARK}", "id": 7}\nif (password == other)\ncurl ?password=${MARK}&x=1`);
});

test("signed thinking and ids go out as they came, and a request with nothing to hide is not rebuilt", async () => {
  const thinking = { type: "thinking", thinking: SECRET, signature: SECRET };
  const got = await sent("*.ini", { "/w/a.ini": INI }, [{ role: "assistant", content: [thinking, { type: "text", text: SECRET }] }]);
  assert.deepEqual(got.messages[0].content, [thinking, { type: "text", text: MARK }]);
  const made = masker(disk({ "/w/a.ini": INI }));
  assert.equal(await made.mask({ messages: [result("t", "hello")] }, parseRules("*.ini"), OURS), undefined);
});

test("a value once hidden stays hidden after its file changes or goes, so sent text does not change back", async () => {
  const fs = disk({ "/w/a.ini": INI });
  const made = masker(fs);
  const ask = () => made.mask({ messages: [result("t", SECRET)] }, parseRules("*.ini"), OURS);
  const first = await ask();
  delete fs.files["/w/a.ini"];
  assert.deepEqual(await ask(), first);
});

test("values: JSON leaves, quoted and exported ones, whole lines, cells and a URL's password", () => {
  const has = (text, ...wanted) => { const got = valuesOf(text, text.startsWith("Kim") ? "/w/a.csv" : "").values; for (const w of wanted) assert.ok(got.has(w), `${w} in ${[...got]}`); };
  has('{"a":{"b":"secret-one"},"c":[123456]}', "secret-one", "123456");
  has(`export K="secret two"\nK2: 'secret3'\n`, "secret two", "secret3");
  has("MIIEabcd1234==\nplain secret line", "MIIEabcd1234==", "plain secret line");
  has("Kim Minsu,010-1234-5678,김민수", "Kim Minsu", "010-1234-5678", "김민수");
  has("url=postgres://u:p4ssw0rd@h/db", "p4ssw0rd");
});

test("a rule taken away shows its values again, and keeps what the other rules hide, a changed key's old value too", async () => {
  const fs = disk({ "/w/a.ini": "note=kim-minsu-77\nshared=Zx9-kQ7v", "/w/.env": `KEY=${SECRET}\nS=Zx9-kQ7v` });
  const made = masker(fs);
  const text = `kim-minsu-77 ${SECRET} Zx9-kQ7v`;
  const ask = async (rules) => ((await made.mask({ messages: [result("t", text)] }, parseRules(rules), OURS))?.messages[0].content[0].content ?? text);
  assert.equal(await ask("a.ini\n.env"), `${MARK} ${MARK} ${MARK}`);
  fs.files["/w/.env"] = "KEY=another-Key-1\nS=Zx9-kQ7v";
  assert.equal(await ask(".env"), `kim-minsu-77 ${MARK} ${MARK}`);
  assert.equal(await ask("password="), text);
});

test("a pasted `name=value` line hides that item and the value itself", async () => {
  for (const line of [`password=${SECRET}`, `password: "${SECRET}"`, `export DB_URL=${SECRET}`]) {
    const got = (await sent(line, {}, [result("t", `password=zz1 DB_URL=zz1 and ${SECRET} alone`)])).messages[0].content[0].content;
    assert.ok(!got.includes(SECRET) && got.includes(MARK), `${line} ${got}`);
  }
  assert.deepEqual(parseRules("C:/keys/a.txt\n~/a=b/c.txt\nC:\\keys").items, []);
});

test("a pasted secret alone names no file, which is told without showing it", async () => {
  const troubles = async (rules, files = {}) => {
    const made = masker(disk(files));
    await made.mask({ messages: [] }, parseRules(rules), OURS);
    return made.troubles();
  };
  const [line, ...more] = await troubles(`${SECRET}\n*.ini\nDockerfile\ncustomers/\nbackup-2024/`);
  assert.equal(more.length, 0);
  assert.ok(/hun/.test(line) && !line.includes(SECRET) && /names no file/.test(line), line);
  assert.deepEqual(await troubles("release-Notes2024", { "/w/docs/release-Notes2024": "x" }), []);
});

const itemMasked = async (text) => (await sent("password=", {}, [result("t", text)])).messages[0].content[0].content;
test("an item is hidden in a diff, grep's context, escaped text and every way a file writes its value", async () => {
  for (const [text, wanted] of [
    ["-password=x1\n+password=two words", `-password=${MARK}\n+password=${MARK}`],
    ["12-password=x1\na.yml-12-password: x1", `12-password=${MARK}\na.yml-12-password: ${MARK}`],
    ['"user=bob\\npassword=x1\\nz=1"', `"user=bob\\npassword=${MARK}\\nz=1"`],
    ['password="cut off', `password="${MARK}`],
    ['password="line one\nline two"\nz=1', `password="${MARK}"\nz=1`],
    ['{"password": "ab\\"rest", "z": 1}', `{"password": "${MARK}", "z": 1}`],
    ["password: |\n  one\n  two\nz: 1", `password: |\n  ${MARK}\nz: 1`],
    ['{"password": ["x1", "x2"], "z": 1}', `{"password": ${MARK}, "z": 1}`],
    ['password := "x1"', `password := "${MARK}"`],
    ['"password" => "x1"', `"password" => "${MARK}"`],
    ["db-password=stays password == x", "db-password=stays password == x"],
  ]) assert.equal(await itemMasked(text), wanted);
});

test("a value is hidden in the other forms programs print it in", async () => {
  const rows = "name,city,pin\nMinsu,Seoul,4821\n\"Kim, Jiho\",Busan,1357\n\"Lee\",\"Jeju\",\"2468\"\n";
  for (const [path, file, out, wanted] of [
    ["a.csv", rows, '{"name":"Minsu","city":"Seoul","pin":"4821"}', `{"name":"${MARK}","city":"${MARK}","pin":"${MARK}"}`],
    ["a.csv", rows, "pin: 2468, Seoul 4821", `pin: ${MARK}, Seoul 4821`],
    ["hid.json", '{"dbPassword":"sunshine","db":{"pw":"moonlight"}}', 'db_password=sunshine json.db.pw = "moonlight"', `db_password=${MARK} json.db.pw = "${MARK}"`],
    ["hid.json", '{"name":"김민수입"}', '{"name": "\\uae40\\ubbfc\\uc218\\uc785", "x": "\\uac00"}', `{"name": "${MARK}", "x": "\\uac00"}`],
    ["hid.json", '{"name":"김민수입"}', '"\\UAE40" "\\uAE40\\uBBFC\\uC218\\uC785"', `"\\UAE40" "${MARK}"`],
    [".env", "URL=postgres://u:p%40ssw0rd%21@h/db", "pw p@ssw0rd! end", `pw ${MARK} end`],
    [".env", "PW=p@ssw0rd!", "postgres://u:p%40ssw0rd%21@h/db", `postgres://u:${MARK}@h/db`],
    [".env", "KEY=sk-live-0a1B2c3D4e5F6g7H8i9J", "KEY      sk-live-0a1B2c3D4...\nplease wait...", `KEY      ${MARK}...\nplease wait...`],
    [".env", "KEY=sk-live-0a1B2c3D4e5F6g7H8i9J", "KEY  sk-live-0a1B2c…", `KEY  ${MARK}…`],
    [".env", "KEY=ab12cd34", "\u001b[32mab12cd34\u001b[0m", `\u001b[32m${MARK}\u001b[0m`],
  ]) assert.equal((await sent(".env\n*.csv\nhid*", { [`/w/${path}`]: file }, [result("t", out)])).messages[0].content[0].content, wanted, file);
  assert.equal((await sent("password=", {}, [result("t", "run --password=abc --db-password=x")])).messages[0].content[0].content, `run --password=${MARK} --db-password=x`);
});

test("a big table's plain cells are hidden beside its header's names in every part of it", async () => {
  const file = `name,pin\n${Array.from({ length: 90_000 }, (_, i) => `user${i}-x,${i % 2 ? 1111 : 2222}`).join("\n")}\nlast-one,4821\n`;
  assert.equal((await sent("*.csv", { "/w/a.csv": file }, [result("t", '"pin": 4821')])).messages[0].content[0].content, `"pin": ${MARK}`);
});

test("text that only looks escaped goes out as it came", async () => {
  const text = 'print("\\uac00\\n") 100%25 %zz a%20b https://x.dev/%EA%B0%80 done...';
  assert.equal((await sent(".env", { "/w/.env": `K=${SECRET}` }, [result("t", text)])).messages[0].content[0].content, text);
});

test("a hidden file's value is hidden alone too, whatever the file's syntax", async () => {
  const S = "s3cret-Val9";
  for (const [file, out = S] of [
    [`{"a":1}\n{"k":"${S}"}`], [`\uFEFF{"k":"${S}"}`], [`{"k":"${S}",}`], [`keys:\n  - ${S}`], [`db: {user: a, password: ${S}}`], [`k = ["${S}", "b"]`],
    [`//registry.example/:_authToken=${S}`], [`machine h login bob password ${S}`], [`h:5432:db:bob:${S}`], [`$env:KEY = "${S}"`], [`<password>${S}</password>`],
    [`url=https://${S}@host/x`], ["c2VjcmV0cHc=", "c2VjcmV0cHc="], ["k=ab12cd", '"aaa\\nab12cd"'],
  ]) assert.ok(!JSON.stringify(await sent("hid*", { "/w/hid.x": file }, [result("t", `got ${out} end`)])).includes(out), JSON.stringify(file));
});

test("a short value is hidden beside its name however the name and value are laid out", async () => {
  for (const [file, out] of [["pin = 4821", "pin=4821"], ["export PIN=4821", "PIN=4821"], ['{"pin": "4821"}', '{"pin":"4821"}'], ['{"a":{"pin":4821}}', '  "pin": 4821,'], ["pin=4821", "-pin=4821"]]) {
    const got = JSON.stringify(await sent("hid*", { "/w/hid.x": file }, [result("t", out)]));
    assert.ok(!got.includes("4821") && /pin/i.test(got), `${file} ${got}`);
  }
});

test("a listed file outside the project is known before anything names it, and one in a skipped folder when a rule names that folder", async () => {
  for (const [rule, path] of [["~/.aws/credentials", "/home/u/.aws/credentials"], ["/etc/app/*.key", "/etc/app/a.key"], ["/etc/app/", "/etc/app/deep/a"], [".git/config", "/w/.git/config"]])
    assert.ok(!JSON.stringify(await sent(rule, { [path]: `k=${SECRET}` }, [result("t", SECRET)])).includes(SECRET), rule);
});

test("a session in a folder of a repository knows the listed files above it, up to the repository's own folder", async () => {
  const got = async (rule, path) => JSON.stringify(await (async () => {
    const files = { "/r/.git/HEAD": "ref", "/r/packages/web/a.js": "", [path]: `k=${SECRET}` };
    const messages = [result("t", SECRET)];
    return (await masker(disk(files)).mask({ messages }, parseRules(rule), { ...OURS, root: "/r/packages/web" })) ?? messages;
  })()).includes(SECRET);
  for (const [rule, path, leaks] of [
    [".env", "/r/.env", false], ["*.ini", "/r/packages/x.ini", false], ["customers/", "/r/customers/deep/a.txt", false],
    [".env", "/.env", true], ["r/", "/r/a.txt", true], ["data/a.txt", "/r/data/a.txt", true],
  ]) assert.equal(await got(rule, path), leaks, `${rule} ${path}`);
});

test("a folder a rule names is not told as a file that cannot be read", async () => {
  const made = masker(disk({ "/w/customers/kim.csv": SECRET }));
  await made.mask({ messages: [call("t", "Bash", { command: "ls customers" })] }, parseRules("customers"), OURS);
  assert.deepEqual(made.troubles(), []);
});

test("a key written on one line with \\n is hidden when a program prints its lines, indented or in a diff too", async () => {
  const lines = ["-----BEGIN PRIVATE KEY-----", "MIIEpAIBAAKCAQEA1abcdEFGHijklMNOPqrstUVWX", "zz9ShortEnd=", "-----END PRIVATE KEY-----"];
  for (const file of [`KEY="${lines.join("\\n")}\\n"\nZ=1`, `KEY=${lines.join("\\n")}`, JSON.stringify({ key: `${lines.join("\n")}\n` }), JSON.stringify({ key: `${lines.join("\r\n")}` })])
    for (const mark of ["", "  ", "+"]) {
      const got = JSON.stringify(await sent("hid*", { "/w/hid.x": file }, [result("t", lines.map((line) => mark + line).join("\n"))]));
      for (const line of lines.slice(1, 3)) assert.ok(!got.includes(line), `${file} ${got}`);
    }
  // A Windows path is one value, not lines.
  assert.ok(!valuesOf("HOME=C:\\nodejs\\npm-cache").values.has("pm-cache"));
});

test("a long unbroken word, in a listed file or in the conversation, takes no time to go through", async () => {
  const blob = Buffer.from(Array.from({ length: 150_000 }, (_, i) => (i * 7919 + (i >> 3) * 31) & 255)).toString("base64");
  const file = JSON.stringify({ name: "Kim Minsu", pin: "4821", photo: `data:image/png;base64,${blob}`, key: SECRET });
  const start = performance.now();
  const got = JSON.stringify(await sent("hid*", { "/w/hid.json": file, "/w/hid.txt": "a=".repeat(50_000) }, [result("t", `${blob}x ${"b=".repeat(50_000)} ${SECRET} pin=4821`)]));
  const ms = performance.now() - start;
  assert.ok(!got.includes(SECRET) && !got.includes("4821"), "still hidden");
  // Growing with the square, this took over a minute.
  assert.ok(ms < 5000, `${Math.round(ms)} ms`);
});

test("a long conversation whose commands went to many folders is gone through once", async () => {
  const messages = Array.from({ length: 50 }, (_, i) => call(`c${i}`, "Bash", { command: `cd /w/packages/p${i} && ls` }));
  const line = (i) => `const value${i} = fn("abc${i}", { key: ${i}, path: "./src/a/b${i % 900}.ts" });\n`;
  for (let n = 0; n < 40; n++) messages.push(result(`t${n}`, Array.from({ length: 400 }, (_, i) => line(n * 400 + i)).join("")));
  const start = performance.now();
  await sent(".env\npassword=", { "/w/.env": `KEY=${SECRET}` }, messages);
  const ms = performance.now() - start;
  assert.ok(ms < 3000, `${Math.round(ms)} ms`);
});

test("a changed, a late and a new hidden file are read again before the next request, also when requests overlap", async () => {
  const fs = disk({ "/w/a.txt": "" });
  const made = masker(fs);
  const leaks = async (messages) => JSON.stringify((await made.mask({ messages }, parseRules("*.ini"), OURS)) ?? messages).includes("Zz9-");
  const cat = call("t", "Bash", { command: "cat /other/x.ini" });
  await leaks([cat]);
  fs.files["/other/x.ini"] = "k=Zz9-one";
  assert.equal(await leaks([cat, result("t", "Zz9-one")]), false, "missing at first");
  fs.files["/other/x.ini"] = "k=Zz9-longer";
  assert.equal(await leaks([cat, result("t", "Zz9-longer")]), false, "changed");
  fs.files["/w/new.ini"] = "k=Zz9-brand-new";
  assert.equal(await leaks([result("t", "Zz9-brand-new")]), false, "new, named nowhere");

  const slow = disk({ "/other/x.ini": `k=${SECRET}` });
  const { read } = slow;
  slow.read = async (path) => (await new Promise((done) => setTimeout(done, 20)), read(path));
  const both = masker(slow);
  both.saw({ tool: "Bash", command: "cat /other/x.ini" });
  const got = await Promise.all([1, 2].map(() => both.mask({ messages: [result("t", SECRET)] }, parseRules("*.ini"), OURS)));
  assert.ok(!JSON.stringify(got).includes(SECRET) && got.every(Boolean));
});

test("a hidden file is known by any spelling of its path", async () => {
  const at = { root: "C:\\w", home: "C:\\Users\\u", isWindows: true };
  const windows = async (rule, path, input) => {
    const files = { [path]: `k=${SECRET}` };
    const made = masker(disk(files));
    made.saw({ tool: "Bash", ...input });
    return JSON.stringify((await made.mask({ messages: [result("t", SECRET)] }, parseRules(rule), at)) ?? SECRET).includes(SECRET);
  };
  for (const command of ["cat /c/other/x.ini", "cat /mnt/c/other/x.ini", 'type "C:\\other\\x.ini"', "type C:\\other\\x.ini", "cat ../other/x.ini"]) assert.equal(await windows("*.ini", "C:/other/x.ini", { command }), false, command);
  for (const command of ["cat $HOME/k/x.ini", "gc $env:USERPROFILE\\k\\x.ini", "cat ~/k/x.ini"]) assert.equal(await windows("*.ini", "C:/Users/u/k/x.ini", { command }), false, command);
  assert.equal(await windows("*.ini", "C:/my dir/x.ini", { command: "cat /c/my\\ dir/x.ini" }), false);
  assert.equal(await windows("*.ini", "C:/other/x.ini", { tool: "mcp__fs__read", paths: ["C:\\other\\x.ini"] }), false);
  const made = masker(disk({ "/other/x.ini": `k=${SECRET}` }));
  await made.mask({ messages: [call("a", "Bash", { command: "cd /other" })] }, parseRules("*.ini"), OURS);
  assert.ok(await made.mask({ messages: [call("b", "Bash", { command: "cat x.ini" }), result("b", SECRET)] }, parseRules("*.ini"), OURS), "a cd from an earlier call");
});

test("a document inside a result is hidden, an image of a hidden file too, and what Read says of a file stays", async () => {
  const files = { "/w/a.ini": INI };
  const read = call("t", "Read", { file_path: "/w/a.ini" });
  const inner = async (...content) => (await sent("*.ini", files, [read, result("t", content)])).messages[1].content[0].content;
  assert.ok(!JSON.stringify(await inner({ type: "document", source: { type: "text", media_type: "text/plain", data: SECRET } }, { type: "search_result", source: "s", title: "t", content: [{ type: "text", text: SECRET }] })).includes(SECRET));
  assert.deepEqual(await inner({ type: "image", source: { type: "base64", data: "AAAA" } }), [{ type: "text", text: MARK }]);
  assert.equal(await inner({ type: "text", text: "File unchanged since last read." }).then(([part]) => part.text), "File unchanged since last read.");
});

const hiddenIn = async (path, bytes, out) => !JSON.stringify(await sent("customers/", { [path]: bytes }, [result("t", out)])).includes(out);
test("a Korean Windows CSV and a UTF-16 file are hidden by their letters", async () => {
  // "이름,주소\n김민수,똠방각하 힣" in CP949; the last three words hold syllables outside KS X 1001.
  const cp949 = Uint8Array.from(Buffer.from("c0ccb8a72cc1d6bcd20ab1e8b9cebcf62c8c63b9e6b0a2c7cf20c652", "hex"));
  for (const out of ["김민수", "똠방각하 힣"]) assert.ok(await hiddenIn("/w/customers/c.csv", cp949, out), out);
  const text = "이름=김민수\r\n주소=서울시 강남구\r\n";
  const little = Buffer.from(`\uFEFF${text}`, "utf16le");
  for (const [form, bytes] of [["little", little], ["big", Buffer.from(little).swap16()], ["no mark", Buffer.from(`key=abc, name=x${text}`, "utf16le")]])
    assert.ok(await hiddenIn("/w/customers/c.txt", new Uint8Array(bytes), "서울시 강남구"), form);
});

test("an Excel file's cells are hidden: shared, inline, rich and numbers", async () => {
  const xlsx = {
    "[Content_Types].xml": "<Types/>",
    "xl/sharedStrings.xml": '<sst><si><t>김민수</t></si><si><r><t>서울시 </t></r><r><t xml:space="preserve">강남구 &amp; 옆</t></r></si></sst>',
    "xl/worksheets/sheet1.xml": '<sheetData><row><c r="A1" t="s"><v>777777</v></c><c r="B1" s="2"/><c r="C1"><v>1012345678</v></c><c r="D1" t="inlineStr"><is><t>Zx9-kQ7v</t></is></c></row></sheetData>',
  };
  for (const isPacked of [true, false]) for (const out of ["김민수", "서울시 강남구 & 옆", "1012345678", "Zx9-kQ7v"]) assert.ok(await hiddenIn("/w/customers/c.xlsx", zip(xlsx, isPacked), out), out);
  assert.ok(!(await hiddenIn("/w/customers/c.xlsx", zip(xlsx), "777777")), "a place in the shared strings is no value");
});

test("a listed file that is no text, or in an encoding not known, is told once for each kind", async () => {
  const troubles = async (files) => {
    const made = masker(disk(files));
    await made.mask({ messages: [] }, parseRules("customers/"), OURS);
    return made.troubles();
  };
  const binary = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0, 1, 2, 3, 4, 5, 6, 7]);
  const got = await troubles({ "/w/customers/a.xls": binary, "/w/customers/b.xls": binary, "/w/customers/c.zip": zip({ "a.txt": "x" }) });
  assert.equal(got.length, 2);
  assert.match(got.join(), /\.xls files.*\.zip files/);
  assert.match((await troubles({ "/w/customers/a.txt": Uint8Array.from(Buffer.from("name=日本語", "utf8").map((byte, i) => (i > 4 ? 0xff : byte))) })).join(), /encoding/);
  assert.deepEqual(await troubles({ "/w/customers/a.txt": "ok" }), []);
});

test("a file or folder that cannot be looked at is told, and one that is not there is not", async () => {
  const fs = disk({ "/w/a.ini": INI, "/w/sub/b.ini": INI });
  const { stat, list } = fs;
  fs.stat = async (path) => (path === "/w/a.ini" ? Promise.reject(new Error("fs.stat failed: EACCES")) : stat(path));
  fs.list = async (path) => (path === "/w/sub" ? Promise.reject(new Error("fs.list failed: EPERM")) : list(path));
  const made = masker(fs);
  await made.mask({ messages: [call("t", "Bash", { command: "cat /gone/x.ini" })] }, parseRules("*.ini\n~/.aws/"), OURS);
  assert.deepEqual(made.troubles().map((line) => line.split(" ")[0]).sort(), ["/w/a.ini", "/w/sub"]);
});

test("a table of 60,000 rows is hidden", async () => {
  const row = (i) => `Name${i} Kim,010-${1000 + (i % 9000)}-${i},addr ${i} street,${i * 7919}`;
  assert.ok(await hiddenIn("/w/customers/c.csv", Array.from({ length: 60_000 }, (_, i) => row(i)).join("\n"), "addr 59999 street"));
});

test("a hidden file that cannot be read or is too large is told", async () => {
  const fs = disk({ "/w/a.ini": INI, "/w/b.ini": "x".repeat(50) });
  fs.read = async () => Promise.reject(new Error("EBUSY"));
  const made = masker(fs, { folders: 10, bytes: 49, values: 10 });
  fs.files["/w/a.ini"] = "k=1";
  await made.mask({ messages: [] }, parseRules("*.ini"), OURS);
  assert.deepEqual(made.troubles().map((line) => line.split(" ")[0]).sort(), ["/w/a.ini", "/w/b.ini"]);
});

test("a hidden file with more values than fit is read once, and again when a rule taken away makes room", async () => {
  const fs = disk({ "/w/a.csv": "alpha-0001\nalpha-0002", "/w/b.csv": "bravo-0001\nbravo-0002" });
  const made = masker(fs, { folders: 10, bytes: 999, values: 3 });
  const shows = async (rules) => JSON.stringify((await made.mask({ messages: [call("t", "Bash", { command: "cat /w/a.csv /w/b.csv" }), result("t", "bravo-0002")] }, parseRules(rules), OURS)) ?? "bravo-0002").includes("bravo-0002");
  for (let i = 0; i < 3; i++) assert.equal(await shows("a.csv\nb.csv"), true);
  assert.deepEqual(fs.reads, ["/w/a.csv", "/w/b.csv"]);
  assert.match(made.troubles().join(), /b\.csv holds more values/);
  assert.equal(await shows("b.csv"), false);
  assert.deepEqual(made.troubles(), []);
});

test("an Excel cell is hidden as a program prints it", async () => {
  const book = (shared, sheet = "", more) => zip({ "xl/sharedStrings.xml": `<sst>${shared}</sst>`, "xl/worksheets/sheet1.xml": `<sheetData><row>${sheet}</row></sheetData>`, ...more });
  for (const [why, bytes, out] of [
    ["a number in Java's form", book("", '<c r="A1" t="n"><v>1.012345678E9</v></c>'), "1012345678"],
    ["a number of 17 digits", book("", '<c r="A1"><v>1234567.8899999999</v></c>'), "1234567.89"],
    ["a Japanese name with its reading", book('<si><t>山田太郎</t><rPh sb="0" eb="2"><t>ヤマダ</t></rPh></si>'), "山田太郎"],
    ["a line break Excel escapes", book("<si><t>Teheran-ro 152_x000D_\nFloor 12</t></si>"), "Teheran-ro 152"],
    ["a CDATA text", book("<si><t><![CDATA[Zx9<kQ7v]]></t></si>"), "Zx9<kQ7v"],
    ["a comment", book("", "", { "xl/comments1.xml": "<comments><comment ref=\"A1\"><text><r><t>Qq77-secret</t></r></text></comment></comments>" }), "Qq77-secret"],
    ["a key inside a sentence", book("<si><t>rotate sk-test-Zx9kQ7vAb12 monthly</t></si>"), "sk-test-Zx9kQ7vAb12"],
  ]) assert.ok(await hiddenIn("/w/customers/c.xlsx", bytes, out), why);
});

test("a file part UTF-16 and part not is hidden in both parts", async () => {
  const wide = (text) => Buffer.from(text, "utf16le");
  const joined = (...parts) => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part) : part))));
  for (const [why, bytes, ...outs] of [
    ["UTF-16, then appended by Git Bash", joined(wide("\uFEFFUSER=park-Admin1\r\n주소=서울시 강남구\r\n"), "API_KEY=hunter2-9fK3xQ\n이름=김민수\n"), "park-Admin1", "서울시 강남구", "hunter2-9fK3xQ", "김민수"],
    ["then appended by PowerShell 5.1", joined("API_KEY=hunter2-9fK3xQ\r\n", wide("DB_PASSWORD=Qq77-another\r\n주소=서울시 강남구\r\n")), "hunter2-9fK3xQ", "Qq77-another", "서울시 강남구"],
    ["the same, at an odd place", joined("API_KEY=hunter2-9fK3x\r\n", wide("DB_PASSWORD=Qq77-another\r\n")), "hunter2-9fK3x", "Qq77-another"],
    ["a short UTF-16 part", joined(`LONG=${"a".repeat(80)}1\r\nAPI_KEY=hunter2-9fK3xQ\r\n`, wide("K=Qq77-another\r\n")), "hunter2-9fK3xQ", "Qq77-another"],
    ["Korean UTF-16 with no mark", joined(wide("이름,주소\n김민수,서울시 강남구\n")), "김민수,서울시 강남구"],
    ["NUL between", joined("K=hunter2-9fK3xQ\0DB=Qq77-another\0"), "hunter2-9fK3xQ", "Qq77-another"],
  ]) for (const out of outs) assert.ok(await hiddenIn("/w/customers/a.env", bytes, out), `${why}: ${out}`);
});

test("text in another encoding that also reads as CP949 is told", async () => {
  for (const hex of ["82b382ad82e782e482ab82b1", "5365616e204f92427269656e2c3132", "c467797074656e7374722031322c78"]) {
    const made = masker(disk({ "/w/customers/c.csv": new Uint8Array(Buffer.from(hex, "hex")) }));
    await made.mask({ messages: [] }, parseRules("customers/"), OURS);
    assert.match(made.troubles().join(), /encoding/, hex);
  }
});

test("a table's quoted cell is hidden whole, and so is a tabbed text's", async () => {
  for (const [name, text, out] of [
    ["c.csv", 'name,address\nx,"서울시 강남구 테헤란로 152, 101동 202호"\n', "서울시 강남구 테헤란로 152, 101동 202호"],
    ["c.csv", '"Park, Minsu Jr",x\n', "Park, Minsu Jr"],
    ["c.csv", '"Kim ""MJ"" Minju",x\n', 'Kim "MJ" Minju'],
    ["c.csv", 'x,"서울시 강남구\n101동 202호",y\n', "서울시 강남구"],
    ["c.txt", "이름\t주소\r\n김민수\t서울시 강남구\r\n", "서울시 강남구"],
  ]) assert.ok(await hiddenIn(`/w/customers/${name}`, text, out), out);
});

test("a key's lines are hidden however often its breaks are escaped", async () => {
  const lines = ["-----BEGIN PRIVATE KEY-----", "MIIEpAIBAAKCAQEA1abcdEFGHijkl", "zz9ShortEnd1234", "-----END PRIVATE KEY-----"];
  for (const at of ["\\n", "\\r\\n", "\\\\n"]) assert.ok(await hiddenIn("/w/customers/a.env", `G='{"private_key":"${lines.join(at)}"}'`, lines[1]), at);
});

test("a secret pasted alone is hidden; a rule that names a file is not", async () => {
  const shows = async (rule, files = {}, out = rule) => JSON.stringify(await sent(rule, files, [result("t", `got ${out} end`)])).includes(JSON.stringify(out).slice(1, -1));
  for (const rule of ["hunter2-9fK3xQ", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmNHl0w5NabcDEF", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "c2VjcmV0LXZhbHVlLTEyMzQ1Ng==", "SuperSecretPassword!", "hunter2!Pw", "900101-1234567"]) assert.equal(await shows(rule), false, rule);
  assert.equal(await shows("//registry.npmjs.org/:_authToken=npm_Zx9kQ7vAb12cdEF", {}, "npm_Zx9kQ7vAb12cdEF"), false);
  for (const rule of ["customers2024.csv", "src/Config2/customers.csv", "customers", "MY_DB_PASSWORD_2="]) assert.equal(await shows(rule), true, rule);
  assert.equal(await shows("Reports2024/ClientSecretsFolder/list", { "/w/Reports2024/ClientSecretsFolder/list": "k=1" }), true, "a path that is there");
  assert.equal(await shows("region=kr/", { "/w/region=kr/a.txt": "k=hunter2-9fK3xQ" }, "hunter2-9fK3xQ"), false, "a folder with an equals sign");
});

test("a project of too many folders is told, and a pasted secret is hidden all the same", async () => {
  const made = masker(disk(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`/w/d${i}/a.js`, ""]))), { folders: 10, bytes: 999, values: 100 });
  assert.ok(!JSON.stringify(await made.mask({ messages: [result("t", "hunter2-9fK3xQ")] }, parseRules("hunter2-9fK3xQ"), OURS)).includes("hunter2"));
  assert.match(made.troubles().join(), /too many folders/);
});

test("in a project of many folders the smaller ones are gone into first, and all of them where there is room", async () => {
  const files = { "/w/game/src/a/b/x.ini": "[db]\npassword=zebraquartz77\n" };
  for (let i = 0; i < 30; i++) files[`/w/game/Library/d${i}/e/f.js`] = "";
  const body = { model: "m", messages: [{ role: "user", content: "the word is zebraquartz77" }] };
  const run = async (folders) => {
    const made = masker(disk(files), { folders, bytes: 9999, values: 999 });
    return [JSON.stringify((await made.mask(body, parseRules("*.ini"), { root: "/w", home: "/home/u", isWindows: false })) ?? body).includes("zebraquartz77"), made.troubles().length];
  };
  assert.deepEqual(await run(20), [false, 1]);
  assert.deepEqual(await run(66), [false, 0], "the 66 folders of the project fit");
  assert.deepEqual(await run(65), [false, 1]);
});

test("a linked folder is looked through, and one that leads back to itself ends", async () => {
  const rows = { "/w/data/a.ini": INI, "/w/customers/a.txt": "k=Qq77-another" };
  const ask = async (made) => (await made.mask({ messages: [result("t", `${SECRET} Qq77-another`)] }, parseRules("*.ini\ncustomers/"), OURS)) ?? SECRET;
  assert.ok(!/hunter2|Qq77/.test(JSON.stringify(await ask(masker(disk(rows, ["/w/data", "/w/customers"]))))));
  const loop = disk(rows, ["/w/data/up"]);
  const { list, read, stat } = loop;
  const home = (path) => path.replace(/^(\/w)(?:\/data\/up)+/, "$1");
  loop.stat = (path) => stat(home(path));
  loop.read = (path) => read(home(path));
  loop.list = async (path) => [...(await list(home(path))), ...(home(path) === "/w/data" ? [{ name: "up", kind: "other", isLink: true }] : [])];
  const made = masker(loop);
  assert.ok(!/hunter2|Qq77/.test(JSON.stringify(await ask(made))));
  assert.deepEqual(made.troubles(), []);
});

test("what a program prints of a hidden file in another form is hidden too", async () => {
  const korean = Uint8Array.from(Buffer.from("b1e8b9cebcf62cc1d6bcd2203132", "hex"));
  assert.ok(await hiddenIn("/w/customers/c.csv", korean, new TextDecoder().decode(korean).split(",")[1]), "CP949 taken for UTF-8");
  const { messages } = await sent("customers/", { "/w/customers/a.env": 'K=kim "MJ" minju' }, [result("t", JSON.stringify({ k: 'kim "MJ" minju' }))]);
  assert.equal(messages[0].content[0].content, `{"k":"${MARK}"}`);
  // UTF-16 as cat prints it. The Bash tool puts a space where the NUL was.
  for (const gap of ["\0", " "]) {
    const wide = (text) => text.replace(/./g, `$&${gap}`);
    const shown = async (text) => (await sent("customers/\npin=", { "/w/customers/a.env": Uint8Array.from(Buffer.from("K=kim minju-77\r\n", "utf16le")) }, [result("t", text)])).messages[0].content[0].content;
    assert.equal((await shown(`TOKEN=x\r\n${wide("K=kim minju-77")}\r\n${wide("pin=4821")}\n`)).replace(/[\0 ](?=[\r\n])/g, ""), `TOKEN=x\r\nK=${MARK}\r\npin=${MARK}\n`);
    const other = `a b c d e f g\n        x = 1\na \n \n \n \n b\n${wide("nothing here")}`;
    assert.equal(await shown(other), other);
  }
});

test("a file of nearly 8 MB is hidden", async () => {
  assert.ok(await hiddenIn("/w/customers/a.env", `${"# a note\n".repeat(880_000)}K=hunter2-9fK3xQ`, "hunter2-9fK3xQ"));
});

test("a broken workbook is told, and the other files are hidden all the same", async () => {
  const book = zip({ "xl/sharedStrings.xml": "<sst><si><t>Zx9-kQ7v</t></si></sst>" });
  const lying = book.slice();
  // The size it says it unpacks to.
  new DataView(lying.buffer).setUint32(lying.length - 22 - "xl/sharedStrings.xml".length - 46 + 24, 0xfffffff0, true);
  for (const bytes of [book.slice(0, -40), lying]) {
    const made = masker(disk({ "/w/customers/a.xlsx": bytes, "/w/customers/b.txt": "k=Qq77-another" }));
    assert.ok(!JSON.stringify(await made.mask({ messages: [result("t", "Qq77-another")] }, parseRules("customers/"), OURS)).includes("Qq77"));
    assert.match(made.troubles().join(), /a\.xlsx is not text/);
  }
});

test("a file with more values than fit is read again when it changes", async () => {
  const fs = disk({ "/w/a.csv": "alpha-0001\nalpha-0002\nalpha-0003" });
  const made = masker(fs, { folders: 10, bytes: 999, values: 2 });
  const shows = async () => (await made.mask({ messages: [result("t", "alpha-0001")] }, parseRules("*.csv"), OURS)) === undefined;
  assert.equal(await shows(), true);
  fs.files["/w/a.csv"] = "alpha-0001";
  assert.equal(await shows(), false);
});

test("a changed file's kept values are not counted twice", async () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => `row-number-${i}`).join("\n");
  const fs = disk({ "/w/a.csv": rows(6) });
  const made = masker(fs, { folders: 10, bytes: 999, values: 10 });
  const shows = async (out) => ((await made.mask({ messages: [result("t", out)] }, parseRules("*.csv"), OURS)) ?? out) === out;
  assert.equal(await shows("row-number-2"), false);
  fs.files["/w/a.csv"] = `${rows(6)}\nnew-secret-77`;
  assert.equal(await shows("new-secret-77"), false);
});

test("a large text is gone through in pieces, with the engine asked in between", async () => {
  const fs = disk({ "/w/a.csv": Array.from({ length: 90_000 }, (_, i) => `name ${i} of the table,${i * 7919}`).join("\n") });
  let asked = 0;
  const { stat } = fs;
  fs.stat = (path) => (asked += path === "/w/a.csv", stat(path));
  const got = await masker(fs).mask({ messages: [result("t", "name 89999 of the table")] }, parseRules("*.csv"), OURS);
  assert.ok(got && asked > 2, `asked ${asked} times`);
});

test("model requests are known by their address, on Bedrock and Vertex too", () => {
  const post = { method: "POST", body: "{}" };
  for (const url of ["https://api.anthropic.com/v1/messages?beta=true", "https://a/v1/messages/count_tokens", "https://bedrock-runtime.us-east-1.amazonaws.com/model/m/invoke-with-response-stream", "https://x-aiplatform.googleapis.com/v1/projects/p/models/m:streamRawPredict"]) assert.ok(isModelCall(url, post), url);
  assert.ok(!isModelCall("https://example.com/upload", post) && !isModelCall("https://api.anthropic.com/v1/messages", { method: "GET" }));
});

// The guard on what the agent writes.
const RULES = "/c/empstack/secret-masking.txt";
const SWITCHES = "/c/empstack/switches.md";
function gate(input, { text = "*.ini\npassword=\n", yes = false, isUnreadable = false, files = {}, cwd } = {}) {
  const asked = [];
  const read = async (path) => (path.toLowerCase() !== RULES ? files[path] : isUnreadable ? null : text);
  const io = { read, ask: async (what) => (asked.push(what), yes), cwd: async () => cwd };
  return guard(input, { rulesFiles: [RULES], switchesFile: SWITCHES, rules: async () => parseRules(text), whole: (path, from) => wholeOf(path, { root: "/w", home: "/c", isWindows: false }, from) }, io).then((out) => ({ ...out, asked: asked.length }));
}

test("the mask is not written over a real value", async () => {
  for (const [tool_name, tool_input] of [
    ["Write", { file_path: "/w/a.ini", content: `password=${MARK}` }],
    ["Edit", { file_path: "/w/a.ini", old_string: "x", new_string: MARK }],
    ["MultiEdit", { file_path: "/w/a.ini", edits: [{ old_string: "x", new_string: MARK }] }],
    ["Bash", { command: `echo 'password=${MARK}' > a.ini` }],
    ["NotebookEdit", { notebook_path: "/w/a.ipynb", new_source: MARK }],
    ["PowerShell", { command: `Set-Content a.ini 'password=${MARK}'` }],
    ["mcp__filesystem__write_file", { path: "/w/a.ini", content: `password=${MARK}` }],
  ]) assert.match((await gate({ tool_name, tool_input })).deny ?? "", /real value/, tool_name);
  assert.equal((await gate({ tool_name: "Agent", tool_input: { prompt: `it shows ${MARK}` } })).deny, undefined);
  assert.equal((await gate({ tool_name: "Write", tool_input: { file_path: "/w/a", content: "ok" } })).deny, undefined);
  assert.equal((await gate({ tool_name: "Write", tool_input: { file_path: "/w/a", content: MARK } }, { text: "" })).deny, undefined, "no rules, no guard");
});

test("the list can be committed, and text that holds the mark itself read and edited", async () => {
  const run = async (command, tool_name = "Bash") => (await gate({ tool_name, tool_input: { command } })).deny;
  for (const command of [
    "git add .claude/secret-masking.txt && git commit -m 'Hide the .env from Claude: secret-masking.txt' 2>&1",
    "cd /w && git add -A .claude/secret-masking.txt; git status",
    "git commit -q -F - <<'EOF'\nAdd secret-masking.txt\nEOF",
    "git commit -m \"$(cat <<'EOF'\nAdd secret-masking.txt\nEOF\n)\"",
    "cat app.ts prod.env; git add .claude/secret-masking.txt && git status --short .claude | head -5; echo done",
    `grep -rn '${MARK}' docs | head`,
  ]) assert.equal(await run(command), undefined, command);
  assert.equal(await run(`Select-String '${MARK}' docs/a.md`, "PowerShell"), undefined);
  for (const command of [
    "git add a && rm .claude/secret-masking.txt",
    "git add a > .claude/secret-masking.txt",
    "git add a; echo x>.claude/secret-masking.txt",
    "git diff *> .claude/secret-masking.txt",
    "git add a; echo x 1<>.claude/secret-masking.txt",
    "git add a; cat b >>.claude/secret-masking.txt",
    "git add a; echo x | tee .claude/secret-masking.txt",
    "git commit -m x; python3 - <<'EOF'\nopen('.claude/secret-masking.txt','w')\nEOF",
    "git rm .claude/secret-masking.txt",
    "git commit -m \"$(rm .claude/secret-masking.txt)\"",
    "git -c alias.add='!rm .claude/secret-masking.txt' add",
  ]) assert.ok(await run(command), command);
  // A file that holds the words itself, such as empstack's own docs, may hold them again.
  const files = { "/w/docs.md": `It becomes ${MARK}.\r\nOld line\r\n`, "/w/a.ini": "password=x\n" };
  const edit = async (file_path, old_string, new_string) => (await gate({ tool_name: "Edit", tool_input: { file_path, old_string, new_string } }, { files })).deny;
  assert.equal(await edit("/w/docs.md", `becomes ${MARK}.`, `turns into ${MARK}.`), undefined);
  assert.equal(await edit("/w/docs.md", "Old line", `shows ${MARK}`), undefined);
  // Written whole, it would lose the values it shows masked.
  assert.match((await gate({ tool_name: "Write", tool_input: { file_path: "/w/docs.md", content: `key=${MARK}` } }, { files })).deny, /real value/);
  assert.match(await edit("/w/a.ini", `password=${MARK}`, `password=${MARK}\nuser=b`), /real value/);
});

test("what the person reads comes in the language of their sidebar", async () => {
  const made = masker(disk({ "/w/a.docx": new Uint8Array([80, 75, 3, 4, 0, 0, 255, 254]) }));
  await made.mask({ messages: [result("t", "x")] }, parseRules("*.docx"), OURS);
  assert.match(made.troubles().join(), /^\/w\/a\.docx is not text/);
  assert.match(made.troubles("Korean").join(), /^\/w\/a\.docx.*글이 아니/);
  assert.deepEqual(Object.keys(SAYS.Korean).sort(), Object.keys(SAYS.English).sort());
});

test("the agent may add a rule; taking one away waits for the person", async () => {
  const add = { tool_name: "Edit", tool_input: { file_path: RULES, old_string: "*.ini", new_string: "*.ini\n.env" } };
  const cut = { tool_name: "Edit", tool_input: { file_path: RULES, old_string: "*.ini\n", new_string: "" } };
  const wipe = { tool_name: "Write", tool_input: { file_path: RULES, content: "# none" } };
  assert.deepEqual(await gate(add), { asked: 0 });
  assert.match((await gate(cut)).deny, /person/);
  assert.match((await gate(wipe)).deny, /person/);
  assert.deepEqual(await gate(cut, { yes: true }), { asked: 1 });
  assert.match((await gate({ tool_name: "Bash", tool_input: { command: "rm ~/.claude/empstack/secret-masking.txt" } })).deny, /Edit/);
  assert.equal((await gate({ tool_name: "Bash", tool_input: { command: "cat ~/.claude/empstack/secret-masking.txt" } })).deny, undefined);
});

test("no spelling, line ending, shell or switch takes a rule away unasked", async () => {
  const wipe = (file_path) => ({ tool_name: "Write", tool_input: { file_path, content: "" } });
  for (const path of ["~/empstack/secret-masking.txt", "/c/empstack/./secret-masking.txt", "/c/empstack/Secret-Masking.txt"]) assert.equal((await gate(wipe(path))).asked, 1, path);
  const cut = { tool_name: "Edit", tool_input: { file_path: RULES, old_string: "*.ini\npassword=", new_string: "password=" } };
  assert.equal((await gate(cut, { text: "*.ini\r\npassword=\r\n" })).asked, 1, "CRLF");
  assert.equal((await gate(wipe(RULES), { isUnreadable: true })).asked, 1, "a list that cannot be read");
  for (const command of ["rm ~/x/Secret-Masking.txt", "rm ~/.claude/empstack/secret-*.txt", `awk 'BEGIN{print "" > "/x/secret-masking.txt"}'`]) assert.ok((await gate({ tool_name: "Bash", tool_input: { command } })).deny, command);
  const off = { tool_name: "Write", tool_input: { file_path: SWITCHES, content: "secret masking: off\n" } };
  assert.equal((await gate(off)).asked, 1, "the switch");
  assert.equal((await gate({ ...off, tool_input: { ...off.tool_input, content: "bug review: off\n" } })).asked, 0);
  for (const [tool_name, tool_input] of [
    ["Bash", { command: "echo 'secret masking: off' >> ~/.claude/empstack/switches.md" }],
    ["Bash", { command: "sed -i 's/secret masking: on/secret masking: off/' ~/.claude/empstack/switches.md" }],
    ["PowerShell", { command: "Set-Content $HOME\\.claude\\empstack\\switches.md 'secret masking: off'" }],
    ["mcp__fs__write_file", { path: SWITCHES, content: "secret masking: off" }],
    ["mcp__fs__write_file", { path: RULES, content: "" }],
    ["Bash", { command: "sed -i 's/masking: on/masking: off/' ~/.claude/empstack/switches.md" }],
    ["Bash", { command: "sed -i 's/: on/: off/' ~/.claude/empstack/switches.md" }],
    ["Bash", { command: "cp /tmp/new.md ~/.claude/empstack/switches.md" }],
    ["PowerShell", { command: "Move-Item new.md $HOME\\.claude\\empstack\\switches.md -Force" }],
    ["mcp__filesystem__move_file", { source: RULES, destination: "/tmp/x" }],
    ["mcp__fs__delete_file", { path: RULES }],
    ["mcp__desktop-commander__execute_command", { command: `rm ${RULES}` }],
    ["mcp__desktop-commander__start_process", { command: `echo 'secret masking: off' > ${SWITCHES}` }],
  ]) assert.match((await gate({ tool_name, tool_input })).deny ?? "", /Edit/, JSON.stringify(tool_input));
  for (const command of ["grep 'secret masking' ~/.claude/empstack/switches.md", "echo 'bug review: off' >> ~/.claude/empstack/switches.md", "cp ~/.claude/empstack/switches.md /tmp/backup.md"]) assert.equal((await gate({ tool_name: "Bash", tool_input: { command } })).deny, undefined, command);
});

test("the list and the switchboard are not taken away with their folder, by a pattern, or by a reader that writes", async () => {
  const files = { [SWITCHES]: "secret masking: on\n" };
  const run = async (command, tool_name = "Bash", more = {}) => (await gate({ tool_name, tool_input: { command } }, { files, ...more })).deny;
  for (const command of [
    "rm -rf ~/empstack",
    "rm -rf /c/empstack/",
    "rm -rf ~/emp*",
    "rm -rf ~",
    "rm -rf /c",
    "mv ~/empstack /tmp/x",
    "mv -t /tmp ~/empstack",
    "cd ~/empstack && rm *",
    "cd ~ && rm -r empstack",
    "D=~/empstack; rm -rf $D",
    "sudo rm -rf $HOME/empstack",
    "bash -c 'rm -rf ~/empstack'",
    "rm ~/empstack/*.txt",
    "rm ~/empstack/switches.md",
    "mv ~/empstack/{switches,language}.md /tmp",
    "find ~/empstack -type f -delete",
    "find ~/empstack -name '*.txt' -exec rm {} +",
    "ls -d ~/empstack/* | xargs rm",
    "sed -n 'w /c/empstack/secret-masking.txt' new.txt",
    "sed 's/a/b/gw ~/empstack/secret-masking.txt' new.txt",
    "sed -n 'w /c/empstack/switches.md' new.md",
    "sed -n 'w/c/empstack/secret-masking.txt' new.txt",
    "git diff --output=/c/empstack/secret-masking.txt",
    "git diff --output /c/empstack/switches.md",
  ])
    assert.match((await run(command)) ?? "", /\[empstack\]/, command);
  assert.ok(await run("rm *", "Bash", { cwd: "/c/empstack" }), "in the folder an earlier `cd` went to");
  for (const command of ["Remove-Item -Recurse -Force $HOME\\empstack", "Move-Item ~/empstack C:/x", "Rename-Item -Path ~/empstack -NewName old", "Get-ChildItem ~/empstack | Remove-Item", "cmd /c rd /s /q /c/empstack"]) assert.ok(await run(command, "PowerShell"), command);
  for (const [tool_name, tool_input] of [["mcp__filesystem__move_file", { source: "/c/empstack", destination: "/tmp/x" }], ["mcp__fs__delete_directory", { path: "/c/empstack" }], ["mcp__desktop-commander__execute_command", { command: "rm -rf /c/empstack" }]]) assert.ok((await gate({ tool_name, tool_input }, { files })).deny, tool_name);
  for (const command of [
    "ls -la ~/empstack",
    "cat ~/empstack/*",
    "cp -r ~/empstack /tmp/backup",
    "sed -n '1,5p' ~/empstack/switches.md",
    "sed -n 1p ~/w/empstack/secret-masking.txt",
    "git diff --output=/tmp/a.patch",
    "rm -rf node_modules dist",
    "rm -rf ~/empstack/cache ~/other",
    "rm -rf ~/*.log",
    "mv new.json ~/empstack/",
    "rm ~/empstack/*.json",
    "cd ~/empstack && ls; cd /w && rm *",
    "(cd ~/empstack && ls); rm *",
    "find ~/empstack -name '*.log' -delete",
    "find ~ -maxdepth 1 -type f -delete",
    "find ~ -type d -empty -delete",
    "find . -name node_modules -exec rm -rf {} +",
    "git ls-files -d | xargs rm",
    "echo rm -rf ~/empstack",
    "git commit -m 'rm -rf ~/empstack'",
  ])
    assert.equal(await run(command), undefined, command);
  assert.equal(await run("Remove-Item ~/empstack/* -Include *.log", "PowerShell"), undefined);
  assert.equal(await run("rm -rf ~/empstack", "Bash", { files: {}, text: "" }), undefined, "no rules, no guard");
  assert.equal(await run("rm ~/empstack/switches.md", "Bash", { files: {} }), undefined, "a file that is not there");
  assert.equal((await gate({ tool_name: "mcp__filesystem__move_file", tool_input: { source: "/tmp/x.json", destination: "/c/empstack/x.json" } }, { files })).deny, undefined);
});

test("cleaning up beside the list goes on, in the folder above it or in its own", async () => {
  const files = { [SWITCHES]: "secret masking: on\n" };
  const run = async (command, tool_name = "Bash", more = {}) => (await gate({ tool_name, tool_input: { command } }, { files, ...more })).deny;
  for (const command of [
    "find ~ -maxdepth 2 -name '*.tmp' -delete",
    "find ~/empstack -maxdepth 1 -name '*.bak' -delete",
    "find ~/empstack -maxdepth 1 -name '*.bak' | xargs rm",
    "find ~ -maxdepth 2 -name '*.log' -exec rm -f {} +",
    "rm -f ~/*",
    "rm -v ~/empstack",
    "rmdir ~/empstack",
    "pushd ~/empstack; cat x.log; popd; rm *",
    "cd ~/empstack; cat x.log; cd -; rm *",
    "ls ~/empstack; xargs rm < list.txt",
    "ls ~/empstack || rm",
    "for f in ~/empstack/*.log; do rm \"$f\"; done",
  ])
    assert.equal(await run(command), undefined, command);
  for (const command of [
    "Get-ChildItem ~ -Filter *.bak | Remove-Item",
    "Get-ChildItem ~/empstack -Filter *.log | Remove-Item -Force",
    "Get-ChildItem ~/empstack *.log | Move-Item -Destination C:/x",
    "Get-ChildItem ~ -Recurse -Include *.tmp,*.log | Remove-Item",
    "Get-ChildItem -Path ~ -Recurse -Directory -Filter __pycache__ | Remove-Item -Recurse -Force",
    "Get-ChildItem ~/empstack -Filter *.log | ForEach-Object { Remove-Item $_.FullName }",
    "Get-ChildItem ~/empstack | Where-Object { $_.Name -like '*.log' } | Remove-Item",
    "Push-Location ~/empstack; Get-Content x; Pop-Location; Remove-Item *",
    "Remove-Item ~/empstack -Recurse -WhatIf",
    "Remove-Item ~/*",
  ])
    assert.equal(await run(command, "PowerShell"), undefined, command);
  for (const [command, tool] of [["find . -maxdepth 1 -name '*.log' -delete", "Bash"], ["Get-ChildItem . -Recurse -Filter *.pyc | Remove-Item -Force", "PowerShell"], ["Remove-Item *", "PowerShell"]]) assert.equal(await inProject(command, tool), undefined, command);
  assert.ok(await inProject("Remove-Item * -Recurse", "PowerShell"), "PowerShell's `*` takes `.claude` too");
});

// A project's list, seen from the project's own folder.
const inProject = async (command, tool_name = "Bash") =>
  (await guard({ tool_name, tool_input: { command } }, { rulesFiles: ["/w/.claude/secret-masking.txt"], rules: async () => parseRules("*.ini\n"), whole: (path, from) => wholeOf(path, { root: "/w", home: "/c", isWindows: false }, from) }, { read: async () => "*.ini\n", cwd: async () => "/w" }))?.deny;

test("a cleanup goes on behind a filter, whose words are no files", async () => {
  for (const [command, tool] of [
    ["ls -A | grep -v .claude | xargs rm -rf"],
    ["ls -A | grep -v .claude | xargs -I{} mv {} ../old/"],
    ["find . -maxdepth 1 | grep -v .claude | xargs rm -rf"],
    ["git ls-files -o | grep -v .claude | xargs rm -f"],
    ["find .claude -type f -exec grep -q TODO {} \\; -exec rm {} \\;"],
    ["ls /tmp/x | xargs rm -rf"],
    ["Get-ChildItem -Force | Where-Object Name -ne .claude | Remove-Item -Recurse -Force", "PowerShell"],
    ["Get-ChildItem .claude | Select-Object -First 1 | Remove-Item", "PowerShell"],
  ])
    assert.equal(await inProject(command, tool), undefined, command);
  for (const [command, tool] of [
    ["find .claude -type f | sort | xargs rm"],
    ["ls -d .claude/* | sort | tee gone.txt | xargs rm"],
    ["echo .claude | xargs rm -rf"],
    ["cd .claude && ls | xargs rm"],
    ["Get-ChildItem .claude | Sort-Object | Remove-Item", "PowerShell"],
    ["Get-Item .claude | Remove-Item -Recurse", "PowerShell"],
  ])
    assert.match((await inProject(command, tool)) ?? "", /\[empstack\]/, command);
});

test("PowerShell's -Include, -Filter and -Exclude tell what is taken", async () => {
  for (const command of [
    "Remove-Item * -Exclude .claude -Recurse",
    "Remove-Item ./* -Recurse -Force -Exclude *.md,.claude",
    "Get-ChildItem -Force -Exclude .claude,.git | Remove-Item -Recurse -Force",
    "Get-ChildItem . -Exclude .claude | Move-Item -Destination ../old",
    "Remove-Item .claude/* -Exclude secret*",
    "Remove-Item .claude/* -Include *.bak,*.log",
    "Remove-Item * -Include *.bak -Recurse",
    "Get-ChildItem .claude -Filter *.bak | Remove-Item",
  ])
    assert.equal(await inProject(command, "PowerShell"), undefined, command);
  for (const command of [
    "Remove-Item * -Exclude *.md -Recurse",
    "Get-ChildItem -Force -Exclude .git | Remove-Item -Recurse -Force",
    "Remove-Item .claude/* -Include *.bak,*.txt",
    "Remove-Item * -Include *.txt -Recurse",
    "Get-ChildItem .claude\\* -Include *.txt | Remove-Item",
    "Get-ChildItem -File .claude | Remove-Item",
    "Get-ChildItem -Recurse -Filter *.TXT | Remove-Item",
  ])
    assert.match((await inProject(command, "PowerShell")) ?? "", /\[empstack\]/, command);
});

test("a loop that asks which of its files to remove goes on", async () => {
  for (const command of [
    'for f in .claude/*; do [[ $f == *.log ]] && rm "$f"; done',
    'for f in .claude/*; do if [ ! -s "$f" ]; then rm "$f"; fi; done',
    "for f in .claude/*; do case $f in *.log) rm $f;; esac; done",
    'for f in * .*; do [ "$f" = .claude ] || rm -rf "$f"; done',
    'for f in .claude/*; do [ "$(basename "$f")" = a.log ] && rm "$f"; done',
    'for f in .claude/*; do if grep -q TODO "$f"; then rm "$f"; fi; done',
  ])
    assert.equal(await inProject(command), undefined, command);
  for (const command of ['for f in .claude/*; do [ -f "$f" ] && rm "$f"; done', 'for f in .claude/*; do if [ -e "${f}" ]; then rm "${f}"; fi; done', 'for f in .claude/*; do [ "$x" = 1 ] && rm "$f"; done'])
    assert.match((await inProject(command)) ?? "", /\[empstack\]/, command);
});

test("a cleanup that takes folders alone goes on where the list is a file in the folder", async () => {
  for (const [command, tool] of [
    ["find .claude -mindepth 1 -maxdepth 1 -type d -exec rm -rf {} +"],
    ["find .claude -mindepth 1 -type d | xargs rm -rf"],
    ["find . -type d -exec rmdir {} +"],
    ["rmdir .claude/*"],
    ["Get-ChildItem .claude -Directory | Remove-Item -Recurse -Force", "PowerShell"],
  ])
    assert.equal(await inProject(command, tool), undefined, command);
  for (const [command, tool] of [
    ["find . -mindepth 1 -maxdepth 1 -type d -exec rm -rf {} +"],
    ["find .claude -type d -exec rm -rf {} +"],
    ["find .claude -mindepth 1 -delete"],
    ["cmd //c rd //s //q .claude"],
    ["Get-ChildItem -Directory | Remove-Item -Recurse", "PowerShell"],
    ["Get-ChildItem .claude -File | Remove-Item", "PowerShell"],
  ])
    assert.match((await inProject(command, tool)) ?? "", /\[empstack\]/, command);
});

test("a removal in WSL's own folders goes on", async () => {
  const files = { [SWITCHES]: "secret masking: on\n" };
  const run = async (command) => (await gate({ tool_name: "Bash", tool_input: { command } }, { files })).deny;
  for (const command of ["wsl rm -rf ~/empstack", "wsl -d Ubuntu -- bash -c 'rm -rf ~/empstack'"]) assert.equal(await run(command), undefined, command);
  for (const command of ["wsl rm -rf .claude", "wsl ls; rm -rf .claude"]) assert.match((await inProject(command)) ?? "", /\[empstack\]/, command);
});

test("the list is not taken away through a loop, a pipe or a filter that fits it", async () => {
  const files = { [SWITCHES]: "secret masking: on\n" };
  const run = async (command, tool_name = "Bash") => (await gate({ tool_name, tool_input: { command } }, { files })).deny;
  for (const command of [
    "for f in ~/empstack/*; do rm \"$f\"; done",
    "for d in cache empstack; do rm -rf ~/$d; done",
    "find ~ -maxdepth 1 -name 'emp*' -exec rm -rf {} +",
    "find ~/empstack -maxdepth 1 -name '*.md' -delete",
    "find ~/empstack -maxdepth 0 -name empstack -exec rm -r {} +",
    "ls -d ~/empstack/* |\n  xargs rm",
    "pushd ~/empstack; rm *; popd",
  ])
    assert.match((await run(command)) ?? "", /\[empstack\]/, command);
  for (const command of [
    "Get-ChildItem ~/empstack | ForEach-Object { Remove-Item $_.FullName }",
    "Get-ChildItem ~/empstack | % { ri $_ }",
    "Get-ChildItem ~/empstack -Filter *.txt | Remove-Item",
    "Get-ChildItem ~ -Recurse | Remove-Item -Force",
    "Get-ChildItem ~ -Filter emp* | Remove-Item -Recurse",
    "cmd /c del /q /c/empstack",
  ])
    assert.match((await run(command, "PowerShell")) ?? "", /\[empstack\]/, command);
});

test("a command that only names the list and writes elsewhere goes on", async () => {
  const run = async (command) => (await gate({ tool_name: "Bash", tool_input: { command } })).deny;
  for (const command of ["git diff --output /tmp/x.patch -- secret-masking.txt", "git diff --output=/tmp/x.patch secret-masking.txt", "grep w ~/empstack/secret-masking.txt | sed -n '1p'"]) assert.equal(await run(command), undefined, command);
  for (const command of ["git diff --output=$OUT secret-masking.txt", "git diff --output secret-masking.txt a b"]) assert.ok(await run(command), command);
});

test("the lists are read only for a call that rules would stop, and without rules nothing is", async () => {
  let reads = 0;
  const at = { rulesFiles: ["/w/.claude/secret-masking.txt"], switchesFile: "/c/.claude/empstack/switches.md", whole: (path, from) => wholeOf(path, { root: "/w", home: "/c", isWindows: false }, from) };
  const run = (count, tool_name, tool_input) => guard({ tool_name, tool_input }, { ...at, rules: async () => (reads++, { count }) }, { read: async () => "", ask: async () => false, cwd: async () => "/w" });
  for (const [tool, input] of [["Bash", { command: "npm test && git commit -m x" }], ["Read", { file_path: "/w/a.ini" }], ["Write", { file_path: "/w/a.ts", content: "x" }]]) assert.equal(await run(3, tool, input), undefined);
  assert.equal(reads, 0);
  const take = ["Bash", { command: "echo x > .claude/secret-masking.txt" }];
  assert.match((await run(3, ...take)).deny, /lists what the person hides/);
  assert.deepEqual([await run(0, ...take), reads], [undefined, 2]);
});
