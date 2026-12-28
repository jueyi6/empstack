// Brings the facts of the memory to a session when they matter: with a request they fit, with a file or before a command they are tied to. Each once, until a compaction takes it away.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { report } from './config'
import { files, forgetEntries, placeOf } from './memory'
import { factsIn, isToldNothing, slug } from './lib/memory.mjs'
import type { Fact } from './lib/memory.mjs'
import { commandFacts, fileFacts, giveNote, heldNote, lateNote, mend, touchedNote } from './lib/memory-give.mjs'
import { PICKER, isRequest, pickPrompt, pickedIn, pickedNote } from './lib/memory-pick.mjs'
import { toldWhole } from './lib/memory-start.mjs'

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

// By agent. A fact that says something else by now is another one.
type Sets = Map<string, Set<string>>
const MAIN = 'main'
const setOf = (sets: Sets, agentId = MAIN) => sets.get(agentId) ?? sets.set(agentId, new Set()).get(agentId)!
const keyOf = ({ name, fact, detail }: Fact) => [name, fact, detail].join('\n')
// What its start note told it whole, until the next one takes that note's place.
const told: Sets = new Map()
export const started = (facts: Fact[], agentId = MAIN) => void told.set(agentId, new Set(toldWhole(facts).map(keyOf)))
const wasTold = (fact: Fact, agentId = MAIN) => told.get(agentId)?.has(keyOf(fact)) === true
// What it was given since, and what of that it has not seen yet: the calls it sent with the one a fact came with, it sent without that fact.
const given: Sets = new Map()
const unseen: Sets = new Map()
const held: Sets = new Map()
export function sawResults(agentId = MAIN) {
  unseen.delete(agentId)
  held.delete(agentId)
}
// A rule stands from the start on. Another fact comes with its file or command all the same, where it counts.
function take(facts: Fact[], agentId?: string): Fact[] {
  const fresh = facts.filter(fact => !setOf(given, agentId).has(keyOf(fact)) && !(fact.isAlways && wasTold(fact, agentId)))
  for (const fact of fresh) for (const sets of [given, unseen]) setOf(sets, agentId).add(keyOf(fact))
  return fresh
}
// The one that saves a fact knows it.
export async function saved($: EngineInterface, subject: unknown) {
  rereadFacts()
  for (const fact of await factsNow($)) if (fact.subject === slug(subject)) setOf(given).add(keyOf(fact))
}

export async function heldBack($: EngineInterface, e: ToolCallInput): Promise<string | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const about = commandFacts(e, await factsNow($))
  take(about, e.agentId)
  const facts = about.filter(fact => setOf(unseen, e.agentId).has(keyOf(fact)))
  const command = String(e.command)
  if (!facts.length || setOf(held, e.agentId).has(command)) return undefined
  setOf(held, e.agentId).add(command)
  return heldNote(await giveNote(facts, place, files($)), e.agentId !== undefined)
}

// Looked up before the call, which may itself change the file. `undo` is for a call that did not go through.
export async function touched($: EngineInterface, e: ToolCallInput): Promise<{ note: string; undo: () => void } | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const facts = take(fileFacts(e, await factsNow($), place, await $.session.cwd()), e.agentId)
  return facts.length ? { note: touchedNote(await giveNote(facts, place, files($)), e.agentId !== undefined), undo: () => facts.forEach(fact => setOf(given, e.agentId).delete(keyOf(fact))) } : undefined
}

// 36 of 40 picks took less than this, half of them under 3 s. A later one comes with the next result of a tool.
const WAIT_MS = 5_000
const PICK_MS = 30_000
// Picked and not given yet, by agent.
const waiting = new Map<string, Fact[]>()
// Counts the conversations: what is picked for one does not go into the next.
let conversation = 0
// /clear, another session, or this one taken back to an earlier point.
export function forgetConversation() {
  conversation++
  waiting.delete(MAIN)
  compactedAway()
}
// Gone from its context with the messages it came with. What was picked meanwhile is for the request it still works on.
export function compactedAway(agentId = MAIN) {
  given.delete(agentId)
  if (agentId === MAIN) forgetEntries()
}

async function pick($: EngineInterface, text: string, agentId?: string) {
  const [all, asked] = [await factsNow($), conversation]
  const whole = new Set(toldWhole(all))
  const facts = all.filter(fact => fact.fact && !whole.has(fact) && !wasTold(fact, agentId))
  if (facts.every(fact => setOf(given, agentId).has(keyOf(fact)))) return
  const before = agentId === undefined ? await lastSaid($).catch(() => undefined) : undefined
  const reply = await $.model.complete({ ...PICKER, prompt: pickPrompt(facts, { before, text }), maxTokens: 1000, timeoutMs: PICK_MS })
  if (!reply.isAnswered) throw new Error([reply.reason, 'error' in reply && reply.error].filter(Boolean).join(' '))
  const picked = pickedIn(reply.text, facts)
  if (!picked) throw new Error(`no pick in "${reply.text.slice(0, 200)}"`)
  const key = agentId ?? MAIN
  if (picked.length && (agentId !== undefined || asked === conversation)) waiting.set(key, [...(waiting.get(key) ?? []), ...picked])
}
async function lastSaid($: EngineInterface) {
  const rows = await $.session.messages({ last: 20 })
  return Array.isArray(rows) ? rows.findLast(({ role, text }) => role === 'assistant' && text?.trim())?.text : undefined
}
function picking($: EngineInterface, text: string, agentId?: string) {
  return pick($, text, agentId).catch(error => report($, 'memory: pick', error))
}

// What there is for this agent by now, for the message or result it goes with: what its start note would tell it too by now, and what was picked.
export async function picked($: EngineInterface, agentId?: string): Promise<string | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const key = agentId ?? MAIN
  // Explore, Plan and a fork have no start note.
  const isTold = agentId === undefined || told.has(agentId)
  const late = isTold ? take(toldWhole(await factsNow($)).filter(fact => !wasTold(fact, agentId)), agentId) : []
  const facts = take(waiting.get(key) ?? [], agentId)
  waiting.delete(key)
  const give = (some: Fact[]) => giveNote(some, place, files($))
  return [late.length && lateNote(await give(late)), facts.length && pickedNote(await give(facts), mend(agentId !== undefined))].filter(Boolean).join('\n') || undefined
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
