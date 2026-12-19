// Whether a tool call only reads empstack's own skill files. The session-start note sends the model to them, and in the default and acceptEdits modes
// Claude Code asks the person before any read outside the working folder.

// Git Bash writes C:/ as /c/. Where the plugin folder has no drive, a path is taken as it stands, since case and backslashes count there.
const DRIVE = /^(?:([A-Za-z]):[\\/]|\/([A-Za-z])\/)/;
function plain(path, hasDrive) {
  const drive = hasDrive && DRIVE.exec(path);
  return drive ? `${(drive[1] ?? drive[2]).toLowerCase()}:/${path.slice(3).replace(/\\/g, "/")}` : path;
}
function isOwn(path, root) {
  const hasDrive = /^[A-Za-z]:/.test(root ?? "");
  return Boolean(root) && plain(path, hasDrive).startsWith(`${plain(root, hasDrive)}/skills/`) && !path.includes("..");
}

// The whole command must be one cat or head of .md files, each quoted or free of anything a shell expands, so no second command, expansion or redirect fits.
const PATH = /"[^"$`\\\n]+\.md"|'[^'\n]+\.md'|[\w:./-]+\.md/.source;
const PRINTS = new RegExp(`^(?:cat|head(?: -n ?\\d+| -\\d+)?)((?: (?:${PATH}))+)$`);

export function readsOwnSkills(tool, input, root) {
  if (tool === "Read") return isOwn(String(input?.file_path ?? ""), root);
  if (tool !== "Bash") return false;
  const files = PRINTS.exec(String(input?.command ?? "").trim())?.[1];
  return files !== undefined && files.match(new RegExp(PATH, "g")).every((file) => isOwn(file.replace(/^["']|["']$/g, ""), root));
}
