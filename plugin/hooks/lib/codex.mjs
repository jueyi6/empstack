// Where the programs that run guest models are: Node, and for GPT the Codex CLI the person installed and signed in to.

const NATIVE = [
  ["codex-win32-x64", "x86_64-pc-windows-msvc"],
  ["codex-win32-arm64", "aarch64-pc-windows-msvc"],
];

const foldersOf = ({ windows, path }) => String(path ?? "").split(windows ? ";" : ":").map((entry) => entry.trim().replace(/^"|"$/g, "").replace(/(?<=.)[\\/]+$/, "")).filter(Boolean);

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

// The person's own Codex, else the one empstack installed in `own`. `isMissing` says that an install is what helps.
export async function findCodex({ windows, path, own, exists }) {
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
  const program = await codexIn({ windows, folder: own, exists });
  return program ? { program } : { reason: broken ?? "the Codex CLI is not installed", isMissing: true };
}
