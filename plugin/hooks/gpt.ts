// GPT models by name, wherever Claude Code takes a model: /model, --model, an agent's file, a switch. Claude Code runs the conversation and its
// tools as it does for Claude; only the requests for a GPT model go to gpt-bridge.mjs, which answers them from the person's own Codex CLI.
// When GPT cannot answer, a Claude model answers the same step and says why, unless the `gpt fallback` switch is off: then the error stands.
import type { AgentSpawnInput, AgentSpawnResult, EngineInterface, TurnStepChunk, TurnStepInput, TurnStepResult } from 'claude-code'

import { report, stateRoot } from './config'
import { findCodex, findNode } from './lib/codex.mjs'
import { gptTurns } from './lib/gpt-turns.mjs'
import { isGpt, valueFor } from './lib/switchboard.mjs'
import type { GptLimit } from './panel'
import { board, labels } from './switches'
import type { Fetch } from './tool-output-fold'

type Stream = AsyncGenerator<TurnStepChunk, TurnStepResult>
// The account's default GPT model, and its context window in tokens.
type Model = { id: string; name: string; window?: number }
type Bridge = { port: number; token: string; model: Model; reason?: undefined }
type Refused = { reason: string }

const AGENT = 'gpt'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function placeOf($: EngineInterface) {
  const windows = (await $.session.info()).platform === 'windows'
  const path = (await $.env.get('PATH')) ?? (await $.env.get('Path'))
  return { windows, path, exists: (file: string) => $.fs.exists(file).catch(() => false) }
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

async function started($: EngineInterface): Promise<Bridge | Refused> {
  const at = await placeOf($)
  const codex = await findCodex(at)
  if (codex.program === undefined) return { reason: codex.reason }
  const node = await findNode(at)
  if (node === undefined) return { reason: 'Node is not on the PATH' }
  const { token } = await $.process.open({ argv: [node, `${$.plugin.root}/hooks/gpt-bridge.mjs`, codex.program] })
  let text = ''
  while (!text.includes('\n')) {
    const piece = await $.process.read({ token })
    if ('exit' in piece) return { reason: 'the bridge to Codex did not start' }
    if (piece.stream === 'stdout' && 'text' in piece) text += piece.text
  }
  const first = JSON.parse(text) as Bridge | Refused
  if (first.reason !== undefined)
    return { reason: first.reason.includes('not signed in') ? `${first.reason} (run ${codex.login})` : first.reason }
  const mine = running
  void heard($, token)
    .catch(() => undefined)
    .then(() => {
      if (running === mine) running = undefined
    })
  await known($, first.model).catch(error => report($, 'gpt', error))
  return first as Bridge
}

// What failed is tried again at the next request, since the person may have signed in since.
let running: Promise<Bridge | Refused> | undefined
async function bridge($: EngineInterface): Promise<Bridge | Refused> {
  const mine = (running ??= started($).catch(error => ({ reason: messageOf(error) })))
  const found = await mine
  if (found.reason !== undefined && running === mine) running = undefined
  return found
}

// Puts the model in the /model list, and tells Claude Code its window, which is otherwise taken for a million tokens and never compacted in time.
// Claude Code reads that variable for models it does not know alone, so Claude's stay as they are. What the person set is kept.
async function announce($: EngineInterface, { id, name, window }: Model) {
  if (!(await $.env.get('ANTHROPIC_CUSTOM_MODEL_OPTION'))) {
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION', id)
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION_NAME', name)
    await $.env.set('ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION', 'Through your Codex CLI (empstack)')
  }
  if (window && !(await $.env.get('CLAUDE_CODE_MAX_CONTEXT_TOKENS'))) await $.env.set('CLAUDE_CODE_MAX_CONTEXT_TOKENS', String(window))
}

// Kept between sessions, since Claude Code needs it at the start and Codex takes a second or two to tell it.
async function knownFile($: EngineInterface) {
  return `${await stateRoot($)}/gpt-model.json`
}

async function known($: EngineInterface, model: Model) {
  await announce($, model)
  await $.fs.write(await knownFile($), JSON.stringify(model))
}

// With the Codex CLI on this computer, the lead also gets a subagent type that runs on GPT.
export async function offered($: EngineInterface) {
  if ((await findCodex(await placeOf($))).program === undefined) return
  const file = await knownFile($)
  const model = await $.fs.read(file).then(text => JSON.parse(text) as Model | Refused, () => undefined)
  // Asked once; a refusal is kept too, so a computer whose Codex is not signed in starts it once and not at every session.
  if (model === undefined) void bridge($).then(found => (found.reason === undefined ? undefined : $.fs.write(file, JSON.stringify({ reason: found.reason })))).catch(() => undefined)
  else if ('id' in model) await announce($, model)
  await $.agent.register({
    name: AGENT,
    description: "General-purpose subagent on a GPT model, through the person's own Codex CLI. For when the person asks for GPT, or a second opinion from outside Claude.",
    prompt:
      'You are a subagent in Claude Code. Do the task you are given completely, with the tools you have, and nothing beyond it. Your last message is all the caller sees: give what was found or changed, with file paths, and what you could not do.',
  })
}

const turns = gptTurns()

// The Agent tool takes no GPT model's name, so a GPT seat's model is set here, beneath every other change to the spawn.
export async function spawnedOn($: EngineInterface, e: AgentSpawnInput, next: (e: AgentSpawnInput) => Promise<AgentSpawnResult>) {
  const seat = valueFor(board.models, e.prompt).model
  const wanted = e.fork ? undefined : isGpt(seat) ? seat : e.subagentType === `${$.plugin.name}:${AGENT}` && seat === 'auto' ? 'gpt' : undefined
  if (wanted === undefined) return next(e)
  const found = await bridge($)
  const model = wanted === 'gpt' && found.reason === undefined ? found.model.id : wanted
  const result = await next({ ...e, model })
  if (result.agentId !== undefined) turns.fallsBackOn(result.agentId, e.model)
  return result
}

export async function routed($: EngineInterface, e: Fetch, next: (e: Fetch) => Promise<any>, toClaude: (e: Fetch) => Promise<any>) {
  return turns.route(e, { bridge: () => bridge($), next, toClaude })
}

// The desktop app's model button names only the models of its own list and calls any other unsupported, so there a line under the prompt names the
// GPT model the conversation runs on. A terminal names it itself.
let line: string | undefined
export async function named($: EngineInterface, model: string) {
  const text = isGpt(model) ? `${labels.model}: ${model.replace(/^gpt/, 'GPT').replace(/-([a-z])/g, (_, first) => `-${first.toUpperCase()}`)} (Codex)` : undefined
  if (text === line || (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop') return
  line = text
  $.ui.status(text)
}

export async function* step($: EngineInterface, e: TurnStepInput, next: (e: TurnStepInput) => Stream): Stream {
  return yield* turns.step(e, next, {
    canFall: board.gptFallback === 'on',
    onFall: reason => report($, 'gpt', new Error(reason)),
    onMain: model => named($, model).catch(error => report($, 'gpt', error)),
  })
}
