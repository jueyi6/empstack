// The image tool: any model asks for a picture, and an image model of the person's draws it in a process of its own (image.mjs).
import type { EngineInterface } from 'claude-code'

import { placesOf, stateRoot } from './config'
import { guests, usable } from './guest-models'
import { NO_NODE, codexHere, heldBack, messageOf, nodeHere } from './guests'
import { blocked } from './lib/blocked.mjs'
import { wholePath } from './lib/paths.mjs'
import { COMPANIES, type Company } from './lib/switchboard.mjs'
import { board } from './switches'

type Drawer = { company: Company; id: string }
export const drawers = (): Drawer[] => COMPANIES.filter(company => usable.has(company)).flatMap(company => (guests.get(company)?.images ?? []).map(({ id }) => ({ company, id })))

// The one the `image model` line names, else each company's best, GPT's first: the ChatGPT plan includes it and Google bills each picture.
function chosen(): Drawer[] {
  const all = drawers()
  if (board.imageModel === 'off') return []
  if (board.imageModel) return all.filter(({ id }) => id === board.imageModel)
  return COMPANIES.flatMap(company => all.find(drawer => drawer.company === company) ?? [])
}

const INPUT = {
  type: 'object',
  properties: {
    prompt: { type: 'string', description: 'What to draw, or what to change in `images`' },
    file: { type: 'string', description: 'Where to save it. The ending follows the type that comes back, and a file already there stays' },
    images: { type: 'array', items: { type: 'string' }, description: 'Picture files to change or draw from' },
  },
  required: ['prompt', 'file'],
}

// A tool registered after a plugin's first replaces its tool server, and the first request, sent while that reconnects, goes out without the plugin's tools.
// Later requests carry no tools array: a tool added after the first reaches the model as an addition. So a registration waits out the first request.
let first: 'before' | 'sending' | 'sent' = 'before'
let isDue = false
// One at a time, and the first prompt waits for one under way.
let offering = Promise.resolve()
export const promptSent = () => {
  if (first === 'before') first = 'sending'
  return offering.catch(() => undefined)
}
export async function firstRequestSent($: EngineInterface) {
  first = 'sent'
  if (!isDue) return
  isDue = false
  await offerImages($)
}

let offered: { dispose: () => Promise<void> } | undefined
export function offerImages($: EngineInterface) {
  return (offering = offering.catch(() => undefined).then(() => offer($)))
}

async function offer($: EngineInterface) {
  if (first === 'sending') {
    isDue = true
    return
  }
  const isWanted = chosen().length > 0
  if (isWanted === (offered !== undefined)) return
  if (!isWanted) {
    const last = offered
    offered = undefined
    return last?.dispose()
  }
  // Claude Code refuses a plugin's tool in a session with no built-in tools (--tools "").
  if (!(await $.tool.list()).some((tool: { mcp?: unknown }) => !tool.mcp)) return
  offered = await $.tool.register({
    name: 'image',
    description: "Draws or edits a picture with the person's own image model (GPT or Gemini) and saves it to a file. Use it when they ask for a picture, drawing, photo or illustration, not code that draws one; a chart or diagram is not its job. Each call uses their plan or costs them money: one call per picture. The person sees none of it until you show them: after each picture call SendUserFile with display render (ToolSearch finds it), or where there is none, open the file on their computer.",
    inputSchema: INPUT,
    // Deferred, a model sees the name alone and draws with code instead.
    isDeferred: false,
  })
}

const DRAW_MS = 5 * 60_000

// Claude Code ends a spawned process when the person presses Stop; one that `$.process.run` started would draw on.
async function drawnBy($: EngineInterface, argv: string[], input: string): Promise<{ file?: string; reason?: string }> {
  let out = ''
  for await (const { stream, text } of $.process.spawn({ argv, input })) if (stream === 'stdout') out += text
  return JSON.parse(out)
}

// The drawing process reads and writes on its own, past the person's rules for Read and Edit. A mode that denies without a rule let the call itself through.
async function deniedBy($: EngineInterface, tool: 'Read' | 'Write', path: string): Promise<string | undefined> {
  const { decision, rule } = await $.tool.check({ tool, input: { file_path: path } }).catch(() => ({ decision: undefined, rule: undefined }))
  return decision === 'deny' && rule !== undefined ? `The person's rule ${rule} denies ${path}. No picture was asked for.` : undefined
}

export async function draw($: EngineInterface, e: { readonly [name: string]: unknown }, signal?: { readonly aborted: boolean }) {
  const images = e.images ?? []
  if (typeof e.prompt !== 'string' || !e.prompt.trim() || typeof e.file !== 'string' || !e.file.trim() || !Array.isArray(images) || !images.every(path => typeof path === 'string'))
    return { deny: 'image takes prompt and file, and images as a list of paths.' }
  const held = await heldBack($)
  if (held !== undefined) return { deny: `${held.charAt(0).toUpperCase()}${held.slice(1)}. No picture was asked for.` }
  const [node, cwd, folder, { home }, { platform }] = await Promise.all([nodeHere($), $.session.cwd(), stateRoot($), placesOf($), $.session.info()])
  if (node === undefined) return { deny: NO_NODE }
  const whole = (path: string) => wholePath(path, { cwd, home, isWindows: platform === 'windows' })
  const denied = (await Promise.all([deniedBy($, 'Write', whole(e.file)), ...images.map(path => deniedBy($, 'Read', whole(path)))])).find(Boolean)
  if (denied) return { deny: denied }
  const drawing = chosen()
  if (drawing.length === 0) return { deny: 'No image model is connected, or `image model` is off in empstack\'s sidebar.' }
  const tries: { company: Company; id: string; reason: string }[] = []
  for (const { company, id } of drawing) {
    const program = company === 'gpt' ? (await codexHere($)).program : undefined
    const stdin = JSON.stringify({ company, model: id, prompt: e.prompt, file: whole(e.file), images: images.map(whole), folder, program, limitMs: DRAW_MS })
    const told: { file?: string; reason?: string } = await drawnBy($, [node, `${$.plugin.root}/hooks/image.mjs`], stdin).catch((error: unknown) => ({ reason: messageOf(error) }))
    if (signal?.aborted) return { deny: 'Stopped before a picture came.' }
    if (told.file) return { result: [`Saved ${told.file}, drawn by ${id}. The person has not seen it yet.`, ...tries.map(({ id, reason }) => `${id} drew nothing: ${reason}`)].join('\n') }
    tries.push({ company, id, reason: told.reason ?? 'no answer' })
  }
  return { deny: blocked(tries, e.prompt) }
}
