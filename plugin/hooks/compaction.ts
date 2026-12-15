import type { EngineInterface, PromptSubmitInput } from 'claude-code'

import { report } from './config'
import { CHECKPOINT_NOTE, isHalf, isNear, mostOf, onceNote, pointOf, raiseNote, sizeNote, windowFrom, windowOf } from './lib/compaction.mjs'
import { autocompactIn } from './lib/hub.mjs'
import { matching, prunesOf } from './lib/prune.mjs'
import type { Prune } from './lib/prune.mjs'
import { withShape } from './lib/summary.mjs'
import type { SessionAutocompact } from './panel'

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
let queued: { compact?: string; next?: string; prune?: Prune[] } | undefined
export const isCompacting = () => queued !== undefined
let keep: string | undefined
// The results empstack's own coming compaction cuts, and whether a summary follows.
let pruning: { entries: Prune[]; isSummarized: boolean } | undefined
// Why the last compaction failed, for the next prompt to tell the Lead.
let failure: string | undefined
// Beside a prompt the size line returns only once the window changes or the chat nears where it compacts.
let shown: number | undefined
// The checkpoint note comes once per compaction cycle.
let isCheckpointed = false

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

export async function begin($: EngineInterface) {
  await record($)
}

export async function sessionAutocompact($: EngineInterface): Promise<SessionAutocompact> {
  const [{ context }, , model] = await Promise.all([$.session.usage(), record($), $.session.model()])
  return {
    model,
    size: windowFrom(context.window, current, model, byModel, general),
    isSessionOnly: typeof windowOf(current ?? '') === 'number',
    autocompact: autocompactIn({ modelSettings: byModel }),
  }
}

export async function sizeOf($: EngineInterface, e: PromptSubmitInput): Promise<string[]> {
  if (e.origin.kind !== 'plugin' && e.origin.kind !== 'task-notification') isArmed = true
  if (e.command) return []
  const failed = failure === undefined ? [] : [failure]
  failure = undefined
  // The request an adaptive compaction carries on needs no size line: it just compacted, or the failure says why not.
  if (e.origin.kind === 'plugin' && e.origin.name === $.plugin.name) return failed
  const line = await size($, false)
  return line ? [...failed, line] : failed
}

export async function stepSize($: EngineInterface): Promise<string | undefined> {
  return size($, true)
}

async function measure($: EngineInterface) {
  const [{ context }, , model] = await Promise.all([$.session.usage(), record($), $.session.model()])
  const of = (env: string | undefined) => windowFrom(context.window, env, model, byModel, general)
  const based = of(base)
  return { tokens: context.tokens, window: of(current), base: based, most: mostOf(based, context.window), max: context.window }
}

// The sidebar's context card: where this session auto-compacts, and the model's window for when it never does.
export async function contextNow($: EngineInterface) {
  const { tokens, window, max } = await measure($)
  return { tokens, point: pointOf(window), max }
}

// The sidebar's compact button: the compaction /compact makes, in the handoff shape.
export async function compactNow($: EngineInterface) {
  if (!(await $.session.info()).isInteractive) return void (await $.command.run({ command: 'compact' }))
  const result = await $.session.compact({ instructions: withShape(undefined) })
  if ('skip' in result) throw new Error(result.skip)
}

async function size($: EngineInterface, isStep: boolean): Promise<string | undefined> {
  try {
    const { tokens, window, base, most } = await measure($)
    if (typeof tokens !== 'number') return undefined
    const near = isNear(tokens, window)
    const due = !isCheckpointed && isHalf(tokens, window)
    if (!isStep && shown === window && !near && !due) return undefined
    shown = window
    if (due) isCheckpointed = true
    // Past the most it may raise to, nothing is left to decide.
    const line = near && most > window ? `${sizeNote(tokens, window)} ${raiseNote(most, base)}` : sizeNote(tokens, window)
    return due ? `${line} ${CHECKPOINT_NOTE}` : line
  } catch {
    return undefined
  }
}

async function setWindow($: EngineInterface, value: string | undefined): Promise<string | undefined> {
  if (value !== current && (await $.env.get('EMPSTACK_AUTOCOMPACT_START')) === undefined) await $.env.set('EMPSTACK_AUTOCOMPACT_START', original ?? UNSET)
  const set = await $.env.set('CLAUDE_CODE_AUTO_COMPACT_WINDOW', value)
  if ('deny' in set) return set.deny
  current = value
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
  if (!isRecorded || current === base) return
  await setWindow($, base).catch(() => undefined)
}

// A /clear or a resume starts another conversation, which has not seen the size line yet.
export async function restarted($: EngineInterface) {
  shown = undefined
  failure = undefined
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
// A cut goes through /compact everywhere: a plugin's own $.session.compact skips the plugin's session.compact hook, which makes the cut.
async function compactWith($: EngineInterface, instructions: string | undefined) {
  if (pruning || !(await $.session.info()).isInteractive) {
    keep = instructions
    try {
      await $.command.run({ command: 'compact' })
    } catch (error) {
      keep = undefined
      throw error
    }
    return true
  }
  return !('skip' in (await $.session.compact({ instructions: withShape(instructions) })))
}

export function summaryOf(): string | undefined {
  const text = keep
  keep = undefined
  return text
}

export function pruneOf() {
  const job = pruning
  pruning = undefined
  return job
}

// A person's prompt, their own /compact included, runs after a /compact queued before it, so a cut still waiting belongs to no compaction.
export function dropPrune() {
  pruning = undefined
}

const given = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

export type Request = { compact?: unknown; next?: unknown; autocompact?: unknown; once?: unknown; raise?: unknown; prune?: unknown }

export async function request($: EngineInterface, e: Request, canPrune = false) {
  const compact = given(e.compact)
  const asked = given(e.autocompact)
  const raised = given(e.raise)
  const window = asked === undefined ? undefined : windowOf(asked)
  const raiseTo = raised === undefined ? undefined : windowOf(raised)
  const isOnce = e.once === true || e.once === 'true'
  const entries = prunesOf(e.prune)
  if (asked !== undefined && window === undefined) return { deny: 'autocompact takes a size such as 400k, at least 100k, or default.' }
  if (raised !== undefined && raiseTo === undefined) return { deny: 'raise takes a size such as 400k, at least 100k, or default.' }
  if (isOnce && window === undefined) return { deny: 'once goes with autocompact.' }
  if (entries !== undefined && !canPrune) return { deny: 'prune is off in this session: adaptive prune: on in the switchboard turns it on from the next session.' }
  if (entries === null) return { deny: "prune takes a list of { call, keep }: call is text from a tool call's input, keep an optional note to leave in its place." }
  if (!compact && window === undefined && raiseTo === undefined && !entries) return { deny: `Give compact${canPrune ? ', prune' : ''}, autocompact or raise.` }
  let count = 0
  if (entries) {
    const found = matching(await $.session.messages(), entries)
    const missing = entries.filter((_, i) => found[i].length === 0).map(entry => entry.call)
    if (missing.length > 0) return { deny: `No tool result matches ${missing.join(', ')}: call is text from the call's input, such as its command or path. Nothing changed.` }
    count = new Set(found.flat()).size
  }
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
  if ((compact || entries) && !isArmed) said.push('Not compacting: this request already compacted once. Answer it.')
  else if (compact || entries) {
    isArmed = false
    queued = { compact, next: given(e.next), ...(entries && { prune: entries }) }
    const cuts = entries ? `cuts ${count} result${count === 1 ? '' : 's'}${compact ? ' and compacts' : ''}` : 'compacts'
    said.push(`empstack ${cuts} as this turn ends. End it now in one line.`)
  }
  return { result: said.join(' ') }
}

// The request carried on arrives as its own message, so the summary leaves it out.
const without = (compact: string, next: string | undefined) =>
  next ? `${compact}

The next request arrives as its own message right after this summary. Leave it out of the summary: ${next}` : compact

// An interrupted turn drops the queued compaction. The carried request is the prompt itself, whose row module.tsx draws empty.
// A vetoed compaction drops the request too; one that failed still sends it, so the Lead's turn is not lost, and says it did not compact.
export async function act($: EngineInterface, isAnswered: boolean) {
  const job = queued
  if (!job) return
  queued = undefined
  try {
    if (!isAnswered) return
    shown = undefined
    isCheckpointed = false
    let isCompacted: boolean
    try {
      if (job.prune) pruning = { entries: job.prune, isSummarized: job.compact !== undefined }
      isCompacted = await compactWith($, job.compact === undefined ? undefined : without(job.compact, job.next))
    } catch (error) {
      pruning = undefined
      report($, 'adaptive compaction', error)
      failure = `empstack did not compact last turn: ${error instanceof Error ? error.message : String(error)}. The conversation is as it was.`
      isCompacted = true
    }
    if (isCompacted && job.next) await $.prompt.submit({ text: job.next })
  } catch (error) {
    report($, 'adaptive compaction', error)
  }
}
