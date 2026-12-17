// A small shop repository for invoke.mjs sessions, so a session that looks
// around before it picks finds what the request names: five services, a
// payment webhook, a feature branch, pending migrations, lint errors.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const service = (name, table) => `const db = require("../../lib/db");

// GET /${name}
async function list(userId) {
  const rows = await db.query("SELECT id FROM ${table} WHERE user_id = ?", [userId]);
  const out = [];
  for (const row of rows) out.push(await db.query("SELECT * FROM ${table}_items WHERE ${table}_id = ?", [row.id]));
  return out;
}

module.exports = { list };
`;

const FILES = {
  "README.md": "# shop\n\nOrders, payments and accounts for the shop. Services recieve requests from the web client.\n",
  "package.json": JSON.stringify({ name: "shop", private: true, scripts: { test: "node --test", lint: "eslint ." } }, null, 2) + "\n",
  ".eslintrc.json": JSON.stringify({ rules: { "no-unused-vars": "error", "no-var": "error" } }, null, 2) + "\n",
  "lib/db.js": "module.exports = { query: async () => [] };\n",
  "services/api/index.js": service("api", "requests"),
  "services/auth/index.js": service("auth", "sessions"),
  "services/billing/index.js": service("billing", "invoices"),
  "services/notifications/index.js": service("notifications", "messages"),
  "services/search/index.js": service("search", "queries"),
  "services/auth/session.js": "var unused = 1;\n// Sessions expire after SESSION_TTL ms; refresh() extends one on each request.\nconst SESSION_TTL = 30 * 60 * 1000;\nfunction refresh(session, now) {\n  if (now - session.created > SESSION_TTL) return null;\n  return { ...session, seen: now };\n}\nmodule.exports = { refresh };\n",
  "services/billing/webhook.js": "const seen = new Set();\n// Stripe retries a webhook until it gets a 2xx.\nasync function onPaymentSucceeded(event, charge) {\n  if (seen.has(event.id)) return;\n  await charge(event.data.object);\n  seen.add(event.id);\n}\nmodule.exports = { onPaymentSucceeded };\n",
  "services/notifications/email.js": "var sendgrid = require(\"./sendgrid\");\nasync function notify(user, text) {\n  return sendgrid.send(user.email, text);\n}\nmodule.exports = { notify };\n",
  "src/orders/orders.js": Array.from({ length: 60 }, (_, i) => `function step${i}(order) {\n  // validate, price, tax, discount, stock, ship and bill, all inline\n  return order;\n}\n`).join("\n") + "module.exports = {};\n",
  "src/upload/image.js": "async function upload(file, store) {\n  if (file.size > 5_000_000) throw new Error(\"too large\");\n  return store.put(file.name, file.data);\n}\nmodule.exports = { upload };\n",
  "src/dashboard/home.js": "const db = require(\"../../lib/db\");\nasync function home(userId) {\n  const orders = await db.query(\"SELECT * FROM orders\");\n  return orders.filter((o) => o.user_id === userId);\n}\nmodule.exports = { home };\n",
  "web/settings.html": "<h1>Settings</h1>\n",
  "web/i18n/en.json": "{ \"hello\": \"Hello\" }\n",
  "docs/api.md": "# API v1\n",
  "migrations/001_orders.sql": "CREATE TABLE orders (id INT PRIMARY KEY, user_id INT);\n",
  "migrations/002_coupons.sql": "-- TODO: coupons table\n",
  "migrations/003_refunds.sql": "-- TODO: refunds table\n",
  "migrations/APPLIED": "001_orders.sql\n",
  "test/checkout.test.js": "const test = require(\"node:test\");\nconst assert = require(\"node:assert\");\ntest(\"checkout totals\", async () => {\n  await new Promise((r) => setTimeout(r, Math.random() * 200));\n  assert.ok(Date.now() % 7 !== 0);\n});\n",
  "dev/tools/check.mjs": "const problems = [];\nfor (const p of problems) console.log(p);\nprocess.exit(problems.length ? 1 : 0);\n",
};

const NO_HOOKS = process.platform === "win32" ? "NUL" : "/dev/null";

const write = (dir, files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
};

// The operator's own git settings must not refuse the seed: line-ending checks and commit hooks are off.
const git = (dir, ...args) => {
  const run = spawnSync("git", ["-c", "user.name=shop", "-c", "user.email=shop@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "-c", "core.hooksPath=" + NO_HOOKS, ...args], { cwd: dir, encoding: "utf8", windowsHide: true });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr || run.error?.message}`);
};

// main holds the shop; the checked-out branch feature/coupons adds one commit on top.
export function seedRepo(dir) {
  write(dir, FILES);
  git(dir, "init", "-q", "--template=", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "shop");
  git(dir, "checkout", "-q", "-b", "feature/coupons");
  write(dir, { "src/coupons.js": "function apply(order, code) {\n  return code === \"TEN\" ? { ...order, total: order.total * 0.9 } : order;\n}\nmodule.exports = { apply };\n" });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "coupons: apply a code at checkout");
}
