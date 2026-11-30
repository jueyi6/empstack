// The entry skill's first section names each stage with its playbooks by title.
// Nothing here needs Node, so the hooks module reads the catalog with it too.
export const STAGES = ["Wayfind", "Decide", "Decompose", "Build", "Ship", "Any stage"];

// A title as its playbook's file name: "Opening a PR" is opening-a-pr.
export const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const stageStep = (entry) => entry.split(/^## /m)[1] ?? "";

// [stage, playbook names] in the entry skill's order.
export const stageCatalog = (entry) =>
  [...stageStep(entry).matchAll(/^- \*\*([^*]+)\*\* \(([^)]+)\)/gm)].map((m) => [m[1], m[2].split(", ").map(slug)]);
