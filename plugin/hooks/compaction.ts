import type { EngineInterface, PromptSubmitInput, TurnStepResult } from 'claude-code'

import { report } from './config'
import { rows } from './guest-models'
import { CHECKPOINT_NOTE, isHalf, isNear, meterNote, mostOf, onceNote, pointOf, raiseNote, sizeNote, windowFrom, windowOf } from './lib/compaction.mjs'
import { autocompactIn } from './lib/hub.mjs'
import { isAppEvent } from './lib/lines.mjs'
import { newestIds } from './lib/model-key.mjs'
import { withShape } from './lib/summary.mjs'
import type { SessionAutocompact } from './panel'
import { spentLine } from './spend'

// Adaptive autocompact, on with `adaptive autocompact: on`. A window set by the tool or /empstack-adaptive-autocompact sets CLAUDE_CODE_AUTO_COMPACT_WINDOW in this session's process alone, outranking autoCompactWindow settings.
// The person's window is the base; the Lead's goes at most 25% above it (mostOf) until the next compaction restores the base.

const UNSET = 'unset'
const stored = (value: string) => (value === UNSET ? undefined : value)
let original: string | undefined
let base: string | undefined
let current: string | undefined
let isRecorded = false
// Claude Code fixes the window at process start, so a later settings.json change waits for the next session.
let byModel: unknown
let general: unknown
// One adaptive compaction per request, so a Lead that asks again in the turn its
// own compaction started cannot loop. A task notification is no request.
let isArmed = true
// A request that runs for hours may compact again once this much came in. Writing the summary and caching what is left costs about as much
// as 150k tokens of input, and 100k less context saves about 10k at each request, so it pays after some 15. A chat that just compacted holds
// 20k to 60k, so two in a row stay out of reach.
const REGROWN = 100_000
// What the first request since the last compaction, or since the tool last took one, was sent.
let sentSince: number | undefined
type Carried = { text: string; isOvertaken: boolean; isLate?: boolean }
type Job = { compact: string; next?: Carried; isSent?: boolean; isCompacted?: boolean }
let queued: Job | undefined
export const isCompacting = () => queued !== undefined
// The job whose /compact is in a headless session's queue and has not begun. A message that came in before it takes its turn first,
// and a call in that turn changes this job, so one compaction runs.
let waiting: Job | undefined
// The job Claude Code could not compact for, since a message typed over the turn that asked had started the next turn. It runs as that one ends.
let postponed: Job | undefined
// The job whose text the next /compact takes.
let kept: Job | undefined
// The requests act() carries on, each from its compaction's start until its own prompt comes in. A prompt the person
// types while /compact runs is queued ahead of it, so the request would land after the Lead's answer, read as the person's.
const carried: Carried[] = []
// Typed in the terminal, sent through Remote Control, an SDK host, or the desktop app (`human`, 2.1.347).
const PERSON = new Set(['composer', 'bridge', 'sdk', 'human'])
// The desktop app's own reports come through the SDK too.
export const isPersons = (e: PromptSubmitInput) => PERSON.has(e.origin.kind) && !(e.origin.kind === 'sdk' && isAppEvent(e.text))
// Counts the conversations of this process, so a compaction that ends after a /clear says nothing in the new one.
let conversation = 0
// Why the last compaction failed, for the next prompt to tell the Lead.
let failure: string | undefined
// The checkpoint note comes once per compaction cycle.
let isCheckpointed = false
// Only session.start's input says whether a person is at the prompt; $.session.info() does not. Unheard, /compact, which runs anywhere.
let isInteractive = false

async function record($: EngineInterface) {
  if (isRecorded) return
  const [now, start, chosen] = await Promise.all([$.env.get('CLAUDE_CODE_AUTO_COMPACT_WINDOW'), $.env.get('EMPSTACK_AUTOCOMPACT_START'), $.env.get('EMPSTACK_AUTOCOMPACT_BASE')])
  current = now
  original = start === undefined ? now : stored(start)
  base = chosen === undefined ? original : stored(chosen)
  ;[byModel, general] = await Promise.all([
    $.settings.read({ key: 'modelSettings' }).catch(() => undefined),
    $.settings.read({ key: 'autoCompactWindow' }).catch(() => undefined),
  ])
  isRecorded = true
}

export async function begin($: EngineInterface, interactive: boolean) {
  isInteractive = interactive
  await record($)
}

export async function sessionAutocompact($: EngineInterface): Promise<SessionAutocompact> {
  const [{ context }, , model] = await Promise.all([$.session.usage(), record($), $.session.model()])
  return {
    model,
    size: (await windowsOf($, context, model))(current),
    isSessionOnly: typeof windowOf(current ?? '') === 'number',
    autocompact: autocompactIn({ modelSettings: byModel }, rows().map(({ model }) => model), newestIds([model])),
  }
}

// What a prompt took along that is told or sent only once, for the case that another hook drops it.
type Taken = { in: number; overtaken: Carried[]; failure?: string; isCheckpoint?: boolean }
const takenBy = new WeakMap<PromptSubmitInput, Taken>()
const taken = (e: PromptSubmitInput) => takenBy.get(e) ?? takenBy.set(e, { in: conversation, overtaken: [] }).get(e)!
export function unsent(e: PromptSubmitInput) {
  const { in: startedIn, overtaken, failure: failed, isCheckpoint } = taken(e)
  if (startedIn !== conversation) return
  // act() sends one it still holds, and one it passed over goes with the next prompt.
  for (const entry of overtaken) entry.isOvertaken = false
  const missed = overtaken.filter(entry => !carried.includes(entry) && entry !== postponed?.next).map(({ text }) => `empstack did not send the request you queued before compacting. Take it up only if it still fits: ${text}`)
  failure = [failed, failure, ...missed].filter(Boolean).join('\n') || undefined
  if (isCheckpoint) isCheckpointed = false
}

// The summary says what comes next, so the turn of a report that came first may have done it.
const LATE = 'Another message took a turn before this request, so it may be done already. Do only what is left.'

// The person's prompt that comes first takes the turn: the request goes with it as a note, and its own prompt is dropped.
export function carry($: EngineInterface, e: PromptSubmitInput): { drop: string } | string[] {
  if (e.origin.kind === 'plugin' && e.origin.name === $.plugin.name) {
    const at = carried.findIndex(entry => entry.text === e.text)
    if (at < 0) return []
    const [entry] = carried.splice(at, 1)
    return entry?.isOvertaken ? { drop: 'empstack did not send the request it carried: your message came first.' } : entry?.isLate ? [LATE] : []
  }
  // A slash command may never reach the model, and the request would go with it unseen.
  if (e.command) return []
  if (!isPersons(e)) {
    for (const entry of carried) entry.isLate = true
    return []
  }
  const open = carried.filter(entry => !entry.isOvertaken)
  // Another prompt overtook these before. If that one is dropped, they come after this one.
  for (const entry of carried) if (entry.isOvertaken) entry.isLate = true
  for (const entry of open) entry.isOvertaken = true
  taken(e).overtaken = open
  const still = waiting ? '; the compaction itself still runs after this turn' : ''
  return open.map(entry => `empstack did not send the request you queued before compacting, as the person spoke first${still}. Answer them; take it up only if it still fits: ${entry.text}`)
}

// A wake is a request of its own: the Lead may compact at it, whatever the last one did.
export const rearm = () => void (isArmed = true)

let mayHaveMoved = false
export async function sizeOf($: EngineInterface, e: PromptSubmitInput): Promise<string[]> {
  if (e.origin.kind !== 'plugin' && e.origin.kind !== 'task-notification') isArmed = true
  if (e.command) {
    // `/autocompact` moves the window once it runs. The sidebar can ask before that, so the next message asks too.
    told = undefined
    mayHaveMoved = true
    return []
  }
  if (mayHaveMoved) told = undefined
  mayHaveMoved = false
  const failed = failure === undefined ? [] : [failure]
  taken(e).failure = failure
  failure = undefined
  // The request an adaptive compaction carries on needs no size line: it just compacted, or the failure says why not.
  if (e.origin.kind === 'plugin' && e.origin.name === $.plugin.name) return failed
  const line = await size($, await spentLine($))
  taken(e).isCheckpoint = line?.includes(CHECKPOINT_NOTE)
  return line ? [...failed, line] : failed
}

export async function stepSize($: EngineInterface): Promise<string | undefined> {
  return size($)
}

export function stepped({ usage }: TurnStepResult) {
  if (usage) sentSince ??= usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
}

async function isRegrown($: EngineInterface) {
  const { tokens } = (await $.session.usage()).context
  return tokens !== undefined && sentSince !== undefined && tokens - sentSince >= REGROWN
}

const isSize = (env: string | undefined) => typeof windowOf(env ?? '') === 'number'

// Where Claude Code compacts with no size in the variable. Only it knows: "auto" is 400k on most 1M models, but 1M in a scheduled task or a
// conversation resumed past 400k, and /autocompact moves it mid-session. Until the model answers, it tells 1M even where 400k will hold
// (2.1.358), so the settings speak until then. It counts the whole conversation to tell (0.1 s at 130k tokens), so it is asked at the end of each turn, when nobody waits,
// and before a message only where the last answer went.
let told: { model: unknown; window: Promise<number | undefined> } | undefined
function windowTold($: EngineInterface): Promise<number | undefined> {
  return $.session.usage({ breakdown: 'summary' }).then((usage: any) => usage.context.breakdown?.rawMaxTokens, () => undefined)
}
export async function recount($: EngineInterface) {
  const before = told
  // In a window a raise or the person set, Claude Code tells that one, which is not where it compacts by itself.
  if (!before || isSize(current)) return
  const window = windowTold($)
  const isTold = (await window) !== undefined
  // With no answer the next message asks.
  if (told === before && !isSize(current)) told = isTold ? { model: before.model, window } : undefined
}

async function windowsOf($: EngineInterface, context: { tokens?: number; window: number }, model: string) {
  if (context.tokens !== undefined && !isSize(current) && told?.model !== model) {
    told = { model, window: windowTold($) }
  }
  const own = told?.model === model ? await told.window : undefined
  return (env: string | undefined) => (isSize(env) ? undefined : own) ?? windowFrom(context.window, env, model, byModel, general)
}

async function measure($: EngineInterface) {
  const [{ context, rateLimits, promptCache }, , model] = await Promise.all([$.session.usage(), record($), $.session.model()])
  const of = await windowsOf($, context, model)
  const based = of(base)
  return { tokens: context.tokens, window: of(current), base: based, most: mostOf(based, context.window), max: context.window, rateLimits, promptCache }
}

// The sidebar's context card: where this session auto-compacts, and the model's window for when it never does. Beside it, the
// plan's windows, and until when the prompt cache holds.
export async function contextNow($: EngineInterface) {
  const { tokens, window, max, rateLimits, promptCache } = await measure($)
  return { tokens, point: pointOf(window), max, limits: rateLimits ?? [], cacheUntil: promptCache?.isWarm ? promptCache.expiresAt : undefined }
}

async function size($: EngineInterface, spent?: string): Promise<string | undefined> {
  try {
    const { tokens, window, base, most } = await measure($)
    if (typeof tokens !== 'number') return undefined
    const near = isNear(tokens, window)
    const due = !isCheckpointed && isHalf(tokens, window)
    if (due) isCheckpointed = true
    // Past the most it may raise to, nothing is left to decide.
    const notes = [`${meterNote(tokens, window)}.`, spent, near && most > window && raiseNote(most, base), due && CHECKPOINT_NOTE]
    return notes.filter(Boolean).join(' ')
  } catch {
    return undefined
  }
}

async function setWindow($: EngineInterface, value: string | undefined): Promise<string | undefined> {
  if (value !== current && (await $.env.get('EMPSTACK_AUTOCOMPACT_START')) === undefined) await $.env.set('EMPSTACK_AUTOCOMPACT_START', original ?? UNSET)
  const set = await $.env.set('CLAUDE_CODE_AUTO_COMPACT_WINDOW', value)
  if ('deny' in set) return set.deny
  current = value
  if (!isSize(value) && !isSize(base)) told = undefined
  return undefined
}

async function choose($: EngineInterface, window: number | 'default'): Promise<string | undefined> {
  await record($)
  const value = window === 'default' ? original : String(window)
  const denied = await setWindow($, value)
  if (denied || value === base) return denied
  await $.env.set('EMPSTACK_AUTOCOMPACT_BASE', value ?? UNSET)
  base = value
  return undefined
}

// Between the person's point and the most: a raise never lowers it.
async function raise($: EngineInterface, window: number | 'default'): Promise<string | undefined> {
  const { base: based, most } = await measure($)
  return setWindow($, window === 'default' || window <= based ? base : String(Math.min(window, most)))
}

export async function compacted($: EngineInterface) {
  isCheckpointed = false
  sentSince = undefined
  told = undefined
  // Another compaction came in its place, so only its request is left.
  if (postponed) postponed.isCompacted = true
  if (!isRecorded || current === base) return
  await setWindow($, base).catch(() => undefined)
}

// A /clear or a resume starts another conversation.
export async function restarted($: EngineInterface) {
  failure = undefined
  conversation++
  queued = undefined
  waiting = kept = postponed = undefined
  for (const entry of carried) entry.isOvertaken = true
  await compacted($)
}

// The person's size, from the tool, the skill or the slash command. `once` sets the point with no cap
// and leaves the base, which the next compaction puts back.
async function setPoint($: EngineInterface, window: number | 'default' | undefined, isOnce: boolean): Promise<string> {
  try {
    await record($)
    const denied = window === undefined ? undefined : isOnce ? await setWindow($, window === 'default' ? original : String(window)) : await choose($, window)
    if (denied) return `Not changed: ${denied}`
    const now = await measure($)
    const line = sizeNote(now.tokens, now.window)
    if (window === undefined) return line
    return isOnce ? `${line} ${onceNote(now.base)}` : `${line} This session's point from now on; other sessions keep theirs.`
  } catch (error) {
    return `Not changed: ${error instanceof Error ? error.message : String(error)}`
  }
}

const ONCE = /\s+once$/i

export async function autocompact($: EngineInterface, args: string): Promise<string> {
  const arg = args.trim()
  const sized = arg.replace(ONCE, '')
  const window = sized === '' ? undefined : windowOf(sized)
  if (sized !== '' && window === undefined) return 'Usage: /empstack-adaptive-autocompact [400k [once] | default]. A size is at least 100k; once holds until the next compaction.'
  return setPoint($, window, ONCE.test(arg))
}

export async function setSessionAutocompact($: EngineInterface, arg: string): Promise<string | undefined> {
  const window = windowOf(arg)
  if (window === undefined) return 'not a size of 100k or more, or default'
  try {
    return await choose($, window)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

// The interactive CLI compacts through $.session.compact; a headless session (SDK, -p, desktop app) refuses that and uses /compact, which runs once idle, before `next`.
// The desktop app shows that /compact as the person's message, so it goes bare and summaryOf hands the summarizer the instructions.
async function compactWith($: EngineInterface, job: Job) {
  if (!isInteractive) {
    waiting = kept = job
    try {
      await $.command.run({ command: 'compact' })
    } catch (error) {
      kept = undefined
      throw error
    } finally {
      if (waiting === job) waiting = undefined
    }
    return true
  }
  return !('skip' in (await $.session.compact({ instructions: withShape(instructionsOf(job)) })))
}

// With adaptive autocompact off no Lead says what to keep, so it is a plain compaction.
export async function compactAhead($: EngineInterface) {
  if (isInteractive) await $.session.compact({ instructions: withShape(undefined) })
  else await $.command.run({ command: 'compact' })
}

export function summaryOf(): string | undefined {
  const job = kept
  waiting = kept = undefined
  // The message that came in ahead armed another one.
  if (job) isArmed = false
  return job && instructionsOf(job)
}

const given = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

export type Request = { compact?: unknown; next?: unknown; autocompact?: unknown; once?: unknown; raise?: unknown }

export async function request($: EngineInterface, e: Request) {
  const compact = given(e.compact)
  const asked = given(e.autocompact)
  const raised = given(e.raise)
  const window = asked === undefined ? undefined : windowOf(asked)
  const raiseTo = raised === undefined ? undefined : windowOf(raised)
  const isOnce = e.once === true || e.once === 'true'
  if (asked !== undefined && window === undefined) return { deny: 'autocompact takes a size such as 400k, at least 100k, or default.' }
  if (raised !== undefined && raiseTo === undefined) return { deny: 'raise takes a size such as 400k, at least 100k, or default.' }
  if (isOnce && window === undefined) return { deny: 'once goes with autocompact.' }
  if (!compact && window === undefined && raiseTo === undefined) return { deny: 'Give compact, autocompact or raise.' }
  const said: string[] = []
  if (window !== undefined) said.push(await setPoint($, window, isOnce))
  if (raiseTo !== undefined) {
    const denied = await raise($, raiseTo)
    if (denied) said.push(`Not changed: ${denied}`)
    else {
      const now = await measure($)
      said.push(sizeNote(now.tokens, now.window))
    }
  }
  const next = given(e.next)
  const held = waiting ?? postponed
  if (compact && held) {
    held.compact = compact
    if (next) {
      drop(held.next)
      held.next = { text: next, isOvertaken: false }
      // act() lists a postponed job's request itself.
      if (held === waiting) carried.push(held.next)
    }
    queued = held
    said.push('empstack has a compaction queued already, which now keeps this. End this turn in one line.')
  } else if (compact && !isArmed && !(await isRegrown($))) said.push('Not compacting: this request compacted already and has not grown by 100k tokens since. Go on with it.')
  else if (compact) {
    isArmed = false
    sentSince = undefined
    queued = { compact, next: next === undefined ? undefined : { text: next, isOvertaken: false } }
    said.push('empstack compacts as this turn ends. End it now in one line.')
  }
  // The call ends the turn, which saves the request that only closes it. A Claude Code without isEnd reads the words.
  return { result: said.join(' '), ...(compact && queued && { isEnd: true }) }
}

// The request carried on arrives as its own message, so the summary leaves it out.
const instructionsOf = ({ compact, next }: Job) =>
  next && !next.isOvertaken ? `${compact}

The next request arrives as its own message right after this summary. Leave it out of the summary: ${next.text}` : compact

function drop(entry: Carried | undefined) {
  const at = entry ? carried.indexOf(entry) : -1
  if (at >= 0) carried.splice(at, 1)
}

// $.session.compact's refusal when a turn has begun already (2.1.358).
const TURN_RUNS = /a turn is running/

// An interrupted turn drops the queued compaction. The carried request is the prompt itself, whose row sidebar.tsx draws empty.
// A vetoed compaction drops the request too; one that failed still sends it, so the Lead's turn is not lost, and says it did not compact.
export async function act($: EngineInterface, isAnswered: boolean) {
  const job = queued ?? postponed
  if (!job) return
  queued = postponed = undefined
  if (job.isSent) return
  job.isSent = true
  const startedIn = conversation
  try {
    if (!isAnswered) return
    isCheckpointed = false
    if (job.next) carried.push(job.next)
    try {
      let isCompacted: boolean
      try {
        isCompacted = job.isCompacted || (await compactWith($, job))
      } catch (error) {
        if (startedIn !== conversation) return
        if (TURN_RUNS.test(String(error))) {
          job.isSent = false
          if (job.next) job.next.isLate = true
          postponed = job
          return
        }
        report($, 'adaptive compaction', error)
        failure = `empstack did not compact last turn: ${error instanceof Error ? error.message : String(error)}. The conversation is as it was.`
        isCompacted = true
      }
      // A request the person already overtook is not sent: Claude Code would show its drop as a hook blocking a prompt.
      // It resolves once the prompt came in or was dropped.
      if (isCompacted && job.next && !job.next.isOvertaken) await $.prompt.submit({ text: job.next.text })
    } finally {
      drop(job.next)
    }
  } catch (error) {
    report($, 'adaptive compaction', error)
  }
}
