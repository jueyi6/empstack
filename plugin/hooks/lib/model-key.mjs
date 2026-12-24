// How Claude Code (2.1.332) keys modelSettings: by canonical model, which an alias and the model's other spellings also name.

export const MODEL_IDS = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-6", opus: "claude-opus-5-6", fable: "claude-fable-5-2" };
// The model before it, which an older Claude Code, some clouds and some organizations still run under the same name.
export const LAST_IDS = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" };

// opusplan is Sonnet outside plan mode. "best" depends on the account and provider, so it names no model here.
const ALIASES = { ...MODEL_IDS, opusplan: MODEL_IDS.sonnet };

const TIERS = [/\bhaiku\b/, /\bsonnet\b/, /\bopus\b/, /\b(fable|mythos)\b/];

// A model's rank for comparing strength across families, undefined for a name that names none.
export function modelTier(name) {
  const at = TIERS.findIndex((family) => family.test(modelKey(String(name ?? ""))));
  return at < 0 ? undefined : at;
}

const versionOf = (id) => {
  const [, family, major, minor] = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id) ?? [];
  return family === undefined ? undefined : { family, major, minor: Number(minor) };
};

// MODEL_IDS with a newer minor version among `names` in its family's place: Claude Code can run one before empstack knows it. Another
// major version is another model, whose window may differ.
export function newestIds(names) {
  const ids = { ...MODEL_IDS };
  for (const name of names) {
    const id = modelKey(String(name ?? ""));
    const version = versionOf(id);
    const known = version && Object.hasOwn(ids, version.family) ? versionOf(ids[version.family]) : undefined;
    if (known && version.major === known.major && version.minor > known.minor) ids[version.family] = id;
  }
  return ids;
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// The canonical model a modelSettings key or model name stands for: case, [1m] and an alias aside, a dated, Bedrock or Vertex spelling is the model itself.
export function modelKey(name) {
  const v = name.trim().toLowerCase().replace(/\[[12]m\]$/, "");
  if (Object.hasOwn(ALIASES, v)) return ALIASES[v];
  return v
    .slice(v.lastIndexOf("/") + 1)
    .replace(/^(?:[a-z-]+\.)?anthropic\./, "")
    .replace(/-v\d+(?::\d+)?$/, "")
    .replace(/[-@]\d{8}$/, "");
}

// The modelSettings key whose autoCompactWindow Claude Code applies to `model`: the key spelled exactly as the canonical name wherever it sits,
// else the first key that names the model. An entry with no autoCompactWindow takes no part.
export function autocompactKey(byModel, model) {
  if (!isObject(byModel) || typeof model !== "string") return undefined;
  const id = modelKey(model);
  let first;
  for (const [key, entry] of Object.entries(byModel)) {
    if (!isObject(entry) || entry.autoCompactWindow === undefined || entry.autoCompactWindow === null || modelKey(key) !== id) continue;
    if (key === id) return key;
    first ??= key;
  }
  return first;
}
