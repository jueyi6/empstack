// Brings the facts of the memory to a session when they matter: with a request they fit, with a file or before a command they are tied to. Each once, until a compaction takes it away.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { report } from './config'
import { files, placeOf } from './memory'
import { factsIn, fitsStart, isToldNothing, slug } from './lib/memory.mjs'
import type { Fact } from './lib/memory.mjs'
import { commandFacts, fileFacts, giveNote, heldNote, mend, touchedNote } from './lib/memory-give.mjs'
import { PICKER, isRequest, pickPrompt, pickedIn, pickedNote } from './lib/memory-pick.mjs'

// Read at most once a prompt and after each change of this session's own, since every tool call asks.
let read: Promise<Fact[]> | undefined
export const rereadFacts = () => { read = undefined }
export async function factsNow($: EngineInterface): Promise<Fact[]> {
  const place = await placeOf($)
  if (!place) return []
  const now = (read ??= factsIn(place, files($)))
  return now.catch(error => {
    if (read === now) read = undefined
    throw error
  })
}

// What each agent has had, by id. A fact that says something else by now is another one.
const given = new Map<string, Set<string>>()
const keyOf = ({ name, fact, detail }: Fact) => [name, fact, detail].join('\n')
const had = (agentId = 'main') => given.get(agentId) ?? given.set(agentId, new Set()).get(agentId)!
export const forgetGiven = () => given.delete('main')
// Rules every session starts with are there already.
export function take(facts: Fact[], agentId?: string): Fact[] {
  const mine = had(agentId)
  const fresh = facts.filter(fact => !fact.isAlways && !mine.has(keyOf(fact)))
  for (const fact of fresh) mine.add(keyOf(fact))
  return fresh
}
const putBack = (facts: Fact[], agentId?: string) => facts.forEach(fact => had(agentId).delete(keyOf(fact)))
// The one that saves a fact knows it.
export async function saved($: EngineInterface, subject: unknown) {
  rereadFacts()
  take((await factsNow($)).filter(fact => fact.subject === slug(subject)))
}

export async function heldBack($: EngineInterface, e: ToolCallInput): Promise<string | undefined> {
  const place = await placeOf($)
  const facts = place ? take(commandFacts(e, await factsNow($)), e.agentId) : []
  return place && facts.length ? heldNote(await giveNote(facts, place, files($)), e.agentId !== undefined) : undefined
}

// Looked up before the call, which may itself change the file. `undo` is for a call that did not go through.
export async function touched($: EngineInterface, e: ToolCallInput): Promise<{ note: string; undo: () => void } | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const facts = take(fileFacts(e, await factsNow($), place, await $.session.cwd()), e.agentId)
  return facts.length ? { note: touchedNote(await giveNote(facts, place, files($)), e.agentId !== undefined), undo: () => putBack(facts, e.agentId) } : undefined
}

// 36 of 40 picks took less than this, half of them under 3 s. A later one comes with the next result of a tool.
const WAIT_MS = 5_000
const PICK_MS = 30_000
// Picked and not given yet, by agent.
const waiting = new Map<string, Fact[]>()

async function pick($: EngineInterface, text: string, agentId?: string) {
  const [all, mine] = [await factsNow($), had(agentId)]
  const facts = fitsStart(all) ? [] : all.filter(fact => fact.fact && !fact.isAlways)
  if (facts.every(fact => mine.has(keyOf(fact)))) return
  const before = agentId === undefined ? await lastSaid($).catch(() => undefined) : undefined
  const reply = await $.model.complete({ ...PICKER, prompt: pickPrompt(facts, { before, text }), maxTokens: 1000, timeoutMs: PICK_MS })
  if (!reply.isAnswered) throw new Error([reply.reason, 'error' in reply && reply.error].filter(Boolean).join(' '))
  const picked = pickedIn(reply.text, facts)
  if (!picked) throw new Error(`no pick in "${reply.text.slice(0, 200)}"`)
  const key = agentId ?? 'main'
  if (picked.length) waiting.set(key, [...(waiting.get(key) ?? []), ...picked])
}
async function lastSaid($: EngineInterface) {
  const rows = await $.session.messages({ last: 20 })
  return Array.isArray(rows) ? rows.findLast(({ role, text }) => role === 'assistant' && text?.trim())?.text : undefined
}
function picking($: EngineInterface, text: string, agentId?: string) {
  return pick($, text, agentId).catch(error => report($, 'memory: pick', error))
}

// What was picked for this agent by now, for the message or result it goes with.
export async function picked($: EngineInterface, agentId?: string): Promise<string | undefined> {
  const key = agentId ?? 'main'
  const mine = waiting.get(key)
  if (!mine) return undefined
  waiting.delete(key)
  const [place, facts] = [await placeOf($), take(mine, agentId)]
  return place && facts.length ? pickedNote(await giveNote(facts, place, files($)), mend(agentId !== undefined)) : undefined
}

export async function pickFor($: EngineInterface, text: string, isWaited: boolean): Promise<string | undefined> {
  if (!isRequest(text) || !(await placeOf($))) return undefined
  const done = picking($, text)
  if (!isWaited) return undefined
  await Promise.race([done, $.clock.sleep(WAIT_MS)])
  return picked($)
}

// A subagent starts at once. Its first step mostly reads something, and what was picked for its brief comes with that.
export async function pickForAgent($: EngineInterface, agentId: string, type: string, brief: string) {
  if (isToldNothing(type) || !isRequest(brief) || !(await placeOf($))) return
  void picking($, brief, agentId)
}
