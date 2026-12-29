// The packages an install command names or finds in the project, and what OSV says of them, over a disk and lists held in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installsIn, malwareInstalled } from "../../../plugin/hooks/lib/installs.mjs";

const named = (command, isPowerShell = false) =>
  installsIn(command, "/repo", "/home/me", isPowerShell).flatMap(({ dir, isProject, packages }) => (isProject ? [`project ${dir}`] : packages.map(({ ecosystem, name, spec }) => `${ecosystem} ${name}${spec ? ` ${spec}` : ""}`)));

// Milliseconds of processor time from here on: a busy machine can hold a test up for seconds.
const cpuTime = () => {
  const from = process.cpuUsage();
  return () => {
    const { user, system } = process.cpuUsage(from);
    return (user + system) / 1000;
  };
};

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
    ["cat <<EOF > notes.md\n$(npm i chalk) in `npx cowsay`\nEOF\nnpm i debug", ["npm chalk", "npm cowsay", "npm debug"]],
    ["cat <<'EOF' > notes.md\n$(npm i chalk)\nEOF", []],
    ["cat <<'EOF' > run.sh && bash run.sh\nnpm i chalk\nEOF", ["npm chalk"]],
    ["ls | parallel -j 2 npx cowsay", ["npm cowsay"]],
    ["npm.cmd i chalk", ["npm chalk"]],
    ["P=chalk; npm i $P", ["npm chalk"]],
    ['PKGS="chalk debug@4.0.0"; npm i $PKGS', ["npm chalk", "npm debug 4.0.0"]],
    ["for p in chalk debug; do npm i -g $p; done", ["npm chalk", "npm debug"]],
    ["npm i @types/{node,react}", ["npm @types/node", "npm @types/react"]],
    ['eval "npm i chalk"', ["npm chalk"]],
    ["bun a chalk", ["npm chalk"]],
    ["ksh -c 'npm i chalk'", ["npm chalk"]],
    ["for d in web api; do (cd $d && npm ci); npm --prefix $d ci; done", ["project /repo/web", "project /repo/api", "project /repo/web", "project /repo/api"]],
    ["for d in packages/*; do (cd $d && npm ci); done", ["project /repo/$d"]],
    ["for d in web api; do cd $d/app-$X && npm ci; done", ["project /repo/$d/app-$X"]],
    ['cd "$DIR" && P=chalk && npm i "$P@5.6.1"', ["npm chalk 5.6.1"]],
    ["npm i chalk>log 2>&1", ["npm chalk"]],
    ["npm i chalk>>log", ["npm chalk"]],
    ["npm i chalk &>log", ["npm chalk"]],
    ["setsid npm i chalk; stdbuf -oL npm i debug; caffeinate -i npm i ms", ["npm chalk", "npm debug", "npm ms"]],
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
    ...["in", "ins", "inst", "insta", "it", "install-test"].map((verb) => [`npm ${verb} chalk`, ["npm chalk"]]),
    ["pnpx cowsay hi", ["npm cowsay"]],
    ["uvx --with rich ruff check", ["PyPI rich", "PyPI ruff"]],
    ["uvx --prerelease allow ruff; uvx --index-strategy first-index --link-mode copy ruff", ["PyPI ruff", "PyPI ruff"]],
    ["poetry -C api add requests; python -mpip install rich; py -m pip install black", ["PyPI requests", "PyPI rich", "PyPI black"]],
    ["python -mpip install rich", ["PyPI rich"]],
    ["python3 -Impip install rich", ["PyPI rich"]],
    ["python -Im pip install rich", ["PyPI rich"]],
    ["uv add requests black", ["PyPI requests", "PyPI black"]],
    ["cmd /c npm i chalk", ["npm chalk"]],
    ['cmd.exe //c "cd web && npm i chalk"', ["npm chalk"]],
    ['powershell -NoProfile -Command "npm i chalk; pip install requests"', ["npm chalk", "PyPI requests"]],
    ["pwsh -c 'npm i chalk'", ["npm chalk"]],
    ["python -m uv pip install requests", ["PyPI requests"]],
    ["pipx upgrade black && pipx inject black click && uv tool upgrade ruff", ["PyPI black", "PyPI click", "PyPI ruff"]],
  ])
    assert.deepEqual(named(command), want, command);
  assert.deepEqual(named("Set-Location web; npm.cmd install chalk", true), ["npm chalk"]);
  assert.deepEqual(named("npm.ps1 install chalk", true), ["npm chalk"]);
  assert.deepEqual(named("$p = 'chalk'; npm i $p; foreach ($q in 'debug', 'ms') { npm i $q }", true), ["npm chalk", "npm debug", "npm ms"]);
  assert.deepEqual(named('iex "npm i chalk"; cmd /c "npm i debug"', true), ["npm chalk", "npm debug"]);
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
    "A=1; npm i $PKG",
    "P=chalk; echo $P; npm --version",
    "for f in a b; do echo $f; done; npm run build",
    "pip install . -e ./lib ./a.whl https://x.example/a.whl",
    "pip list",
    "uv run a.py",
    "uv lock",
    "bun upgrade",
    "npm audit",
    "pnpm exec tsc",
    "cmd /c dir npm",
    "python run.py pip install requests",
    "yarn build",
    "cat <<'EOF'\nnpm install chalk\nEOF",
  ])
    assert.deepEqual(named(command), [], command);
});

test("a bare install takes the project it runs in", () => {
  assert.deepEqual(named("npm install"), ["project /repo"]);
  assert.deepEqual(named("cd web && npm ci"), ["project /repo/web"]);
  assert.deepEqual(named("cd web; cd api; npm ci"), ["project /repo/web/api"]);
  for (const verb of ["clean-install", "ic", "cit"]) assert.deepEqual(named(`npm ${verb}`), ["project /repo"], verb);
  assert.deepEqual(named("npm install --prefix web"), ["project /repo/web"]);
  assert.deepEqual(named("pnpm -C /srv/app i --frozen-lockfile"), ["project /srv/app"]);
  assert.deepEqual(named("yarn"), ["project /repo"]);
  for (const command of ["npm install 2>&1 | tail -5", "pnpm install >/dev/null", "yarn 2>&1", "bun install > log.txt"]) assert.deepEqual(named(command), ["project /repo"], command);
  assert.deepEqual(named("npm install 2>&1 | Select-Object -Last 5", true), ["project /repo"]);
  assert.deepEqual(named("(cd web && npm ci) && (cd api && npm ci); npm ci"), ["project /repo/web", "project /repo/api", "project /repo"]);
  assert.deepEqual(named("echo $(cd web && npm ci) && npm ci"), ["project /repo/web", "project /repo"]);
  assert.deepEqual(named("pushd web; npm ci; popd; npm ci"), ["project /repo/web", "project /repo"]);
  assert.deepEqual(named("Push-Location web\\api; npm ci; Pop-Location; npm ci", true), ["project /repo/web/api", "project /repo"]);
  assert.deepEqual(named('cmd /c "cd /d web\\api && npm ci"; npm ci', true), ["project /repo/web/api", "project /repo"]);
  for (const command of ["npm update", "npm audit fix --force", "pnpm up", "yarn upgrade", "yarn up chalk", "bun update", "uv sync --frozen", "poetry install --no-root", "poetry update"]) assert.deepEqual(named(command), ["project /repo"], command);
  assert.deepEqual(named("uv --directory api sync"), ["project /repo/api"]);
});

function world({ files = {}, latest = {}, ranges = {}, malware = {}, isDown = {}, pinned = [] } = {}) {
  const asked = [];
  const io = {
    entries: async (at) => {
      const paths = Object.keys(files).filter((path) => path.startsWith(`${at}/`)).map((path) => path.slice(at.length + 1).split("/"));
      return [...new Map(paths.map(([name, ...rest]) => [name, { name, kind: rest.length ? "dir" : "file" }])).values()];
    },
    bytes: async (path) => (path in files ? Buffer.from(files[path]) : undefined),
    exists: async (path) => path in files || Object.keys(files).some((file) => file.startsWith(`${path}/`)),
    fetchJson: async (url, body) => {
      asked.push(body ? body.queries.map((q) => `${q.package.ecosystem} ${q.package.name}@${q.version}`) : url);
      if (Object.keys(isDown).some((host) => url.includes(host))) throw new Error("offline");
      if (body) return { status: 200, body: { results: body.queries.map((q) => { const id = malware[`${q.package.name}@${q.version}`]; return id ? { vulns: [{ id: "GHSA-1" }, { id }] } : {}; }) } };
      const [, name, exact] = /registry\.npmjs\.org\/(.+)\/(?:latest|(\d.*))$/.exec(url) ?? [];
      if (exact) return pinned.includes(`${decodeURIComponent(name)}@${exact}`) ? { status: 200, body: { version: exact } } : { status: 404 };
      const version = url.includes("jsdelivr") ? ranges[decodeURIComponent(url.split("/npm/")[1]).replace("/resolved?specifier=", "@")] : latest[decodeURIComponent(name)];
      return version ? { status: 200, body: { version } } : { status: 404 };
    },
    fetchText: async (url) => {
      asked.push(url);
      if (Object.keys(isDown).some((host) => url.includes(host))) throw new Error("offline");
      const [, name] = /pypi\.org\/rss\/project\/(.+)\/releases\.xml$/.exec(url);
      const versions = [latest[name] ?? []].flat();
      return versions.length ? { status: 200, body: `<rss><channel><title>PyPI recent updates for ${name}</title>${versions.map((v) => `<item><title>${v}</title></item>`).join("")}</channel></rss>` } : { status: 404 };
    },
  };
  return { io, asked };
}
const looked = (command, w) => malwareInstalled(installsIn(command, "/repo", "/home/me"), w.io, "/home/me");
const found = async (command, w) => (await looked(command, w)).malware.map(({ name, version, id }) => `${name}@${version} ${id}`);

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

const osvAsked = ({ asked }) => asked.filter(Array.isArray).flat();

test("an exact version of a name that can be a company's own goes to OSV only where the public registry has it", async () => {
  const w = world({ pinned: ["@open/lib@1.0.0"], latest: { "public-py": "2.0.0" }, malware: { "@open/lib@1.0.0": "MAL-1" } });
  assert.deepEqual(await found("npm i @acme/payroll-core@3.2.1 @open/lib@1.0.0", w), ["@open/lib@1.0.0 MAL-1"]);
  await found("npm i @acme/payroll-core@^3", w);
  await found("pip install acme-payroll==1.2.0 public-py==1.9.0", w);
  assert.deepEqual(osvAsked(w), ["npm @open/lib@1.0.0", "PyPI public-py@1.9.0"]);
  assert.equal(w.asked.some((url) => url.includes("jsdelivr")), false, "nor to the CDN that resolves ranges");
});

test("the names of an install from another registry go nowhere, and the person is told", async () => {
  const w = world({ files: {} });
  for (const command of [
    "npm i acme-tool@1.0.0 --registry https://npm.acme.example",
    "npm i --@acme:registry=https://npm.acme.example @acme/x@1.0.0",
    "npx --registry=https://npm.acme.example acme-tool@1.0.0",
    "pip install --index-url https://pypi.acme.example/simple acme-payroll==1.2.0",
    "uv pip install --index acme=https://pypi.acme.example/simple acme-payroll==1.2.0",
    "uv add --default-index https://pypi.acme.example/simple acme-payroll",
    "poetry add --source acme acme-payroll",
  ]) {
    const { malware, isAllOwn } = await looked(command, w);
    assert.deepEqual([malware, isAllOwn, w.asked], [[], true, []], command);
  }
  for (const command of ["npm i evil-x@1.0.0 --registry https://registry.npmmirror.com", "pip install -i https://pypi.tuna.tsinghua.edu.cn/simple evil-x==1.0.0"])
    assert.deepEqual(await found(command, world({ latest: { "evil-x": "1.0.0" }, malware: { "evil-x@1.0.0": "MAL-1" } })), ["evil-x@1.0.0 MAL-1"], "a public mirror has public names");
});

const NPM_URL = "https://npm.acme.example/npm/";
const NPM_ORG = "https://registry.npmjs.org/";
const PYPI_URL = "https://pypi.acme.example/simple";
test("a name from a registry of the person's own is told to nobody, whichever way that registry is set", async () => {
  const lock = { "/repo/package.json": "{}", "/repo/pnpm-lock.yaml": "lockfileVersion: '9.0'\n\npackages:\n\n  '@acme/pay@1.0.0':\n    resolution: {integrity: x}\n" };
  for (const [command, files = {}, env = {}, isPowerShell = false, cwd = "/repo"] of [
    ["npm i pay@1.0.0", {}, { NPM_CONFIG_REGISTRY: NPM_URL }],
    ["npm i pay@1.0.0", { "/work/npmrc": `registry=${NPM_URL}` }, { NPM_CONFIG_USERCONFIG: "/work/npmrc" }],
    [`NPM_CONFIG_REGISTRY=${NPM_URL} npm i pay@1.0.0`],
    [`npm_config_registry="${NPM_URL}" npx pay@1.0.0`],
    [`R=${NPM_URL}; export NPM_CONFIG_REGISTRY=$R; cd web && npm i pay@1.0.0`],
    [`$env:NPM_CONFIG_REGISTRY = "${NPM_URL}"; npm i pay@1.0.0`, {}, {}, true],
    [`cmd /c "set NPM_CONFIG_REGISTRY=${NPM_URL}&& npm i pay@1.0.0"`],
    [`npm config set registry ${NPM_URL} && npm i pay@1.0.0`],
    [`npm config set @acme:registry=${NPM_URL} && pnpm add @acme/pay@1.0.0`],
    [`yarn config set npmRegistryServer ${NPM_URL} && yarn add pay@1.0.0`],
    ["yarn add pay@1.0.0", {}, { YARN_NPM_REGISTRY_SERVER: NPM_URL }],
    ["yarn add pay@1.0.0", { "/repo/.yarnrc": `# ours\nregistry "${NPM_URL}"\n` }],
    ["yarn add @acme/pay@1.0.0", { "/home/me/.yarnrc": `"@acme:registry" "${NPM_URL}"\r\n` }],
    ["yarn add @acme/pay@1.0.0", { "/repo/.yarnrc.yml": `npmScopes:\r\n  acme:\r\n    npmRegistryServer: "${NPM_URL}"\r\n` }],
    ["yarn add @acme/pay@1.0.0", { "/repo/.yarnrc.yml": `npmScopes:\n\n    # ours\n    "acme":\n\n        npmRegistryServer: ${NPM_URL}\n\nnodeLinker: pnp\n` }],
    ["bun add pay@1.0.0", { "/repo/bunfig.toml": `[install]\nregistry = "${NPM_URL}"\n` }],
    ["bun add pay@1.0.0", { "/home/me/.bunfig.toml": `[install]\nregistry = { url = "${NPM_URL}", token = "$T" }\n` }],
    ["bunx @acme/pay@1.0.0", { "/repo/bunfig.toml": `[install.scopes]\n"@acme" = { token = "$T", url = "${NPM_URL}" }\n` }],
    ["pnpm install", { ...lock, "/repo/pnpm-workspace.yaml": `packages:\n  - web\n\nregistries:\n  default: https://registry.npmjs.org/\n  '@acme': ${NPM_URL}\n` }],
    ["pnpm install", { ...lock, "/home/me/.config/pnpm/rc": `@acme:registry=${NPM_URL}\n` }],
    [`PIP_INDEX_URL=${PYPI_URL} pip install pay`],
    [`export PIP_INDEX_URL=${PYPI_URL} && python -m pip install pay==1.0.0`],
    [`pip config set global.index-url ${PYPI_URL} && pip install pay`],
    ["pip3 install pay", { "/etc/pip.conf": `[global]\nindex-url = ${PYPI_URL}\n` }],
    [". .venv/bin/activate && pip install pay", { "/repo/.venv/pip.conf": `[global]\nindex-url = ${PYPI_URL}\n` }],
    ["uv run pip install pay", { "/repo/.venv/pip.conf": `[global]\nindex-url = ${PYPI_URL}\n` }],
    ["pipenv install pay", { "/repo/Pipfile": `[[source]]\nurl = "${PYPI_URL}"\nname = "acme"\n` }],
    ["pipenv install pay --index acme", { "/repo/Pipfile": `[[source]]\nurl = "https://pypi.org/simple"\nname = "pypi"\n\n[[source]]\nurl = "${PYPI_URL}"\nname = "acme"\n` }],
    [`pipenv install pay --pypi-mirror ${PYPI_URL}`],
    ["pipenv install pay", {}, { PIPENV_PYPI_MIRROR: PYPI_URL }],
    ["pipenv upgrade pay", { "/repo/Pipfile": `[[source]]\nurl = "https://pypi.org/simple"\nname = "pypi"\n\n[[source]]\nurl = "${PYPI_URL}"\nname = "acme"\n\n[packages]\npay = { version = "*", index = "acme" }\n` }],
    ["pipenv install pay", { "/repo/Pipfile": `[[source]]\nurl = "https://pypi.org/simple"\nname = "pypi"\n\n[[source]]\nurl = "${PYPI_URL}"\nname = "acme"\n\n[pipenv]\ninstall_search_all_sources = true\n` }],
    ["pipenv install pay", { "/etc/pip.conf": `[global]\nindex-url = ${PYPI_URL}\n` }],
    ["pdm add pay", { "/repo/pyproject.toml": `[[tool.pdm.source]]\nname = "acme"\nurl = "${PYPI_URL}"\n` }],
    ["pdm add pay", {}, { PDM_PYPI_URL: PYPI_URL }],
    ["pdm add pay", { "/repo/pdm.toml": `[pypi]\nurl = "https://pypi.org/simple"\n\n[pypi.acme]\nurl = "${PYPI_URL}"\n` }],
    ["pdm add pay", { "/home/me/.config/pdm/config.toml": `[pypi]\nurl = "${PYPI_URL}"\n` }],
    [`pdm config pypi.url ${PYPI_URL} && pdm add pay`],
    ["deno add npm:@acme/pay@1.0.0", { "/repo/.npmrc": `@acme:registry=${NPM_URL}\n` }],
    ["deno run npm:pay@1.0.0", {}, { NPM_CONFIG_REGISTRY: NPM_URL }],
    // Pipenv's mirror stands in for PyPI alone, and its lock's sources go before the Pipfile's.
    ["pipenv install pay", { "/repo/Pipfile": `[[source]]\nurl = "${PYPI_URL}"\nname = "acme"\n` }, { PIPENV_PYPI_MIRROR: "https://mirrors.aliyun.com/pypi/simple/" }],
    ["pipenv install pay --pypi-mirror https://mirrors.aliyun.com/pypi/simple/", { "/repo/Pipfile": `[[source]]\nurl = "${PYPI_URL}"\nname = "acme"\n` }],
    ["pipenv install pay", { "/repo/Pipfile": `[[source]]\nurl = "https://pypi.org/simple"\nname = "pypi"\n`, "/repo/Pipfile.lock": JSON.stringify({ _meta: { sources: [{ name: "acme", url: PYPI_URL }] }, default: {} }) }],
    ...["-c /etc/acme.toml", "--config /etc/acme.toml", "--config=/etc/acme.toml"].map((option) => [`pdm ${option} add pay`, { "/etc/acme.toml": `[pypi]\nurl = "${PYPI_URL}"\n` }]),
    ...["/repo/.pdm.toml", "/Library/Application Support/pdm/config.toml", "/opt/homebrew/share/pdm/config.toml"].map((file) => ["pdm add pay", { [file]: `[pypi]\nurl = "${PYPI_URL}"\n` }]),
    ["pdm add pay", { "/xdg/pdm/config.toml": `[pypi]\nurl = "${PYPI_URL}"\n` }, { XDG_CONFIG_HOME: "/xdg" }],
    ["pip install pay", { "/xdg/pip/pip.conf": `[global]\nindex-url = ${PYPI_URL}\n` }, { XDG_CONFIG_HOME: "/xdg" }],
    // Deno reads the home folder's .npmrc whatever npm's variables say.
    ["deno add pay@1.0.0", { "/home/me/.npmrc": `registry=${NPM_URL}\n`, "/etc/other": "" }, { NPM_CONFIG_USERCONFIG: "/etc/other" }],
    ["deno add pay@1.0.0", { "/repo/.npmrc": `registry=${NPM_URL}\n` }, { npm_config_registry: NPM_ORG }],
    ["pip install pay", { "/envs/a/pip.conf": `[global]\nindex-url = ${PYPI_URL}\n` }, { VIRTUAL_ENV: "/envs/a" }],
    [`UV_INDEX_URL=${PYPI_URL} uv pip install pay`],
    ["uv add pay", {}, { UV_INDEX: `pypi=https://pypi.org/simple acme=${PYPI_URL}` }],
    ["uv add pay", { "/repo/pyproject.toml": `[project]\nname = "x"\n\n[[tool.uv.index]]\nname = "acme"\nurl = "${PYPI_URL}"\ndefault = true\n` }],
    ["uv add acme.pay", { "/repo/pyproject.toml": `[tool.uv.sources]\nacme-pay = { index = "acme" }\n\n[[tool.uv.index]]\nname = "acme"\nurl = "${PYPI_URL}"\nexplicit = true\n` }],
    ["uvx pay", { "/home/me/.config/uv/uv.toml": `index-url = "${PYPI_URL}"\n` }],
    ["uv pip install pay", { "/repo/uv.toml": `[[index]]\nurl = "${PYPI_URL}"\n` }],
    ["poetry add pay", { "/repo/pyproject.toml": `[[tool.poetry.source]]\nname = "acme"\nurl = "${PYPI_URL}"\npriority = "primary"\n` }],
    // Where two are set, the one that the program goes by.
    ["npm i pay@1.0.0", { "/repo/.npmrc": `registry=${NPM_ORG}\nregistry=${NPM_URL}\n` }],
    ["npm i pay@1.0.0 --userconfig ./ci.npmrc", { "/repo/ci.npmrc": `registry=${NPM_URL}` }],
    ["NPM_CONFIG_USERCONFIG=ci.npmrc npm i pay@1.0.0", { "/repo/ci.npmrc": `registry=${NPM_URL}`, "/home/me/.npmrc": `registry=${NPM_ORG}` }],
    ["npm i pay@1.0.0", { "/repo/package.json": '{"workspaces":["web"]}', "/repo/.npmrc": `registry=${NPM_URL}`, "/repo/web/package.json": "{}", "/repo/web/.npmrc": `registry=${NPM_ORG}` }, {}, false, "/repo/web"],
    [`npm config set registry ${NPM_URL} && npm i pay@1.0.0 && npm config set registry ${NPM_ORG}`],
    [`npm config set registry ${NPM_ORG} && npm i pay@1.0.0`, { "/repo/.npmrc": `registry=${NPM_URL}` }],
    [`npm c set registry ${NPM_URL} && npm i pay@1.0.0`],
    [`npm config --global set registry ${NPM_URL} && npm i pay@1.0.0`],
    [`npm.cmd config set registry ${NPM_URL}; npm.cmd i pay@1.0.0`, {}, {}, true],
    [`npm config set //npm.acme.example/:_authToken=$T registry=${NPM_URL} && npm i pay@1.0.0`],
    [`pnpm config set registry ${NPM_URL} && pnpx pay@1.0.0`],
    ["pnpm add pay@1.0.0", { "/repo/.npmrc": `registry=${NPM_ORG}`, "/repo/pnpm-workspace.yaml": `registries:\n  default: ${NPM_URL}\n` }],
    [`yarn config set npmScopes.acme.npmRegistryServer ${NPM_URL} && yarn add @acme/pay@1.0.0`],
    [`yarn config set 'npmScopes["acme"].npmRegistryServer' ${NPM_URL} && yarn add @acme/pay@1.0.0`],
    ["yarn add @acme/pay@1.0.0", { "/repo/.yarnrc.yml": `npmScopes: {acme: {npmRegistryServer: "${NPM_URL}"}}\n` }],
    ...[".yarnrc.yml", ".yarnrc"].flatMap((file) => ["/repo", "/home/me"].map((at) => ["yarn add pay@1.0.0", { "/repo/.npmrc": `registry=${NPM_ORG}`, [`${at}/${file}`]: file === ".yarnrc" ? `registry "${NPM_URL}"\n` : `npmRegistryServer: ${NPM_URL}\n` }])),
    ["bun add pay@1.0.0", {}, { BUN_CONFIG_REGISTRY: NPM_URL, NPM_CONFIG_REGISTRY: NPM_ORG }],
    ["bun add pay@1.0.0", { "/repo/.npmrc": `registry=${NPM_ORG}`, "/repo/bunfig.toml": `[install.registry]\nurl = "${NPM_URL}"\ntoken = "x"\n` }],
    ["bun add pay@1.0.0", { "/repo/.npmrc": `registry=${NPM_ORG}`, "/home/me/.bunfig.toml": `install.registry = "${NPM_URL}"\n` }],
    ["bun add @acme/pay@1.0.0", { "/repo/bunfig.toml": `[install.scopes.acme]\nurl = "${NPM_URL}"\n` }],
    [`pip config --user set global.index-url ${PYPI_URL} && pip install pay`],
    ["PIP_CONFIG_FILE=ci.conf pip install pay", { "/repo/ci.conf": `[global]\nindex-url = ${PYPI_URL}\n` }],
    ["pip install pay", { "/etc/pip.conf": `[global]\nindex-url = https://pypi.org/simple\n\n[install]\nindex-url = ${PYPI_URL}\n` }],
    [".venv/bin/python -m pip install pay", { "/repo/.venv/pip.conf": `[global]\nindex-url = ${PYPI_URL}\n` }],
    // uv asks every other index before the default one.
    ["uv add pay", {}, { UV_DEFAULT_INDEX: "https://pypi.org/simple", UV_INDEX: PYPI_URL }],
    ["uv add pay", {}, { UV_EXTRA_INDEX_URL: PYPI_URL }],
    ["uv add pay", { "/repo/pyproject.toml": `[tool.uv]\nindex = [\n  # ours\n  { name = "acme", url = "${PYPI_URL}" },\n]\n` }, { UV_DEFAULT_INDEX: "https://pypi.org/simple" }],
    ["uv add pay --default-index https://pypi.org/simple", { "/repo/uv.toml": `extra-index-url = ["${PYPI_URL}"]\n` }],
    [`uv add pay --default-index https://pypi.org/simple --index acme=${PYPI_URL}`],
    [`uv pip install pay --extra-index-url ${PYPI_URL}`],
    [`uv add pay --index my.index=${PYPI_URL}`],
    ["uv add pay --config-file ci.toml", { "/repo/ci.toml": `index-url = "${PYPI_URL}"\n` }],
    ["uv add pay", { "/repo/pyproject.toml": `[tool.uv.sources.pay]\nindex = "acme"\n\n[[tool.uv.index]]\nname = "acme"\nurl = "${PYPI_URL}"\nexplicit = true\n` }],
    [`poetry source add acme ${PYPI_URL} && poetry add pay`],
    // An address that only the shell knows.
    ...["registry $(cat url)", 'registry "$(cat url)"', "registry=$(cat url)", 'registry "$(cat url)/npm/"', "registry $REGISTRY"].map((set) => [`npm config set ${set} && npm i pay@1.0.0`]),
    ["npm config set @acme:registry $(cat url) && npm i @acme/pay@1.0.0"],
    ["yarn config set npmRegistryServer $(cat url) && yarn add pay@1.0.0"],
    ["pip config set global.index-url $(cat url) && pip install pay"],
    ["poetry source add acme $(cat url) && poetry add pay"],
    ["aws codeartifact login --tool npm --domain d --repository r && npm i pay@1.0.0"],
    ["aws codeartifact login --tool npm --namespace acme --domain d --repository r && npm i @acme/pay@1.0.0"],
    // Set in the text that another shell runs.
    [`cmd /c "npm config set registry ${NPM_URL}" && npm i pay@1.0.0`],
    [`powershell -Command "npm config set registry ${NPM_URL}"; npm i pay@1.0.0`, {}, {}, true],
    [`pwsh -c "npm config set registry ${NPM_URL}" && npm i pay@1.0.0`],
    [`eval "npm config set registry ${NPM_URL}" && npm i pay@1.0.0`],
    ["pip install pay", { "/etc/pip.conf": `[global]\nindex-url =\n    ${PYPI_URL}\n` }],
    ["pip install pay", { "/etc/pip.conf": `[global]\nindex-url =  \n\n  ${PYPI_URL}\n` }],
    ["npm i pay@1.0.0", { "/repo/.npmrc": `registry=${NPM_URL}`, "/repo/node_modules/x/package.json": "{}" }, {}, false, "/repo/sub"],
    ["yarn add @acme/pay@1.0.0", { "/repo/.yarnrc.yml": `npmScopes: {open: {npmPublishAccess: public}, acme: {npmRegistryServer: "${NPM_URL}"}}\n` }],
    [`npm i pay@1.0.0 --reg=${NPM_URL}`],
    ["npm i pay@1.0.0 --globalconfig ./ci.npmrc", { "/repo/ci.npmrc": `registry=${NPM_URL}` }],
    ["npm i pay@1.0.0", { "/work/npmrc": `registry=${NPM_URL}` }, { NPM_CONFIG_GLOBALCONFIG: "/work/npmrc" }],
    [`npm login --scope=@acme --registry=${NPM_URL} && npm i @acme/pay@1.0.0`],
    [`npm --userconfig ./ci config set registry ${NPM_URL} && npm i pay@1.0.0 --userconfig ./ci`],
    [`yarn config set npmScopes --json '{"acme":{"npmRegistryServer":"${NPM_URL}"}}' && yarn add @acme/pay@1.0.0`],
    [`yarn config set npmScopes.acme --json '{"npmRegistryServer":"${NPM_URL}"}' && yarn add @acme/pay@1.0.0`],
    ...[`-i${PYPI_URL}`, `-Ui ${PYPI_URL}`, `--pypi-url ${PYPI_URL}`, "--no-index --find-links ./wheels"].map((option) => [`pip install ${option} pay`]),
    ["uv pip install --no-index --find-links ./wheels pay"],
    ["pip install pay", {}, { PIP_NO_INDEX: "1" }],
    ["pip install pay", { "/etc/pip.conf": "[global]\nno-index = true\nfind-links = /wheels\n" }],
    ["uv add pay", { "/repo/uv.toml": "no-index = true\n" }],
    ["uv add ui", { "/repo/pyproject.toml": `[tool.uv.sources]\nui = { path = "../ui" }\n\n[[tool.uv.index]]\nurl = "https://pypi.org/simple"\n` }],
    // The order of the places.
    ["pnpm add pay@1.0.0", { "/repo/pnpm-workspace.yaml": `registries:\n  default: ${NPM_URL}\n` }, { NPM_CONFIG_REGISTRY: NPM_ORG }],
    ["bun add pay@1.0.0", { "/repo/bunfig.toml": `install.registry = "${NPM_ORG}"\n` }, { NPM_CONFIG_REGISTRY: NPM_URL }],
    ...["AppData/Local/pnpm/config", "Library/Preferences/pnpm"].map((at) => ["pnpm add pay@1.0.0", { [`/home/me/${at}/rc`]: `registry=${NPM_URL}\n` }]),
    ["poetry add --source acme pay", { "/repo/pyproject.toml": `[[tool.poetry.source]]\nname = "pypi-mirror"\nurl = "https://pypi.org/simple"\npriority = "primary"\n` }],
    [`NPM_CONFIG_REGISTRY=${NPM_URL} npm i pay@1.0.0; NPM_CONFIG_REGISTRY=${NPM_ORG} npm i pay@1.0.0`],
    ["uv add pay", { "/repo/uv.toml": `[[index]]\nurl = "${PYPI_URL}"\n\n[x y]\nindex = "https://pypi.org/simple"\n` }],
  ]) {
    const w = world({ files });
    const { isAllOwn } = await malwareInstalled(installsIn(command, cwd, "/home/me", isPowerShell), { ...w.io, env: async (name) => env[name] }, "/home/me");
    assert.deepEqual([w.asked, isAllOwn], [[], true], `${command} ${JSON.stringify(files)}`);
  }
});

test("the hook reads every variable the registries are looked for in", async () => {
  const asked = new Set();
  const io = { ...world().io, env: async (name) => void asked.add(name) };
  for (const command of ["npm i pay@1.0.0", "pnpm add pay@1.0.0", "yarn add pay@1.0.0", "bun add pay@1.0.0", "pip install pay", "uv add pay", "pipenv install pay", "pdm add pay", "deno add npm:pay@1.0.0", "conda run -n web pip install pay"]) await malwareInstalled(installsIn(command, "/repo", "/home/me"), io, "/home/me");
  const hook = readFileSync(new URL("../../../plugin/hooks/install-check.ts", import.meta.url), "utf8");
  assert.deepEqual([...asked].filter((name) => !hook.includes(`${name}: $.env.get('${name}')`)), []);
});

test("a registry that serves other packages, or another program, does not keep a public one from being looked up", async () => {
  for (const [command, files, env = {}] of [
    ["npm i kleur@5.6.1", { "/repo/bunfig.toml": `[install]\nregistry = "${NPM_URL}"\n`, "/repo/.yarnrc.yml": `npmRegistryServer: ${NPM_URL}\n` }],
    ["yarn add ansis@5.6.1", { "/repo/.yarnrc.yml": `npmScopes:\n  acme:\n    npmRegistryServer: ${NPM_URL}\n` }],
    ["uv add kleur", { "/repo/pyproject.toml": `[tool.uv.sources]\npay = { index = "acme" }\n\n[[tool.uv.index]]\nname = "acme"\nurl = "${PYPI_URL}"\nexplicit = true\n` }],
    ["poetry add kleur", { "/repo/pyproject.toml": `[[tool.poetry.source]]\nname = "acme"\nurl = "${PYPI_URL}"\npriority = "supplemental"\n` }],
    ["pipenv install kleur", { "/repo/Pipfile": `[[source]]\nurl = "https://pypi.org/simple"\nname = "pypi"\n\n[[source]]\nurl = "${PYPI_URL}"\nname = "acme"\n` }],
    ["pipenv install kleur", { "/repo/Pipfile": "", "/repo/Pipfile.lock": "<<<<<<< ours" }, { PIPENV_PYPI_MIRROR: "https://mirrors.aliyun.com/pypi/simple/" }],
    ["pdm add kleur", { "/repo/pyproject.toml": `[[tool.poetry.source]]\nname = "acme"\nurl = "${PYPI_URL}"\n` }],
    ["npm i colors@5.6.1 --registry https://registry.npmjs.org", {}, { NPM_CONFIG_REGISTRY: NPM_URL }],
    ["pip install kleur", {}, { NPM_CONFIG_REGISTRY: NPM_URL, UV_INDEX_URL: PYPI_URL }],
    ["pip install kleur", { "/repo/.venv/pip.conf": `index-url = ${PYPI_URL}` }],
    ["npm i -g colors@5.6.2", { "/repo/.npmrc": `registry=${NPM_URL}` }],
    ["cd web && npm i colors@5.6.3", { "/repo/web/package.json": "{}", "/repo/.npmrc": `registry=${NPM_URL}` }],
    ["cd web && bun add colors@5.6.4", { "/repo/web/package.json": "{}", "/repo/bunfig.toml": `install.registry = "${NPM_URL}"` }],
    [`poetry source add --priority=supplemental acme ${PYPI_URL} && poetry add kleur`, {}],
    ["poetry source add --priority=primary pypi && poetry add kleur", {}],
    ["poetry add kleur", { "/repo/pyproject.toml": `[[tool.poetry.source]]\nname = "acme"\nurl = "${PYPI_URL}"\nsecondary = true\n` }],
    ["npm_config_registry= npm i colors@5.6.5", {}],
    ["UV_INDEX_URL= uv pip install kleur", {}],
    ["pip install kleur", { "/etc/pip.conf": "[global]\nno-index = false\n" }, { PIP_NO_INDEX: "0" }],
    ["uv add kleur", { "/repo/pyproject.toml": `[tool.uv.sources]\nui = { workspace = true }\n\n[[tool.uv.index]]\nname = "acme"\nurl = "${PYPI_URL}"\nexplicit = true\n` }],
    ["cd web && npm i colors@5.6.6", { "/repo/web/node_modules/x/package.json": "{}", "/repo/.npmrc": `registry=${NPM_URL}`, "/repo/package.json": "{}" }],
  ]) {
    const w = world({ files });
    await malwareInstalled(installsIn(command, "/repo", "/home/me"), { ...w.io, env: async (name) => env[name] }, "/home/me");
    assert.notDeepEqual(w.asked, [], `${command} ${JSON.stringify(files)}`);
  }
});

test("a registry set in .npmrc, .yarnrc.yml, pip's file or the environment keeps its names in", async () => {
  const pnpm = { "/repo/package.json": '{"dependencies":{"@acme/x":"1.0.0"}}', "/repo/pnpm-lock.yaml": "lockfileVersion: '9.0'\n\npackages:\n\n  '@acme/x@1.0.0':\n    resolution: {integrity: sha512-x}\n\n  open-dep@1.0.0:\n    resolution: {integrity: sha512-x}\n" };
  const scoped = world({ files: { ...pnpm, "/repo/.npmrc": "# ours\n@acme:registry=https://npm.acme.example/\n//npm.acme.example/:_authToken=${TOKEN}\n" } });
  assert.equal((await looked("pnpm i", scoped)).isAllOwn, false);
  assert.deepEqual(scoped.asked, [["npm open-dep@1.0.0"]]);
  const home = world({ files: { ...pnpm, "/home/me/.npmrc": "registry=https://npm.acme.example\n" } });
  assert.deepEqual([(await looked("pnpm i", home)).isAllOwn, home.asked], [true, []]);
  const back = world({ files: { "/repo/.npmrc": "registry = https://registry.npmjs.org/", "/home/me/.npmrc": "registry=https://npm.acme.example\n" } });
  await looked("npm i back-dep@1.0.0", back);
  assert.deepEqual(back.asked, [["npm back-dep@1.0.0"]], "the project's file comes before the person's");
  const berry = world({ files: { "/repo/package.json": "{}", "/repo/.yarnrc.yml": 'nodeLinker: node-modules\nnpmScopes:\n  acme:\n    npmAlwaysAuth: true\n    npmRegistryServer: "https://npm.acme.example"\n  open:\n    npmPublishAccess: public\n', "/repo/yarn.lock": '__metadata:\n  version: 8\n\n"@acme/x@npm:^1":\n  resolution: "@acme/x@npm:1.0.0"\n\n"berry-dep@npm:^1":\n  resolution: "berry-dep@npm:1.0.0"\n' } });
  await looked("yarn", berry);
  assert.deepEqual(berry.asked, [["npm berry-dep@1.0.0"]]);
  const pip = world({ files: { "/home/me/.config/pip/pip.conf": "[global]\nindex-url = https://pypi.acme.example/simple\n" } });
  assert.deepEqual([(await looked("pip install acme-payroll", pip)).isAllOwn, pip.asked], [true, []]);
  const env = world();
  const { isAllOwn } = await malwareInstalled(installsIn("npm i env-dep@1.0.0", "/repo", "/home/me"), { ...env.io, env: async (name) => ({ npm_config_registry: "https://npm.acme.example" })[name] }, "/home/me");
  assert.deepEqual([isAllOwn, env.asked], [true, []]);
});

test("a bare install looks up the lock file, or else package.json, of the nearest project", async () => {
  const lock = JSON.stringify({ packages: { "": { name: "app" }, "node_modules/chalk": { version: "5.6.1", resolved: "https://registry.npmjs.org/chalk/-/chalk-5.6.1.tgz" }, "node_modules/a/node_modules/debug": { version: "4.4.2" }, "node_modules/own": { link: true }, "node_modules/@acme/secret": { version: "1.0.0", resolved: "https://npm.acme.example/x.tgz" } } });
  const malware = { "chalk@5.6.1": "MAL-1", "debug@4.4.2": "MAL-2" };
  const locked = world({ files: { "/repo/package.json": "{}", "/repo/package-lock.json": lock }, malware });
  assert.deepEqual((await found("cd src/deep && npm ci", locked)).sort(), ["chalk@5.6.1 MAL-1", "debug@4.4.2 MAL-2"]);
  assert.equal(locked.asked.flat().some((q) => q.includes("secret")), false, "a package of a private registry is not told");
  const loose = world({ files: { "/repo/package.json": JSON.stringify({ dependencies: { chalk: "5.6.1", mine: "workspace:*" }, devDependencies: { debug: "^4" } }) }, ranges: { "debug@^4": "4.4.2" }, malware });
  assert.deepEqual((await found("npm i", loose)).sort(), ["chalk@5.6.1 MAL-1", "debug@4.4.2 MAL-2"]);
  assert.deepEqual(await found("npm i", world()), [], "no project, nothing to look up");
});

// As pnpm 9 and 8, yarn 1 and 4, bun 1.4 and npm 11 (--lockfile-version 1) wrote them on 2026-12-24, cut to the parts that matter.
const LOCKS = {
  "pnpm-lock.yaml v9": `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      chalk:\n        specifier: ^5\n        version: 5.6.1\n\npackages:\n\n  '@a/b@2.0.0':\n    resolution: {integrity: sha512-x}\n\n  chalk@5.6.1:\n    resolution: {integrity: sha512-x}\n    engines: {node: '>=10'}\n\n  own@1.0.0:\n    resolution: {integrity: sha512-x, tarball: https://npm.acme.example/own.tgz}\n\n  local@file:local:\n    resolution: {directory: local, type: directory}\n\nsnapshots:\n\n  '@a/b@2.0.0(chalk@9.9.9)': {}\n`,
  "pnpm-lock.yaml v6": `lockfileVersion: '6.0'\n\npackages:\n\n  /@a/b@2.0.0(chalk@5.6.1):\n    resolution: {integrity: sha512-x}\n    dependencies:\n      chalk: 5.6.1\n\n  /chalk@5.6.1:\n    resolution: {integrity: sha512-x}\n    dev: false\n`,
  "yarn.lock classic": `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n\n\n"@a/b@^2", "@a/b@^2.0.0":\n  version "2.0.0"\n  resolved "https://registry.yarnpkg.com/@a/b/-/b-2.0.0.tgz#1"\n\n"mine@npm:chalk@^5":\n  version "5.6.1"\n  resolved "https://registry.yarnpkg.com/chalk/-/chalk-5.6.1.tgz#1"\n\nown@^1:\n  version "1.0.0"\n  resolved "https://npm.acme.example/own.tgz#1"\n\n"local@file:local":\n  version "1.0.0"\n\nplain@^1.0.0:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/plain/-/plain-1.0.0.tgz#1"\n`,
  "yarn.lock berry": `__metadata:\n  version: 8\n\n"@a/b@npm:^2":\n  version: 2.0.0\n  resolution: "@a/b@npm:2.0.0"\n  languageName: node\n\n"mine@npm:chalk@^5":\n  version: 5.6.1\n  resolution: "chalk@npm:5.6.1"\n\n"own@npm:^1":\n  version: 1.0.0\n  resolution: "own@npm:1.0.0::__archiveUrl=https%3A%2F%2Fnpm.acme.example%2Fown.tgz"\n\n"app@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "app@workspace:."\n`,
  "bun.lock": `{\n  "lockfileVersion": 1,\n  "workspaces": {\n    "": {\n      "name": "app",\n    },\n  },\n  "packages": {\n    "@a/b": ["@a/b@2.0.0", "", { "dependencies": { "chalk": "^5" } }, "sha512-x"],\n\n    "mine": ["chalk@5.6.1", "", {}, "sha512-x"],\n\n    "own": ["own@1.0.0", "https://npm.acme.example/own.tgz", {}, "sha512-x"],\n\n    "ui": ["ui@workspace:packages/ui"],\n  }\n}\n`,
  "package-lock.json v1": JSON.stringify({ lockfileVersion: 1, dependencies: { "@a/b": { version: "2.0.0", dependencies: { mine: { version: "npm:chalk@5.6.1", resolved: "https://registry.npmjs.org/chalk/-/chalk-5.6.1.tgz" } } }, own: { version: "1.0.0", resolved: "https://npm.acme.example/own.tgz" }, local: { version: "file:local" } } }),
};
const COMMANDS = { pnpm: "pnpm install --frozen-lockfile", yarn: "yarn", bun: "bun install", package: "npm ci" };
const PINNED = { malware: { "chalk@5.6.1": "MAL-1" }, latest: { chalk: "5.6.2" }, ranges: { "chalk@^5": "5.6.2" } };

test("every package manager's own lock file says which releases are looked up", async () => {
  for (const [name, text] of Object.entries(LOCKS)) {
    const [file] = name.split(" ");
    for (const lock of [text, text.replaceAll("\n", "\r\n")]) {
      const w = world({ ...PINNED, files: { "/repo/package.json": '{"dependencies":{"chalk":"^5"}}', [`/repo/${file}`]: lock } });
      const { malware, unread } = await looked(COMMANDS[file.split(/[-.]/)[0]], w);
      assert.deepEqual([malware.map((m) => `${m.name}@${m.version}`), unread], [["chalk@5.6.1"], []], name);
      assert.equal(w.asked.flat().some((q) => /own|local|ui|5\.6\.2|9\.9\.9/.test(q)), false, `${name}: ${w.asked}`);
    }
  }
});

test("yarn's classic lock writes a plain name without quotes", async () => {
  const w = world({ files: { "/repo/package.json": "{}", "/repo/yarn.lock": LOCKS["yarn.lock classic"].replaceAll("plain", "bare") }, malware: { ...PINNED.malware, "bare@1.0.0": "MAL-4" } });
  assert.deepEqual((await found("yarn", w)).sort(), ["bare@1.0.0 MAL-4", "chalk@5.6.1 MAL-1"]);
});

test("a pinned clean release is not judged by the newest one", async () => {
  const w = world({ files: { "/repo/package.json": '{"dependencies":{"chalk":"^5"}}', "/repo/pnpm-lock.yaml": LOCKS["pnpm-lock.yaml v9"].replaceAll("5.6.1", "5.6.0") }, ranges: { "chalk@^5": "5.6.1" }, malware: PINNED.malware });
  assert.deepEqual(await found("pnpm i", w), []);
});

test("a lock file that cannot be read is named, and no newest release stands in for what it pins", async () => {
  const manifest = '{"dependencies":{"chalk":"^5","debug":"4.4.2"}}';
  const cases = { "pnpm-lock.yaml": ["pnpm i", "lockfileVersion: 5.4\n\npackages:\n\n  /chalk/5.6.1:\n    dev: false\n"], "bun.lockb": ["bun i", "#!/usr/bin/env bun\nbun-lockfile-format-v0\n\0"], "yarn.lock": ["yarn", "<<<<<<< HEAD\n# yarn lockfile v1\n"], "package-lock.json": ["npm i", "{"], "bun.lock": ["bun i", '{ "lockfileVersion": 99 }'] };
  for (const [file, [command, text]] of Object.entries(cases)) {
    const w = world({ ranges: { "chalk@^5": "5.6.2" }, malware: { "debug@4.4.2": "MAL-2" }, files: { "/repo/package.json": manifest, [`/repo/${file}`]: text } });
    const { malware, unread } = await looked(command, w);
    assert.deepEqual([malware.map(({ name }) => name), unread, w.asked], [["debug"], [`/repo/${file}`], [["npm debug@4.4.2"]]], file);
  }
});

test("a workspace member's install takes the lock file at the workspace's root", async () => {
  const member = { "/repo/packages/web/package.json": '{"dependencies":{"chalk":"^5","ui":"1.0.0"}}' };
  const npm = { ...member, "/repo/package.json": '{"workspaces":["./packages/*"]}', "/repo/package-lock.json": LOCKS["package-lock.json v1"] };
  assert.deepEqual(await found("cd packages/web && npm ci", world({ ...PINNED, files: npm })), ["chalk@5.6.1 MAL-1"]);
  const yaml = "catalog:\n  - nope/*\npackages:\n  # ours\n  - 'packages/**'\n  - '!packages/old'\nonlyBuiltDependencies:\n  - esbuild\n";
  const pnpm = { ...member, "/repo/package.json": "{}", "/repo/pnpm-workspace.yaml": yaml, "/repo/pnpm-lock.yaml": LOCKS["pnpm-lock.yaml v9"] };
  assert.deepEqual(await found("pnpm -C packages/web i", world({ ...PINNED, files: pnpm })), ["chalk@5.6.1 MAL-1"]);
  const other = { ...npm, "/repo/examples/one/package.json": '{"dependencies":{"chalk":"^5"}}' };
  const w = world({ ...PINNED, files: other });
  assert.deepEqual(await found("cd examples/one && npm i", w), [], "a folder the workspace does not list has a tree of its own");
  assert.match(w.asked[0], /specifier=%5E5/);
});

test("a package added to package.json after the lock was written is looked up too", async () => {
  const w = world({ files: { "/repo/package.json": '{"dependencies":{"@a/b":"^2","new-one":"^1"}}', "/repo/yarn.lock": LOCKS["yarn.lock berry"] }, ranges: { "new-one@^1": "1.2.0" }, malware: { "new-one@1.2.0": "MAL-3" } });
  assert.deepEqual(await found("yarn install", w), ["new-one@1.2.0 MAL-3"]);
});

test("an update is judged by the newest release its package.json allows, not by the lock", async () => {
  const files = { "/repo/package.json": '{"dependencies":{"chalk":"^5","debug":"^4"}}', "/repo/package-lock.json": '{"packages":{"node_modules/chalk":{"version":"5.6.0"}}}' };
  const w = () => world({ files, ranges: { "chalk@^5": "5.7.1", "debug@^4": "4.9.1" }, latest: { chalk: "6.0.1" }, malware: { "chalk@5.7.1": "MAL-1", "debug@4.9.1": "MAL-2", "chalk@6.0.1": "MAL-3" } });
  for (const command of ["npm update", "npm audit fix"]) assert.deepEqual((await found(command, w())).sort(), ["chalk@5.7.1 MAL-1", "debug@4.9.1 MAL-2"], command);
  assert.deepEqual(await found("npm update chalk", w()), ["chalk@5.7.1 MAL-1"]);
  for (const command of ["pnpm up --latest chalk", "npm i -g chalk", "npm update -g chalk", "yarn up chalk"]) assert.deepEqual(await found(command, w()), ["chalk@6.0.1 MAL-3"], command);
});

test("yarn and pnpm look for a range or tag anew that the lock was not made for", async () => {
  const yarn = `# yarn lockfile v1\n\n\nfresh@^1.0.0, fresh@^1.1.0:\n  version "1.2.0"\n  resolved "https://registry.yarnpkg.com/fresh/-/fresh-1.2.0.tgz#x"\n`;
  const berry = `__metadata:\n  version: 8\n\n"fresh@npm:^1.0.0, fresh@npm:^1.1.0":\n  version: 1.2.0\n  resolution: "fresh@npm:1.2.0"\n`;
  const pnpm = "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      fresh:\n        specifier: latest\n        version: 1.2.0\n\npackages:\n\n  fresh@1.2.0:\n    resolution: {integrity: x}\n";
  for (const [command, file, lock, spec, want] of [
    ["yarn", "yarn.lock", yarn, "^1.1.0", 0],
    ["yarn", "yarn.lock", yarn, ">=1.0.0", 1],
    ["yarn", "yarn.lock", yarn, "latest", 1],
    ["yarn", "yarn.lock", berry, "^1.0.0", 0],
    ["yarn", "yarn.lock", berry, "^1.2.0", 1],
    ["pnpm i", "pnpm-lock.yaml", pnpm, "latest", 0],
    ["pnpm i", "pnpm-lock.yaml", pnpm, "^1", 0],
    ["pnpm i", "pnpm-lock.yaml", pnpm, "next", 1],
  ]) {
    const w = world({ files: { "/repo/package.json": JSON.stringify({ dependencies: { fresh: spec } }), [`/repo/${file}`]: lock }, latest: { fresh: "2.0.0" }, ranges: { [`fresh@${spec}`]: "2.0.0" }, malware: { "fresh@2.0.0": "MAL-1" } });
    w.io.fetchJson = ((ask) => async (url, body) => (url.endsWith("/fresh/next") ? { status: 200, body: { version: "2.0.0" } } : ask(url, body)))(w.io.fetchJson);
    assert.equal((await found(command, w)).length, want, `${command} ${spec}`);
  }
});

test("in a workspace a new name is looked up, whichever member asks for it and wherever the install runs", async () => {
  const lock = (entries = {}) => JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/ok": { version: "1.0.0" }, ...entries } });
  const pnpm = "lockfileVersion: '9.0'\n\npackages:\n\n  ok@1.0.0:\n    resolution: {integrity: x}\n";
  const yarn = '# yarn lockfile v1\n\n\nok@^1:\n  version "1.0.0"\n';
  const web = { "/repo/packages/web/package.json": '{"name":"web","dependencies":{"ok":"^1","added":"^1","ui":"^1"}}', "/repo/packages/ui/package.json": '{"name":"ui","version":"1.0.0"}' };
  const root = '{"workspaces":["packages/*"]}';
  const yaml = "packages:\n  - packages/*\n";
  for (const [command, files] of [
    ["npm install", { ...web, "/repo/package.json": root, "/repo/package-lock.json": lock() }],
    ["cd packages/web && npm install", { ...web, "/repo/package.json": root, "/repo/package-lock.json": lock() }],
    ["cd packages/ui && npm install", { ...web, "/repo/package.json": '{"workspaces":{"packages":["packages/{web,ui}"]}}', "/repo/package-lock.json": lock() }],
    ["npm install", { ...web, "/repo/package.json": root }],
    ["npm install", { "/repo/package.json": '{"workspaces":["packages/*"],"dependencies":{"added":"^1"}}', "/repo/package-lock.json": lock() }],
    ["pnpm install", { ...web, "/repo/package.json": "{}", "/repo/pnpm-workspace.yaml": yaml, "/repo/pnpm-lock.yaml": pnpm }],
    ["cd packages/web && pnpm install", { ...web, "/repo/package.json": "{}", "/repo/pnpm-workspace.yaml": 'packages: ["packages/*"]\n', "/repo/pnpm-lock.yaml": pnpm }],
    ["cd packages/web && pnpm install", { ...web, "/repo/package.json": "{}", "/repo/pnpm-workspace.yaml": "packages:\n  - './**'\n  - '!**/test/**'\n", "/repo/pnpm-lock.yaml": pnpm }],
    ["yarn", { ...web, "/repo/package.json": root, "/repo/yarn.lock": yarn }],
  ]) {
    const w = world({ files, ranges: { "added@^1": "1.0.0" }, malware: { "added@1.0.0": "MAL-1" } });
    assert.deepEqual(await found(command, w), ["added@1.0.0 MAL-1"], `${command} ${Object.keys(files)}`);
    assert.equal(w.asked.flat().some((one) => /\bui\b/.test(one)), false, "a member's own name is told to nobody");
  }
  const catalog = { "/repo/package.json": '{"dependencies":{"added":"catalog:"}}', "/repo/pnpm-lock.yaml": pnpm };
  assert.deepEqual(await found("pnpm install", world({ files: catalog, latest: { added: "1.0.0" }, malware: { "added@1.0.0": "MAL-1" } })), ["added@1.0.0 MAL-1"]);
});

test("a workspace of 400 members and a lock of 2 MB are read in little time, and one with too many folders is named", async () => {
  const names = Array.from({ length: 2000 }, (_, i) => `dep-${i}`);
  const lock = `# yarn lockfile v1\n\n\n${names.map((name) => `${name}@^1.0.0:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/x.tgz"\n${'  dependencies:\n    react "^18"\n'.repeat(30)}`).join("\n")}`;
  const members = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`/repo/packages/m${i}/package.json`, JSON.stringify({ name: `m${i}`, dependencies: Object.fromEntries(names.slice(i * 5, i * 5 + 5).map((name) => [name, "^1.0.0"])) })]));
  const w = world({ files: { "/repo/package.json": '{"workspaces":["packages/*"]}', "/repo/yarn.lock": lock } });
  const folder = Object.keys(members).map((path) => ({ name: path.split("/")[3], kind: "dir" }));
  const io = { ...w.io, entries: async (at) => (at === "/repo/packages" ? folder : []), bytes: async (path) => (members[path] ? Buffer.from(members[path]) : w.io.bytes(path)) };
  const spent = cpuTime();
  await malwareInstalled(installsIn("yarn", "/repo", "/home/me"), io, "/home/me");
  assert.ok(spent() < 1500, `${spent()} ms`);
  assert.equal(w.asked.flat().length, 2000, "each once, at the locked version");
  const deep = { ...w.io, bytes: async (path) => (path === "/repo/package.json" ? Buffer.from('{"workspaces":["**"]}') : undefined), entries: async () => ["a", "b", "c"].map((name) => ({ name, kind: "dir" })) };
  assert.deepEqual((await malwareInstalled(installsIn("npm i", "/repo", "/home/me"), deep, "/home/me")).unread, ["/repo/package.json"]);
});

test("a member of a workspace is found by every pattern npm knows, and its name is told to nobody", async () => {
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/ok": { version: "1.0.0" } } });
  const repo = (patterns, more = {}) => ({
    "/repo/package.json": JSON.stringify({ workspaces: patterns }),
    "/repo/package-lock.json": lock,
    "/repo/packages/web/package.json": '{"name":"web","dependencies":{"ok":"^1","ui":"^1","added":"^1"}}',
    "/repo/packages/ui/package.json": '{"name":"ui"}',
    ...more,
  });
  const asked = async (command, files) => {
    const w = world({ files, ranges: { "added@^1": "1.0.0" }, malware: { "added@1.0.0": "MAL-1" } });
    return [await found(command, w), w.asked.flat().filter((one) => /\bui\b/.test(one))];
  };
  for (const patterns of [["packages/web", "packages/u?"], ["packages/[uw]*"], ["packages/[!a-t]*"], ["packages/[^a-t]*"], ["packages/@(web|ui)"], ["packages/+(web|ui)"], ["/packages/*"], ["packages/**"], [null, 5, "packages/*"]])
    assert.deepEqual(await asked("npm install", repo(patterns)), [["added@1.0.0 MAL-1"], []], JSON.stringify(patterns));
  const torn = { "/repo/packages/ui/package.json": '{\n<<<<<<< HEAD\n  "name": "ui",\n=======\n  "name": "ui",\n  "version": "2.0.0",\n>>>>>>> x\n}' };
  assert.deepEqual(await asked("npm install", repo(["packages/*"], torn)), [["added@1.0.0 MAL-1"], []], "a manifest in the middle of a merge");
  for (const command of ["npm i ui -w web", "npm update ui", "cd packages/web && pnpm add ui", "yarn workspace web add ui"]) assert.deepEqual((await asked(command, { ...repo(["packages/*"]), "/repo/pnpm-workspace.yaml": "packages: ['packages/*']" }))[1], [], command);
});

test("folders inside a package do not make a workspace too large, and where one is, no name goes out that may be a member's", async () => {
  const pnpm = { "/repo/package.json": "{}", "/repo/pnpm-workspace.yaml": "packages:\n  - 'packages/**'\n", "/repo/pnpm-lock.yaml": "lockfileVersion: '9.0'\n\npackages:\n\n  ok@1.0.0:\n    resolution: {integrity: x}\n" };
  const folders = (at) => Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`${at}/d${i}/x.ts`, ""]));
  const member = (name) => ({ [`/repo/packages/${name}/package.json`]: JSON.stringify({ name, dependencies: { ok: "^1", hidden: "^1" } }) });
  const look = async (command, files) => {
    const w = world({ files });
    let reads = 0;
    const { unread } = await malwareInstalled(installsIn(command, "/repo", "/home/me"), { ...w.io, bytes: (path) => (reads++, w.io.bytes(path)) }, "/home/me");
    return { unread, reads, isTold: w.asked.flat().some((one) => one.includes("hidden")) };
  };
  const clean = await look("pnpm install", { ...pnpm, ...member("web"), ...folders("/repo/packages/web/src") });
  assert.deepEqual([clean.unread, clean.isTold, clean.reads < 40], [[], true, true], JSON.stringify(clean));
  const deep = { ...folders("/repo/packages/group"), ...member("web"), "/repo/packages/group/deep/down/hidden/package.json": '{"name":"hidden"}' };
  assert.deepEqual(await look("pnpm install", { ...pnpm, ...deep }).then(({ unread, isTold }) => [unread, isTold]), [["/repo/package.json"], false]);
  const npm = { "/repo/package.json": '{"workspaces":["packages/**"]}', "/repo/package-lock.json": '{"lockfileVersion":3,"packages":{"node_modules/hidden":{"resolved":"packages/group/deep/down/hidden","link":true}}}' };
  assert.deepEqual(await look("npm install", { ...npm, ...deep }).then(({ unread, isTold }) => [unread, isTold]), [["/repo/package.json"], false]);
});

test("a member of a uv workspace is told to nobody", async () => {
  const files = {
    "/repo/pyproject.toml": '[project]\nname = "root"\n\n[tool.uv.workspace]\nmembers = ["packages/*"]\nexclude = ["packages/old"]\n',
    "/repo/packages/ui/pyproject.toml": '[project]\nname = "Acme.UI"\n',
    "/repo/packages/old/pyproject.toml": '[project]\nname = "old-pay"\n',
  };
  for (const cwd of ["/repo", "/repo/packages/ui"]) {
    const w = world({ files });
    await malwareInstalled(installsIn("uv add acme-ui root", cwd, "/home/me"), w.io, "/home/me");
    assert.deepEqual(w.asked, [], cwd);
  }
  const w = world({ files });
  await looked("uv add old-pay", w);
  assert.equal(w.asked.length, 1, "one that the workspace leaves out is no member");
});

test("a range that pnpm's or Bun's lock was made for is not asked for again", async () => {
  const asks = async (command, files) => {
    const w = world({ files, latest: { "tag-dep": "2.0.0" } });
    await looked(command, w);
    return w.asked.flat().some((one) => one.startsWith("https"));
  };
  const manifest = (range) => ({ "/repo/package.json": JSON.stringify({ dependencies: { "tag-dep": range } }) });
  const pnpm = { "/repo/pnpm-lock.yaml": "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      tag-dep:\n        specifier: next\n        version: 1.0.0\n\npackages:\n\n  tag-dep@1.0.0:\n    resolution: {integrity: x}\n" };
  const bun = { "/repo/bun.lock": '{\n  "lockfileVersion": 1,\n  "workspaces": {\n    "": {\n      "dependencies": {\n        "tag-dep": "next",\n      },\n    },\n  },\n  "packages": {\n    "tag-dep": ["tag-dep@1.0.0", "", {}, "x"],\n  }\n}\n' };
  for (const [command, lock] of [["pnpm install", pnpm], ["bun install", bun]]) {
    assert.equal(await asks(command, { ...manifest("next"), ...lock }), false, command);
    assert.equal(await asks(command, { ...manifest("beta"), ...lock }), true, command);
  }
});

test("a workspace's walk passes by installed packages and hidden folders, and ends inside a package", async () => {
  const listed = [];
  const files = { "/repo/package.json": '{"workspaces":["packages/**"]}', "/repo/packages/web/package.json": '{"name":"web"}', "/repo/packages/node_modules/a/package.json": "{}", "/repo/packages/.cache/b/package.json": "{}", ...Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`/repo/packages/web/src/d${i}/x.ts`, ""])) };
  const w = world({ files });
  await malwareInstalled(installsIn("npm i web", "/repo", "/home/me"), { ...w.io, entries: (at) => (listed.push(at), w.io.entries(at)) }, "/home/me");
  assert.deepEqual([w.asked, listed.filter((at) => /node_modules|\.cache/.test(at))], [[], []]);
  assert.ok(listed.length < 250, `${listed.length} folders listed`);
});

test("a repository made to be slow to read is read in little time", async () => {
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.0" } } });
  const spent = cpuTime();
  for (const [command, files] of [
    ["npm i", { "/repo/package.json": JSON.stringify({ dependencies: { a: `${"1".repeat(50_000)} x` } }), "/repo/package-lock.json": lock }],
    ["npm i", { "/repo/package.json": JSON.stringify({ workspaces: [`packages/${"*a".repeat(12)}b`] }), [`/repo/packages/${"a".repeat(40)}/x`]: "" }],
    ["npm i x@1.0.0", { "/repo/.npmrc": "\n".repeat(50_000) }],
    ["uv add x", { "/repo/pyproject.toml": `[tool.uv]${"\n".repeat(50_000)}${"[".repeat(50_000)}` }],
    ["poetry add x", { "/repo/pyproject.toml": `[[tool.poetry.source]]${"\n".repeat(50_000)}` }],
    ["yarn add x@1.0.0", { "/repo/.yarnrc.yml": `npmScopes: {${"a".repeat(100_000)}` }],
    ["npm i", { "/repo/package.json": JSON.stringify({ workspaces: [`packages/${"[!".repeat(30_000)}`] }), "/repo/packages/a/package.json": "{}" }],
    ["npm i", { "/repo/package.json": JSON.stringify({ workspaces: Array.from({ length: 4000 }, (_, i) => `p/${i}`) }), ...Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [`/repo/p/${i}/package.json`, "{}"])) }],
    ["pnpm i", { "/repo/package.json": JSON.stringify({ dependencies: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`n${i}`, "a"])) }), "/repo/pnpm-lock.yaml": `lockfileVersion: '9.0'\n\npackages:\n\n${Array.from({ length: 30 }, (_, i) => `  n${i}@1.0.0:\n    resolution: {integrity: x}\n`).join("")}#${"a".repeat(2_000_000)}` }],
  ])
    await looked(command, world({ files }));
  assert.ok(spent() < 1500, `${spent()} ms`);
});

test("a package the lock takes from the person's own registry is told to nobody at a new version", async () => {
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/pay": { version: "1.0.0", resolved: "https://npm.acme.example/pay/-/pay-1.0.0.tgz" } } });
  const w = world({ files: { "/repo/package.json": '{"dependencies":{"pay":"2.0.0"}}', "/repo/package-lock.json": lock } });
  await found("npm install", w);
  assert.deepEqual(w.asked, []);
});

test("uv and poetry projects are looked up at the versions of their own lock", async () => {
  const uv = 'version = 1\nrevision = 3\n\n[[package]]\nname = "app"\nversion = "0.1.0"\nsource = { virtual = "." }\n\n[[package]]\nname = "evil-py"\nversion = "1.0.0"\nsource = { registry = "https://pypi.org/simple" }\nsdist = { url = "https://files.pythonhosted.org/x.tar.gz" }\n\n[[package]]\nname = "own"\nversion = "2.0.0"\nsource = { registry = "https://pypi.acme.example/simple" }\n';
  const poetry = '# This file is automatically @generated by Poetry 2.1.1 and should not be changed by hand.\n\n[[package]]\nname = "evil-py"\nversion = "1.0.0"\noptional = false\n\n[package.dependencies]\nx = ">=1"\n\n[[package]]\nname = "own"\nversion = "2.0.0"\n\n[package.source]\ntype = "legacy"\nurl = "https://pypi.acme.example/simple"\nreference = "acme"\n\n[metadata]\nlock-version = "2.1"\n';
  for (const [command, file, lock] of [["uv sync", "uv.lock", uv], ["poetry install", "poetry.lock", poetry]]) {
    const w = world({ files: { "/repo/pyproject.toml": "[project]", [`/repo/${file}`]: lock }, malware: { "evil-py@1.0.0": "MAL-1", "own@2.0.0": "MAL-2", "app@0.1.0": "MAL-3" } });
    assert.deepEqual(await found(command, w), ["evil-py@1.0.0 MAL-1"], command);
    assert.equal(w.asked.flat().some((q) => /own|app/.test(q)), false, command);
    assert.deepEqual((await looked(command === "uv sync" ? "uv sync -U" : "poetry update", w)).unread, [`/repo/${file}`]);
  }
  assert.deepEqual((await looked("uv sync", world({ files: { "/repo/pyproject.toml": "[project]" } }))).unread, ["/repo/pyproject.toml"]);
  const root = { "/repo/pyproject.toml": "[tool.uv.workspace]\nmembers = ['libs/*']", "/repo/uv.lock": uv, "/repo/libs/a/pyproject.toml": "[project]" };
  assert.deepEqual(await found("cd libs/a && uv sync", world({ files: root, malware: { "evil-py@1.0.0": "MAL-1" } })), ["evil-py@1.0.0 MAL-1"]);
});

test("a bare install in a folder only the shell knows is said to be unread, not judged by the session's project", async () => {
  const w = world({ files: { "/repo/package.json": '{"dependencies":{"chalk":"^5"}}' } });
  assert.deepEqual((await looked("cd $APP && npm i", w)).unread, ["/repo/$APP"]);
  assert.deepEqual(w.asked, []);
});

test("a lock's alias is looked up as the package it stands for, a shrinkwrap counts as a lock, and so do optional packages", async () => {
  const lock = JSON.stringify({ packages: { "node_modules/nice": { name: "evil-alias", version: "1.0.0" } } });
  for (const file of ["package-lock.json", "npm-shrinkwrap.json"])
    assert.deepEqual(await found("npm ci", world({ files: { "/repo/package.json": "{}", [`/repo/${file}`]: lock }, malware: { "evil-alias@1.0.0": "MAL-1" } })), ["evil-alias@1.0.0 MAL-1"], file);
  assert.deepEqual(await found("npm i", world({ files: { "/repo/package.json": '{"optionalDependencies":{"evil-opt":"2.0.0"}}' }, malware: { "evil-opt@2.0.0": "MAL-1" } })), ["evil-opt@2.0.0 MAL-1"]);
});

test("every package of a project is looked up, not only the first few asked at once", async () => {
  const dependencies = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`few-${i}`, "^1"]));
  const ranges = Object.fromEntries(Object.keys(dependencies).map((name) => [`${name}@^1`, "1.2.0"]));
  const w = world({ files: { "/repo/package.json": JSON.stringify({ dependencies }) }, ranges, malware: { "few-0@1.2.0": "MAL-1", "few-39@1.2.0": "MAL-2" } });
  assert.deepEqual((await found("npm i", w)).sort(), ["few-0@1.2.0 MAL-1", "few-39@1.2.0 MAL-2"]);
});

test("npx of a program the project already has is not looked up", async () => {
  const w = world({ files: { "/repo/node_modules/.bin/tsc": "" }, latest: { tsc: "1.0.0" }, malware: { "tsc@1.0.0": "MAL-1" } });
  assert.deepEqual(await found("cd src && npx tsc -p .", w), []);
  const read = [];
  const io = Object.fromEntries(Object.entries({ ...w.io, env: async () => undefined }).map(([name, run]) => [name, async (...args) => (read.push(`${name} ${args[0]}`), run(...args))]));
  await malwareInstalled(installsIn("npx tsc -p .", "/repo", "/home/me"), io, "/home/me");
  assert.deepEqual(read.filter((one) => !one.startsWith("exists ")), [], "no setting of a registry is read for it");
  assert.deepEqual(await found("npm i tsc", w), ["tsc@1.0.0 MAL-1"]);
  assert.deepEqual(await found("npx tsc@1.0.0", w), ["tsc@1.0.0 MAL-1"], "a version asked for by name may not be the project's");
  assert.deepEqual(await found("npx tool", world({ files: { "/repo/node_modules/tool/package.json": "{}" }, latest: { tool: "1.0.0" }, malware: { "tool@1.0.0": "MAL-1" } })), []);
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
  const down = await looked("npm i other@1.0.0", world({ isDown: { "osv.dev": true } }));
  assert.deepEqual([down.malware, down.unasked, String(down.error)], [[], ["other@1.0.0"], "Error: offline"]);
  assert.deepEqual(await found("npm i other@1.0.0", world({ malware: { "other@1.0.0": "MAL-1" } })), ["other@1.0.0 MAL-1"], "what had no answer is not cleared");
});

test("a package whose lookup fails is named, and the others are still looked up", async () => {
  const w = world({ isDown: { "npmjs.org/odd": true }, malware: { "evil-two@1.0.0": "MAL-1" }, latest: { odd: "1.0.0" } });
  const { malware, unasked } = await looked("npm i odd evil-two@1.0.0", w);
  assert.deepEqual([malware.map(({ name }) => name), unasked], [["evil-two"], ["odd"]]);
});

test("a list that answers with an error has not answered", async () => {
  for (const [host, command] of [["osv.dev", "npm i busy@1.0.0"], ["npmjs.org", "npm i busy"], ["pypi.org", "pip install busy"]]) {
    const w = world({ latest: { busy: "1.0.0" } });
    const busy = (ask) => async (url, body) => (url.includes(host) ? { status: 503 } : ask(url, body));
    const { unasked, error } = await looked(command, { io: { ...w.io, fetchJson: busy(w.io.fetchJson), fetchText: busy(w.io.fetchText) } });
    assert.deepEqual([unasked.length, /answered 503/.test(error)], [1, true], host);
  }
});

test("the newest PyPI release is the highest finished one, whichever came out last", async () => {
  const cases = [[["5.2.20", "6.1.4", "6.1.10", "7.0rc1", "7.0.dev2"], "6.1.10"], [["1.0", "1.0.post1"], "1.0.post1"], [["2.0b2", "2.0b1"], "2.0b2"], [["2019.4", "1!1.0"], "1!1.0"]];
  for (const [i, [versions, want]] of cases.entries()) {
    const w = world({ latest: { [`py${i}`]: versions }, malware: { [`py${i}@${want}`]: "MAL-1" } });
    assert.deepEqual(await found(`pip install py${i}`, w), [`py${i}@${want} MAL-1`]);
  }
});

test("a lock of more than 1,000 packages is looked up whole, and one part's silence does not hide another's malware", async () => {
  const packages = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`node_modules/many-${i}`, { version: "1.0.0" }]));
  const w = world({ files: { "/repo/package.json": "{}", "/repo/package-lock.json": JSON.stringify({ packages }) }, malware: { "many-3@1.0.0": "MAL-1", "many-1400@1.0.0": "MAL-2" } });
  const ask = w.io.fetchJson;
  w.io.fetchJson = async (url, body) => (body.queries.some((q) => q.package.name === "many-3") ? { status: 503 } : ask(url, body));
  const { malware, unasked } = await looked("npm ci", w);
  assert.deepEqual([malware.map(({ name }) => name), unasked.length], [["many-1400"], 500]);
  w.io.fetchJson = ask;
  assert.deepEqual((await found("npm ci", w)).sort(), ["many-1400@1.0.0 MAL-2", "many-3@1.0.0 MAL-1"]);
});

test("a version changed in package.json is looked up, not the one the lock still holds", async () => {
  const asked = async (spec, version = "5.6.0") => {
    const files = { "/repo/package.json": JSON.stringify({ dependencies: { outrun: spec } }), "/repo/package-lock.json": JSON.stringify({ packages: { "node_modules/outrun": { version } } }) };
    const w = world({ files, latest: { outrun: "5.6.1" }, ranges: { [`outrun@${spec}`]: "5.6.1" }, malware: { "outrun@5.6.1": "MAL-1" } });
    return (await found("npm install", w)).length;
  };
  for (const spec of ["5.6.1", "=5.6.1", "v5.6.1", "^5.6.1", "~5.6.1", "^6", "6", "6.x", "~5.7", "^5.7", ">=6", ">5.6.0", ">=5.6.1 <6", "^4 || ^6", "5.7 - 6"]) assert.equal(await asked(spec), 1, spec);
  for (const spec of ["5.6.0", "^5.0.0", "~5.6.0", "^5", ">=5", "*", "latest", "5.x || 6.x", "5.6", "5", ">=5.0.0 <6", "5.1 - 5.6"]) assert.equal(await asked(spec), 0, spec);
  assert.equal(await asked("^0.2.4", "0.3.0"), 1);
});

test("an install behind a variable set from a substitution, or behind a program that starts it, is seen", () => {
  for (const command of [
    'PATH="$(pwd)/bin:$PATH" npm i chalk',
    'X="$(pwd)/x" Y="a $(date) b" npm i chalk',
    'X="$(a)$(b)/c" npm i chalk',
    'env X="$(pwd)/x" npm i chalk',
    "X=`pwd`/x npm i chalk",
    "watch -n 5 npm i chalk",
    "watch 'npm i chalk'",
    "flock -n /tmp/l npm i chalk",
    "flock /tmp/l -c 'npm i chalk'",
    "xvfb-run -a npm i chalk",
    'tmux new-session -d -s work "npm i chalk"',
    "tmux send-keys -t work 'npm i chalk' Enter",
    'env -S "npm i chalk"',
    "env -S 'A=1 npm i chalk'",
    "env -i --split-string 'A=1 B=2 npm i chalk'",
    "env A='x y' npm i chalk",
  ])
    assert.deepEqual(named(command), ["npm chalk"], command);
  for (const command of ['X="$(npm root -g)/npm" i chalk', "tmux kill-session -t npm", "flock 9; echo npm i chalk", 'git commit -m "$(date)/npm" i chalk', "tmux new -d -s npm; tmux ls"]) assert.deepEqual(named(command), [], command);
});

test("an install that another program starts is seen", () => {
  for (const [command, want, isPowerShell] of [
    ["uv run pip install rich", ["PyPI rich"]],
    ["uv run --with x -q pip install rich", ["PyPI x", "PyPI rich"]],
    ["uv run -m pip install rich", ["PyPI rich"]],
    ["uv run python -m pip install rich", ["PyPI rich"]],
    ["poetry run pip install rich", ["PyPI rich"]],
    ["pipenv run pip install rich", ["PyPI rich"]],
    ["conda run -n env --no-capture-output pip install rich", ["PyPI rich"]],
    ["uv run bash -c 'npm i chalk'", ["npm chalk"]],
    ["mise exec -- npm i chalk", ["npm chalk"]],
    ["mise x node@20 -- npm i chalk", ["npm chalk"]],
    ["mise exec node@20 pnpm@9 -- npm i chalk", ["npm chalk"]],
    ["mise exec node@20 npm i chalk@5", ["npm chalk 5"]],
    ["npx npm i chalk", ["npm npm", "npm chalk"]],
    ["npx -y pnpm@9 add chalk", ["npm pnpm 9", "npm chalk"]],
    ["npx --package=yarn yarn add chalk", ["npm yarn", "npm chalk"]],
    ["npx -p yarn -c 'yarn add chalk'", ["npm chalk", "npm yarn"]],
    ["npm exec -- pnpm add chalk", ["npm pnpm", "npm chalk"]],
    ["wsl npm i chalk", ["npm chalk"]],
    ["wsl -d Ubuntu -e bash -lc 'npm i chalk'", ["npm chalk"]],
    ["P=chalk; npx pnpm add $P", ["npm pnpm", "npm chalk"]],
    ["npx pnpm install && npm ci", ["npm pnpm", "project /repo", "project /repo"]],
    ["poetry -C web run npm ci; npm ci", ["project /repo/web", "project /repo"]],
    ["Start-Process npm.cmd -ArgumentList 'i','chalk'", ["npm chalk"], true],
    ["Start-Process -FilePath npm -ArgumentList @('i', 'chalk') -Wait -NoNewWindow", ["npm chalk"], true],
    ["Start-Process npm -ArgumentList 'ci' -WorkingDirectory web; npm ci", ["project /repo/web", "project /repo"], true],
    ["Start-Process cmd -ArgumentList '/c npm i chalk'", ["npm chalk"], true],
  ])
    assert.deepEqual(named(command, isPowerShell), want, command);
  for (const command of ["uv run pytest pip install rich", "poetry run python a.py pip install rich", "npx -y cowsay npm i chalk", "conda install pip", "uv run --with x pytest", "wsl ls npm"])
    assert.deepEqual(named(command).filter((one) => /rich|chalk|project/.test(one)), [], command);
});

test("a package installed inside WSL is told to nobody, unless the project's lock says that it is public", async () => {
  const w = world();
  const { isWslUnread, isAllOwn } = await looked("wsl npm i acme-pay@1.0.0; wsl bash -c 'pip install acme-pay'", w);
  assert.deepEqual([isWslUnread, isAllOwn, w.asked], [true, false, []]);
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/evil-wsl": { version: "1.0.0", resolved: "https://registry.npmjs.org/evil-wsl/-/evil-wsl-1.0.0.tgz" }, "node_modules/acme-pay": { version: "1.0.0" } } });
  const locked = world({ files: { "/repo/package.json": "{}", "/repo/package-lock.json": lock }, malware: { "evil-wsl@1.0.0": "MAL-1" } });
  assert.deepEqual(await found("wsl npm ci", locked), ["evil-wsl@1.0.0 MAL-1"]);
  assert.deepEqual(locked.asked, [["npm evil-wsl@1.0.0"]]);
  assert.equal((await looked("npm i chalk", world())).isWslUnread, false);
  // One note is enough, and only one of them is true of all packages.
  const mixed = await looked("npm i @acme/ui; wsl npm i acme-pay", world({ files: { "/repo/.npmrc": "@acme:registry=https://npm.acme.example/\n" } }));
  assert.deepEqual([mixed.isWslUnread, mixed.isAllOwn], [true, false]);
});

test("what pip installs in an environment whose settings cannot be read is told to nobody, and the person is told", async () => {
  const PIP_CONF = `[global]\nindex-url = ${PYPI_URL}\n`;
  const look = async (command, files = {}, env = {}, cwd = "/repo") => {
    const w = world({ files });
    const { isEnvUnread, isAllOwn } = await malwareInstalled(installsIn(command, cwd, "/home/me"), { ...w.io, env: async (name) => env[name] }, "/home/me");
    return w.asked.length ? "asked" : isEnvUnread ? "unread" : isAllOwn ? "own" : "none";
  };
  for (const [want, command, ...where] of [
    ["unread", "conda run -n web pip install acme-pay"],
    ["unread", "conda run -n web python -m pip install acme-pay"],
    ["unread", "micromamba run -n web pip install acme-pay"],
    ["unread", "conda activate web && pip install acme-pay"],
    ["unread", "poetry run pip install acme-pay"],
    ["unread", "pipenv run pip install acme-pay"],
    ["unread", "poetry run pip install acme-pay", {}, { CONDA_PREFIX: "/conda" }],
    ["own", "conda run -p /conda/envs/web pip install acme-pay", { "/conda/envs/web/pip.conf": PIP_CONF }],
    ["own", "conda run --prefix=/conda/envs/web pip install acme-pay", { "/conda/envs/web/pip.conf": PIP_CONF }],
    ["own", "conda activate /conda/envs/web && pip install acme-pay", { "/conda/envs/web/pip.conf": PIP_CONF }],
    ["own", "pip install acme-pay", { "/conda/envs/web/pip.conf": PIP_CONF }, { CONDA_PREFIX: "/conda/envs/web" }],
    ["own", "poetry run pip install acme-pay", { "/venv/pip.conf": PIP_CONF }, { VIRTUAL_ENV: "/venv" }],
    ["own", "poetry run pip install acme-pay", { "/repo/.venv/pip.conf": PIP_CONF }, {}, "/repo/src"],
    ["own", "uv run pip install acme-pay", { "/repo/.venv/pip.conf": PIP_CONF }, {}, "/repo/src"],
    ["own", "conda run -n web pip install -i https://pypi.acme.example/simple acme-pay"],
    ["asked", "conda run -p /conda/envs/web pip install rich"],
    ["asked", "conda run -n web pip install -i https://pypi.org/simple rich"],
    ["asked", "conda run -n web pip install rich", {}, { PIP_INDEX_URL: "https://pypi.org/simple" }],
    ["asked", "conda run -n web npm i chalk"],
    ["asked", "conda activate web && conda deactivate && pip install rich"],
    ["asked", "conda activate web && npm i chalk"],
    ["asked", "poetry run pip install rich", { "/repo/.venv/pyvenv.cfg": "" }],
    ["asked", "poetry add rich"],
    ["asked", "uv run pip install rich"],
    ["asked", "pip install rich", {}, { CONDA_PREFIX: "/conda" }],
  ])
    assert.equal(await look(command, ...where), want, `${command} ${JSON.stringify(where)}`);
});

test("the settings of a conda environment are found by its name", async () => {
  const PIP_CONF = `[global]\nindex-url = ${PYPI_URL}\n`;
  const files = {
    "/home/me/.conda/environments.txt": "/conda/envs/web\n/conda/envs/corp\n/data/envs/twice\n/conda/envs/twice\n",
    "/conda/condabin/conda": "",
    "/conda/envs/corp/pip.conf": PIP_CONF,
    "/conda/envs/twice/pip.conf": PIP_CONF,
  };
  const look = async (command, env = {}, more = {}, isPowerShell = false) => {
    const w = world({ files: { ...files, ...more } });
    const { isEnvUnread, isAllOwn } = await malwareInstalled(installsIn(command, "/repo", "/home/me", isPowerShell), { ...w.io, env: async (name) => env[name] }, "/home/me");
    return w.asked.length ? "asked" : isEnvUnread ? "unread" : isAllOwn ? "own" : "none";
  };
  for (const [want, command, ...where] of [
    ["asked", "conda activate web && pip install rich"],
    ["asked", "conda run -n web pip install rich"],
    ["asked", "conda run --name=web pip install rich"],
    ["asked", "conda activate && pip install rich"],
    ["asked", "conda activate base && pip install rich"],
    ["asked", "source activate web && pip install rich"],
    ["asked", "conda activate web; pip install rich", {}, {}, true],
    ["own", "conda activate corp && pip install acme-pay"],
    ["own", "conda run -n corp python -m pip install acme-pay"],
    ["own", "conda activate twice && pip install acme-pay"],
    ["own", "conda activate && pip install acme-pay", {}, { "/conda/pip.conf": PIP_CONF }],
    ["unread", "conda activate gone && pip install acme-pay"],
    // The one that is on already needs no list.
    ["asked", "conda activate mine && pip install rich", { CONDA_PREFIX: "/else/envs/mine", CONDA_DEFAULT_ENV: "mine" }],
    ["own", "conda activate mine && pip install acme-pay", { CONDA_PREFIX: "/else/envs/mine", CONDA_DEFAULT_ENV: "mine" }, { "/else/envs/mine/pip.conf": PIP_CONF }],
    ["own", "conda run pip install acme-pay", { CONDA_PREFIX: "/else/envs/mine" }, { "/else/envs/mine/pip.conf": PIP_CONF }],
    // conda writes Windows paths there.
    ["own", "conda activate corp && pip install acme-pay", {}, { "/home/me/.conda/environments.txt": "C:\\conda\\envs\\corp\r\n", "C:/conda/envs/corp/pip.ini": PIP_CONF }],
  ])
    assert.equal(await look(command, ...where), want, `${command} ${JSON.stringify(where)}`);
});

test("pip's settings are read where the activation before it goes", async () => {
  const PIP_CONF = `[global]\nindex-url = ${PYPI_URL}\n`;
  const files = { "/home/me/.conda/environments.txt": "/conda/envs/web\n/conda/envs/corp\n", "/conda/envs/corp/pip.conf": PIP_CONF, "/conda/envs/web/python": "" };
  const look = async (command, more = {}, isPowerShell = false) => {
    const w = world({ files: { ...files, ...more } });
    const { isEnvUnread, isAllOwn } = await malwareInstalled(installsIn(command, "/repo", "/home/me", isPowerShell), w.io, "/home/me");
    return w.asked.length ? "asked" : isEnvUnread ? "unread" : isAllOwn ? "own" : "none";
  };
  const inVenv = { "/repo/.venv/pip.conf": PIP_CONF };
  for (const [want, command, ...where] of [
    ["own", "source /conda/bin/activate corp && pip install acme-pay"],
    ["own", ". /conda/bin/activate corp; python -m pip install acme-pay"],
    ["own", "source /conda/bin/activate && conda activate corp && pip install acme-pay"],
    ["own", "source /conda/bin/activate && pip install acme-pay", { "/conda/pip.conf": PIP_CONF }],
    ["own", "conda activate web && .venv/bin/pip install acme-pay", { "/repo/.venv/pip.conf": PIP_CONF }],
    ["own", "source .venv/bin/activate && cd web && pip install acme-pay", { "/repo/.venv/pip.conf": PIP_CONF }],
    ["own", "conda activate corp && poetry run pip install acme-pay"],
    ["own", "source ~/conda/bin/activate corp; pip install acme-pay"],
    ["own", "bash -c 'source .venv/bin/activate && pip install acme-pay'", inVenv],
    ["own", ".venv/Scripts/python.exe -m pip install acme-pay", inVenv],
    ["own", "& .venv\\Scripts\\Activate.ps1; pip install acme-pay", inVenv, true],
    ["own", ".venv\\Scripts\\activate; pip install acme-pay", inVenv, true],
    ["own", "cmd /c '.venv\\Scripts\\activate.bat && pip install acme-pay'", inVenv],
    ["own", "if [ -f .venv/bin/activate ]; then . .venv/bin/activate; fi; pip install acme-pay", inVenv],
    ["own", "source .venv/bin/activate && poetry run pip install acme-pay", inVenv],
    ["asked", "source /conda/bin/activate web && pip install rich"],
    ["asked", "source .venv/bin/activate; deactivate; pip install rich", inVenv],
    ["asked", "(conda activate gone; python a.py); pip install rich"],
  ])
    assert.equal(await look(command, ...where), want, `${command} ${JSON.stringify(where)}`);
});

test("what Pipenv, PDM and Deno install is seen", async () => {
  for (const [command, want] of [
    ["pipenv install requests==2.0.0 --dev", ["PyPI requests 2.0.0"]],
    ["pipenv install --python 3.12 --categories docs requests", ["PyPI requests"]],
    ["python -m pipenv install requests", ["PyPI requests"]],
    ["pdm add -dG test 'requests>=2'", ["PyPI requests"]],
    ["pdm add -p api -G web requests", ["PyPI requests"]],
    ["deno add npm:chalk@5.6.1 jsr:@std/path", ["npm chalk 5.6.1"]],
    ["deno install -g -A npm:@acme/x@^1/bin", ["npm @acme/x ^1"]],
    ["deno run -A npm:cowsay hi npm:x", ["npm cowsay"]],
    ["pipenv install", ["project /repo"]],
    ["pipenv sync --dev", ["project /repo"]],
    ["pdm install -p api", ["project /repo/api"]],
    ["pipenv install -r requirements.txt", []],
    ["pipenv install -e .", []],
    ["pipenv run pytest", []],
    ["pdm run install requests", []],
    ["deno run -A main.ts npm:chalk", []],
    ["deno task install", []],
    // A bare name is npm's since Deno 2.8.
    ["deno add chalk@5.6.1 jsr:@std/path", ["npm chalk 5.6.1"]],
    ["deno add chart.js", ["npm chart.js"]],
    ["deno add c@npm:chalk", ["npm chalk"]],
    ["deno install -g --name say cowsay", ["npm cowsay"]],
    ["deno x -A cowsay hi", ["npm cowsay"]],
    ["deno x typescript@5/tsc", ["npm typescript 5"]],
    ["deno x -p typescript tsc", ["npm typescript"]],
    ["deno add --jsr @std/path", []],
    ["deno install", []],
    ["deno install --entrypoint main.ts", []],
    ["deno install -g -A main.ts", []],
    ["deno install -g ./src/main.ts", []],
    ["deno install -g -n serve https://deno.land/std/file_server.ts", []],
    ["deno remove npm:chalk", []],
    ["deno uninstall -g npm:chalk", []],
    ["deno info npm:chalk", []],
  ])
    assert.deepEqual(named(command), want, command);
  const pipfile = JSON.stringify({ _meta: { sources: [{ name: "pypi", url: "https://pypi.org/simple" }, { name: "acme", url: PYPI_URL }] }, default: { "evil-py": { index: "pypi", version: "==1.0.0" }, own: { index: "acme", version: "==2.0.0" }, local: { path: "." } }, develop: {} });
  const pdm = '[metadata]\nlock_version = "4.5.0"\n\n[[package]]\nname = "evil-py"\nversion = "1.0.0"\nfiles = [\n    {file = "x.whl", hash = "sha256:x"},\n]\n\n[[package]]\nname = "own"\nversion = "2.0.0"\npath = "./own"\n';
  for (const [command, files] of [["pipenv sync", { "/repo/Pipfile": "", "/repo/Pipfile.lock": pipfile }], ["pdm install", { "/repo/pyproject.toml": "[project]", "/repo/pdm.lock": pdm }]]) {
    const w = world({ files, malware: { "evil-py@1.0.0": "MAL-1" } });
    assert.deepEqual(await found(command, w), ["evil-py@1.0.0 MAL-1"], command);
    assert.equal(w.asked.flat().some((q) => /own|local/.test(q)), false, command);
  }
});

test("the words of a list set in the command are the packages it stands for", () => {
  for (const [command, want] of [
    ['PKGS=(chalk debug@4.0.0); npm i "${PKGS[@]}"', ["npm chalk", "npm debug 4.0.0"]],
    ['PKGS=(chalk); PKGS+=("ms"); npm i ${PKGS[*]} -D', ["npm chalk", "npm ms"]],
    ['PKGS=(\n  chalk # colors\n  ms\n)\nfor p in "${PKGS[@]}"; do npm i $p; done', ["npm chalk", "npm ms"]],
    ['PKGS=(chalk); echo "${PKGS[@]}"', []],
  ])
    assert.deepEqual(named(command), want, command);
});

test("a folder that a substitution names is found, or said to be unread", async () => {
  const lock = (name) => JSON.stringify({ lockfileVersion: 3, packages: { [`node_modules/${name}`]: { version: "1.0.0" } } });
  const files = { "/repo/.git": "", "/repo/package.json": "{}", "/repo/package-lock.json": lock("evil-root"), "/repo/web/package.json": "{}", "/repo/web/package-lock.json": lock("evil-web") };
  const at = async (command, cwd = "/repo") => {
    const { malware, unread } = await malwareInstalled(installsIn(command, cwd, "/home/me"), world({ files, malware: { "evil-root@1.0.0": "MAL-1", "evil-web@1.0.0": "MAL-2" } }).io, "/home/me");
    return [...malware.map(({ name }) => name), ...unread];
  };
  for (const [command, want, cwd] of [
    ['cd "$(git rev-parse --show-toplevel)/web" && npm ci', "evil-web"],
    ["cd $(git rev-parse --show-toplevel) && npm ci", "evil-root", "/repo/web"],
    ['ROOT="$(git rev-parse --show-toplevel)"; cd "$ROOT/web" && npm ci', "evil-web", "/repo/docs"],
    ['npm --prefix "$(git rev-parse --show-toplevel)/web" ci', "evil-web"],
    ['cd "$(pwd)/web" && npm ci', "evil-web"],
    ['cd "$(dirname "$0")/web" && npm ci', "/repo/$(...)/web"],
    ['cd "$(cat place)" && npm ci', "/repo/$(...)"],
    ["cd $(cat place) && npm ci", "/repo/$(...)"],
    ['npm --prefix "$(cat place)" ci', "/repo/$(...)"],
    ["cd web && npm ci && cd - && echo", "evil-web"],
    ["npm ci", "evil-root"],
  ])
    assert.deepEqual(await at(command, cwd), [want], command);
});

test("a long chain of programs that start one another, or of folders nobody can tell, is read in little time", () => {
  for (const command of ["uv run ".repeat(8000), "cd $(".repeat(8000), 'X="$(a)/b" '.repeat(8000)]) {
    const cpu = cpuTime();
    installsIn(`npm i x; ${command}`, "/repo", "/home/me");
    assert.ok(cpu() < 2000, command.slice(0, 20));
  }
});
