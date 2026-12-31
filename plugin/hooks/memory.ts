// `memory`: where empstack's memory of the project is, the tool that alone changes it, and the refusal of changes past the tool.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { placesOf, report, startDir, switchesFile, readOr } from './config'
import { io } from './io'
import { atMost } from './lib/memory-import.mjs'
import { MEMORY_INPUT, MEMORY_TOOL, MEMORY_TOOL_DESCRIPTION, asInProject, changedPast, entriesOf, factsIn, mayReach, noteProject, pastNote, projectMemory, save, writesPast } from './lib/memory.mjs'
import type { Changed, Fact, Files, Place } from './lib/memory.mjs'
import { parent, under } from './lib/paths.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import { changing, put } from './shared-files'
import { labels } from './switches'

// Read once, since the tool is listed at the session's start or not at all.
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
  const place = await whereItIs($)
  if (place) $.clock.after(0, () => noted($, place))
  return place
}
// Beside the work, since a long history takes git a while.
let isNoted = false
async function noted($: EngineInterface, place: Place) {
  try {
    if (place.movedFrom) $.ui.log(labels.memoryMoved.replace('{path}', () => place.movedFrom!))
    await noteProject(place, io($))
    isNoted = await $.fs.exists(place.folder)
  } catch (error) {
    report($, 'memory: where the project is', error)
  }
}
// The facts stay there with the memory off.
export async function whereItIs($: EngineInterface): Promise<Place | undefined> {
  const [{ home, temp }, place] = await Promise.all([placesOf($), startDir($).then(dir => projectMemory(dir, io($)))])
  return place && { ...place, home, temp }
}

// What each file held when a listing showed this of it. To read 693 of them took 1.7 to 3.3 s, at every prompt and change.
const texts = new Map<string, { mark: string; text: string }>()
// `io.list` answers nothing for a folder it cannot read, which here would pass for an empty memory.
export function files($: EngineInterface): Files {
  const own = io($)
  return {
    ...own,
    list: path => $.fs.list(path).then((entries: { name: string; mtimeMs: number; size: number }[]) => entries.map(({ name, mtimeMs, size }) => ({ name, mtime: mtimeMs, size }))),
    readListed: async (path, { mtime, size }) => {
      // The listing knows neither of a link.
      const mark = mtime ? `${mtime} ${size}` : undefined
      const kept = texts.get(path)
      if (mark && kept?.mark === mark) return kept.text
      const text = await own.read(path)
      if (mark && text !== undefined) texts.set(path, { mark, text })
      else texts.delete(path)
      return text
    },
    put: (path, was, text) => put($, path, was, text),
  }
}

// Read at most once a prompt and after each change of this session's own, since every tool call asks.
let read: Promise<Fact[]> | undefined
// How often that was, for the sidebar to know that what it shows may be old.
export let rereads = 0
export const rereadFacts = () => {
  read = undefined
  rereads++
}
export async function factsNow($: EngineInterface): Promise<Fact[]> {
  const place = await placeOf($)
  if (!place) return []
  const now = (read ??= factsIn(place, files($)))
  return now.catch(error => {
    if (read === now) read = undefined
    throw error
  })
}

export async function offerMemory($: EngineInterface) {
  if (!(await placeOf($))) return
  // Claude Code refuses a plugin's tool in a session with no built-in tools (--tools "").
  if (!(await $.tool.list()).some((tool: { mcp?: unknown }) => !tool.mcp)) return
  // Deferred, a model saves to Claude Code's own memory instead, or not at all.
  await $.tool.register({ name: 'memory', description: MEMORY_TOOL_DESCRIPTION, inputSchema: MEMORY_INPUT, isDeferred: false })
}

// What the regular check and the import did, kept until the next prompt carries it.
export const news: string[] = []
export const memoryNews = () => news.splice(0)

export async function ask($: EngineInterface, who: { model: string; effort: 'medium' }, prompt: string, timeoutMs: number) {
  const reply = await $.model.complete({ ...who, prompt, thinking: true, maxTokens: 16_000, timeoutMs })
  if (!reply.isAnswered) throw new Error([reply.reason, 'error' in reply && reply.error, 'status' in reply && reply.status].filter(Boolean).join(' '))
  return reply.text
}

// Every change of the memory goes through here. One lock for all projects, since they share the person's entries.
// Those of this session take turns before the lock, where a wait has no end: at it, one gives up after 15 s.
const inOrder = atMost(1)
export async function changeMemory<T>($: EngineInterface, place: Place, work: () => Promise<T>): Promise<T> {
  try {
    return await inOrder(() => changing($, under(parent(place.folder), '.lock'), work))
  } finally {
    rereadFacts()
    $.ui.invalidate('ui.render')
  }
}
const seen = new Map<string, string>()
export const forgetEntries = () => seen.clear()

export async function remember($: EngineInterface, { tool, tool_use_id, agentId, ...input }: Record<string, any>): Promise<Changed> {
  if (agentId !== undefined) return { deny: 'Only the main conversation changes the memory: say in your report what it should hold.' }
  try {
    const place = await placeOf($)
    if (!place) return { deny: 'empstack\'s memory is off (`memory` in its switchboard).' }
    const out = await changeMemory($, place, () => save(input, place, seen, files($)))
    if (!isNoted) $.clock.after(0, () => noted($, { ...place, movedFrom: undefined }))
    return out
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
  return { deny: `[empstack] The files of empstack's memory are read freely and changed only with ${MEMORY_TOOL}, which checks each entry. ${agentId === undefined ? 'Use it.' : 'You do not have it: say in your report what should change.'}` }
}

// For a command that may change them in a way its words do not show. Resolves what to say of that once it ran.
export async function watched($: EngineInterface, e: ToolCallInput): Promise<(() => Promise<string>) | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const { tool, tool_use_id, agentId, ...tool_input } = e
  if (!mayReach({ tool_name: tool, tool_input, cwd: await $.session.cwd() }, parent(place.folder))) return undefined
  const [before, since] = [await entriesOf(place, files($)), await $.clock.now()]
  return async () => {
    const changed = await changedPast(before, place, files($), since, new Date(await $.clock.now()))
    if (changed.length) rereadFacts()
    return pastNote(changed)
  }
}

export async function readsMemory($: EngineInterface, tool: string, input: unknown) {
  const place = await placeOf($)
  const asked = place && asInProject(tool, input as Record<string, unknown>, place, await $.session.cwd())
  return asked !== undefined && (await $.tool.check({ tool, input: asked })).decision === 'allow'
}
