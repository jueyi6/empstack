// Guest models, GPT and Gemini, by name wherever Claude Code takes a model: /model, --model, an agent's file, a switch. Claude Code runs the
// conversation and its tools as it does for Claude; only the requests for a guest model go to its company's bridge, a process of its own:
// gpt-bridge.mjs asks the person's own Codex CLI, gemini-bridge.mjs the Gemini API with the person's own key.
// When a guest cannot answer, a Claude model answers the same step and says why, unless the `claude fallback` switch is off: then the error stands.
import type { AgentSpawnInput, AgentSpawnResult, EngineInterface, TurnStepChunk, TurnStepInput, TurnStepResult } from 'claude-code'

import { PLAN, isPlanModel, plan, planBridge, planFollowed, planModel, planOffered } from './agy'
import { placesOf, report, stateRoot } from './config'
import { failed, fresh, type Guest, guestFile, guests, keep, linked, lost, notes, off, readGuest, toldAt, turnOff, usable } from './guest-models'
import { ownPrompt } from './spawn'
import { firstRequestSent, offerImages, promptSent } from './images'
import { startDetached, takes } from './io'
import { findCodex, findNode, isOurs } from './lib/codex.mjs'
import { MAIN, guestTurns } from './lib/guest-turns.mjs'
import { pickedSpawns } from './lib/pretool.mjs'
import { COMPANIES as NAMES, type Company, guestOf, valueFor } from './lib/switchboard.mjs'
import type { GptLimit } from './panel'
import { board, labels, syncBoard } from './switches'
import type { Fetch } from './tool-output-fold'

type Stream = AsyncGenerator<TurnStepChunk, TurnStepResult>
type Bridge = { port: number; token: string; model: Omit<Guest, 'models'>; models: Guest['models']; images?: Guest['images']; reason?: undefined }
// `isSignIn`: the company took no sign-in or key.
type Refused = { reason: string; isSignIn?: true }
// What starts a company's bridge on this computer, or why nothing can.
type Way = { args: readonly string[]; reason?: undefined } | Refused

const COMPANIES: Record<Company, { about: string; shown: (model: string) => string }> = {
  gpt: {
    about: "a GPT model, through the person's own Codex CLI. For when the person asks for GPT",
    shown: model => `${model.replace(/^gpt/, 'GPT').replace(/-([a-z])/g, (_, first) => `-${first.toUpperCase()}`)} (Codex)`,
  },
  gemini: {
    about: "a Gemini model, with the person's own Gemini API key. For when the person asks for Gemini",
    shown: model => model.replace(/-/g, ' ').replace(/\b[a-z]/g, first => first.toUpperCase()),
  },
}

// The model a company's name alone stands for: what its `<company> model` line names, else the company's default for the person.
const modelOf = (company: Company) => board.guestModel[company] ?? guests.get(company)?.id
const windowOf = (company: Company, id?: string) => {
  const name = id === undefined || id === company ? modelOf(company) : id
  return guests.get(company)?.models.find(model => model.id === name)?.window ?? guests.get(company)?.window
}

// Claude Code 2.1.332 has no way for a hook to keep a process open; 2.1.346 does.
export function messageOf(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /process\.(?:open|spawn) is not a function/.test(message) ? 'this needs a newer Claude Code (run claude update)' : message
}

export async function placeOf($: EngineInterface) {
  const windows = (await $.session.info()).platform === 'windows'
  const path = (await $.env.get('PATH')) ?? (await $.env.get('Path'))
  return { windows, path, exists: (file: string) => $.fs.exists(file).catch(() => false) }
}

// A Codex of the person's own is theirs to update. The one empstack installed is renewed here once a week, beside the session, and the day after a try
// that failed. The file holds what the last try said (connect.mjs).
const RENEW_MS = 7 * 24 * 3_600_000
const RETRY_MS = 24 * 3_600_000
async function renewCodex($: EngineInterface) {
  const folder = await stateRoot($)
  const stamp = `${folder}/codex/renewed`
  const last = await $.fs.stat(stamp).catch(() => undefined)
  if (last === undefined || (await $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'))) return
  const reason = /^\{"reason":.*\}$/m.exec(await $.fs.read(stamp).catch(() => ''))?.[0]
  const isDue = (await $.clock.now()) - last.mtimeMs >= (reason ? RETRY_MS : RENEW_MS)
  if (!reason && !isDue) return
  const [{ program }, node] = [await codexHere($), await nodeHere($)]
  if (node === undefined || !isOurs(program, folder)) return
  if (reason) {
    notes.set('gpt', JSON.parse(reason).reason)
    $.ui.invalidate('ui.render')
  }
  if (!isDue) return
  if (!(await takes($, stamp, last))) return
  await startDetached($, `${folder}/codex/renewed`, [node, `${$.plugin.root}/hooks/connect.mjs`, 'update', folder])
}

const pressConnect = (company: Company, reason: string) => `${reason} (press Connect beside ${company === 'gemini' ? labels.geminiKey : company} in empstack's sidebar)`

// A program's path changes with its version inside an app, so each is asked once.
const versions = new Map<string, string>()
async function versionOf($: EngineInterface, program: string) {
  const known = versions.get(program)
  if (known !== undefined) return known
  const found = await $.process.run([program, '--version'], { timeoutMs: 10_000 }).then(({ stdout }) => /\d+(\.\d+)+\S*/.exec(stdout)?.[0], () => undefined)
  if (found) versions.set(program, found)
  return found
}

export async function codexHere($: EngineInterface) {
  const codex = await findCodex({
    ...(await placeOf($)),
    own: `${await stateRoot($)}/codex`,
    home: (await placesOf($)).home,
    localAppData: await $.env.get('LOCALAPPDATA'),
    list: folder => $.fs.list(folder).catch(() => []),
    mtime: path => $.fs.stat(path).then(stat => stat.mtimeMs, () => 0),
    version: program => versionOf($, program),
  })
  isCodexMissing = codex.program === undefined
  return codex
}
export let isCodexMissing = false

async function wayTo($: EngineInterface, company: Company): Promise<Way> {
  if (off.has(company)) return { reason: pressConnect(company, 'disconnected') }
  if (company === 'gemini') {
    // The bridge finds the key itself, so it is on no command line and in nothing this module holds.
    const folder = await stateRoot($)
    return (await $.fs.exists(`${folder}/gemini-key.json`).catch(() => false)) || (await $.env.get('GEMINI_API_KEY')) ? { args: [folder] } : { reason: pressConnect(company, 'there is no Gemini API key') }
  }
  const codex = await codexHere($)
  return codex.program === undefined ? { reason: pressConnect(company, codex.reason) } : { args: [codex.program] }
}

// How much of the person's ChatGPT plan is used, as Codex told it last.
export let limits: readonly GptLimit[] = []

// The bridge's lines, until its process ends.
type Line = Bridge | Refused | { limits: GptLimit[] } | { lost: string | null }
export type Child = Awaited<ReturnType<EngineInterface['process']['open']>>['token']
export async function* linesOf<Told = Line>($: EngineInterface, token: Child): AsyncGenerator<Told, void> {
  let rest = ''
  for (;;) {
    const piece = await $.process.read({ token })
    if ('exit' in piece) return
    if (piece.stream !== 'stdout' || !('text' in piece)) continue
    const lines = (rest + piece.text).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) yield JSON.parse(line) as Told
  }
}

function works(company: Company) {
  lost.delete(company)
  failed.delete(company)
}

function heard($: EngineInterface, company: Company, told: Line) {
  if ('limits' in told) limits = told.limits
  else if ('lost' in told) {
    if (told.lost === null) works(company)
    else lost.set(company, told.lost)
  } else return
  $.ui.invalidate('ui.render')
}

export async function nodeHere($: EngineInterface) {
  return findNode(await placeOf($))
}
export const NO_NODE = 'Node.js is not on the PATH (nodejs.org)'

// Each company's bridge process, by its token.
const processes = new Map<Company, Child>()
async function started($: EngineInterface, company: Company): Promise<Bridge | Refused> {
  const way = await wayTo($, company)
  if (way.reason !== undefined) return way
  const node = await nodeHere($)
  if (node === undefined) return { reason: NO_NODE }
  const { token } = await $.process.open({ argv: [node, `${$.plugin.root}/hooks/${company}-bridge.mjs`, ...way.args] })
  processes.set(company, token)
  const lines = linesOf($, token)
  let first: Bridge | Refused | undefined
  // Codex can tell the plan's limits before it is ready.
  while (first === undefined) {
    const { value: told } = await lines.next()
    if (told === undefined) return { reason: `empstack's ${company} bridge did not start` }
    if ('port' in told || 'reason' in told) first = told as Bridge | Refused
    else heard($, company, told)
  }
  if (first.reason !== undefined) {
    if (!first.isSignIn) return first
    if (guests.has(company)) lost.set(company, first.reason)
    return { ...first, reason: pressConnect(company, first.reason) }
  }
  const mine = running.get(company)
  await known($, company, { ...first.model, models: first.models, ...(first.images && { images: first.images }) }).catch(error => report($, company, error))
  // Its later lines. When the process ends, the next request starts another.
  void (async () => {
    for await (const told of lines) heard($, company, told)
  })()
    .catch(() => undefined)
    .then(() => {
      if (running.get(company) === mine) running.delete(company)
    })
  return first as Bridge
}

// What failed is tried again at the next request, since the person may have signed in since.
const running = new Map<Company, Promise<Bridge | Refused>>()
async function bridge($: EngineInterface, company: Company): Promise<Bridge | Refused> {
  await follow($, company)
  const mine = running.get(company) ?? started($, company).catch(error => ({ reason: messageOf(error) }))
  running.set(company, mine)
  const found = await mine
  if (found.reason !== undefined && running.get(company) === mine) running.delete(company)
  return found
}

// An organization's data rules (HIPAA, zero data retention) are with Anthropic, so under one nothing of the session goes to another company. The
// engine's word is to read them before each send and to take rules that are not known for rules in force; its answer may come a moment late.
const RULES_WAIT_MS = 500
export async function heldBack($: EngineInterface): Promise<string | undefined> {
  const read = async () => (await $.session.info()).dataRules
  let rules = await read()
  for (let tries = 0; rules === undefined && tries < 4; tries++) {
    await $.clock.sleep(RULES_WAIT_MS)
    rules = await read()
  }
  if (rules === undefined) return 'Claude Code has not said yet whether data rules of your organization apply, so nothing was sent outside Claude'
  if (rules.length > 0) return `data rules (${rules.join(', ')}) of your organization apply to this session, so nothing goes outside Claude`
}

async function bridgeToSend($: EngineInterface, company: Company): Promise<Bridge | Refused> {
  const reason = await heldBack($)
  return reason === undefined ? bridge($, company) : { reason }
}

// The main conversation's model while it is a guest.
let main: string | undefined

// Claude Code takes a model it does not know for one of a million tokens, and compacts too late. It reads one variable for all such models and for
// those alone, so that holds the main conversation's window, or the smallest while a Claude model runs it. What the person set is kept: a second
// variable tells it from what an earlier load of this module, or the session that started this one, set.
async function tellWindow($: EngineInterface) {
  const now = await $.env.get('CLAUDE_CODE_MAX_CONTEXT_TOKENS')
  if (now && now !== (await $.env.get('EMPSTACK_CONTEXT_TOLD'))) return
  const company = guestOf(main)
  const window = (company && windowOf(company, main)) ?? Math.min(...[...usable].map(company => windowOf(company) ?? Infinity))
  if (window === Infinity || String(window) === now) return
  await $.env.set('EMPSTACK_CONTEXT_TOLD', String(window))
  await $.env.set('CLAUDE_CODE_MAX_CONTEXT_TOKENS', String(window))
}

const RELIST_MS = 24 * 3_600_000
async function isOld($: EngineInterface, company: Company) {
  return (await $.clock.now()) - (toldAt.get(company) ?? 0) >= RELIST_MS
}

async function known($: EngineInterface, company: Company, guest: Guest) {
  const isNew = JSON.stringify(guests.get(company)) !== JSON.stringify(guest)
  usable.add(company)
  works(company)
  if (isNew || (await isOld($, company))) await keep($, company, guest)
  await tellWindow($)
  if (!isNew) return
  if (types.has(company) && sized.get(company) !== windowOf(company)) await offerType($, company).catch(error => report($, 'subagent type', error))
  await offerImages($).catch(error => report($, 'image tool', error))
  // Its models reach the /model list now, and a size written before they were known settings.json.
  await syncBoard($)
  $.ui.invalidate('ui.render')
}

// Where the person has a company's models, the lead also gets a subagent type that runs on one.
// The companies whose bridge is asked for the first time.
export const asking = new Set<Company>()
// The connection this session stands on.
const joinedAt = new Map<Company, number | undefined>()
const ASKS_AGAIN_MS = 3_600_000
const types = new Map<Company, { dispose: () => Promise<void> }>()
async function offer($: EngineInterface, company: Company) {
  const guest = await readGuest($, company)
  if ((await wayTo($, company)).reason !== undefined) return
  usable.add(company)
  joinedAt.set(company, linked.get(company))
  // Asked once; a refused sign-in or key is kept too, so a computer whose Codex is not signed in starts it once an hour at most and not at every
  // session. Any other reason may pass, so it shows in the row and the next session asks again.
  if (guest === undefined || ('reason' in guest && !((await $.clock.now()) - (guest.at ?? 0) < ASKS_AGAIN_MS))) {
    asking.add(company)
    void bridge($, company)
      .then(async found => {
        if (found.reason === undefined) return
        if (found.isSignIn) await $.fs.write(await guestFile($, company), JSON.stringify({ reason: found.reason, at: await $.clock.now() }))
        else lost.set(company, found.reason)
      })
      .catch(() => undefined)
      .then(() => {
        asking.delete(company)
        $.ui.invalidate('ui.render')
      })
  }
  else if ('models' in guest) {
    await tellWindow($)
    if (await isOld($, company)) void bridge($, company).catch(() => undefined)
  }
  await offerType($, company)
}

// Claude Code holds one window for every model it does not know, so a type carries its own model's. It takes no size under 100k.
const LEAST_SIZE = 100_000
const sized = new Map<Company, number | undefined>()
async function offerType($: EngineInterface, company: Company) {
  await types.get(company)?.dispose()
  const isOnPlan = company === 'gemini' && plan.isOn
  // On a plan the conversation here is the task and the answer; agy holds its own.
  const window = isOnPlan ? undefined : windowOf(company)
  sized.set(company, window)
  types.set(company, await $.agent.register({
    name: company,
    ...(window !== undefined && window >= LEAST_SIZE && { autoCompactWindow: window }),
    description: `General-purpose subagent on ${isOnPlan ? ON_PLAN : COMPANIES[company].about}, or a second opinion from outside Claude.`,
    prompt:
      'You are a subagent in Claude Code. Do the task you are given completely, with the tools you have, and nothing beyond it. Your last message is all the caller sees: give what was found or changed, with file paths, and what you could not do.',
  }))
}

const ON_PLAN = "a Gemini model on the person's own Google plan. It does the whole task with its own tools, so the prompt has to hold all it needs. For when the person asks for Gemini"
// The Gemini type stands while a key or a Google plan can run it.
export async function offerGemini($: EngineInterface) {
  if (plan.isOn || usable.has('gemini')) return offerType($, 'gemini')
  await types.get('gemini')?.dispose()
  types.delete('gemini')
}

export async function stopBridge($: EngineInterface, company: Company) {
  running.delete(company)
  const token = processes.get(company)
  processes.delete(company)
  if (token !== undefined) await $.process.close({ token }).catch(() => undefined)
}

// The company's models come into use in this session at once. Gives why they cannot.
export async function joined($: EngineInterface, company: Company): Promise<string | undefined> {
  await $.fs.write(await guestFile($, company), '{}')
  off.delete(company)
  await stopBridge($, company)
  const found = await bridge($, company)
  if (found.reason !== undefined) return found.reason
  linked.set(company, await $.clock.now())
  await keep($, company, guests.get(company)!)
  await offer($, company)
  // The rows a disconnect took out of the /model list come back even when the models are the same.
  await syncBoard($)
}

async function leave($: EngineInterface, company: Company) {
  usable.delete(company)
  lost.delete(company)
  if (company === 'gpt') limits = []
  await stopBridge($, company)
  if (company === 'gemini') return offerGemini($)
  await types.get(company)?.dispose()
  types.delete(company)
}

export async function parted($: EngineInterface, company: Company) {
  await partedFrom($, company)
  await offerImages($).catch(error => report($, 'image tool', error))
}

async function partedFrom($: EngineInterface, company: Company) {
  await turnOff($, company)
  await leave($, company)
  await syncBoard($)
  await tellWindow($)
}

// Another session can disconnect a company or connect it, which changes what is kept.
const followed = new Map<Company, string>()
async function follow($: EngineInterface, company: Company) {
  const kept = await readGuest($, company)
  const now = JSON.stringify(kept)
  if (followed.get(company) === now) return false
  followed.set(company, now)
  if (off.has(company) && (usable.has(company) || processes.has(company))) await leave($, company)
  else if (kept && 'models' in kept && (!usable.has(company) || linked.get(company) !== joinedAt.get(company))) {
    // The bridge still holds the sign-in or key from before.
    if (usable.has(company)) await leave($, company)
    works(company)
    await offer($, company)
  } else return false
  return true
}

export async function followAll($: EngineInterface) {
  await promptSent()
  await planFollowed($).catch(error => report($, PLAN, error))
  return (await Promise.all(NAMES.map(company => follow($, company).catch(() => false)))).includes(true)
}

export async function offered($: EngineInterface) {
  void renewCodex($).catch(error => report($, 'Codex update', error))
  for (const company of NAMES) await offer($, company).catch(error => report($, company, error))
  await planOffered($).catch(error => report($, PLAN, error))
  await offerImages($).catch(error => report($, 'image tool', error))
  // The sidebar opened before the companies here were known.
  $.ui.invalidate('ui.render')
}

const turns = guestTurns()

// The Agent tool takes no guest model's name, so such a seat's model is set here, beneath every other change to the spawn.
// A workflow's agents stay on their own model, as skills/setup says, except one of a guest's own type.
export async function spawnedOn($: EngineInterface, e: AgentSpawnInput, next: (e: AgentSpawnInput) => Promise<AgentSpawnResult>) {
  if (e.fork || pickedSpawns.delete(e.tool_use_id)) return next(e)
  const seat = e.workflow === undefined ? valueFor(board.models, e.prompt).model : 'auto'
  const wanted = guestOf(seat) ? seat : seat === 'auto' || seat === 'inherit' ? NAMES.find(company => e.subagentType === `${$.plugin.name}:${company}`) : undefined
  const company = guestOf(wanted)
  if (company === undefined) return next(e)
  // The plan does the work of the Gemini type, and where no API key can, that of any type a switch puts on Gemini. A workflow's agents are not in Claude Code's
  // list, which tells the plan their folder.
  const isPlans = company === 'gemini' && plan.isOn && e.workflow === undefined
  const found = isPlans && e.subagentType === `${$.plugin.name}:gemini` ? undefined : await bridgeToSend($, company)
  if (isPlans && (found === undefined || found.reason !== undefined || lost.has(company))) {
    // agy is sent the task alone, so the person's own type brings its instructions in it.
    const role = await ownPrompt($, e.subagentType)
    const result = await next({ ...e, model: planModel(wanted!), ...(role && { prompt: `Your role:\n${role}\n\nYour task:\n${e.prompt}` }) })
    if (result.agentId !== undefined) turns.fallsBackOn(result.agentId, e.model)
    return result
  }
  const model = wanted === company && found?.reason === undefined ? modelOf(company) : wanted
  const result = await next({ ...e, model })
  if (result.agentId !== undefined) turns.fallsBackOn(result.agentId, e.model)
  return result
}

export async function routed($: EngineInterface, e: Fetch, next: (e: Fetch) => Promise<any>, toClaude: (e: Fetch) => Promise<any>) {
  const isConnected = async (company: Company, model: string) => {
    // No gateway serves a name of empstack's own.
    if (isPlanModel(model)) return true
    await follow($, company)
    return usable.has(company) && guests.has(company)
  }
  const bridge = async (company: Company, { model, id }: { model: string; id: string }) => {
    if (isPlanModel(model)) return planBridge($, { model, id, isMain: id === MAIN })
    const found = await bridgeToSend($, company)
    if (found.reason === undefined && fresh.delete(company)) $.ui.invalidate('ui.render')
    return found
  }
  return turns.route(e, { bridge, next, toClaude, named: company => board.guestModel[company], isConnected })
}

// The desktop app's model button names only the models of its own list and calls any other unsupported, so there a line under the prompt names the
// guest model the conversation runs on. A terminal names it itself.
let line: string | undefined
export async function named($: EngineInterface, model: string) {
  const company = guestOf(model)
  main = company && model.toLowerCase()
  await tellWindow($)
  const text = company && main && `${labels.model}: ${COMPANIES[company].shown(main)}`
  if (text === line || (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop') return
  line = text
  $.ui.status(text)
}

export async function* step($: EngineInterface, e: TurnStepInput, next: (e: TurnStepInput) => Stream): Stream {
  try {
    return yield* turns.step(e, next, {
      canFall: board.claudeFallback === 'on',
      onFall: reason => report($, 'guest model', new Error(reason)),
      onMain: model => named($, model).catch(error => report($, 'guest model', error)),
    })
  } finally {
    if (e.agentId === undefined) await firstRequestSent($).catch(error => report($, 'image tool', error))
  }
}
