import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { STAGES } from "../../../plugin/hooks/lib/stages.mjs";
import { TIPS } from "../../../plugin/hooks/lib/tips.mjs";

const root = fileURLToPath(new URL("../../../plugin/", import.meta.url));

test("every sidebar language explains every stage, playbook and skill, with the same keys", () => {
  const skills = join(root, "skills");
  const keys = [
    ...STAGES.map((stage) => `stage/${stage}`),
    ...readdirSync(join(skills, "empstack", "playbooks")).map((file) => `playbook/${file.replace(/\.md$/, "")}`),
    ...readdirSync(skills).filter((dir) => existsSync(join(skills, dir, "SKILL.md"))).map((dir) => `skill/${dir}`),
  ];
  for (const language of Object.values(TIPS)) assert.deepEqual(keys.filter((key) => !language[key]), []);
  assert.deepEqual(Object.keys(TIPS.Korean).sort(), Object.keys(TIPS.English).sort());
});
