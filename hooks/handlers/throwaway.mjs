import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// cwd and each folder above it, up to the checkout root, or none outside a checkout.
function upToCheckoutRoot(cwd) {
  const dirs = [cwd];
  while (!existsSync(join(dirs.at(-1), ".git"))) {
    const up = dirname(dirs.at(-1));
    if (up === dirs.at(-1)) return [];
    dirs.push(up);
  }
  return dirs;
}

// Skills keep throwaway files in .empstack/. After each tool call, a .empstack/
// from cwd up to the checkout root gets a .gitignore of "*", so git never lists it.
export function PostToolUse({ cwd }) {
  for (const dir of cwd ? upToCheckoutRoot(cwd) : []) {
    const ignore = join(dir, ".empstack", ".gitignore");
    if (existsSync(dirname(ignore)) && !existsSync(ignore)) writeFileSync(ignore, "*\n");
  }
}
