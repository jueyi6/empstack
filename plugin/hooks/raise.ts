// The desktop app starts a session on no higher a model or effort than its starter's and drops a
// higher one with a note. A start that asks for more leaves a record under its brief's hash; the new
// session's first prompt waits on it until the starter has raised the session, and a raise made before
// that prompt's request goes out applies to it. The call itself is never rewritten: in auto mode that
// costs a resend.
import type { EngineInterface, PromptSubmitInput, ToolCallInput, ToolCallResult } from 'claude-code'

import { report } from './config'
import { UNWATCHED, answerStart, dropStart, finishStart, markRaise, takeStart } from './lib/pending-start.mjs'
import type { PendingStart } from './lib/pending-start.mjs'
import { io, shellWait } from './io'

export const START = 'mcp__ccd_session__start_session'

const RANKS: [RegExp, number][] = [[/haiku/i, 1], [/sonnet/i, 2], [/opus/i, 3], [/fable/i, 4]]
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const rank = (model: unknown) => (typeof model === 'string' ? RANKS.find(([re]) => re.test(model))?.[1] : undefined)
const above = (asked: number | undefined, own: number | undefined) => asked !== undefined && own !== undefined && asked > own

export const textOf = (out: ToolCallResult | undefined): string => {
  const o = out as { text?: unknown; result?: unknown } | undefined
  if (typeof o?.text === 'string') return o.text
  return typeof o?.result === 'string' ? o.result : JSON.stringify(o?.result ?? '')
}
export const failed = (out: ToolCallResult | undefined) => {
  const o = out as { deny?: unknown; isError?: unknown } | undefined
  return o === undefined || o.deny !== undefined || o.isError === true
}

async function own($: EngineInterface): Promise<{ model?: string; effort?: string }> {
  const out = await $.tool.call({ tool: 'mcp__ccd_session_mgmt__get_session', session_id: 'self' } as never).catch(() => undefined)
  let app: { model?: unknown; effort?: unknown } = {}
  try {
    app = failed(out) ? {} : (JSON.parse(textOf(out)) ?? {})
  } catch {}
  const model = typeof app.model === 'string' ? app.model : await $.session.model().catch(() => undefined)
  return { model, effort: typeof app.effort === 'string' ? app.effort : undefined }
}

type Start = ToolCallInput & { prompt?: unknown; model?: unknown; effort?: unknown; initiation?: unknown; context?: unknown; proposal_id?: unknown; target?: unknown }

// What the start asks for above the starter, or undefined when it asks for nothing more.
async function raises($: EngineInterface, e: Start) {
  const isFreshStart = e.initiation === 'user_asked' && e.context !== 'fork' && e.proposal_id === undefined && e.target !== 'cloud'
  if (!isFreshStart || typeof e.prompt !== 'string' || (e.model === undefined && e.effort === undefined)) return
  const mine = await own($)
  const model = above(rank(e.model), rank(mine.model)) ? (e.model as string) : undefined
  const effort = above(EFFORTS.indexOf(e.effort as string) + 1 || undefined, EFFORTS.indexOf(mine.effort ?? '') + 1 || undefined) ? (e.effort as string) : undefined
  return model || effort ? { model, effort } : undefined
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// A raise is done only when the app's answer names the value; "Unknown model" can come back as plain text, and a refused effort is lowered.
const named = (text: string, value: string) => new RegExp(`(?<![\\w.-])${escaped(value)}(?![\\w.-])`).test(text)
const isSet = (out: ToolCallResult | undefined, value: string) => {
  if (failed(out)) return false
  const text = textOf(out)
  return new RegExp(`will use "?${escaped(value)}"?(?![\\w.-])`).test(text) || (named(text, value) && !/unknown|refus|not offered|lowered|instead|available:/i.test(text))
}

// The app's sentences on a model or effort it held back (app v19.39161), and the one line it then asks for.
const HELD = / The app did not (?:apply|set) the (model|effort|model and effort) asked for[^.]*\./g
const ASK = / If the user asked for it, by name or through a saved environment, say so in that one line, unless get_session lists it for the new session\./

// The answer without the app's sentences on what empstack has since raised; undefined when it holds none of them.
function withoutHeld(out: ToolCallResult, keys: readonly string[]): ToolCallResult | undefined {
  const strip = (text: string) => {
    const left = text.replace(HELD, (sentence, named: string) => (named.split(' and ').every(key => keys.includes(key)) ? '' : sentence))
    return left.includes(' The app did not ') ? left : left.replace(ASK, '')
  }
  const o = out as { result?: unknown; text?: unknown }
  const result =
    typeof o.result === 'string' ? strip(o.result)
    : Array.isArray(o.result) ? o.result.map(b => (b?.type === 'text' && typeof b.text === 'string' ? { ...b, text: strip(b.text) } : b))
    : undefined
  if (result === undefined || JSON.stringify(result) === JSON.stringify(o.result)) return
  return { ...(out as object), result, ...(typeof o.text === 'string' && { text: strip(o.text) }) } as ToolCallResult
}

// The picker id for a model asked for by name ("sonnet", "Sonnet 5"), from the list an "Unknown model" answer gives,
// newest first: the same id, else the first that starts with it, else the first that holds the name.
function pickerId(asked: string, answer: string) {
  const ids = answer.split('Available:')[1]?.match(/[a-z0-9][\w.:[\]-]*/gi) ?? []
  const name = asked.trim().toLowerCase().replace(/^claude[\s-]*/, '').replace(/[\s.]+/g, '-')
  const id = `claude-${name}`
  return ids.find(x => x === id) ?? ids.find(x => x.startsWith(`${id}-`)) ?? ids.find(x => x.includes(name))
}

const MODEL = 'mcp__ccd_session_mgmt__set_session_model'
const EFFORT = 'mcp__ccd_session_mgmt__set_session_effort'
// The picker's ids from the last "Unknown model" answer, so a name is sent as its id from then on.
async function idsFile($: EngineInterface) {
  return `${await io($).stateRoot()}/model-ids.txt`
}

type Raise = { raised: string[]; missed: string[]; isInTime: boolean }

async function raise($: EngineInterface, id: string, file: string, wanted: { model?: string; effort?: string }): Promise<Raise> {
  const raised: string[] = []
  const missed: string[] = []
  let raisedModel: string | undefined
  let isInTime = false
  try {
    // Model first: the app weighs an effort against the session's model, and a model sent before the brief applies at start-up.
    for (const [tool, key] of [[MODEL, 'model'], [EFFORT, 'effort']] as const) {
      let value = wanted[key]
      if (!value) continue
      const set = (to: string) => $.tool.call({ tool, session_id: id, [key]: to } as never).catch((error: unknown) => ({ deny: String(error) }) as ToolCallResult)
      if (key === 'model') value = pickerId(value, `Available: ${(await io($).read(await idsFile($)).catch(() => undefined)) ?? ''}`) ?? value
      let done = await set(value)
      const picked = key === 'model' && !isSet(done, value) ? pickerId(value, textOf(done)) : undefined
      if (picked && picked !== value) {
        await io($).write(await idsFile($), textOf(done).split('Available:')[1] ?? '').catch(() => undefined)
        done = await set((value = picked))
      }
      if (isSet(done, value)) {
        raised.push(`${key} ${value}`)
        if (key === 'model') raisedModel = value
      }
      else missed.push(`the ${key} raise to ${value} failed (${((done as { deny?: string }).deny ?? textOf(done)).slice(0, 200)})`)
    }
  } finally {
    isInTime = await finishStart(io($), file, raisedModel).catch(() => false)
  }
  return { raised, missed, isInTime }
}

const noteOn = ({ raised, missed, isInTime }: Raise) =>
  [
    '[empstack]',
    raised.length > 0 ? `empstack raised the session ${isInTime ? 'before its first request' : 'after its first request had gone out, so from its next turn'} (${raised.join('; ')}); the app's note on what it did not apply is out of date for that.` : '',
    missed.length > 0 ? `${missed.join('; ')}, so that part stays as the app started the session.` : '',
  ].filter(Boolean).join(' ')

const late: string[] = []
// Notes on raises that went wrong after their start's answer had gone back, for the starter's next prompt.
export const lateNotes = () => late.splice(0)

// The app's refusals (v19.39161) of a start for the turn it came on: one nobody typed, or one while a mark says the person is on another device.
const TURN_REFUSED = /Start sessions only on the user's own words|outside a turn that they typed here|working over Remote Control, and this (?:session was started by another session|turn didn't begin with a message from them)/

// `sessions start on any turn: on` is the person's standing yes, and the app takes a plugin's own start on such a turn.
// That call skips the permission check, so only one the check let through goes out again, as it was. This hook does not hear it.
export async function startOnAnyTurn($: EngineInterface, e: Start, next: (e: Start) => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const out = await next(e)
  const isOwnStart = e.initiation === 'user_asked' && e.proposal_id === undefined && e.agentId === undefined
  if (!isOwnStart || (out as { isError?: unknown }).isError !== true || !TURN_REFUSED.test(textOf(out))) return out
  const { tool_use_id, ...call } = e
  return $.tool.call(call as never).catch(error => (report($, 'session start on any turn', error), out))
}

// `isTextFixed`: the overlay took start_session's "anything higher is ignored" out, so the app's sentence alone is stale.
export async function raisedStart($: EngineInterface, e: Start, next: (e: Start) => Promise<ToolCallResult>, isTextFixed: boolean): Promise<ToolCallResult> {
  const wanted = await raises($, e).catch(() => undefined)
  if (!wanted) return next(e)
  const brief = e.prompt as string
  const file = await markRaise(io($), brief, wanted).catch(error => (report($, 'raise: the pending start', error), undefined))
  if (!file) return next(e)
  const out = await next(e)
  const id = /local_[0-9a-f-]{36}/.exec(textOf(out))?.[0]
  if (failed(out) || !id) {
    await dropStart(io($), file).catch(() => undefined)
    return out
  }
  await answerStart(io($), file).catch(() => undefined)
  const raising = raise($, id, file, wanted)
  const fresh = isTextFixed ? withoutHeld(out, (['model', 'effort'] as const).filter(key => wanted[key])) : undefined
  if (fresh) {
    // The new session takes seconds to read its brief and a raise a fraction of one, so the answer need not wait for it.
    void raising.then(done => (done.missed.length > 0 || !done.isInTime) && late.push(noteOn(done)))
    return fresh
  }
  // Core's `ref` stays: a spread is not the object `next` gave, so the added context is read (pretool.ts attaches the same way).
  const context = (out as { context?: readonly string[] }).context ?? []
  return { ...(out as object), context: [...context, noteOn(await raising)] } as ToolCallResult
}

// A raise can wait on a person's approval card, far past the hook's budget. The shell loop waits outside that budget
// until the starter marks the record done or removes it; with no shell, `$.clock.sleep` waits inside it, and past the
// budget the engine would send the prompt without the hook and leave the record.
const WATCH = 'i=0; while [ "$i" -lt "$2" ] && [ -e "$1" ] && ! grep -q \'"done":true\' "$1"; do sleep 1; i=$((i+1)); done'
const LONGEST_MS = 15 * 60_000
const SHELL_TURN_S = 540
const MARGIN_MS = 2_000
const POLL_MS = 20
// How long a session started beside a model raise of its brief watches for that model before taking a raise with none.
const SETTLE_MS = 2_000

async function isFirst($: EngineInterface) {
  return (await $.session.messages({ last: 1 }).catch(() => [undefined])).length === 0
}

let isPastFirst = false

// The new session's side: its first prompt waits, as written, for the starter's raise.
export async function firstPrompt($: EngineInterface, e: PromptSubmitInput, budgetMs: number): Promise<PromptSubmitInput | undefined> {
  if (isPastFirst) return
  isPastFirst = true
  if (!(await isFirst($))) return
  const start = await $.clock.now()
  let hasShell = true
  // `$.clock.sleep` spends the hook's own budget; a shell wait does not.
  let slept = 0
  const wait = async (file: string) => {
    const now = await $.clock.now()
    if (hasShell && now < start + LONGEST_MS) {
      const seconds = Math.min(SHELL_TURN_S, Math.ceil((start + LONGEST_MS - now) / 1000))
      hasShell = await shellWait($, WATCH, [file.replace(/\\/g, '/'), String(seconds)], (seconds + 30) * 1000)
      if (hasShell) return true
    }
    if (slept >= budgetMs - MARGIN_MS) return false
    await $.clock.sleep(500)
    slept += 500
    return true
  }
  // The app's raise can land after this prompt, sometimes with no `/model` to watch for; a turn keeps the model it began with.
  // Among raises of one brief, this session's is the one whose model it comes to run on.
  const pick = async (raises: PendingStart[]) => {
    const models = raises.map(raise => raise.raisedModel)
    if (!models.some(Boolean)) return 0
    const until = models.every(Boolean) ? budgetMs - MARGIN_MS : Math.min(budgetMs - MARGIN_MS, slept + SETTLE_MS)
    for (;;) {
      const model = await $.session.model().catch(() => undefined)
      if (model === undefined) return 0
      if (models.includes(model)) return models.indexOf(model)
      if (slept >= until) return Math.max(0, models.findIndex(raised => !raised))
      await $.clock.sleep(POLL_MS)
      slept += POLL_MS
    }
  }
  const record = await takeStart(io($), typeof e.text === 'string' ? e.text : '', wait, pick)
  return record?.unwatched ? { ...e, context: [...(e.context ?? []), UNWATCHED] } : undefined
}
