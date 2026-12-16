// Prompt trim: a system prompt section, tool description or param description whose text has a row in the table is sent
// as empstack's condensed version. The table (prompt-trim-table.json, built by dev/tools/trim-table.mjs) keys each
// replacement by the sha256 of the text it replaces and holds no original text, so anything the engine changes goes as is.

const BILLING = "x-anthropic-billing-header:";

// Splits one system block at lines that open a markdown heading or a top-level <tag> block. The segments' texts joined
// with "\n" give the block back byte for byte.
export function sections(text) {
  const out = [];
  let title = "(start)";
  let lines = [];
  for (const line of text.split("\n")) {
    const heading = /^#{1,3} (.+)/.exec(line)?.[1] ?? /^<([a-z_][\w-]*)[\s>]/i.exec(line)?.[1];
    if (heading && lines.some((l) => l.trim())) {
      out.push({ title, text: lines.join("\n") });
      lines = [];
    }
    if (heading) title = heading;
    lines.push(line);
  }
  out.push({ title, text: lines.join("\n") });
  return out;
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function trimBlock(text, swap) {
  if (text.startsWith(BILLING)) return text;
  return (await Promise.all(sections(text).map((s) => swap(s.text)))).join("\n");
}

// Param descriptions at any depth, through `items` and `anyOf`/`oneOf`/`allOf`; a copy, the input untouched.
async function trimSchema(node, swap) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return node;
  const out = { ...node };
  if (node.properties && typeof node.properties === "object")
    out.properties = Object.fromEntries(
      await Promise.all(
        Object.entries(node.properties).map(async ([name, prop]) => {
          const copy = await trimSchema(prop, swap);
          if (typeof prop?.description === "string") copy.description = await swap(prop.description);
          return [name, copy];
        }),
      ),
    );
  if (node.items) out.items = Array.isArray(node.items) ? await Promise.all(node.items.map((i) => trimSchema(i, swap))) : await trimSchema(node.items, swap);
  for (const key of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(node[key])) out[key] = await Promise.all(node[key].map((n) => trimSchema(n, swap)));
  return out;
}

async function trimTool(tool, swap) {
  if (!tool || typeof tool !== "object") return tool;
  const out = { ...tool };
  if (typeof tool.description === "string") out.description = await swap(tool.description);
  if (tool.input_schema) out.input_schema = await trimSchema(tool.input_schema, swap);
  return out;
}

// A copy of a parsed /v1/messages body with every known text swapped. `candidates` counts the texts looked up, `applied`
// the ones swapped. Messages are shared with the input, not copied.
export async function trim(body, table) {
  const entries = table?.entries ?? {};
  let applied = 0;
  let candidates = 0;
  const swap = async (text) => {
    candidates++;
    const key = await sha256(text);
    if (!Object.hasOwn(entries, key) || typeof entries[key] !== "string") return text;
    applied++;
    return entries[key];
  };
  const out = { ...body };
  if (typeof body.system === "string") out.system = await trimBlock(body.system, swap);
  else if (Array.isArray(body.system))
    out.system = await Promise.all(body.system.map(async (b) => (b?.type === "text" && typeof b.text === "string" ? { ...b, text: await trimBlock(b.text, swap) } : b)));
  if (Array.isArray(body.tools)) out.tools = await Promise.all(body.tools.map((t) => trimTool(t, swap)));
  return { body: out, applied, candidates };
}

const isRefusal = (got) => !("deny" in got) && got.value?.status === 400;

// Sends the trimmed request; after a 400 sends the original once, and calls `refused` when only the trimmed one got it.
export async function sendTrimmed(send, original, trimmed, refused) {
  const got = await send(trimmed);
  if (!isRefusal(got)) return got;
  const again = await send(original);
  if (!isRefusal(again) && !("deny" in again)) refused();
  return again;
}
