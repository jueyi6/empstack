// Guest models, GPT and Gemini, by name wherever Claude Code takes a model: /model, --model, an agent's file, a switch. Claude Code runs the
// conversation and its tools as it does for Claude; only the requests for a guest model go to its company's bridge, a process of its own:
// gpt-bridge.mjs asks the person's own Codex CLI, gemini-bridge.mjs the Gemini API with the person's own key.
// When a guest cannot answer, a Claude model answers the same step and says why, unless the `claude fallback` switch is off: then the error stands.
import type { AgentSpawnInput, AgentSpawnResult, EngineInterface, TurnStepChunk, TurnStepInput, TurnStepResult } from 'claude-code'

import { report, stateRoot } from './config'
import { findCodex, findNode } from './lib/codex.mjs'
import { guestTurns } from './lib/guest-turns.mjs'
import { type Company, guestOf, valueFor } from './lib/switchboard.mjs'
import type { GptLimit } from './panel'
import { board, labels } from './switches'
import type { Fetch } from './tool-output-fold'

type Stream = AsyncGenerator<TurnStepChunk, TurnStepResult>
// The company's default model for the person, and its context window in tokens.
type Model = { id: string; name: string; window?: number }
type Bridge = { port: number; token: string; model: Model; reason?: undefined }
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
const NAMES = Object.keys(COMPANIES) as Company[]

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
  await known($, company, first.model).catch(error => report($, company, error))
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

const windows = new Map<Company, number>()
let main: Company | undefined
let told: string | undefined
// Claude Code takes a model it does not know for one of a million tokens, and compacts too late. It reads one variable for all such models and for
// those alone, so that holds the main conversation's window, or the smallest while a Claude model runs it. What the person set is kept.
async function tellWindow($: EngineInterface) {
  const now = await $.env.get('CLAUDE_CODE_MAX_CONTEXT_TOKENS')
  if (windows.size === 0 || (now && now !== told)) return
  const window = String((main && windows.get(main)) ?? Math.min(...windows.values()))
  if (window === now) return
  told = window
  await $.env.set('CLAUDE_CODE_MAX_CONTEXT_TOKENS', window)
}

// Puts the model in the /model list, which has room for one such model.
async function announce($: EngineInterface, company: Company, { id, name, window }: Model) {
  if (!(await $.env.get('ANTHROPIC_CUSTOM_MODEL_OPTION'))) {
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION', id)
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION_NAME', name)
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION', COMPANIES[company].via)
  }
  if (window) windows.set(company, window)
  await tellWindow($)
}

// Kept between sessions, since Claude Code needs it at the start and a bridge takes a second or two to tell it.
async function knownFile($: EngineInterface, company: Company) {
  return `${await stateRoot($)}/${company}-model.json`
}

async function known($: EngineInterface, company: Company, model: Model) {
  await announce($, company, model)
  await $.fs.write(await knownFile($, company), JSON.stringify(model))
}

// Where the person has a company's models, the lead also gets a subagent type that runs on one.
async function offer($: EngineInterface, company: Company) {
  if ((await wayTo($, company)).reason !== undefined) return
  const file = await knownFile($, company)
  const model = await $.fs.read(file).then(text => JSON.parse(text) as Model | Refused, () => undefined)
  // Asked once; a refusal is kept too, so a computer whose Codex is not signed in starts it once and not at every session.
  if (model === undefined) void bridge($, company).then(found => (found.reason === undefined ? undefined : $.fs.write(file, JSON.stringify({ reason: found.reason })))).catch(() => undefined)
  else if ('id' in model) await announce($, company, model)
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
  const model = wanted === company && found.reason === undefined ? found.model.id : wanted
  const result = await next({ ...e, model })
  if (result.agentId !== undefined) turns.fallsBackOn(result.agentId, e.model)
  return result
}

export async function routed($: EngineInterface, e: Fetch, next: (e: Fetch) => Promise<any>, toClaude: (e: Fetch) => Promise<any>) {
  return turns.route(e, { bridge: company => bridge($, company), next, toClaude })
}

// The desktop app's model button names only the models of its own list and calls any other unsupported, so there a line under the prompt names the
// guest model the conversation runs on. A terminal names it itself.
let line: string | undefined
export async function named($: EngineInterface, model: string) {
  main = guestOf(model)
  await tellWindow($)
  const text = main && `${labels.model}: ${COMPANIES[main].shown(model)}`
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
