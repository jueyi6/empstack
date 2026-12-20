// Where the programs that run guest models are: Node, and for GPT the Codex CLI the person installed and signed in to.

// npm puts a .ps1 beside each .cmd, and PowerShell picks the .ps1, which its default policy on Windows refuses to run.
const notInstalled = (cmd) => `the Codex CLI is not installed (npm${cmd} install -g @openai/codex, then codex${cmd} login)`;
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
export async function findCodex({ windows, path, exists }) {
  const slash = windows ? "\\" : "/";
  for (const folder of foldersOf({ windows, path })) {
    const own = [folder, windows ? "codex.exe" : "codex"].join(slash);
    if (await exists(own)) return { program: own, login: "codex login" };
    const shim = `${folder}\\codex.cmd`;
    if (!windows || !(await exists(shim))) continue;
    const scope = [folder, "node_modules", "@openai"];
    for (const at of [[...scope, "codex", "node_modules", "@openai"], scope])
      for (const [name, target] of NATIVE) {
        const native = [...at, name, "vendor", target, "bin", "codex.exe"].join(slash);
        if (await exists(native)) return { program: native, login: "codex.cmd login" };
      }
    return { reason: `${shim} leads to no codex.exe that empstack can find` };
  }
  return { reason: notInstalled(windows ? ".cmd" : "") };
}
