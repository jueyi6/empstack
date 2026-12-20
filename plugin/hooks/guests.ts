// Guest models, GPT and Gemini, by name wherever Claude Code takes a model: /model, --model, an agent's file, a switch. Claude Code runs the
// conversation and its tools as it does for Claude; only the requests for a guest model go to its company's bridge, a process of its own:
// gpt-bridge.mjs asks the person's own Codex CLI, gemini-bridge.mjs the Gemini API with the person's own key.
// When a guest cannot answer, a Claude model answers the same step and says why, unless the `claude fallback` switch is off: then the error stands.
import type { AgentSpawnInput, AgentSpawnResult, EngineInterface, TurnStepChunk, TurnStepInput, TurnStepResult } from 'claude-code'

import { report } from './config'
import { defaults, type Guest, guestFile, guests, keep, readGuest, usable } from './guest-models'
import { findCodex, findNode } from './lib/codex.mjs'
import { guestTurns } from './lib/guest-turns.mjs'
import { COMPANIES as NAMES, type Company, guestIds, guestOf, valueFor } from './lib/switchboard.mjs'
import type { GptLimit } from './panel'
import { board, labels, syncBoard } from './switches'
import type { Fetch } from './tool-output-fold'

type Stream = AsyncGenerator<TurnStepChunk, TurnStepResult>
type Bridge = { port: number; token: string; model: Omit<Guest, 'models'>; models: Guest['models']; reason?: undefined }
type Refused = { reason: string }
// What starts a company's bridge on this computer, or why nothing can.
type Way = { args: readonly string[]; hint?: (reason: string) => string; reason?: undefined } | Refused

const COMPANIES: Record<Company, { via: string; about: string; shown: (model: string) => string }> = {
  gpt: {
    via: 'Through your Codex CLI (empstack)',
    about: "a GPT model, through the person's own Codex CLI. For when the person asks for GPT",
    shown: model => `${model.replace(/^gpt/, 'GPT').replace(/-([a-z])/g, (_, first) => `-${first.toUpperCase()}`)} (Codex)`,
  },
  gemini: {
    via: 'Through your Gemini API key (empstack)',
    about: "a Gemini model, with the person's own Gemini API key. For when the person asks for Gemini",
    shown: model => model.replace(/-/g, ' ').replace(/\b[a-z]/g, first => first.toUpperCase()),
  },
}

// The model a company's name alone stands for: what its `<company> model` line names, else the company's default for the person.
const modelOf = (company: Company) => board.guestModel[company] ?? guests.get(company)?.id
const windowOf = (company: Company, id = modelOf(company)) => guests.get(company)?.models.find(model => model.id === id)?.window ?? guests.get(company)?.window

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function placeOf($: EngineInterface) {
  const windows = (await $.session.info()).platform === 'windows'
  const path = (await $.env.get('PATH')) ?? (await $.env.get('Path'))
  return { windows, path, exists: (file: string) => $.fs.exists(file).catch(() => false) }
}

async function wayTo($: EngineInterface, company: Company): Promise<Way> {
  // The bridge finds the key in its own environment, so it is on no command line.
  if (company === 'gemini') return (await $.env.get('GEMINI_API_KEY')) ? { args: [] } : { reason: 'GEMINI_API_KEY is not set (aistudio.google.com/apikey gives a key)' }
  const codex = await findCodex(await placeOf($))
  if (codex.program === undefined) return { reason: codex.reason }
  return { args: [codex.program], hint: reason => (reason.includes('not signed in') ? `${reason} (run ${codex.login})` : reason) }
}

// How much of the person's ChatGPT plan is used, as Codex told it last.
export let limits: readonly GptLimit[] = []

// The bridge's later lines. Ends when the process does, and the next request starts another.
async function heard($: EngineInterface, token: string) {
  let rest = ''
  for (;;) {
    const piece = await $.process.read({ token })
    if ('exit' in piece) return
    if (piece.stream !== 'stdout' || !('text' in piece)) continue
    const lines = (rest + piece.text).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) limits = (JSON.parse(line) as { limits: GptLimit[] }).limits
    if (lines.length) $.ui.invalidate('ui.render')
  }
}

async function started($: EngineInterface, company: Company): Promise<Bridge | Refused> {
  const way = await wayTo($, company)
  if (way.reason !== undefined) return way
  const node = await findNode(await placeOf($))
  if (node === undefined) return { reason: 'Node is not on the PATH' }
  const { token } = await $.process.open({ argv: [node, `${$.plugin.root}/hooks/${company}-bridge.mjs`, ...way.args] })
  let text = ''
  while (!text.includes('\n')) {
    const piece = await $.process.read({ token })
    if ('exit' in piece) return { reason: `empstack's ${company} bridge did not start` }
    if (piece.stream === 'stdout' && 'text' in piece) text += piece.text
  }
  const first = JSON.parse(text) as Bridge | Refused
  if (first.reason !== undefined) return { reason: way.hint?.(first.reason) ?? first.reason }
  const mine = running.get(company)
  void heard($, token)
    .catch(() => undefined)
    .then(() => {
      if (running.get(company) === mine) running.delete(company)
    })
  await known($, company, { ...first.model, models: first.models }).catch(error => report($, company, error))
  return first as Bridge
}

// What failed is tried again at the next request, since the person may have signed in since.
const running = new Map<Company, Promise<Bridge | Refused>>()
async function bridge($: EngineInterface, company: Company): Promise<Bridge | Refused> {
  const mine = running.get(company) ?? started($, company).catch(error => ({ reason: messageOf(error) }))
  running.set(company, mine)
  const found = await mine
  if (found.reason !== undefined && running.get(company) === mine) running.delete(company)
  return found
}

// The main conversation's model while it is a guest.
let main: string | undefined

// settings.json holds a company's size for its models in use (lib/hub.mjs); a main conversation on any other gets the size as its window.
function mainWindow() {
  const company = guestOf(main)
  const window = company && windowOf(company, main)
  const size = company && board.autocompact[company]
  if (window === undefined || typeof size !== 'number' || guestIds(board, company!, defaults()[company!]).includes(main!)) return window
  return Math.min(window, size)
}

// Claude Code takes a model it does not know for one of a million tokens, and compacts too late. It reads one variable for all such models and for
// those alone, so that holds the main conversation's window, or the smallest while a Claude model runs it. What the person set is kept: a second
// variable tells it from what an earlier load of this module, or the session that started this one, set.
async function tellWindow($: EngineInterface) {
  const now = await $.env.get('CLAUDE_CODE_MAX_CONTEXT_TOKENS')
  if (now && now !== (await $.env.get('EMPSTACK_CONTEXT_TOLD'))) return
  const window = mainWindow() ?? Math.min(...[...usable].map(company => windowOf(company) ?? Infinity))
  if (window === Infinity || String(window) === now) return
  await $.env.set('EMPSTACK_CONTEXT_TOLD', String(window))
  await $.env.set('CLAUDE_CODE_MAX_CONTEXT_TOKENS', String(window))
}

// Puts the company's model in the /model list, which has room for one such model.
async function announce($: EngineInterface, company: Company) {
  const id = modelOf(company)
  if (id && !(await $.env.get('ANTHROPIC_CUSTOM_MODEL_OPTION'))) {
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION', id)
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION_NAME', guests.get(company)?.models.find(model => model.id === id)?.name ?? id)
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION', COMPANIES[company].via)
  }
  await tellWindow($)
}

async function known($: EngineInterface, company: Company, guest: Guest) {
  const isNew = JSON.stringify(guests.get(company)) !== JSON.stringify(guest)
  if (isNew) await keep($, company, guest)
  await announce($, company)
  if (!isNew) return
  // A size written before the model was known reaches settings.json now.
  await syncBoard($)
  $.ui.invalidate('ui.render')
}

// Where the person has a company's models, the lead also gets a subagent type that runs on one.
async function offer($: EngineInterface, company: Company) {
  if ((await wayTo($, company)).reason !== undefined) return
  usable.add(company)
  const guest = await readGuest($, company)
  // Asked once; a refusal is kept too, so a computer whose Codex is not signed in starts it once and not at every session.
  if (guest === undefined) void bridge($, company).then(async found => (found.reason === undefined ? undefined : $.fs.write(await guestFile($, company), JSON.stringify({ reason: found.reason })))).catch(() => undefined)
  else if ('models' in guest) await announce($, company)
  await $.agent.register({
    name: company,
    description: `General-purpose subagent on ${COMPANIES[company].about}, or a second opinion from outside Claude.`,
    prompt:
      'You are a subagent in Claude Code. Do the task you are given completely, with the tools you have, and nothing beyond it. Your last message is all the caller sees: give what was found or changed, with file paths, and what you could not do.',
  })
}

export async function offered($: EngineInterface) {
  for (const company of NAMES) await offer($, company).catch(error => report($, company, error))
}

const turns = guestTurns()

// The Agent tool takes no guest model's name, so such a seat's model is set here, beneath every other change to the spawn.
export async function spawnedOn($: EngineInterface, e: AgentSpawnInput, next: (e: AgentSpawnInput) => Promise<AgentSpawnResult>) {
  const seat = valueFor(board.models, e.prompt).model
  const wanted = e.fork ? undefined : guestOf(seat) ? seat : seat === 'auto' ? NAMES.find(company => e.subagentType === `${$.plugin.name}:${company}`) : undefined
  const company = guestOf(wanted)
  if (company === undefined) return next(e)
  const found = await bridge($, company)
  const model = wanted === company && found.reason === undefined ? modelOf(company) : wanted
  const result = await next({ ...e, model })
  if (result.agentId !== undefined) turns.fallsBackOn(result.agentId, e.model)
  return result
}

export async function routed($: EngineInterface, e: Fetch, next: (e: Fetch) => Promise<any>, toClaude: (e: Fetch) => Promise<any>) {
  return turns.route(e, { bridge: company => bridge($, company), next, toClaude, named: company => board.guestModel[company] })
}

// The desktop app's model button names only the models of its own list and calls any other unsupported, so there a line under the prompt names the
// guest model the conversation runs on. A terminal names it itself.
let line: string | undefined
export async function named($: EngineInterface, model: string) {
  const company = guestOf(model)
  main = company && model
  await tellWindow($)
  const text = company && `${labels.model}: ${COMPANIES[company].shown(model)}`
  if (text === line || (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop') return
  line = text
  $.ui.status(text)
}

export async function* step($: EngineInterface, e: TurnStepInput, next: (e: TurnStepInput) => Stream): Stream {
  return yield* turns.step(e, next, {
    canFall: board.claudeFallback === 'on',
    onFall: reason => report($, 'guest model', new Error(reason)),
    onMain: model => named($, model).catch(error => report($, 'guest model', error)),
  })
}
