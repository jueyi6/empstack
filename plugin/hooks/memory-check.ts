// The check of empstack's memory: starts the reviewer beside the person's work, answers its look-ups, corrects the entries by its report, deletes facts nobody needs and says what changed.
import type { EngineInterface } from 'claude-code'

import { readOr, report, switchesFile } from './config'
import { io, takes } from './io'
import { readLanguage } from './lib/language-names.mjs'
import { CHECKER, WRITER, applied, dueCheck, newsNote, reviewed, toldPerson } from './lib/memory-check.mjs'
import { PRUNER, findUnneeded, goneNote, removed } from './lib/memory-unneeded.mjs'
import { settled } from './lib/memory-whose.mjs'
import { under } from './lib/paths.mjs'
import { REPOSITORY_INPUT, REPOSITORY_TOOL_DESCRIPTION, lookUp } from './lib/repository.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import type { Place } from './lib/memory.mjs'
import { ask, changeMemory, files, news, placeOf } from './memory'
import { builtinFolder } from './memory-start'
import { labels } from './switches'

async function dateOf($: EngineInterface) {
  return new Date(await $.clock.now())
}

// The engine starts an agent type only from the turn after it is registered, so a due check gets its type and tool at the session's start and runs from the first prompt.
// In a session with none due neither is there.
let isReady = false
// By the person, in the Memory tab.
let isAsked = false
export async function checkDaysNow($: EngineInterface) {
  return parseSwitches((await readOr($, await switchesFile($))) ?? '').memoryCheckDays
}
async function due($: EngineInterface, place: Place) {
  return dueCheck(place, files($), await dateOf($), { days: await checkDaysNow($), isAsked })
}
export async function readyCheck($: EngineInterface) {
  const place = await placeOf($)
  if (!place || !(await due($, place))) return
  await $.tool.register({ name: 'repository', description: REPOSITORY_TOOL_DESCRIPTION, inputSchema: REPOSITORY_INPUT, isDeferred: false })
  await $.agent.register(CHECKER)
  isReady = true
}

// The checkout and the commit each reviewer looks at, by its id. An agent can be heard before its spawn has told that id, so whoever asks waits for `starting`.
const checkers = new Map<string, { root: string; tip: string }>()
let starting: Promise<unknown> = Promise.resolve()
// On its own timer, since a turn waits for its hooks.
export function startCheck($: EngineInterface) {
  if (!isReady) return
  isReady = false
  $.clock.after(0, () => (starting = start($).catch(error => report($, 'memory check: start', error))))
}
async function start($: EngineInterface) {
  const place = await placeOf($)
  if (!place) return
  // Another session may have started it since. The marker's version is from before it is read, so of two at once one claims the check.
  const marker = await $.fs.stat(under(place.folder, '.check.json')).catch(() => undefined)
  const now = await due($, place)
  isAsked = false
  if (!now || !(await takes($, now.marker, marker, now.started))) return
  const { agentId, deny } = await $.agent.spawn({ subagentType: `${$.plugin.name}:${CHECKER.name}`, prompt: now.task, description: 'Check the memory' })
  if (agentId === undefined) throw new Error(deny ?? 'no agent started')
  checkers.set(agentId, now)
}

// Of the deleted facts, as many as fit a line or two.
const NAMED = 5
let isSearching = false
export const checking = () => ({ isSearching, isWaiting: isAsked && isReady, isComparing: checkers.size > 0 })
// The search needs no agent, so it runs at the press. The reviewer starts with the next prompt.
export async function checkNow($: EngineInterface) {
  const place = await placeOf($)
  if (!place || isSearching || checkers.size > 0) return
  isAsked = true
  const ready = readyCheck($).finally(() => {
    if (!isReady) isAsked = false
  })
  await Promise.all([ready, search($, place)])
}
async function search($: EngineInterface, place: Place) {
  if (isSearching) return
  isSearching = true
  $.ui.invalidate('ui.render')
  try {
    const failed = (error: unknown) => report($, 'memory: unneeded facts', error)
    const source = await builtinFolder($)
    if (source) await settled(place, source, files($), prompt => ask($, PRUNER, prompt, 300_000), work => changeMemory($, place, work), failed)
    const found = await findUnneeded(place, files($), prompt => ask($, PRUNER, prompt, 300_000), failed)
    const gone = await removed(found, place, files($), await dateOf($), work => changeMemory($, place, work), failed)
    if (!gone.length) return
    news.push(goneNote(gone, place))
    const names = [...gone.slice(0, NAMED), gone.length > NAMED && '…'].filter(Boolean).join(', ')
    $.ui.log(labels.memoryDeleted.replace('{n}', String(gone.length)).replace('{names}', () => names).replace('{folder}', () => place.replaced))
  } finally {
    isSearching = false
    $.ui.invalidate('ui.render')
  }
}

export async function repository($: EngineInterface, { agentId, lookups }: Record<string, any>) {
  await starting
  const at = checkers.get(agentId)
  return at ? { result: await lookUp({ lookups }, at, io($)) } : { deny: 'Only the check of empstack\'s memory uses this tool.' }
}

// True for the report of a check this session started: another agent of the type was started by the model, and its report is the model's.
export async function checkReported($: EngineInterface, e: { agentId: string; status: string; text: string }) {
  await starting
  if (!checkers.delete(e.agentId)) return false
  $.clock.after(0, () => settle($, e).catch(error => report($, 'memory check', error)))
  return true
}
async function settle($: EngineInterface, report: { status: string; text: string }) {
  const place = await placeOf($)
  if (!place) return
  try {
    await correct($, place, report)
  } finally {
    await search($, place)
  }
}
async function correct($: EngineInterface, place: Place, { status, text }: { status: string; text: string }) {
  if (status !== 'completed') throw new Error(`the reviewer ${status}`)
  const fixes = await reviewed(text, place, files($), prompt => ask($, WRITER, prompt, 180_000))
  const outcome = await applied(fixes, place, files($), await dateOf($), work => changeMemory($, place, work))
  for (const { subject, error } of outcome.failed) report($, `memory check: ${subject}`, error)
  const note = newsNote(outcome)
  if (note) news.push(note)
  const told = toldPerson(outcome, place, (await readLanguage(io($)).catch(() => undefined))?.name)
  if (told) $.ui.log(told)
}
