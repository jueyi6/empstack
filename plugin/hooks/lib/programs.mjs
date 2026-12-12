// The programs the hooks start. $.process.run has no shell and Claude Code's PATH, on which Windows has git but no sh,
// and on Windows it starts only a program named by its absolute path.

// The PATH folders that hold git.exe, each as its parts.
async function* gitFolders(path, exists) {
  for (const entry of String(path ?? "").split(";")) {
    const parts = entry.trim().replace(/^"|"$/g, "").split(/[\\/]+/).filter(Boolean);
    if (parts.length && (await exists([...parts, "git.exe"].join("\\")))) yield parts;
  }
}

export async function findGit({ windows, path, exists }) {
  if (!windows) return "git";
  for await (const parts of gitFolders(path, exists)) return [...parts, "git.exe"].join("\\");
}

// For TokenEconomizer's scripts: CLAUDE_CODE_GIT_BASH_PATH, else the sh.exe of the Git on PATH. Undefined when none.
export async function findShell({ windows, gitBash, path, exists }) {
  if (!windows) return "sh";
  if (gitBash && (await exists(gitBash))) return gitBash;
  for await (const parts of gitFolders(path, exists)) {
    const up = parts.at(-1).toLowerCase() === "bin" && parts.at(-2)?.toLowerCase() === "mingw64" ? 2 : 1;
    const root = parts.slice(0, -up);
    for (const sh of [[...root, "bin", "sh.exe"], [...root, "usr", "bin", "sh.exe"]].map((p) => p.join("\\"))) if (await exists(sh)) return sh;
  }
}
