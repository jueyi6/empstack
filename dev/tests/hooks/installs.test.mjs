// The packages an install command names or finds in the project, and what OSV says of them, over a disk and lists held in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installsIn, malwareInstalled } from "../../../plugin/hooks/lib/installs.mjs";

const named = (command, isPowerShell = false) =>
  installsIn(command, "/repo", "/home/me", isPowerShell).flatMap(({ dir, isProject, packages }) => (isProject ? [`project ${dir}`] : packages.map(({ ecosystem, name, spec }) => `${ecosystem} ${name}${spec ? ` ${spec}` : ""}`)));

test("the packages each package manager's command installs", () => {
  for (const [command, want] of [
    ["npm install chalk", ["npm chalk"]],
    ["npm i -D chalk@5.6.1 @types/node@^20 --registry https://r.example", ["npm chalk 5.6.1", "npm @types/node ^20"]],
    ["npm --prefix web add --omit dev chalk", ["npm chalk"]],
    ["sudo -u me npm install -g chalk", ["npm chalk"]],
    ["CI=1 pnpm add chalk && yarn add debug", ["npm chalk", "npm debug"]],
    ["yarn --cwd web global add chalk", ["npm chalk"]],
    ["bun add chalk; bun x cowsay hi; bunx cowsay hi", ["npm chalk", "npm cowsay", "npm cowsay"]],
    ["npx -y cowsay@1.6.0 chalk", ["npm cowsay 1.6.0"]],
    ["npx --package=chalk -p debug -c 'run it'", ["npm chalk", "npm debug"]],
    ["npm exec --yes -- cowsay hi", ["npm cowsay"]],
    ["pnpm dlx cowsay hi | tee log", ["npm cowsay"]],
    ["npm create vite@latest app -- --template react", ["npm create-vite latest"]],
    ["npm init @acme/app", ["npm @acme/create-app"]],
    ["npm i mine@npm:chalk@5.6.1", ["npm chalk 5.6.1"]],
    ["echo $(npm i chalk)", ["npm chalk"]],
    ["bash -c 'npm i chalk'", ["npm chalk"]],
    ["npm.cmd i chalk", ["npm chalk"]],
    ["pip install requests==2.0.0 'Flask[async]>=2' my_pkg", ["PyPI requests 2.0.0", "PyPI flask", "PyPI my-pkg"]],
    ["python3 -m pip install -U --index-url https://i.example requests", ["PyPI requests"]],
    ["py -3 -m pip install requests", ["PyPI requests"]],
    ["pip3.12 install requests", ["PyPI requests"]],
    ["uv add requests; uv pip install rich; uvx ruff@0.5.0 check; uv tool install black", ["PyPI requests", "PyPI rich", "PyPI ruff 0.5.0", "PyPI black"]],
    ["uvx --from httpie http example.com", ["PyPI httpie"]],
    ["uv run --with rich a.py", ["PyPI rich"]],
    ["pipx install black && pipx run cowsay hi", ["PyPI black", "PyPI cowsay"]],
    ["poetry add requests", ["PyPI requests"]],
    ["npx cowsay -p 3000 --package x -u root", ["npm cowsay"]],
    ["pnpm dlx cowsay -p 3000; bun x cowsay -p a; bunx cowsay -p a", ["npm cowsay", "npm cowsay", "npm cowsay"]],
    ["uvx ruff check --from foo; uv tool run ruff --with x; uv run a.py --with alice; pipx run --spec black==1.0 cowsay --spec x", ["PyPI ruff", "PyPI ruff", "PyPI black 1.0"]],
    ["npm install chalk > install.log 2>&1", ["npm chalk"]],
    ["pip install requests >pip.log 2> /dev/null", ["PyPI requests"]],
    ["pnpm add -D -w chalk", ["npm chalk"]],
    ["npm add -w web chalk", ["npm chalk"]],
    ["yarn workspace web add chalk", ["npm chalk"]],
    ["corepack pnpm add chalk", ["npm chalk"]],
    ["npm install --cpu x64 --os linux sharp", ["npm sharp"]],
    ["pip install --upgrade-strategy eager requests", ["PyPI requests"]],
  ])
    assert.deepEqual(named(command), want, command);
  assert.deepEqual(named("Set-Location web; npm.cmd install chalk", true), ["npm chalk"]);
});

test("a command that installs nothing from a registry names nothing", () => {
  for (const command of [
    "npm run build",
    "npm test -- install chalk",
    "npm uninstall chalk",
    "echo npm install chalk",
    'git commit -m "npm install chalk"',
    "npm i ./local ../up file:x git+https://x.example/a.git user/repo https://x.example/a.tgz a.tgz",
    "npm i $PKG",
    "pip install . -e ./lib ./a.whl https://x.example/a.whl",
    "pip list",
    "uv run a.py",
    "yarn build",
    "cat <<'EOF'\nnpm install chalk\nEOF",
  ])
    assert.deepEqual(named(command), [], command);
});

test("a bare install takes the project it runs in", () => {
  assert.deepEqual(named("npm install"), ["project /repo"]);
  assert.deepEqual(named("cd web && npm ci"), ["project /repo/web"]);
  assert.deepEqual(named("npm install --prefix web"), ["project /repo/web"]);
  assert.deepEqual(named("pnpm -C /srv/app i --frozen-lockfile"), ["project /srv/app"]);
  assert.deepEqual(named("yarn"), ["project /repo"]);
  for (const command of ["npm install 2>&1 | tail -5", "pnpm install >/dev/null", "yarn 2>&1", "bun install > log.txt"]) assert.deepEqual(named(command), ["project /repo"], command);
  assert.deepEqual(named("npm install 2>&1 | Select-Object -Last 5", true), ["project /repo"]);
  assert.deepEqual(named("(cd web && npm ci) && (cd api && npm ci); npm ci"), ["project /repo/web", "project /repo/api", "project /repo"]);
  assert.deepEqual(named("echo $(cd web && npm ci) && npm ci"), ["project /repo/web", "project /repo"]);
});

function world({ files = {}, latest = {}, ranges = {}, malware = {}, isDown = {} } = {}) {
  const asked = [];
  const io = {
    bytes: async (path) => (path in files ? Buffer.from(files[path]) : undefined),
    exists: async (path) => path in files,
    fetchJson: async (url, body) => {
      asked.push(body ? body.queries.map((q) => `${q.package.ecosystem} ${q.package.name}@${q.version}`) : url);
      if (Object.keys(isDown).some((host) => url.includes(host))) throw new Error("offline");
      if (body) return { status: 200, body: { results: body.queries.map((q) => { const id = malware[`${q.package.name}@${q.version}`]; return id ? { vulns: [{ id: "GHSA-1" }, { id }] } : {}; }) } };
      const [, name] = /registry\.npmjs\.org\/(.+)\/latest$/.exec(url) ?? /pypi\.org\/pypi\/(.+)\/json$/.exec(url) ?? [];
      const version = url.includes("jsdelivr") ? ranges[decodeURIComponent(url.split("/npm/")[1]).replace("/resolved?specifier=", "@")] : latest[decodeURIComponent(name)];
      return version ? { status: 200, body: { version, info: { version } } } : { status: 404 };
    },
  };
  return { io, asked };
}
const found = async (command, w) => (await malwareInstalled(installsIn(command, "/repo", "/home/me"), w.io)).map(({ name, version, id }) => `${name}@${version} ${id}`);

test("the version that would be installed is the one looked up", async () => {
  const w = world({ latest: { chalk: "5.6.1", "@a/b": "2.0.0", requests: "9.9.9" }, ranges: { "debug@^4": "4.4.2" }, malware: { "chalk@5.6.1": "MAL-1", "debug@4.4.2": "MAL-2", "requests@9.9.9": "MAL-3" } });
  assert.deepEqual((await found("npm i chalk debug@^4 @a/b && pip install 'requests>2'", w)).sort(), ["chalk@5.6.1 MAL-1", "debug@4.4.2 MAL-2", "requests@9.9.9 MAL-3"]);
  assert.deepEqual(await found("npm i chalk@5.6.2", w), []);
});

test("a pip range that can stop below the newest release is not judged by the newest one", async () => {
  const w = world({ latest: { foo: "2.0.1" }, malware: { "foo@2.0.1": "MAL-1" } });
  for (const range of ["foo<2", "foo~=1.4", "foo>1,!=2.0.1", "foo==1.*"]) assert.deepEqual(await found(`pip install '${range}'`, w), [], range);
  assert.deepEqual(await found("pip install 'foo>=1'", w), ["foo@2.0.1 MAL-1"]);
});

test("a name the registry does not have is not told to OSV", async () => {
  const w = world({ isDown: { "osv.dev": true } });
  assert.deepEqual(await found("npm i @acme/secret-project", w), []);
});

test("a bare install looks up the lock file, or else package.json, of the nearest project", async () => {
  const lock = JSON.stringify({ packages: { "": { name: "app" }, "node_modules/chalk": { version: "5.6.1", resolved: "https://registry.npmjs.org/chalk/-/chalk-5.6.1.tgz" }, "node_modules/a/node_modules/debug": { version: "4.4.2" }, "node_modules/own": { link: true }, "node_modules/@acme/secret": { version: "1.0.0", resolved: "https://npm.acme.example/x.tgz" } } });
  const malware = { "chalk@5.6.1": "MAL-1", "debug@4.4.2": "MAL-2" };
  const locked = world({ files: { "/repo/package.json": "{}", "/repo/package-lock.json": lock }, malware });
  assert.deepEqual((await found("cd src/deep && npm ci", locked)).sort(), ["chalk@5.6.1 MAL-1", "debug@4.4.2 MAL-2"]);
  assert.equal(locked.asked.flat().some((q) => q.includes("secret")), false, "a package of a private registry is not told");
  const loose = world({ files: { "/repo/package.json": JSON.stringify({ dependencies: { chalk: "5.6.1", mine: "workspace:*" }, devDependencies: { debug: "^4" } }) }, ranges: { "debug@^4": "4.4.2" }, malware });
  assert.deepEqual((await found("yarn", loose)).sort(), ["chalk@5.6.1 MAL-1", "debug@4.4.2 MAL-2"]);
  assert.deepEqual(await found("npm i", world()), [], "no project, nothing to look up");
});

test("npx of a program the project already has is not looked up", async () => {
  const w = world({ files: { "/repo/node_modules/.bin/tsc": "" }, latest: { tsc: "1.0.0" }, malware: { "tsc@1.0.0": "MAL-1" } });
  assert.deepEqual(await found("cd src && npx tsc -p .", w), []);
  assert.deepEqual(await found("npm i tsc", w), ["tsc@1.0.0 MAL-1"]);
});

test("a cleared release is not asked about again that day, and no answer is an error", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const w = world({});
  await found("npm i clean-one@1.0.0", w);
  await found("npm i clean-one@1.0.0", w);
  assert.equal(w.asked.length, 1);
  t.mock.timers.tick(25 * 3_600_000);
  await found("npm i clean-one@1.0.0", w);
  assert.equal(w.asked.length, 2);
  await assert.rejects(found("npm i other@1.0.0", world({ isDown: { "osv.dev": true } })), /offline/);
});
