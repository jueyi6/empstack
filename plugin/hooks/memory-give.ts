// Brings the facts of the memory to a session when they matter: with a file or before a command they are tied to. Each once, until a compaction takes it away.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { files, placeOf } from './memory'
import { factsIn, slug } from './lib/memory.mjs'
import type { Fact } from './lib/memory.mjs'
import { commandFacts, fileFacts, giveNote, heldNote, touchedNote } from './lib/memory-give.mjs'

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
