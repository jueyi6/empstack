// The registry packages a shell command would install, read without running it, and which of them are reported as malware.
import { membersNear, namesIn, projectAt, upward } from "./locks.mjs";
import { isInRange } from "./npm-ranges.mjs";
import { eachOf, inBatches, reported } from "./osv.mjs";
import { addressIn, ELSEWHERE, isOwn, isPublic, PYPI, pypiName, registriesFor, settingsOf, variablesIn } from "./registries.mjs";
import { commandsOf, fromPowerShell, plainLists, programOf, shellCommands, spread, START_PROCESS, started, withoutRedirections, words as wordsOf, WRAPPERS } from "./shell-commands.mjs";
import { absolute } from "./skill-check.mjs";
import { spelledOut } from "./skill-runs.mjs";
import { list } from "./te/shell-edits.mjs";

const DAY = 86_400_000;
const MANAGERS = /(?:\b|-\w*m)(?:npm|npx|pnpm|pnpx|yarn|bunx?|pip[\d.]*|pipx|pipenv|uvx?|poetry|pdm|deno)\b/;
// npx and bunx install what follows them, so here they are commands of their own.
const KEPT = new Map([...[...WRAPPERS].filter(([word]) => !/^(?:npx|bunx|wsl)$/.test(word)), ["corepack", new Set()]]);
// `(cd web && npm ci)` moves only what is inside, so subshells are told apart.
const READING = { wrappers: KEPT, hasSubshells: true };

const NPM_VALUES = list("--prefix -C --dir --cwd --registry --tag -w --workspace -F --filter --omit --include --only --loglevel --cache --userconfig --globalconfig --install-strategy --location --depth --before --min-release-age --otp --script-shell --node-options -c --call --backend --linker --reporter --cpu --os --libc --store-dir --virtual-store-dir --network-concurrency --modules-folder --cache-folder --mutex");
// In pnpm `-w` is a flag, the workspace root.
const PNPM_VALUES = new Set([...NPM_VALUES].filter((option) => option !== "-w"));
const PIP_VALUES = list("--prerelease --resolution --index-strategy --link-mode --python-preference --python-platform --exclude-newer --refresh-package --reinstall-package --keyring-provider --config-setting --config-file -r --requirement -c --constraint -e --editable -t --target -i --index-url --pypi-url --pypi-mirror --extra-index-url --index --default-index -f --find-links --python -p --prefix --root --src --platform --python-version --implementation --abi --only-binary --no-binary --progress-bar --report --log --proxy --retries --timeout --exists-action --trusted-host --cert --client-cert --cache-dir --upgrade-package --upgrade-strategy -P -E --extras --group -G --optional --extra --project --directory --suffix --pip-args --with-requirements --with-editable --env-file --categories --lockfile -L --venv --skip -k -dG --branch --tag --rev --marker -m --package --source");
const NPM_ADD = list("install i in ins inst insta add install-test it");
const NPM_CLEAN = list("ci clean-install ic install-clean install-ci-test cit");
const UPDATES = { npm: list("update up upgrade udpate"), pnpm: list("update up upgrade"), yarn: list("upgrade up"), bun: list("update") };
const RUNS = list("exec x dlx");
const CREATES = list("create init innit");

// A manager's words after its name: the options asked for by name, and the rest. What follows the program a run starts is the program's own,
// so nothing is read past the point where `isDone` says the program is named.
function split(words, takeValues, wanted, isDone) {
  const rest = [];
  const values = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    // pip's and uv's `-i<url>`, also behind flags as in `-Ui <url>`.
    const [, glued] = (takeValues === PIP_VALUES && /^-[UqvI]*i(.*)$/s.exec(word)) || [];
    const [, option, inline] = glued === undefined ? (/^(--?[^=]+)(?:=(.*))?$/s.exec(word) ?? []) : ["", "-i", glued || undefined];
    if (word === "--") {
      rest.push(...words.slice(i + 1));
      break;
    }
    if (!option) {
      rest.push(word);
      if (isDone(rest)) break;
    }
    else if (option === "--no-index") values.push({ option, value: ELSEWHERE });
    else if (wanted.has(option) || option.endsWith(":registry")) values.push({ option, value: inline ?? words[++i] ?? "" });
    else if (inline === undefined && takeValues.has(option)) i++;
  }
  return { rest, values };
}

// The last value of an option that stands for a variable.
function named(values, wanted, variable) {
  const value = values.findLast(({ option }) => option === wanted)?.value;
  return value ? { [variable]: value } : {};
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
  // Which release such a range ends at is not known here, and the newest may be the one it keeps out.
  if (!version && /<|!=|~=|\*/.test(rest)) return [];
  return [{ ecosystem: "PyPI", name: pypiName(name), spec: version ?? "" }];
}

// `create vite` installs create-vite, `create @acme` @acme/create and `create @acme/app` @acme/create-app.
const creator = (word) => word.replace(/^(@[^/@]+)(?:\/([^@]+))?/, (_, scope, name) => `${scope}/create${name ? `-${name}` : ""}`).replace(/^(?!@)/, "create-");

// npm takes a long option by its beginning too, as long as no other begins so.
const CUT_SHORT = [["--registry", 5], ["--userconfig", 7], ["--globalconfig", 9]];
const inFull = (word) => {
  const [option, ...rest] = word.split("=");
  const [full = option] = CUT_SHORT.find(([name, least]) => option.length >= least && name.startsWith(option)) ?? [];
  return [full, ...rest].join("=");
};

function npmInstall(program, given) {
  const words = /^np[mx]$/.test(program) ? given.map(inFull) : given;
  const isRunner = /^(npx|pnpx|bunx)$/.test(program);
  // npm itself reads options after the program's name too.
  const isDone = ([verb, name]) => isRunner || (program !== "npm" && RUNS.has(verb) && name !== undefined);
  const { rest, values } = split(words, program === "pnpm" ? PNPM_VALUES : NPM_VALUES, list("--prefix -C --dir --cwd -p --package --registry --userconfig --globalconfig"), isDone);
  const extra = values.filter(({ option }) => option === "-p" || option === "--package").flatMap(({ value }) => npmPackage(value));
  const at = values.find(({ option }) => /^(--prefix|-C|--dir|--cwd)$/.test(option))?.value;
  // `--@acme:registry=` sets one scope's.
  const registries = values.filter(({ option }) => option.endsWith("registry")).map(({ option, value }) => [/^--(@[^:]+):/.exec(option)?.[1] ?? "", value]).reverse();
  const variables = { ...named(values, "--userconfig", "npm_config_userconfig"), ...named(values, "--globalconfig", "npm_config_globalconfig") };
  const isGlobal = words.some((word) => word === "-g" || word === "--global");
  return { program, registries, variables, isGlobal, at, ...npmPackages(program, words, rest, { extra, isRunner, isGlobal }) };
}

function npmPackages(program, words, rest, { extra, isRunner, isGlobal }) {
  const [verb, ...args] = program !== "yarn" ? rest : rest[0] === "global" ? rest.slice(1) : rest[0] === "workspace" ? rest.slice(2) : rest;
  // pnpm's exec only runs what the project has.
  if (isRunner || (RUNS.has(verb) && !(verb === "exec" && program !== "npm"))) {
    const [first] = isRunner ? rest : args;
    return { packages: extra.length ? extra : first ? npmPackage(first) : [], isRun: true };
  }
  if (CREATES.has(verb)) return { packages: args[0] ? npmPackage(creator(args[0])) : [] };
  if (verb === undefined ? program === "yarn" && !words.some((w) => /^(-v|-h|--version|--help)$/.test(w)) : NPM_CLEAN.has(verb) || (NPM_ADD.has(verb) && !args.length)) return { packages: [], isProject: true };
  if (UPDATES[program]?.has(verb) || (program === "npm" && verb === "audit" && args[0] === "fix")) {
    const packages = verb === "audit" ? [] : args.flatMap(npmPackage);
    if (isGlobal) return { packages };
    // Berry's `yarn up` does not keep to the ranges.
    return { packages, isProject: true, isUpdate: true, isNewest: (program === "yarn" && verb === "up") || words.some((word) => word === "--latest" || word === "-L") };
  }
  return { packages: NPM_ADD.has(verb) ? args.flatMap(npmPackage) : [] };
}

function pipInstall(program, words) {
  const isDone = ([verb, next, name]) => program === "uvx" || (verb === "run" && next !== undefined) || (program === "uv" && verb === "tool" && next === "run" && name !== undefined);
  const { rest, values } = split(words, PIP_VALUES, list(`--from --with --spec --directory --project ${{ poetry: "-C", pdm: "-p -c --config" }[program] ?? ""} -i --index-url --pypi-url --pypi-mirror --extra-index-url --default-index --index --source --config-file`), isDone);
  const at = values.find(({ option }) => /^(-C|-p|--(directory|project))$/.test(option))?.value;
  // pip asks PyPI itself for what it asks an extra index for. uv takes `name=address`, and Poetry the name of a source that pyproject.toml describes.
  const isIndex = ({ option }) => /^(-i|--source|--pypi-url|--.*index.*)$/.test(option) && !(option === "--extra-index-url" && !program.startsWith("uv"));
  const registries = values.filter(isIndex).map(({ value }) => ["", /^pypi$/i.test(value) ? PYPI : addressIn(value)]).reverse();
  const config = values.findLast(({ option }) => option === "-c" || option === "--config")?.value;
  const variables = { ...named(values, "--config-file", "uv_config_file"), ...named(values, "--pypi-mirror", "pipenv_pypi_mirror"), ...(config && { pdm_config_file: config }) };
  return { program, registries, variables, at, ...pipPackages(program, words, rest, values) };
}

function pipPackages(program, words, rest, values) {
  const named = values.filter(({ option }) => /^--(from|with|spec)$/.test(option));
  const asked = named.flatMap(({ value }) => value.split(",").flatMap(pipPackage));
  const isFrom = named.some(({ option }) => option !== "--with");
  const [verb, next, ...others] = rest;
  const run = (word) => [...asked, ...(isFrom || !word ? [] : pipPackage(word))];
  if (program === "uv" ? verb === "sync" : program === "poetry" && /^(install|sync|update)$/.test(verb))
    return { packages: [], isProject: true, isUpdate: verb === "update" || (program === "uv" && words.some((word) => word === "-U" || word === "--upgrade")) };
  if ((program === "pdm" && /^(install|sync|update)$/.test(verb) && !next) || (program === "pipenv" && /^(install|sync|update)$/.test(verb) && !next && !words.some((word) => /^(-r|-e|--requirements|--editable)/.test(word))))
    return { packages: [], isProject: true, isUpdate: verb === "update" };
  if (program === "uvx") return { packages: run(verb) };
  if (program === "uv") {
    if (verb === "tool" && next === "run") return { packages: run(others[0]) };
    if (verb === "run") return { packages: asked };
    if (verb === "add" && next) return { packages: [next, ...others].flatMap(pipPackage) };
    return { packages: ((verb === "pip" || verb === "tool") && next === "install") || (verb === "tool" && next === "upgrade") ? [...asked, ...others.flatMap(pipPackage)] : [] };
  }
  if (program === "pipx" && verb === "run") return { packages: run(next) };
  if (program === "pipx" && verb === "inject") return { packages: others.flatMap(pipPackage) };
  if (program === "pipx" && verb === "upgrade" && next) return { packages: pipPackage(next) };
  const adds = { poetry: /^add$/, pdm: /^(add|update)$/, pipenv: /^(install|update|upgrade)$/ }[program] ?? /^install$/;
  return { packages: adds.test(verb) && next ? [next, ...others].flatMap(pipPackage) : [] };
}

// Deno marks a package of npm's as `npm:chalk@5/path`, and takes any of them for a script to run. What `add`, `install` and `x` name with no mark is
// npm's too, but `install -g` also takes a file.
const DENO_VALUES = list("-n --name --root -c --config --import-map --cert --location --seed -L --log-level --os --arch --min-dep-age");
function denoInstall(program, words) {
  const { rest, values } = split(words, DENO_VALUES, list("-p --package"), ([verb, name]) => /^npm:/.test(verb) || (/^(run|x)$/.test(verb) && name !== undefined));
  const [verb, ...others] = rest;
  if (/^(remove|rm|uninstall|info|why|doc)$/.test(verb)) return { program, packages: [] };
  const isAdd = /^(add|install|i)$/.test(verb);
  const has = (option) => words.some((word) => option.test(word));
  const isBare = (word) => !word.includes(":") && !(has(/^(-g|--global)$/) && /\.[cm]?[jt]sx?$/.test(word));
  const extra = verb === "x" ? values.map(({ value }) => value) : [];
  const bare = verb === "x" ? (extra.length ? extra : others.map((word) => word.replace(/^((?:@[^/]+\/)?[^/]+)\/.*/, "$1"))) : isAdd && !has(/^(--jsr|-e|--entrypoint)$/) ? others : [];
  const marked = rest.map((word) => /^(?:[^:]+@)?npm:\/?((?:@[^/]+\/)?[^/]+)/.exec(word)?.[1] ?? "");
  return { program, packages: [...marked, ...bare.filter(isBare)].flatMap(npmPackage), isRun: !isAdd };
}

// A program's name, for `npx pnpm@9` too.
const toolOf = (word) => programOf(word).replace(/\.(cmd|ps1|bat)$/, "").replace(/(?<=\w)@[\w.^~-]+$/, "");

// The package manager that a command calls, and the words after its name.
function managerIn(argv) {
  const program = toolOf(argv[0]);
  if (/^(npm|npx|pnpm|pnpx|yarn|bun|bunx)$/.test(program)) return [program, program === "bun" && argv[1] === "a" ? ["add", ...argv.slice(2)] : argv.slice(1)];
  if (/^(pip[\d.]*|pipx|pipenv|uv|uvx|poetry|pdm|deno)$/.test(program)) return [program.replace(/^pip[\d.]*$/, "pip"), argv.slice(1)];
  if (!/^(python[\d.]*|py)$/.test(program)) return undefined;
  // `-m pip`, `-mpip` and `-Impip`.
  const words = argv.flatMap((word) => {
    const [, module] = /^-[bBdEiIOPqsSuvx]*m(.*)$/.exec(word) ?? [];
    return module === undefined ? [word] : ["-m", ...(module ? [module] : [])];
  });
  const module = words.indexOf("-m") + 1;
  return module && /^(pip|pipx|pipenv|uv|poetry|pdm)$/.test(words[module]) ? [words[module], words.slice(module + 1)] : undefined;
}

export const mayInstall = (command) => MANAGERS.test(command);

// The command text that another shell is given here, and whether it is PowerShell's. shellCommands itself opens what sh, bash and zsh get.
function handedOn(argv) {
  const program = programOf(argv[0]);
  const isPowerShell = !/^(?:cmd|eval|npx)$/.test(program);
  // Git Bash turns `/c` into a path, so it is written `//c` there.
  const flag = { npx: /^(?:-c|--call)$/, cmd: /^\/{1,2}[ck]$/i, powershell: /^-co?m?m?a?n?d?$/i, pwsh: /^-co?m?m?a?n?d?$/i }[program];
  const at = /^(eval|iex|invoke-expression)$/.test(program) ? 0 : flag ? argv.findIndex((word) => flag.test(word)) : -1;
  if (at < 0) return undefined;
  const text = argv.slice(at + 1).join(" ");
  return { text: program !== "cmd" ? text : text.replace(/\\/g, "/"), isPowerShell };
}

// Programs that start another one named behind them, some behind a verb, and their options that take the next word.
const STARTERS = [
  [/^(?:npx|pnpx|bunx|uvx|wsl)$/],
  [/^(?:uv|poetry|pipenv|pdm|hatch|rye|pixi|conda|mamba|micromamba|volta|pipx)$/, /^run$/],
  [/^(?:npm|pnpm|yarn|bun|mise)$/, /^(?:exec|x|dlx)$/],
];
const START_VALUES = list("-n --name -p --prefix --package --python --with --with-editable --with-requirements --from --spec --extra --group --only-group --no-group --index --default-index --index-url --extra-index-url -i --env-file --project -w --workspace -F --filter -d --distribution -u --user --registry --cache --userconfig");
const START_FOLDER = /^(?:-C|--cd|--cwd|--dir|--directory|-workingdirectory)$/i;

// The words of the command that another one starts, and the folder it is started in where the options name one.
function startedBy(argv) {
  const program = toolOf(argv[0]);
  if (START_PROCESS.test(program)) return { words: started(argv.slice(1)), dir: argv.find((_, i) => /^-workingdirectory$/i.test(argv[i - 1] ?? "")) };
  const [name, verb] = STARTERS.find(([one]) => one.test(program)) ?? [];
  if (!name) return {};
  let isVerbDue = verb !== undefined;
  let dir;
  for (let i = 1; i < argv.length; i++) {
    const word = argv[i];
    if (START_FOLDER.test(word)) dir = argv[++i];
    else if (word === "--" && !isVerbDue) return { words: argv.slice(i + 1), dir };
    else if (program === "uv" && !isVerbDue && /^(?:-m|--module)$/.test(word)) return { words: ["python", "-m", ...argv.slice(i + 1)], dir };
    // In pnpm `-w` is a flag.
    else if (START_VALUES.has(word) && !(program === "pnpm" && word === "-w")) i++;
    else if (/^$|^-/.test(word)) continue;
    // mise's tools: `mise x node@20 -- npm ci`.
    else if (!isVerbDue && program === "mise" && (/@/.test(word) || argv.includes("--", i))) continue;
    else if (!isVerbDue) return { words: argv.slice(i), dir };
    else if (verb.test(word)) isVerbDue = false;
    else return {};
  }
  return {};
}

// The Python environment that a program starts others in: `at` is its folder where the command tells it, `isOurs` stands for the project's `.venv`, and
// `isHidden` for one whose folder only the program knows, as Poetry's and Pipenv's are where the project has no `.venv`. `conda` is the name of one of conda's.
function environmentOf(argv) {
  const program = toolOf(argv[0]);
  if (/^(?:uv|rye)$/.test(program)) return { isOurs: true };
  if (/^(?:poetry|pipenv|pdm)$/.test(program)) return { isOurs: true, isHidden: true };
  if (/^(?:hatch|pixi)$/.test(program)) return { isHidden: true };
  if (!CONDA.test(program)) return undefined;
  const at = argv.findIndex((word) => /^(?:-[np]$|--(?:name|prefix)(?:=|$))/.test(word));
  return inConda(at < 0 ? "" : (argv[at].split("=")[1] ?? argv[at + 1]), /^(?:-p|--p)/.test(argv[at]));
}
const CONDA = /^(?:conda|mamba|micromamba)$/;
const inConda = (where, isFolder = /[\\/]/.test(where ?? "")) => (isFolder && where ? { at: where } : { isHidden: true, conda: where });

// The folders that an environment of conda's can be, by its name: the one that is on, or of that name in the list that conda and mamba keep of all
// they made. `base` is conda's own folder, and no name stands for the one that is on.
async function condaFolders(name, io, home) {
  const [on, nameOfOn] = await Promise.all(["CONDA_PREFIX", "CONDA_DEFAULT_ENV"].map((variable) => io.env?.(variable)));
  const nameIn = (folder) => folder.split(/[\\/]/).at(-1);
  if (on && (!name || name === (nameOfOn ?? nameIn(on)))) return [on];
  const listed = new TextDecoder().decode((await io.bytes(`${home}/.conda/environments.txt`)) ?? new Uint8Array()).split("\n").map((line) => line.trim().replace(/\\/g, "/")).filter(Boolean);
  if (name && name !== "base") return listed.filter((folder) => nameIn(folder) === name);
  const roots = [...new Set(listed.map((folder) => folder.replace(/\/envs\/[^/]+$/, "")))];
  const areRoots = await Promise.all(roots.map((folder) => io.exists(`${folder}/condabin`)));
  return roots.filter((_, i) => areRoots[i]);
}

// Whether pip there may have settings of its own that nobody can read here, and nothing that goes before them names a registry.
async function isUnreadable({ program, environment, venvs, registries, variables, dir }, io) {
  if (program !== "pip" || venvs.length || !environment?.isHidden || registries.length || variables.pip_index_url || (await io.env?.("PIP_INDEX_URL"))) return false;
  if (!environment.isOurs) return true;
  if (await io.env?.("VIRTUAL_ENV")) return false;
  for (const at of upward(dir)) if (await io.exists(`${at}/.venv`)) return false;
  return true;
}

// Each command with where it runs, inside WSL or in a Python environment, and after it the one it starts, which a subshell holds where
// that runs in a folder of its own.
const MAX_STARTED = 10;
function* withStarted(commands, isInWsl = false, environment, depth = 0) {
  for (const argv of commands) {
    yield { given: argv, isInWsl, environment };
    const { words = [], dir } = startedBy(argv);
    if (!words.length || depth === MAX_STARTED) continue;
    if (dir) for (const given of [["("], ["cd", dir]]) yield { given, isInWsl, environment };
    yield* withStarted(commandsOf(words, [], READING), isInWsl || programOf(argv[0]) === "wsl", environmentOf(argv) ?? environment, depth + 1);
    if (dir) yield { given: [")"], isInWsl, environment };
  }
}

// The folder of an environment whose own program this is. It can hold settings for pip.
const folderAround = (path) => /^(?:(.*)\/)?(?:bin|Scripts)\/[^/]+$/i.exec(path)?.slice(1).map((folder) => folder ?? ".")[0];

// The environment that is on after a command, by the one before it: `source .venv/bin/activate` and `conda activate web` go to another,
// and `source ~/miniconda3/bin/activate web` goes to one of conda's.
function activatedBy(argv, before) {
  const [first, second = ""] = argv;
  if (first === "deactivate" || (second === "deactivate" && (CONDA.test(programOf(first)) || first === "source"))) return undefined;
  const at = CONDA.test(programOf(first)) || /^(?:source|\.|call)$/.test(first) ? 1 : 0;
  if (!/(?:^|\/)activate(?:\.\w+)?$/i.test(argv[at] ?? "")) return before;
  const name = argv.slice(at + 1).find((word) => !word.startsWith("-"));
  const folder = folderAround(argv[at]);
  return name || !folder ? inConda(name ?? "base") : { at: folder };
}

// `aws codeartifact login --tool npm --namespace @acme` writes the person's own registry into the settings of the tool.
function loggedIn(argv) {
  if (argv[1] !== "codeartifact" || argv[2] !== "login") return [];
  const [program, scope] = ["--tool", "--namespace"].map((option) => argv[argv.indexOf(option, 3) + 1 || argv.length]);
  return [{ program, isProject: false, scope: scope ? `@${scope.replace(/^@/, "")}` : "", url: ELSEWHERE }];
}

// Stands for the root of the repository, which only the disk tells.
const TOP = "/$GIT_TOP";
// The folders a command asks for by a substitution, by what is known of them: `$(pwd)` is where it stands. What another one prints is a folder of no
// name, `$()`, which an unquoted `cd $(...)` would leave no word for.
const placed = (text) =>
  text
    .replace(/\$\(\s*pwd\s*\)|`pwd`/g, ".")
    .replace(/\b(cd|pushd)[ \t]+(?=\$\(|`)/g, '$1 ""');
const withTop = (text) => text.replace(/\$\(\s*git rev-parse --show-toplevel\s*(?:2>\s*\/dev\/null\s*)?\)(?!["']?\/\.\.)/g, () => TOP);

// The words that a list set in the command holds: `PKGS=(a b)`.
const LISTED = /(?:^|[\s;&|(])(\w+)(\+?)=\(([^()]*)\)/g;

const MOVES = /^(cd|pushd|sl|(set|push)-location)$/;
const FOLDERS = /^(--prefix|-C|--dir|--cwd|--directory|--project)$/;

// Each install in the command: the packages it names, or the project whose own list it takes, and the folder it runs in.
export const installsIn = (...given) => readInstalls(...given).installs;

// The same, with the registries that the command has set by its end.
function readInstalls(command, cwd, home, isPowerShell = false, isTheirs = false, around = undefined) {
  if (!mayInstall(command)) return { installs: [], made: [] };
  const installs = [];
  let dir = absolute(cwd, cwd, home);
  const outer = [];
  const pushed = [];
  const text = spelledOut(isPowerShell ? command : withTop(command));
  const script = isPowerShell ? fromPowerShell(plainLists(text)) : placed(text);
  const made = [];
  let activated = around;
  // What a loop's variable stands for, all of it at once. A folder stays as it is written, and is named as unread.
  const names = new Map();
  const filled = (word) => spread(names.size ? word.replace(/\$(?:\{(\w+)(?:\[[@*]\])?\}|(\w+))/g, (as, braced, bare) => names.get(braced ?? bare) ?? as) : word);
  for (const [, name, more, items] of isPowerShell ? [] : script.matchAll(LISTED)) {
    const listed = wordsOf(items).filter((word) => typeof word === "string" && word).join(",");
    names.set(name, `{${`${more ? (names.get(name)?.slice(1, -1) ?? "") : ""}${listed}`.slice(0, 2000)},}`);
  }
  for (const { given: raw, isInWsl, environment: within } of withStarted(shellCommands(script, READING), isTheirs)) {
    // `"$(x)/web"` leaves an empty word before `$()/web`.
    const given = raw.filter((word, i) => word || !raw[i + 1]?.startsWith("$()"));
    const [, name, from] = /^(?:for (\w+)|\$(\w+)) in /.exec(given.slice(0, 4).join(" ")) ?? [];
    if (name ?? from) names.set(name ?? from, `{${given.slice(name ? 3 : 2).flatMap(filled).filter(Boolean).join(",").slice(0, 2000)},}`);
    const words = MOVES.test(programOf(given[0])) ? given : given.flatMap((word, i) => (FOLDERS.test(given[i - 1]) ? [word] : filled(word)));
    if (words[0] === "(") outer.push([dir, activated]);
    if (words[0] === ")" && outer.length) [dir, activated] = outer.pop();
    const argv = withoutRedirections(words);
    if (!argv.length) continue;
    const moves = programOf(argv[0]);
    if (MOVES.test(moves)) {
      if (moves.startsWith("push")) pushed.push(dir);
      // cmd's `cd /d` changes the drive too.
      const to = argv.slice(1).find((word, i, all) => !word.startsWith("-") && !(all.length > 1 && /^\/d$/i.test(word)));
      if (to) dir = absolute(to, dir, home);
      else if (to === "" && !dir.endsWith("/$()")) dir += "/$()";
      continue;
    }
    if (/^pop(d|-location)$/.test(moves)) {
      dir = pushed.pop() ?? dir;
      continue;
    }
    activated = activatedBy(argv, activated);
    if (activated?.at) activated = { ...activated, at: absolute(activated.at, dir, home) };
    // Poetry, Pipenv and PDM take the environment that is on.
    const environment = within?.isOurs && within.isHidden ? { ...activated, ...within } : (within ?? activated);
    const inner = handedOn(argv);
    if (inner) {
      const read = readInstalls(inner.text, dir, home, inner.isPowerShell, isInWsl, environment);
      installs.push(...read.installs.map((install) => ({ ...install, made: [...made, ...install.made] })));
      made.push(...read.made);
    }
    if (moves === "aws") made.push(...loggedIn(argv));
    const [program, rest] = managerIn(argv) ?? [];
    if (!program) continue;
    made.push(...settingsOf(program, rest));
    const { packages, isProject = false, isRun = false, at, ...how } = (program === "deno" ? denoInstall : /^pip|^uv|^poetry$|^pdm$/.test(program) ? pipInstall : npmInstall)(program, rest);
    const where = at === undefined ? dir : absolute(at || "$()", dir, home);
    // `for d in web api; do (cd $d && npm ci); done` runs in each folder, the empty one of `filled` aside. A pattern or a variable leaves it unread.
    const each = where.includes("$") ? filled(where).filter((one) => !/\/(?:\/|$)/.test(one)) : [];
    if (isProject || packages.length) for (const folder of each.length && !each.some((one) => /[*?$]/.test(one)) ? each : [where]) installs.push({ ...how, made: [...made], dir: folder, environment, venvs: [folderAround(argv[0]) ?? environment?.at].filter(Boolean).map((folder) => absolute(folder, dir, home)), isProject, isRun, isInWsl, packages });
  }
  const variables = variablesIn(text);
  return { installs: installs.map((install) => ({ ...install, variables: { ...variables, ...install.variables }, from: absolute(cwd, cwd, home) })), made };
}

const EXACT = /^v?\d+\.\d+\.\d+[\w.+-]*$/;

// What the manifests of a project ask for, each with the name and range as written, less what a member of the workspace itself is.
function asksFor(manifests, members) {
  const read = manifests.flatMap((manifest) => {
    try {
      return [JSON.parse(manifest) ?? {}];
    } catch {
      return [];
    }
  });
  const neighbours = new Set([...members, ...manifests.flatMap(namesIn)]);
  const asked = new Map();
  for (const { dependencies, devDependencies, optionalDependencies } of read)
    for (const [name, spec] of Object.entries({ ...dependencies, ...devDependencies, ...optionalDependencies }))
      // pnpm's and Bun's `catalog:` stands for a range that the workspace keeps. The newest release stands in for it.
      if (!neighbours.has(name)) for (const one of npmPackage(`${name}@${/^catalog:/.test(spec) ? "" : spec}`)) asked.set(`${name}@${spec}`, { ...one, as: name, range: String(spec) });
  return [...asked.values()];
}

// The ranges pnpm's or Bun's lock was made for, each as `name@range`: `name: range` on one line, or `specifier: range` on the line below the name.
function rangesIn(lockText) {
  const found = new Set();
  const unquoted = (text) => text.replace(/^["']|["']$/g, "");
  let above = "";
  for (const line of lockText.split("\n")) {
    if (line.length > 1000) continue;
    const text = line.trim().replace(/,$/, "");
    const [, name, range] = /^("[^"]+"|'[^']+'|[^\s"':]+):(?:\s+(\S.*))?$/.exec(text) ?? [];
    if (!name) continue;
    if (range) found.add(`${name === "specifier" ? above : unquoted(name)}@${unquoted(range)}`);
    else above = unquoted(name);
  }
  return found;
}

// The ranges Yarn's lock was made for, each as `name@range`.
const yarnRanges = (lockText) =>
  new Set([...lockText.matchAll(/^(?!#)(\S.*):\r?$/gm)].flatMap(([, line]) => line.replace(/"/g, "").split(/,\s*/)).map((one) => one.replace(/(?<=.@)npm:/, "")));

// Whether a lock that pins `versions` cannot serve what is asked, so that the install takes another release.
function isOutrun(one, versions, { program, recorded, ranges }) {
  // Yarn finds a range it has not written down anew, though a version it holds would do.
  if (ranges) return !ranges.has(`${one.as}@${one.range.replace(/^npm:/, "")}`);
  if (EXACT.test(one.spec)) return !versions.includes(one.spec.replace(/^v/, ""));
  const fits = versions.map((version) => isInRange(version, one.spec));
  if (fits.includes(true)) return false;
  // npm keeps the locked release for a tag such as `latest`, the others ask again.
  return !fits.includes(undefined) || (program !== "npm" && !recorded.has(`${one.as}@${one.range}`));
}

// What a bare install or an update brings: the releases the lock file pins and what package.json asks for beyond them, or, as an update passes the
// lock over, the newest that package.json allows. `unread` names what left the versions unknown: the newest release in a range may not be the one
// a lock pins, so only exact versions are then left to look up.
async function projectPackages({ dir, program, isUpdate, isNewest, packages: named }, io) {
  // A folder in a variable is known to the shell alone.
  if (dir.includes("$")) return { packages: named, unread: dir.replaceAll("$()", "$(...)") };
  const { file, manifests, isCut, lock, lockText, releases, members } = (await projectAt(dir, program, io)) ?? {};
  if (!file) return { packages: named };
  const isPython = !file.endsWith(".json");
  if (isPython && (isUpdate || !releases)) return { packages: [], unread: lock ?? file };
  const pinned = new Map();
  for (const { name, version } of releases ?? []) pinned.set(name, [...(pinned.get(name) ?? []), String(version)]);
  // A name can be that of a member which was not looked at, unless the lock names the members or pins it.
  const isKnown = ({ name }) => !isCut || members.length > 0 || pinned.has(name);
  const asked = isPython ? [] : asksFor(manifests, members).filter(isKnown);
  const unread = isCut ? file : undefined;
  const newest = (one) => (isNewest ? { ...one, spec: "" } : one);
  if (isUpdate) return { packages: named.length ? named.map((one) => (one.spec ? one : newest(asked.find(({ name }) => name === one.name) ?? one))) : asked.map(newest), unread };
  if (!lock) return { packages: asked, unread };
  if (!releases) return { packages: asked.filter(({ spec }) => EXACT.test(spec)), unread: lock };
  const locked = releases.map(({ name, version, url }) => ({ ecosystem: isPython ? "PyPI" : "npm", name, spec: version, url, isLocked: true }));
  // A name that the lock takes from the person's own registry stays with it at any version.
  const own = new Map(releases.filter(({ url }) => url && !isPublic(url)).map(({ name, url }) => [name, url]));
  const how = { program, recorded: /^(?:pnpm|bun)$/.test(program) ? rangesIn(lockText) : undefined, ranges: program === "yarn" ? yarnRanges(lockText) : undefined };
  const beyond = asked.filter((one) => !pinned.has(one.name) || isOutrun(one, pinned.get(one.name), how));
  return { packages: [...locked, ...beyond.map((one) => ({ ...one, url: own.get(one.name) }))], unread };
}

async function isInProject(name, dir, io) {
  for (const at of upward(dir)) if ((await Promise.all([io.exists(`${at}/node_modules/.bin/${name}`), io.exists(`${at}/node_modules/${name}/package.json`)])).includes(true)) return true;
  return false;
}

// What a registry says of a name, or undefined where it does not have it.
async function answer(ask, url) {
  const { status, body } = await ask(url);
  if (status === 200) return body;
  if (status === 404) return undefined;
  throw new Error(`${new URL(url).host} answered ${status}`);
}

// PyPI's list of a project's last 40 releases. The page that names the newest one weighs 5 to 13 MB for aiohttp, uv or grpcio, this one 10 KB.
const pypiFeed = (name, io) => answer(io.fetchText, `https://pypi.org/rss/project/${name}/releases.xml`);

// pip takes the highest version, and one still in the making only where there is no other. A `1!` in front outranks any version without it.
function newestIn(feed) {
  const versions = [...feed.matchAll(/<title>(\d[\w.+!-]*)<\/title>/g)].map(([, version]) => version);
  if (!versions.length) throw new Error("PyPI's list of releases could not be read");
  const finished = versions.filter((version) => /^(\d+!)?[\d.]+(\.post\d+)?$/.test(version));
  const parts = (version) => (version.includes("!") ? version : `0!${version}`).split(/\D+/).map(Number);
  const isHigher = (a, b) => {
    const [x, y] = [parts(a), parts(b)];
    const at = x.findIndex((part, i) => part !== (y[i] ?? 0));
    return at >= 0 && x[at] > (y[at] ?? 0);
  };
  return finished.reduce((best, version) => (isHigher(version, best) ? version : best), finished[0] ?? versions[0]);
}

// The version the registry would hand out, or undefined for a name it does not have. A name that can be a company's own is asked for there even at
// an exact version, so that it is told to nobody else: any on PyPI, and on npm one with a scope. A lock file names too many for that.
async function versionOf({ ecosystem, name, spec, isLocked }, io) {
  if (isLocked) return spec;
  if (ecosystem === "PyPI") {
    const feed = await pypiFeed(name, io);
    return feed && (spec || newestIn(feed));
  }
  const exact = EXACT.test(spec) ? spec.replace(/^v/, "") : undefined;
  if (exact && !name.startsWith("@")) return exact;
  const isRange = !exact && !/^$|^[a-z][\w.-]*$/i.test(spec);
  const known = isRange && !name.startsWith("@") ? {} : await answer(io.fetchJson, `https://registry.npmjs.org/${name.replace("/", "%2f")}/${exact ?? (isRange ? "latest" : spec || "latest")}`);
  if (!known || !isRange) return known?.version;
  return (await answer(io.fetchJson, `https://data.jsdelivr.com/v1/packages/npm/${name}/resolved?specifier=${encodeURIComponent(spec)}`))?.version ?? undefined;
}

// The folder of an install, with the root of the repository around the session's folder filled in.
async function folderOf({ dir, from }, io) {
  if (dir !== TOP && !dir.startsWith(`${TOP}/`)) return dir;
  for (const at of upward(from)) if (await io.exists(`${at}/.git`)) return at + dir.slice(TOP.length);
  return dir;
}

const cleared = new Map();
const keyOf = ({ ecosystem, name, version }) => `${ecosystem} ${name}@${version}`;

// The releases among these installs that OSV calls malware, the files whose versions could not be told, and the packages a list gave no answer on,
// with the first error. `isAllOwn` says that every package comes from a registry of the person's own, so none was looked up,
// `isWslUnread` that some were not since they are installed inside WSL, and `isEnvUnread` since pip's settings in the environment cannot be read.
export async function malwareInstalled(installs, given, home) {
  // The same manifests are asked for several times.
  const reads = new Map();
  const bytes = (path) => reads.get(path) ?? reads.set(path, given.bytes(path)).get(path);
  const io = { ...given, bytes };
  const wanted = new Map();
  const unread = new Set();
  let hasOwn = false;
  let isWslUnread = false;
  let isEnvUnread = false;
  for (const given of installs) {
    const { conda } = given.environment ?? {};
    const venvs = conda === undefined || given.venvs.length ? given.venvs : await condaFolders(conda, io, home);
    const install = { ...given, venvs, dir: await folderOf(given, io) };
    const { dir, isProject, isRun, isGlobal, isInWsl, program } = install;
    const found = isProject ? await projectPackages(install, io) : install;
    if (found.unread) unread.add(found.unread);
    // `npm install ui -w web` takes the `ui` that lies beside `web`.
    const near = install.packages.length && !isRun && !isGlobal && /^(p?npm|yarn|bun|uv)$/.test(program) ? await membersNear(dir, program, io) : [];
    const members = program === "uv" ? near.map(pypiName) : near;
    const others = found.packages.filter(({ name }) => !members.includes(name));
    // `npx tsc` most often runs what the project has, which asks no registry.
    const packages = isRun ? (await Promise.all(others.map(async (one) => (!one.spec && (await isInProject(one.name, dir, io)) ? [] : [one])))).flat() : others;
    if (!packages.length) continue;
    const registries = await registriesFor(install, (path) => absolute(path, dir, home), io);
    const isHidden = await isUnreadable(install, io);
    for (const one of packages) {
      if (one.url ? !isPublic(one.url) : isOwn(one.name, registries)) hasOwn = true;
      // The settings in the home folder there are out of reach, and can name a registry of the person's own.
      else if (isInWsl && !one.url) isWslUnread = true;
      else if (isHidden && !one.url) isEnvUnread = true;
      else wanted.set(`${one.ecosystem} ${one.name}@${one.spec}`, one);
    }
  }
  const unasked = [];
  let error;
  const noAnswer = (names) => (reason) => {
    unasked.push(...names);
    error ??= reason;
  };
  const releases = new Map();
  await eachOf(wanted.values(), (one) =>
    versionOf(one, io).then((version) => {
      const release = { ecosystem: one.ecosystem, name: one.name, version };
      if (version && !(Date.now() - cleared.get(keyOf(release)) < DAY)) releases.set(keyOf(release), release);
    }, noAnswer([one.spec ? `${one.name}@${one.spec}` : one.name])),
  );
  const malware = [];
  await Promise.all(
    inBatches([...releases.values()]).map((part) =>
      reported(part, io).then((reports) => {
        const found = reports.filter(({ id }) => id);
        malware.push(...found);
        const bad = new Set(found.map(keyOf));
        for (const release of part) if (!bad.has(keyOf(release))) cleared.set(keyOf(release), Date.now());
      }, noAnswer(part.map(({ name, version }) => `${name}@${version}`))),
    ),
  );
  return { malware, unread: [...unread], unasked, error, isAllOwn: hasOwn && !wanted.size && !isWslUnread && !isEnvUnread, isWslUnread, isEnvUnread };
}
