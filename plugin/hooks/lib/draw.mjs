// One picture from an image model: Google's with the person's own key, or the one in the person's own Codex. Each gives { mime, data } with `data` in base64.
import { textOf } from "./google.mjs";

const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const extensionOf = (path) => /\.([a-z]+)$/i.exec(path)?.[1].toLowerCase();
export const mimeOf = (path) => TYPES[extensionOf(path)];

// The path with the ending of what came, since a model may answer with another type than the one asked for.
export function named(path, mime) {
  if (mimeOf(path) === mime) return path;
  const ending = Object.keys(TYPES).find((type) => TYPES[type] === mime) ?? "png";
  return `${mimeOf(path) ? path.replace(/\.[a-z]+$/i, "") : path}.${ending}`;
}

const last = (steps, type) => steps.flatMap(({ type: kind, content }) => (kind === "model_output" ? (content ?? []) : [])).findLast((part) => part.type === type);

// `images` are { mime, data } to change or draw from.
export async function byGoogle(ask, { model, prompt, images, signal }) {
  const input = [{ type: "text", text: prompt }, ...images.map(({ mime, data }) => ({ type: "image", mime_type: mime, data }))];
  const { steps = [] } = JSON.parse(await textOf(await ask("/v1beta/interactions", { body: JSON.stringify({ model, store: false, input: [{ type: "user_input", content: input }] }), signal })));
  const image = last(steps, "image");
  if (!image?.data) throw new Error(last(steps, "text")?.text || `${model} answered with no picture`);
  return { mime: image.mime_type ?? "image/png", data: image.data };
}

const ORDER = "Draw the picture the user describes, with your image generation tool, once. Then stop.";

// `codex(heard, gone)` starts a Codex app-server; `images` are paths, and `cwd` an empty folder. `read(path)` gives a file in base64.
export async function byCodex(codex, { prompt, images, cwd, read }) {
  let hear;
  let fail;
  const ended = new Promise((resolve, reject) => ([hear, fail] = [resolve, reject]));
  ended.catch(() => undefined);
  let item;
  let said;
  const rpc = codex(
    ({ method, params }) => {
      if (method === "item/completed" && params.item.type === "imageGeneration") item = params.item;
      else if (method === "item/completed" && params.item.type === "agentMessage") said = params.item.text;
      else if (method === "turn/completed") hear(params.turn);
    },
    (reason) => fail(new Error(reason)),
  );
  try {
    await rpc.initialize();
    // The person's own MCP servers would start with the thread and run outside Claude Code's permissions. Codex has no switch for all of them.
    const { config } = await rpc.call("config/read", { cwd });
    const off = Object.fromEntries(Object.keys(config?.mcp_servers ?? {}).map((name) => [name, { enabled: false }]));
    // Not `isolatedDynamicTools`: Codex takes its image tool away with it.
    const { thread } = await rpc.call("thread/start", { ephemeral: true, environments: [], approvalPolicy: "never", sandbox: "read-only", config: { mcp_servers: off }, cwd, dynamicTools: [], baseInstructions: ORDER, developerInstructions: ORDER });
    const input = [{ type: "text", text: prompt, text_elements: [] }, ...images.map((path) => ({ type: "localImage", path }))];
    await rpc.call("turn/start", { threadId: thread.id, input });
    const turn = await ended;
    if (item?.failure) throw new Error("the ChatGPT plan's limit for pictures is used up");
    const data = item?.result || (item?.savedPath && (await read(item.savedPath)));
    if (!data) throw new Error(turn.error?.message || `Codex drew no picture${said ? `: ${said}` : ""}`);
    return { mime: "image/png", data };
  } finally {
    rpc.kill();
  }
}
