// Brings the facts of the memory to a session when they matter: with a request they fit, with a file or before a command they are tied to. Each once, until a compaction takes it away.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { report } from './config'
import { factsNow, files, forgetEntries, placeOf } from './memory'
import { noteUsed } from './memory-used'
import { isToldNothing, slug, unlinked } from './lib/memory.mjs'
import type { Fact } from './lib/memory.mjs'
import { commandFacts, fileFacts, giveNote, addedNote, changes, heldBeside, heldNote, heldPick, mend, readFacts, touchedNote } from './lib/memory-give.mjs'
import { PICKER, commandPrompt, isRequest, pickPrompt, pickedIn, pickedNote } from './lib/memory-pick.mjs'
import { toldWhole } from './lib/memory-start.mjs'

// By agent. A fact that says something else by now is another one. A link is rewritten when what it names gets another name.
type Sets = Map<string, Set<string>>
const MAIN = 'main'
const setOf = (sets: Sets, agentId = MAIN) => sets.get(agentId) ?? sets.set(agentId, new Set()).get(agentId)!
const keyOf = ({ name, fact, detail }: Fact) => unlinked([name, fact, detail].join('\n'))
// What its start note told it whole and what it named, until the next one takes that note's place.
const told: Sets = new Map()
const named: Sets = new Map()
export function started(facts: Fact[], agentId = MAIN) {
  told.set(agentId, new Set(toldWhole(facts).map(keyOf)))
  named.set(agentId, new Set(facts.map(keyOf)))
}
const wasTold = (fact: Fact, agentId = MAIN) => told.get(agentId)?.has(keyOf(fact)) === true
// What a start note would tell whole too by now: a new rule, and in a small memory any new fact.
const addedSince = (facts: Fact[], agentId = MAIN) => toldWhole(facts).filter(fact => !wasTold(fact, agentId) && (fact.isAlways || !named.get(agentId)?.has(keyOf(fact))))
// What it was given since, and what of that it has not seen yet: the calls it sent with the one a fact came with, it sent without that fact.
const given: Sets = new Map()
const unseen: Sets = new Map()
const held: Sets = new Map()
export function sawResults(agentId = MAIN) {
  unseen.delete(agentId)
  if (agentId === MAIN) unseenPicks = []
  held.delete(agentId)
}
// A rule stands from the start on. Another fact comes with its file or command all the same, where it counts.
function take(facts: Fact[], agentId?: string): Fact[] {
  const fresh = new Map(facts.filter(fact => !setOf(given, agentId).has(keyOf(fact)) && !(fact.isAlways && wasTold(fact, agentId))).map(fact => [keyOf(fact), fact]))
  for (const key of fresh.keys()) for (const sets of [given, unseen]) setOf(sets, agentId).add(key)
  return [...fresh.values()]
}
// `undo` is for what did not go through.
type Brought = { note: string; undo: () => void }
function brought($: EngineInterface, note: string, facts: Fact[], agentId?: string): Brought {
  const unnote = noteUsed($, facts)
  const undo = () => {
    unnote()
    facts.forEach(fact => setOf(given, agentId).delete(keyOf(fact)))
  }
  return { note, undo }
}
// The one that saves a fact knows it.
export async function saved($: EngineInterface, subject: unknown) {
  for (const fact of await factsNow($)) if (fact.subject === slug(subject)) setOf(given).add(keyOf(fact))
}

const commandOf = (e: ToolCallInput) => String((e as { command?: unknown }).command)
// More facts than this on one command are mostly about other uses of it.
const CROWD = 3
// What was left out for a command, so that the same one sent again asks nothing. Another command is asked about anew.
const leftOut: Sets = new Map()
async function fitting($: EngineInterface, e: ToolCallInput, tied: Fact[]): Promise<Fact[]> {
  if (tied.length <= CROWD) return tied
  const command = commandOf(e)
  const out = setOf(leftOut, e.agentId)
  const pairOf = (fact: Fact) => `${command}\n${keyOf(fact)}`
  const isKnown = (fact: Fact) => (setOf(given, e.agentId).has(keyOf(fact)) && !setOf(unseen, e.agentId).has(keyOf(fact))) || (fact.isAlways && wasTold(fact, e.agentId))
  const facts = tied.filter(fact => !isKnown(fact) && !out.has(pairOf(fact)))
  if (!facts.length) return []
  const { description } = e as { description?: unknown }
  const before = e.agentId === undefined ? await lastSaid($).catch(() => undefined) : undefined
  const prompt = commandPrompt(facts, { before, command, description: typeof description === 'string' ? description : undefined })
  // Without an answer in time all of them come: a fact too many costs less than one that is missed.
  const late = $.clock.sleep(WAIT_MS).then(() => {
    throw new Error(`no pick for a command in ${WAIT_MS / 1000} s`)
  })
  const fit = await Promise.race([ask($, prompt, facts, WAIT_MS), late]).catch(error => void report($, 'memory: pick', error))
  if (!fit) return facts
  for (const fact of facts) if (!fit.includes(fact)) out.add(pairOf(fact))
  return fit
}

export async function heldBack($: EngineInterface, e: ToolCallInput): Promise<string | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const about = await fitting($, e, commandFacts(e, await factsNow($)))
  take(about, e.agentId)
  const facts = about.filter(fact => setOf(unseen, e.agentId).has(keyOf(fact)))
  const command = commandOf(e)
  if (!facts.length || setOf(held, e.agentId).has(command)) return undefined
  setOf(held, e.agentId).add(command)
  noteUsed($, facts)
  return heldNote(await giveNote(facts, place, files($)), e.agentId !== undefined)
}

// Looked up before the call, which may itself change the file.
export async function touched($: EngineInterface, e: ToolCallInput): Promise<Brought | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const [all, cwd] = await Promise.all([factsNow($), $.session.cwd()])
  const facts = take(fileFacts(e, all, place, cwd), e.agentId)
  const about = facts.length ? brought($, touchedNote(await giveNote(facts, place, files($)), e.agentId !== undefined), facts, e.agentId) : undefined
  const opened = readFacts(e, all, place, cwd)
  if (!opened.length) return about
  const unnote = noteUsed($, opened)
  const undo = () => {
    unnote()
    about?.undo()
  }
  return { note: about?.note ?? '', undo }
}

// 36 of 40 picks took less than this, half of them under 3 s.
const WAIT_MS = 5_000
const PICK_MS = 30_000
// Picked and not given yet, by agent.
const waiting = new Map<string, Fact[]>()
// The main conversation's: the pick under way, and what it was given and has not seen yet.
// `late` ends the wait for it, from the first change that waits on.
let underWay: { done: Promise<void>; late?: Promise<unknown> } | undefined
let unseenPicks: Fact[] = []
// Counts the main conversation's requests: what is picked for one is not for the next.
let request = 0
function forgetPicks() {
  request++
  waiting.delete(MAIN)
  underWay = undefined
  unseenPicks = []
}
// /clear, another session, or this one taken back to an earlier point.
export function forgetConversation() {
  forgetPicks()
  compactedAway()
}
// Gone from its context with the messages it came with. What was picked meanwhile is for the request it still works on.
export function compactedAway(agentId = MAIN) {
  given.delete(agentId)
  leftOut.delete(agentId)
  if (agentId === MAIN) forgetEntries()
}

async function ask($: EngineInterface, prompt: ReturnType<typeof pickPrompt>, facts: Fact[], timeoutMs: number) {
  const reply = await $.model.complete({ ...PICKER, prompt, maxTokens: 1000, timeoutMs })
  if (!reply.isAnswered) throw new Error([reply.reason, 'error' in reply && reply.error].filter(Boolean).join(' '))
  const picked = pickedIn(reply.text, facts)
  if (!picked) throw new Error(`no pick in "${reply.text.slice(0, 200)}"`)
  return picked
}
async function pick($: EngineInterface, text: string, agentId?: string) {
  const mine = request
  const all = await factsNow($)
  const added = new Set(addedSince(all, agentId))
  const facts = all.filter(fact => fact.fact && !fact.isAlways && !added.has(fact) && !wasTold(fact, agentId))
  if (facts.every(fact => setOf(given, agentId).has(keyOf(fact)))) return
  const before = agentId === undefined ? await lastSaid($).catch(() => undefined) : undefined
  const picked = await ask($, pickPrompt(facts, { before, text }), facts, PICK_MS)
  const key = agentId ?? MAIN
  if (picked.length && (agentId !== undefined || mine === request)) waiting.set(key, [...(waiting.get(key) ?? []), ...picked])
}
async function lastSaid($: EngineInterface) {
  const rows = await $.session.messages({ last: 20 })
  return Array.isArray(rows) ? rows.findLast(({ role, text }) => role === 'assistant' && text?.trim())?.text : undefined
}
function picking($: EngineInterface, text: string, agentId?: string) {
  return pick($, text, agentId).catch(error => report($, 'memory: pick', error))
}

// What there is for this agent by now, for the message or result it goes with.
export async function picked($: EngineInterface, agentId?: string): Promise<Brought | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const key = agentId ?? MAIN
  // Explore, Plan and a fork have no start note.
  const added = agentId === undefined || told.has(agentId) ? take(addedSince(await factsNow($), agentId), agentId) : []
  const facts = take(waiting.get(key) ?? [], agentId)
  waiting.delete(key)
  if (agentId === undefined) unseenPicks.push(...facts)
  const give = (some: Fact[]) => giveNote(some, place, files($))
  const note = [added.length && addedNote(await give(added)), facts.length && pickedNote(await give(facts), mend(agentId !== undefined))].filter(Boolean).join('\n')
  if (!note) return undefined
  const all = brought($, note, [...added, ...facts], agentId)
  if (agentId !== undefined || !facts.length) return all
  const undo = () => {
    all.undo()
    unseenPicks = unseenPicks.filter(fact => !facts.includes(fact))
    waiting.set(MAIN, [...facts, ...(waiting.get(MAIN) ?? [])])
  }
  return { note, undo }
}

// The message does not wait: what is picked for it comes with the next result of a tool, or in place of a first change. `isNew` for one that starts a turn.
export async function pickFor($: EngineInterface, text: string, isNew: boolean) {
  if (!isRequest(text) || !(await placeOf($))) return
  if (isNew) forgetPicks()
  // One typed over the turn adds to the request, so what the earlier one needs is waited for too.
  const mine: NonNullable<typeof underWay> = {
    done: Promise.all([underWay?.done, picking($, text)]).then(() => {
      if (underWay === mine) underWay = undefined
    }),
    late: underWay?.late,
  }
  underWay = mine
}

// A decision has to be known before the work goes against it, so a change waits for the pick, and is sent back once with what was picked.
// A pick that is not there in time holds no other change.
export async function heldForPick($: EngineInterface, e: ToolCallInput): Promise<string | undefined> {
  if (e.agentId !== undefined || !changes(e) || !(await placeOf($))) return undefined
  const [mine, asker] = [underWay, request]
  if (mine) {
    mine.late ??= $.clock.sleep(WAIT_MS).catch(() => undefined)
    await Promise.race([mine.done, mine.late])
    if (underWay === mine) underWay = undefined
    // The person went on to another request meanwhile.
    if (asker !== request) return undefined
  }
  const some = waiting.has(MAIN) ? await picked($) : undefined
  if (some && unseenPicks.length) return heldPick(some.note)
  some?.undo()
  return unseenPicks.length ? heldBeside(unseenPicks.map(({ name }) => name)) : undefined
}

// A subagent starts at once. Its first step mostly reads something, and what was picked for its brief comes with that.
export async function pickForAgent($: EngineInterface, agentId: string, type: string, brief: string) {
  if (isToldNothing(type) || !isRequest(brief) || !(await placeOf($))) return
  void picking($, brief, agentId)
}
