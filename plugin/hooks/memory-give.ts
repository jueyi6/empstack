// Brings the facts of the memory to a session when they matter: with a request they fit, with a file or before a command they are tied to. Each once, until a compaction takes it away.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { report } from './config'
import { factsNow, files, forgetEntries, placeOf } from './memory'
import { noteUsed } from './memory-used'
import { isToldNothing, slug, unlinked } from './lib/memory.mjs'
import type { Fact } from './lib/memory.mjs'
import { addedNote, againNote, fileFacts, giveNote, heldBeside, heldNote, heldPick, mend, readFacts, tiedFacts, touchedNote, weighs } from './lib/memory-give.mjs'
import { EDIT_TOOLS } from './lib/same-file.mjs'
import { SHELLS, isReadOnly } from './lib/serial-reads.mjs'
import { PICKER, commandPrompt, isRequest, pickPrompt, pickedIn, pickedNote, rivalNote, rivalPrompt, unpickedNote } from './lib/memory-pick.mjs'
import { toldWhole } from './lib/memory-start.mjs'
import { cacheTtl } from './settings'
import { labels } from './switches'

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
// Given with something else than the file they are tied to, so that a change of that file brings their lines once more.
const apart: Sets = new Map()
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
  for (const fact of await factsNow($)) {
    if (fact.subject !== slug(subject)) continue
    setOf(given).add(keyOf(fact))
    // One whose line stays as it was says nothing new.
    if (fact.fact && !listed.some(one => one.name === fact.name && one.fact === fact.fact)) uncompared.push(fact)
  }
  if ((await $.clock.now()) - listedAt < cachedMs()) void compare($)
}

// Facts it saved are held against those of the other topics; its own topic's came with the answer of the tool.
// The list is the one of the last pick while the prompt cache still has it. Later a save waits for the next pick, which sends the list anyway.
const cachedMs = () => (cacheTtl.main === '1h' ? 55 : 4) * 60_000
let listed: Fact[] = []
let listedAt = -Infinity
let uncompared: Fact[] = []
// Counts the conversations: what is found for one is not for the next.
let conversation = 0
let rivals: { fact: Fact; others: Fact[] }[] = []
async function compare($: EngineInterface) {
  const [list, mine] = [listed, conversation]
  for (const fact of uncompared.splice(0)) {
    try {
      const others = (await ask($, rivalPrompt(list, fact), list, PICK_MS)).filter(one => one.name !== fact.name && one.topic !== fact.topic)
      if (mine !== conversation) return
      listedAt = await $.clock.now()
      if (others.length) rivals.push({ fact, others })
    } catch (error) {
      report($, 'memory: compare', error)
    }
  }
}
// Those that still stand as they were compared.
async function rivalNotes($: EngineInterface) {
  if (!rivals.length) return []
  const now = new Set((await factsNow($)).map(keyOf))
  return rivals.splice(0).flatMap(({ fact, others }) => {
    const still = others.filter(one => now.has(keyOf(one)))
    return now.has(keyOf(fact)) && still.length ? [{ fact, others: still }] : []
  })
}

const commandOf = (e: ToolCallInput) => String((e as { command?: unknown }).command)
// More facts than this on one command are mostly about other uses of it.
const CROWD = 3
// What was left out for a command, so that the same one sent again asks nothing. Another command is asked about anew.
const leftOut: Sets = new Map()
// Whether the call may change a file it names.
const mayChange = ({ tool, tool_use_id: _, agentId: __, ...input }: ToolCallInput) => EDIT_TOOLS.has(tool) || (SHELLS.has(tool) && !isReadOnly(tool, input))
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
  // One that only reads can run first: what is tied to it comes beside its result.
  const about = await fitting($, e, tiedFacts(e, await factsNow($)).flatMap(({ fact, isRead }) => (isRead ? [] : [fact])))
  for (const fact of take(about, e.agentId)) setOf(apart, e.agentId).add(keyOf(fact))
  const facts = about.filter(fact => setOf(unseen, e.agentId).has(keyOf(fact)))
  const command = commandOf(e)
  if (!facts.length || setOf(held, e.agentId).has(command)) return undefined
  setOf(held, e.agentId).add(command)
  noteUsed($, facts)
  return heldNote(await giveNote(facts, place, files($)), e.agentId !== undefined)
}

function withAgain(about: Brought | undefined, again: Fact[], before: Set<string>): Brought {
  const note = [about?.note, again.length && againNote(again)].filter(Boolean).join('\n')
  const undo = () => {
    about?.undo()
    again.forEach(fact => before.add(keyOf(fact)))
  }
  return { note, undo }
}
// Looked up before the call, which may itself change the file.
export async function touched($: EngineInterface, e: ToolCallInput): Promise<Brought | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const [all, cwd] = await Promise.all([factsNow($), $.session.cwd()])
  const opens = fileFacts(e, all, place, cwd)
  const before = setOf(apart, e.agentId)
  const again = mayChange(e) ? opens.filter(fact => before.has(keyOf(fact)) && !setOf(unseen, e.agentId).has(keyOf(fact))) : []
  again.forEach(fact => before.delete(keyOf(fact)))
  const read = await fitting($, e, tiedFacts(e, all).flatMap(({ fact, isRead }) => (isRead ? [fact] : [])))
  const facts = take([...opens, ...read], e.agentId)
  const about = facts.length || again.length ? withAgain(facts.length ? brought($, touchedNote(await giveNote(facts, place, files($)), e.agentId !== undefined), facts, e.agentId) : undefined, again, before) : undefined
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
// Whether the pick for this request failed and nobody was told yet, and how many failed in a row.
let isUnpicked = false
let failures = 0
function forgetPicks() {
  request++
  waiting.delete(MAIN)
  underWay = undefined
  unseenPicks = []
  isUnpicked = false
}
// /clear, another session, or this one taken back to an earlier point.
export function forgetConversation() {
  forgetPicks()
  conversation++
  uncompared = []
  rivals = []
  compactedAway()
}
// Gone from its context with the messages it came with. What was picked meanwhile is for the request it still works on.
export function compactedAway(agentId = MAIN) {
  given.delete(agentId)
  apart.delete(agentId)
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
  if (agentId === undefined) {
    listed = facts
    listedAt = await $.clock.now()
    void compare($)
  }
  const key = agentId ?? MAIN
  if (picked.length && (agentId !== undefined || mine === request)) waiting.set(key, [...(waiting.get(key) ?? []), ...picked])
}
async function lastSaid($: EngineInterface) {
  const rows = await $.session.messages({ last: 20 })
  return Array.isArray(rows) ? rows.findLast(({ role, text }) => role === 'assistant' && text?.trim())?.text : undefined
}
// One alone can be a slow moment; the next one is no chance any more.
const TOLD_AT = 2
function picking($: EngineInterface, text: string, agentId?: string) {
  const mine = request
  return pick($, text, agentId).then(
    () => void (failures = 0),
    error => {
      report($, 'memory: pick', error)
      if (agentId === undefined && mine === request) isUnpicked = true
      if (++failures === TOLD_AT) $.ui.toast(labels.memoryUnpicked.replace('{why}', () => (error as Error)?.message ?? String(error)))
    },
  )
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
  facts.forEach(fact => setOf(apart, agentId).add(keyOf(fact)))
  if (agentId === undefined) unseenPicks.push(...facts)
  const give = (some: Fact[]) => giveNote(some, place, files($))
  const failed = agentId === undefined && isUnpicked
  if (failed) isUnpicked = false
  const against = agentId === undefined ? await rivalNotes($) : []
  const note = [failed && unpickedNote, added.length && addedNote(await give(added)), facts.length && pickedNote(await give(facts), mend(agentId !== undefined)), ...against.map(({ fact, others }) => rivalNote(fact, others))].filter(Boolean).join('\n')
  if (!note) return undefined
  const all = brought($, note, [...added, ...facts], agentId)
  if (agentId !== undefined || (!facts.length && !failed && !against.length)) return all
  const undo = () => {
    all.undo()
    isUnpicked ||= failed
    rivals.unshift(...against)
    if (!facts.length) return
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

// A decision has to be known before the work goes against it, so a change of the project or one that is hard to take back waits for the pick, and is sent back once with what was picked.
// A pick that is not there in time holds no other change.
export async function heldForPick($: EngineInterface, e: ToolCallInput): Promise<string | undefined> {
  if (e.agentId !== undefined || (!underWay && !waiting.has(MAIN) && !unseenPicks.length)) return undefined
  const place = await placeOf($)
  if (!place || !weighs(e, place, await $.session.cwd())) return undefined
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
