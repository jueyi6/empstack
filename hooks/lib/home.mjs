import { homedir } from "node:os";
import { join } from "node:path";

// Claude Code's config folder: CLAUDE_CONFIG_DIR when set, else ~/.claude.
// tools/check.mjs fails on code that builds ~/.claude any other way.
export const claudeDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
