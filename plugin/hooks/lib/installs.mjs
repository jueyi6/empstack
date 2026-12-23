// The registry packages a shell command would install, read without running it, and which of them are reported as malware.
import { eachOf, reported } from "./osv.mjs";
import { fromPowerShell, programOf, shellCommands, WRAPPERS } from "./shell-commands.mjs";
import { absolute } from "./skill-check.mjs";
import { list } from "./te/shell-edits.mjs";

const DAY = 86_400_000;
const MANAGERS = /\b(?:npm|npx|pnpm|pnpx|yarn|bunx?|pip[\d.]*|pipx|uvx?|poetry)\b/;
// npx and bunx install what follows them, so here they are commands of their own.
const KEPT = new Map([...WRAPPERS].filter(([word]) => word !== "npx" && word !== "bunx"));

const NPM_VALUES = list("--prefix -C --dir --cwd --registry --tag -w --workspace -F --filter --omit --include --only --loglevel --cache --userconfig --globalconfig --install-strategy --location --depth --before --min-release-age --otp --script-shell --node-options -c --call --backend --linker --reporter --store-dir --virtual-store-dir --network-concurrency --modules-folder --cache-folder --mutex");
const PIP_VALUES = list("-r --requirement -c --constraint -e --editable -t --target -i --index-url --extra-index-url --index --default-index -f --find-links --python -p --prefix --root --src --platform --python-version --implementation --abi --only-binary --no-binary --progress-bar --report --log --proxy --retries --timeout --exists-action --trusted-host --cert --client-cert --cache-dir --upgrade-package -P --group -G --optional --extra --project --directory --spec --suffix --pip-args --with-requirements --with-editable --env-file --branch --tag --rev --marker -m --package --source");
const NPM_ADD = list("install i in ins inst insta add install-test it");
const NPM_CLEAN = list("ci clean-install ic install-clean install-ci-test cit");
const RUNS = list("exec x dlx");
const CREATES = list("create init innit");

// A manager's words after its name: the options asked for by name, and the rest, up to the program a run starts.
function split(words, takeValues, wanted = new Set()) {
  const rest = [];
  const values = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const [, option, inline] = /^(--?[^=]+)(?:=(.*))?$/s.exec(word) ?? [];
    if (word === "--") {
      rest.push(...words.slice(i + 1));
      break;
    }
    if (!option) rest.push(word);
    else if (wanted.has(option)) values.push({ option, value: inline ?? words[++i] ?? "" });
    else if (inline === undefined && takeValues.has(option)) i++;
  }
  return { rest, values };
}

function npmPackage(word) {
  const [, name, spec = ""] = /^((?:@[a-z\d~-][\w.~-]*\/)?[a-z\d~-][\w.~-]*)(?:@(.*))?$/is.exec(word) ?? [];
  if (spec.startsWith("npm:")) return npmPackage(spec.slice(4));
  return !name || /\.(tgz|tar|tar\.gz)$/.test(word) || /[:/$]/.test(spec) ? [] : [{ ecosystem: "npm", name, spec: spec.trim() }];
}

function pipPackage(word) {
  const [, name, rest] = /^([a-z\d][\w.-]*)(?:\[[^\]]*\])?\s*([^;]*)/is.exec(word) ?? [];
  if (!name || /\.(whl|zip|tar\.gz)$/.test(word) || !/^$|^[=<>!~@]/.test(rest) || /[:/]/.test(rest)) return [];
  const [, version] = /^(?:===?|@)\s*(\d[\w.+!-]*)\s*$/.exec(rest) ?? [];
  return [{ ecosystem: "PyPI", name: name.toLowerCase().replace(/[-_.]+/g, "-"), spec: version ?? "" }];
}

// `create vite` installs create-vite, `create @acme` @acme/create and `create @acme/app` @acme/create-app.
const creator = (word) => word.replace(/^(@[^/@]+)(?:\/([^@]+))?/, (_, scope, name) => `${scope}/create${name ? `-${name}` : ""}`).replace(/^(?!@)/, "create-");

function npmInstall(program, words) {
  const { rest, values } = split(words, NPM_VALUES, list("--prefix -C --dir --cwd -p --package"));
  const extra = values.filter(({ option }) => option === "-p" || option === "--package").flatMap(({ value }) => npmPackage(value));
  const at = values.find(({ option }) => option !== "-p" && option !== "--package")?.value;
  const isRunner = /^(npx|pnpx|bunx)$/.test(program);
  const [verb, ...args] = rest[0] === "global" && program === "yarn" ? rest.slice(1) : rest;
  // pnpm's exec only runs what the project has.
  if (isRunner || (RUNS.has(verb) && !(verb === "exec" && program !== "npm"))) {
    const [first] = isRunner ? rest : args;
    return { packages: extra.length ? extra : first ? npmPackage(first) : [], isRun: true };
  }
  if (CREATES.has(verb)) return { packages: args[0] ? npmPackage(creator(args[0])) : [] };
  if (verb === undefined ? program === "yarn" && !words.some((w) => /^(-v|-h|--version|--help)$/.test(w)) : NPM_CLEAN.has(verb) || (NPM_ADD.has(verb) && !args.length)) return { packages: [], isProject: true, at };
  return { packages: NPM_ADD.has(verb) ? args.flatMap(npmPackage) : [] };
}

function pipInstall(program, words) {
  const { rest, values } = split(words, PIP_VALUES, list("--from --with"));
  const asked = values.flatMap(({ value }) => value.split(",").flatMap(pipPackage));
  const isFrom = values.some(({ option }) => option === "--from");
  const [verb, next, ...others] = rest;
  const run = (word) => [...asked, ...(isFrom || !word ? [] : pipPackage(word))];
  if (program === "uvx") return { packages: run(verb) };
  if (program === "uv") {
    if (verb === "tool" && next === "run") return { packages: run(others[0]) };
    if (verb === "run") return { packages: asked };
    if (verb === "add" && next) return { packages: [next, ...others].flatMap(pipPackage) };
    return { packages: (verb === "pip" || verb === "tool") && next === "install" ? [...asked, ...others.flatMap(pipPackage)] : [] };
  }
  if (program === "pipx" && verb === "run") return { packages: next ? pipPackage(next) : [] };
  return { packages: verb === (program === "poetry" ? "add" : "install") && next ? [next, ...others].flatMap(pipPackage) : [] };
}

function installOf(argv) {
  const program = programOf(argv[0]).replace(/\.(cmd|ps1)$/, "");
  if (/^(npm|npx|pnpm|pnpx|yarn|bun|bunx)$/.test(program)) return npmInstall(program, argv.slice(1));
  if (/^(pip[\d.]*|pipx|uv|uvx|poetry)$/.test(program)) return pipInstall(program, argv.slice(1));
  if (/^(python[\d.]*|py)$/.test(program) && argv.some((word, i) => word === "pip" && argv[i - 1] === "-m")) return pipInstall("pip", argv.slice(argv.indexOf("pip") + 1));
  return undefined;
}

// Each install in the command: the packages it names, or the project whose own list it takes, and the folder it runs in.
export function installsIn(command, cwd, home, isPowerShell = false) {
  if (!MANAGERS.test(command)) return [];
  const installs = [];
  let dir = absolute(cwd, cwd, home);
  for (const argv of shellCommands(isPowerShell ? fromPowerShell(command) : command, KEPT)) {
    if (/^(cd|pushd|sl|set-location)$/.test(programOf(argv[0]))) {
      const to = argv.slice(1).find((word) => !word.startsWith("-"));
      if (to) dir = absolute(to, dir, home);
      continue;
    }
    const { packages, isProject = false, isRun = false, at } = installOf(argv) ?? { packages: [] };
    if (isProject || packages.length) installs.push({ dir: at ? absolute(at, dir, home) : dir, isProject, isRun, packages });
  }
  return installs;
}

function* upward(dir) {
  for (let at = dir; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) yield at;
}

const parsed = (bytes) => {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
};

// What a bare install in `dir` brings: every release its lock file pins, or else what package.json asks for.
async function projectPackages(dir, io) {
  for (const at of upward(dir)) {
    const manifest = await io.bytes(`${at}/package.json`);
    if (manifest === undefined) continue;
    const lock = parsed((await io.bytes(`${at}/package-lock.json`)) ?? (await io.bytes(`${at}/npm-shrinkwrap.json`)));
    if (lock?.packages)
      return Object.entries(lock.packages)
        .filter(([path, p]) => path.includes("node_modules/") && p.version && !p.link && (!p.resolved || p.resolved.startsWith("https://registry.npmjs.org/")))
        .map(([path, p]) => ({ ecosystem: "npm", name: p.name ?? path.split("node_modules/").at(-1), spec: p.version }));
    const { dependencies, devDependencies, optionalDependencies } = parsed(manifest) ?? {};
    return Object.entries({ ...dependencies, ...devDependencies, ...optionalDependencies }).flatMap(([name, spec]) => npmPackage(`${name}@${spec}`));
  }
  return [];
}

async function isInProject(name, dir, io) {
  for (const at of upward(dir)) if ((await io.exists(`${at}/node_modules/.bin/${name}`)) || (await io.exists(`${at}/node_modules/${name}/package.json`))) return true;
  return false;
}

// The version the registry would hand out, or undefined for a name it does not have.
async function versionOf({ ecosystem, name, spec }, io) {
  if (ecosystem === "PyPI" ? spec : /^v?\d+\.\d+\.\d+[\w.+-]*$/.test(spec)) return spec.replace(/^v/, "");
  const url =
    ecosystem === "PyPI"
      ? `https://pypi.org/pypi/${name}/json`
      : /^$|^[a-z][\w.-]*$/i.test(spec)
        ? `https://registry.npmjs.org/${name.replace("/", "%2f")}/${spec || "latest"}`
        : `https://data.jsdelivr.com/v1/packages/npm/${name}/resolved?specifier=${encodeURIComponent(spec)}`;
  const { status, body } = await io.fetchJson(url);
  if (status === 200) return (ecosystem === "PyPI" ? body.info?.version : body.version) ?? undefined;
  if (status === 404) return undefined;
  throw new Error(`${new URL(url).host} answered ${status}`);
}

const cleared = new Map();

// The releases among these installs that OSV calls malware. Throws where a list gives no answer.
export async function malwareInstalled(installs, io) {
  const packages = new Map();
  for (const { dir, isProject, isRun, packages: own } of installs)
    for (const one of isProject ? await projectPackages(dir, io) : own) if (!(isRun && !one.spec && (await isInProject(one.name, dir, io)))) packages.set(`${one.ecosystem} ${one.name}@${one.spec}`, one);
  const releases = new Map();
  await eachOf(packages.values(), async (one) => {
    const version = await versionOf(one, io);
    const key = `${one.ecosystem} ${one.name}@${version}`;
    if (version && !(Date.now() - cleared.get(key) < DAY)) releases.set(key, { ecosystem: one.ecosystem, name: one.name, version });
  });
  const malware = (await reported([...releases.values()], io)).filter(({ id }) => id);
  for (const key of releases.keys()) if (!malware.some((m) => key === `${m.ecosystem} ${m.name}@${m.version}`)) cleared.set(key, Date.now());
  return malware;
}
