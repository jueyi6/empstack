// Where the programs that run guest models are: Node, and for GPT the person's Codex CLI.

const NATIVE = [
  ["codex-win32-x64", "x86_64-pc-windows-msvc"],
  ["codex-win32-arm64", "aarch64-pc-windows-msvc"],
];

export const foldersOf = ({ windows, path }) => String(path ?? "").split(windows ? ";" : ":").map((entry) => entry.trim().replace(/^"|"$/g, "").replace(/(?<=.)[\\/]+$/, "")).filter(Boolean);

export async function findNode({ windows, path, exists }) {
  for (const folder of foldersOf({ windows, path })) {
    const program = windows ? `${folder}\\node.exe` : `${folder}/node`;
    if (await exists(program)) return program;
  }
  return undefined;
}

// A hook starts a program without a shell, and on Windows npm's `codex` is a .cmd file, so the codex.exe it leads to is found here.
async function nativeIn(modules, exists) {
  const scope = `${modules}\\@openai`;
  for (const at of [`${scope}\\codex\\node_modules\\@openai`, scope])
    for (const [name, target] of NATIVE) {
      const native = [at, name, "vendor", target, "bin", "codex.exe"].join("\\");
      if (await exists(native)) return native;
    }
  return undefined;
}

// The Codex that `npm install --prefix <folder>` put there.
export async function codexIn({ windows, folder, exists }) {
  if (windows) return nativeIn(`${folder.replace(/\//g, "\\")}\\node_modules`, exists);
  const program = `${folder}/node_modules/.bin/codex`;
  return (await exists(program)) ? program : undefined;
}

// Whether `program` is the one empstack installed in its data folder.
const slashed = (path) => path.replace(/\\/g, "/");
export const isOurs = (program, folder) => Boolean(program) && slashed(program).startsWith(`${slashed(folder)}/codex/`);

// The first version that keeps the person's own MCP tools out of a thread when asked to (gpt-bridge.mjs).
export const OLDEST_CODEX = "0.179.0";
const isOld = (version) => version.localeCompare(OLDEST_CODEX.replace(/\.0$/, ""), "en", { numeric: true }) < 0;

// Where OpenAI's installer and Homebrew put it: a session in an app can have a PATH without these.
const installedIn = ({ windows, home, localAppData }) =>
  windows ? [`${localAppData}\\Programs\\OpenAI\\Codex\\bin\\codex.exe`] : [`${home}/.local/bin/codex`, "/opt/homebrew/bin/codex", "/usr/local/bin/codex"];

const EDITORS = [".vscode", ".vscode-insiders", ".vscode-server", ".cursor", ".cursor-server", ".windsurf", ".windsurf-server"];
const IN_MAC_APP = ["codex-cli/CodexCLI.app/Contents/MacOS/codex", "codex-cli/bin/codex", "codex"];

// The Codex inside OpenAI's desktop app or the Codex extension of an editor, for a person who uses only those. It moves with their updates, so it is looked for each time.
// They alone can update it, so one that is too old, or does not run, is passed over.
async function bundled({ windows, home, localAppData, exists, list, mtime, version }) {
  const isFit = async (program) => {
    const now = (await exists(program)) && (await version(program));
    return Boolean(now) && !isOld(now);
  };
  // Claude Code's listing gives a folder the time 0, so each is asked for its own.
  const newest = async (folders) => (await Promise.all(folders.map(async (folder) => ({ folder, at: await mtime(folder) })))).sort((a, b) => b.at - a.at).map(({ folder }) => folder);
  if (windows) {
    const bin = `${localAppData}\\OpenAI\\Codex\\bin`;
    // An update can leave an old folder behind with only codex.exe in it.
    for (const folder of await newest((await list(bin)).map(({ name }) => `${bin}\\${name}`))) if ((await exists(`${folder}\\codex-code-mode-host.exe`)) && (await isFit(`${folder}\\codex.exe`))) return `${folder}\\codex.exe`;
  } else
    for (const apps of ["/Applications", `${home}/Applications`])
      for (const app of ["ChatGPT", "Codex"])
        for (const at of IN_MAC_APP) {
          const program = `${apps}/${app}.app/Contents/Resources/${at}`;
          if (await isFit(program)) return program;
        }
  const sep = windows ? "\\" : "/";
  const extensions = await Promise.all(
    EDITORS.map(async (editor) => {
      const folder = [home, editor, "extensions"].join(sep);
      return (await list(folder)).filter(({ name }) => name.startsWith("openai.chatgpt-")).map(({ name }) => [folder, name].join(sep));
    }),
  );
  for (const extension of await newest(extensions.flat()))
    for (const { name } of await list([extension, "bin"].join(sep))) {
      const program = [extension, "bin", name, windows ? "codex.exe" : "codex"].join(sep);
      if (await isFit(program)) return program;
    }
  return undefined;
}

// The person's own Codex, else the one empstack installed in `own`, else one inside an app. `isMissing` says that an install is what helps.
export async function findCodex({ path, own, ...at }) {
  const { windows, exists } = at;
  if (windows) for (const key of ["home", "localAppData"]) at[key] = at[key]?.replace(/\//g, "\\");
  let broken;
  for (const folder of foldersOf({ windows, path })) {
    const program = windows ? `${folder}\\codex.exe` : `${folder}/codex`;
    if (await exists(program)) return { program };
    const shim = `${folder}\\codex.cmd`;
    if (!windows || !(await exists(shim))) continue;
    const native = await nativeIn(`${folder}\\node_modules`, exists);
    if (native) return { program: native };
    broken ??= `${shim} leads to no codex.exe that empstack can find`;
  }
  for (const program of installedIn(at)) if (await exists(program)) return { program };
  const program = (await codexIn({ windows, folder: own, exists })) ?? (await bundled(at));
  return program ? { program } : { reason: broken ?? "the Codex CLI is not installed", isMissing: true };
}
