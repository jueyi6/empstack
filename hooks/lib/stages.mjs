export const STAGES = ["Wayfind", "Decide", "Decompose", "Build", "Ship", "Any stage"];

export const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const stageStep = (entry) => entry.split(/^## /m)[1] ?? "";

export const NEXT = "**Next:** ";
export const nextLine = (text) => text.trimEnd().split(/\r?\n/).at(-1);

export const stageTitles = (entry) =>
  [...stageStep(entry).matchAll(/^- \*\*([^*]+)\*\* \(([^)]+)\)/gm)].map((m) => [m[1], m[2].split(", ")]);

export const stageCatalog = (entry) => stageTitles(entry).map(([stage, titles]) => [stage, titles.map(slug)]);
