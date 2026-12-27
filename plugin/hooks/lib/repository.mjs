// The one tool of the memory check's reviewer. What it reads was written by others and may tell it to do things, so it never hands git an argument of its own:
// it fills in one of six look-ups, whose git command stands here. A commit is turned into its hash first, a text is joined to its option, and paths come after `--`.
export const REPOSITORY_TOOL = "mcp__empstack__repository";

const MOST = 20;
const AT_ONCE = 5;
const LONGEST = 20_000;
const LONGEST_CALL = 100_000;
const GIT_MS = 20_000;

export const REPOSITORY_TOOL_DESCRIPTION = `Reads this repository as it is now, or at the commit, branch or tag in \`at\`. One call takes up to ${MOST} look-ups:
- {"look": "grep", "text": "<extended regex: [0-9], not \\d>", "ignoreCase": true, "paths": ["docs", "src/*.ts"]}: the lines that match, in all files without \`paths\`.
- {"look": "read", "path": "src/a.ts", "lines": "10-40"}: a file, or those lines of it.
- {"look": "files", "text": "part of a path"}: the paths that hold it; * stands for anything.
- {"look": "log", "text": "some words", "by": "text", "paths": ["src"], "count": 20}: the latest commits, newest first. \`by\` says what \`text\` is searched in: "text" finds commits that added or took out exactly that text, "lines" those with a changed line that matches a regex, "message" those whose message matches one.
- {"look": "commit", "at": "<commit>", "paths": ["src"]}: its message, the files it changed and the changes.
- {"look": "refs", "at": "<commit>"}: the branches and tags that hold it.`;

const LOOKS = ["grep", "read", "files", "log", "commit", "refs"];
const text = { type: "string" };
export const REPOSITORY_INPUT = {
  type: "object",
  properties: {
    lookups: {
      type: "array",
      items: {
        type: "object",
        properties: {
          look: { type: "string", enum: LOOKS },
          text,
          by: { type: "string", enum: ["text", "lines", "message"] },
          path: text,
          paths: { type: "array", items: text },
          lines: text,
          at: text,
          ignoreCase: { type: "boolean" },
          count: { type: "number" },
        },
        required: ["look"],
      },
    },
  },
  required: ["lookups"],
};

// A read that starts no program a repository's own configuration names and fetches nothing, as a partial clone would for an object it lacks.
const NO_FETCH = ["protocol.allow", ...["file", "git", "ssh", "http", "https", "ext"].map((name) => `protocol.${name}.allow`)].map((key) => `${key}=never`);
const QUIET = ["core.quotepath=off", "i18n.logOutputEncoding=UTF-8", "core.fsmonitor=false", "diff.submodule=short", ...NO_FETCH].flatMap((setting) => ["-c", setting]);
export const readGit = (dir, args, io, ms) => io.git(["-C", dir, ...QUIET, ...args], ms);
export const PLAIN = ["--no-color", "--no-textconv", "--no-show-signature"];

const isText = (value) => typeof value === "string" && value.trim() !== "" && !value.includes("\0");
const SEARCHES = { text: (words) => [`-S${words}`], lines: (words) => [`-G${words}`], message: (words) => ["-E", `--grep=${words}`] };

// The parts one after the other in the path, in any case.
function isIn(path, parts) {
  let from = 0;
  for (const part of parts) {
    const at = path.toLowerCase().indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

async function looked(one, { root, tip }, io) {
  const { look, text, by = "text", path, paths = [], lines, at = "HEAD", ignoreCase, count } = one ?? {};
  if (!LOOKS.includes(look)) return `not run: \`look\` is one of ${LOOKS.join(", ")}.`;
  for (const [name, value] of Object.entries({ text, path, lines, at })) if (value !== undefined && !isText(value)) return `not run: \`${name}\` is a text.`;
  if (!Array.isArray(paths) || !paths.every(isText)) return "not run: `paths` is a list of paths.";
  const git = async (...args) => (await readGit(root, args, io, GIT_MS)) ?? { stdout: "" };
  const found = await git("rev-parse", "--verify", "--quiet", `${at.replace(/^HEAD(?=$|[~^])/, tip)}^{commit}`);
  const commit = /^[0-9a-f]{40,}$/.exec(found.stdout.trim())?.[0];
  if (!commit) return `not run: this repository has no commit "${at}".`;
  const behind = ["--", ...paths];
  const isCased = ignoreCase ? ["-i"] : [];
  let out;
  if (look === "grep") {
    if (!text) return "not run: `grep` needs a `text`.";
    out = await git("grep", "--no-color", "--no-column", "--no-textconv", "-I", "-n", "-E", ...isCased, `-e${text}`, commit, ...behind);
    out = { ...out, status: out.status === 1 ? 0 : out.status, stdout: out.stdout.replaceAll(new RegExp(`^${commit}:`, "gm"), "") };
  } else if (look === "read") {
    if (!path) return "not run: `read` needs a `path`.";
    const [from, to = from] = /^\d+(?:-\d+)?$/.test(lines ?? "") ? lines.split("-").map(Number) : [1, Infinity];
    out = await git("cat-file", "blob", `${commit}:${path.replaceAll("\\", "/")}`);
    out = { ...out, stdout: out.stdout.split("\n").slice(Math.max(from, 1) - 1, to).join("\n") };
  } else if (look === "files") {
    const parts = (text ?? "").replaceAll("\\", "/").toLowerCase().split("*");
    out = await git("ls-tree", "-r", "--name-only", commit);
    out = { ...out, stdout: out.stdout.split("\n").filter((file) => isIn(file, parts)).join("\n") };
  } else if (look === "log") {
    if (!Object.hasOwn(SEARCHES, by)) return `not run: \`by\` is one of ${Object.keys(SEARCHES).join(", ")}.`;
    out = await git("log", ...PLAIN, "--format=%h %ad %s", "--date=short", `-n${Math.min(Math.max(Math.round(count) || 20, 1), 200)}`, ...isCased, ...(text ? SEARCHES[by](text) : []), commit, ...behind);
  } else if (look === "commit") out = await git("show", ...PLAIN, "--format=%H %ad%n%n%B", "--date=short", "--stat", "--patch", commit, ...behind);
  else out = await git("for-each-ref", `--contains=${commit}`, "--format=%(refname:short)", "refs/heads", "refs/remotes", "refs/tags");
  if (out.status === undefined) return `git took longer than ${GIT_MS / 1000} seconds. Narrow it with \`paths\`.`;
  if (out.status !== 0) return "git failed: no such path there, or a wrong regex.";
  const answer = out.stdout.trimEnd();
  if (!answer) return "(nothing)";
  return answer.length > LONGEST ? `${answer.slice(0, LONGEST)}\n(cut: ${answer.length - LONGEST} more characters. Narrow it with \`paths\` or \`lines\`.)` : answer;
}

// The answers one under the other. `tip` is the commit that is "now".
export async function lookUp(input, where, io) {
  if (!Array.isArray(input?.lookups) || !input.lookups.length) return "`lookups` is a list of look-ups.";
  const lookups = input.lookups.slice(0, MOST);
  const answers = [];
  for (let i = 0; i < lookups.length; i += AT_ONCE) answers.push(...(await Promise.all(lookups.slice(i, i + AT_ONCE).map((one) => looked(one, where, io)))));
  let left = LONGEST_CALL;
  const shown = answers.map((answer, i) => {
    left -= answer.length;
    return `## ${JSON.stringify(lookups[i])}\n${left < 0 ? "(left out: this call's answers are too long together. Ask for it again.)" : answer}`;
  });
  if (input.lookups.length > MOST) shown.push(`(${input.lookups.length - MOST} more look-ups not run: one call takes ${MOST}.)`);
  return shown.join("\n\n");
}
