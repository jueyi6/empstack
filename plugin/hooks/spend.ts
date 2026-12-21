// What the work took, for the context line beside each prompt: the last turn, and the conversation so far.
// A turn takes in every call since the turn before it ended, so a subagent that ran on counts in the turn it ended in.
import type { EngineInterface, TurnStepResult } from 'claude-code'

import { report } from './config'
import { spentNote, type Spent } from './lib/compaction.mjs'

const PREFIX = 'spent/'
const KEPT_SESSIONS = 100

let isKept = false
let opened: { sid: string; spent: Promise<Spent> } | undefined
// What Claude Code's own cost stood at when the last turn ended. A restarted Claude Code may count from 0 again.
let usdBefore: number | undefined
let requests = 0
let tokens = 0

// A headless run has one prompt, so nothing reads its record.
export function keepSpent(isInteractive: boolean) {
  isKept = isInteractive
}

export function forgetSpent() {
  opened = undefined
  usdBefore = undefined
  requests = 0
  tokens = 0
}

export function countCall({ usage }: TurnStepResult) {
  if (!usage) return
  requests += 1
  tokens += usage.input_tokens + usage.output_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
}

async function usdOf($: EngineInterface) {
  return (await $.session.usage()).cost?.usd ?? 0
}

async function open($: EngineInterface): Promise<Spent> {
  const sid = await $.session.id()
  if (opened && opened.sid === sid) return opened.spent
  const spent = first($, sid)
  opened = { sid, spent }
  spent.catch(() => opened?.spent === spent && (opened = undefined))
  return spent
}

async function first($: EngineInterface, sid: string): Promise<Spent> {
  const kept = (await $.store.get(PREFIX + sid)) as Spent | undefined
  if (kept) return kept
  const isLate = (await $.session.messages()).some(({ role }) => role === 'assistant')
  return { turns: 0, usd: 0, ms: 0, ...(isLate && { isLate }) }
}

// Read before the turn's first call, so the cost it starts from is known.
export async function spentLine($: EngineInterface): Promise<string | undefined> {
  try {
    const [spent, usd] = await Promise.all([open($), usdOf($)])
    usdBefore ??= usd
    return spentNote(spent)
  } catch (error) {
    report($, 'turn cost', error)
    return undefined
  }
}

export async function turnEnded($: EngineInterface, ms: number) {
  if (requests === 0) return
  const last = { requests, tokens, usd: 0, ms }
  requests = 0
  tokens = 0
  try {
    const [sid, spent, usd] = await Promise.all([$.session.id(), open($), usdOf($)])
    const before = usdBefore ?? usd
    last.usd = usd < before ? usd : usd - before
    usdBefore = usd
    const now: Spent = { ...spent, turns: spent.turns + 1, usd: spent.usd + last.usd, ms: spent.ms + ms, last }
    opened = { sid, spent: Promise.resolve(now) }
    if (!isKept) return
    await $.store.set(PREFIX + sid, now)
    if (now.turns > 1) return
    const old = (await $.store.keys()).filter(key => key.startsWith(PREFIX)).slice(0, -KEPT_SESSIONS)
    for (const key of old) await $.store.delete(key)
  } catch (error) {
    report($, 'turn cost', error)
  }
}
