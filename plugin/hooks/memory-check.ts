// The weekly check of empstack's memory: starts the reviewer beside the person's work, answers its look-ups, corrects the entries by its report and says what changed.
import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { io, takes } from './io'
import { readLanguage } from './lib/language-names.mjs'
import { CHECKER, WRITER, applied, dueCheck, newsNote, reviewed, toldPerson } from './lib/memory-check.mjs'
import { under } from './lib/paths.mjs'
import { REPOSITORY_INPUT, REPOSITORY_TOOL_DESCRIPTION, lookUp } from './lib/repository.mjs'
import { files, placeOf } from './memory'
import { changing } from './shared-files'

async function dateOf($: EngineInterface) {
  return new Date(await $.clock.now())
}

// The engine starts an agent type only from the turn after it is registered, so a due check gets its type and tool at the session's start and runs from the first prompt.
// In a session with none due neither is there.
let isReady = false
export async function readyCheck($: EngineInterface) {
  const place = await placeOf($)
  if (!place || !(await dueCheck(place, files($), await dateOf($)))) return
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
  const due = await dueCheck(place, files($), await dateOf($))
  if (!due || !(await takes($, due.marker, marker, due.started))) return
  const { agentId, deny } = await $.agent.spawn({ subagentType: `${$.plugin.name}:${CHECKER.name}`, prompt: due.task, description: 'Check the memory' })
  if (agentId === undefined) throw new Error(deny ?? 'no agent started')
  checkers.set(agentId, due)
}

export async function repository($: EngineInterface, { agentId, lookups }: Record<string, any>) {
  await starting
  const at = checkers.get(agentId)
  return at ? { result: await lookUp({ lookups }, at, io($)) } : { deny: 'Only the check of empstack\'s memory uses this tool.' }
}

// Kept until the next prompt carries it.
const news: string[] = []
export const memoryNews = () => news.splice(0)

// True for the report of a check this session started: another agent of the type was started by the model, and its report is the model's.
export async function checkReported($: EngineInterface, e: { agentId: string; status: string; text: string }) {
  await starting
  if (!checkers.delete(e.agentId)) return false
  $.clock.after(0, () => settle($, e).catch(error => report($, 'memory check', error)))
  return true
}
async function settle($: EngineInterface, { status, text }: { status: string; text: string }) {
  if (status !== 'completed') throw new Error(`the reviewer ${status}`)
  const place = await placeOf($)
  if (!place) return
  const fixes = await reviewed(text, place, files($), prompt => ask($, prompt))
  const outcome = await changing($, under(place.folder, '.lock'), async () => applied(fixes, place, files($), await dateOf($)))
  for (const { subject, error } of outcome.failed) report($, `memory check: ${subject}`, error)
  const note = newsNote(outcome)
  if (note) news.push(note)
  const told = toldPerson(outcome, place, (await readLanguage(io($)).catch(() => undefined))?.name)
  if (told) $.ui.log(told)
}
async function ask($: EngineInterface, prompt: string) {
  const reply = await $.model.complete({ ...WRITER, prompt, thinking: true, maxTokens: 16_000, timeoutMs: 180_000 })
  if (!reply.isAnswered) throw new Error([reply.reason, 'error' in reply && reply.error, 'status' in reply && reply.status].filter(Boolean).join(' '))
  return reply.text
}
