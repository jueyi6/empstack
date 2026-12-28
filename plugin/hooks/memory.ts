// `memory`: the tool that alone changes empstack's memory, the index a session starts with, and the refusal of changes past the tool.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { placesOf, report, switchesFile, readOr } from './config'
import { autoMemoryOn, io } from './io'
import { MEMORY_INPUT, MEMORY_TOOL, MEMORY_TOOL_DESCRIPTION, asInProject, change, projectMemory, writesPast } from './lib/memory.mjs'
import type { Files, Place } from './lib/memory.mjs'
import { agentNote, indexNote } from './lib/memory-start.mjs'
import { asksNote } from './lib/memory-check.mjs'
import { waitingNote } from './lib/memory-import.mjs'
import { parent, under } from './lib/paths.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import { changing, put } from './shared-files'

// Read once: the tool is listed at the session's start or not at all, and a `cd` moves no memory.
let opened: Promise<Place | undefined> | undefined
export function placeOf($: EngineInterface) {
  const read = (opened ??= find($))
  return read.catch(error => {
    if (opened === read) opened = undefined
    throw error
  })
}
async function find($: EngineInterface): Promise<Place | undefined> {
  if (parseSwitches((await readOr($, await switchesFile($))) ?? '').memory !== 'on') return undefined
  const [{ home }, place] = await Promise.all([placesOf($), $.session.cwd().then((cwd: string) => projectMemory(cwd, io($)))])
  return place && { ...place, home }
}

// `io.list` answers nothing for a folder it cannot read, which here would pass for an empty memory.
export function files($: EngineInterface): Files {
  return {
    ...io($),
    list: path => $.fs.list(path).then((entries: { name: string; mtimeMs: number }[]) => entries.map(({ name, mtimeMs }) => ({ name, mtime: mtimeMs }))),
    put: (path, was, text) => put($, path, was, text),
  }
}

export async function offerMemory($: EngineInterface) {
  if (!(await placeOf($))) return
  // Claude Code refuses a plugin's tool in a session with no built-in tools (--tools "").
  if (!(await $.tool.list()).some((tool: { mcp?: unknown }) => !tool.mcp)) return
  // Deferred, a model saves to Claude Code's own memory instead, or not at all.
  await $.tool.register({ name: 'memory', description: MEMORY_TOOL_DESCRIPTION, inputSchema: MEMORY_INPUT, isDeferred: false })
}

let builtin: string | undefined
export const builtinFolder = () => builtin
// Where Claude Code's own memory is on, it gives the session its list itself.
async function waiting($: EngineInterface, place: Place, source: () => Promise<string | undefined>) {
  builtin = await source()
  return builtin && !(await autoMemoryOn($)) ? waitingNote(place, builtin, files($)) : undefined
}
export async function memoryIndex($: EngineInterface, source: () => Promise<string | undefined>): Promise<string | undefined> {
  try {
    const place = await placeOf($)
    if (!place) return undefined
    const notes = await Promise.all([
      indexNote(place, files($)),
      waiting($, place, source).catch(error => void report($, 'memory import: waiting notes', error)),
      asksNote(place, files($)).catch(error => void report($, 'memory check: questions', error)),
    ])
    return notes.filter(Boolean).join('\n')
  } catch (error) {
    report($, 'memory', error, true)
    return ` empstack's memory of this project could not be read (${(error as Error)?.message ?? error}). Tell the person at once, since you work without it.`
  }
}

export async function memoryForAgent($: EngineInterface, type: string): Promise<string | undefined> {
  const place = await placeOf($)
  return place && agentNote(type, place, files($))
}

// What the weekly check and the import did, kept until the next prompt carries it.
export const news: string[] = []
export const memoryNews = () => news.splice(0)

export async function ask($: EngineInterface, who: { model: string; effort: 'medium' }, prompt: string, timeoutMs: number) {
  const reply = await $.model.complete({ ...who, prompt, thinking: true, maxTokens: 16_000, timeoutMs })
  if (!reply.isAnswered) throw new Error([reply.reason, 'error' in reply && reply.error, 'status' in reply && reply.status].filter(Boolean).join(' '))
  return reply.text
}

// One for all projects, since they share the person's entries.
export const lockOf = (place: Place) => under(parent(place.folder), '.lock')
const seen = new Map<string, string>()
export const forgetEntries = () => seen.clear()

export async function remember($: EngineInterface, { tool, tool_use_id, agentId, ...input }: Record<string, any>) {
  if (agentId !== undefined) return { deny: 'Only the main conversation changes the memory: say in your report what it should hold.' }
  try {
    const place = await placeOf($)
    if (!place) return { deny: 'empstack\'s memory is off (`memory` in its switchboard).' }
    return await changing($, lockOf(place), () => change(input, place, seen, files($)))
  } catch (error) {
    report($, 'memory: change', error)
    return { deny: `The memory could not be changed: ${(error as Error)?.message ?? error}. Look at what its files hold now before you try again.` }
  }
}

export async function changesPast($: EngineInterface, e: ToolCallInput) {
  const place = await placeOf($)
  if (!place) return undefined
  const { tool, tool_use_id, agentId, ...tool_input } = e
  if (!writesPast({ tool_name: tool, tool_input, cwd: await $.session.cwd() }, parent(place.folder), place)) return undefined
  return { deny: `[empstack] The files of empstack's memory are read freely and changed only with ${MEMORY_TOOL}, which checks each entry. ${agentId === undefined ? 'Use it.' : 'You do not have it: say in your report what should change.'} A command that changes nothing there passes without the folder in it: read an entry with Read, and put text that names the folder in a file with Write.` }
}

export async function readsMemory($: EngineInterface, tool: string, input: unknown) {
  const place = await placeOf($)
  const asked = place && asInProject(tool, input as Record<string, unknown>, place, await $.session.cwd())
  return asked !== undefined && (await $.tool.check({ tool, input: asked })).decision === 'allow'
}
