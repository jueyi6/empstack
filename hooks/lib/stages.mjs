// The entry skill's first section names each stage with its playbooks by title.
// Nothing here needs Node, so the hooks module reads the catalog with it too.
export const STAGES = ["Wayfind", "Decide", "Decompose", "Build", "Ship", "Any stage"];

// A title as its playbook's file name: "Opening a PR" is opening-a-pr.
export const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const stageStep = (entry) => entry.split(/^## /m)[1] ?? "";

// A playbook's last line names what comes after it.
export const NEXT = "**Next:** ";
export const nextLine = (text) => text.trimEnd().split(/\r?\n/).at(-1);

// [stage, playbook titles] in the entry skill's order.
export const stageTitles = (entry) =>
  [...stageStep(entry).matchAll(/^- \*\*([^*]+)\*\* \(([^)]+)\)/gm)].map((m) => [m[1], m[2].split(", ")]);

// [stage, playbook names] in the entry skill's order.
export const stageCatalog = (entry) => stageTitles(entry).map(([stage, titles]) => [stage, titles.map(slug)]);
