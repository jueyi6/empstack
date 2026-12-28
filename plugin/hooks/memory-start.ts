// What the main conversation and each subagent is told of the memory when its context starts, also after a compaction or /clear.
import type { EngineInterface } from 'claude-code'

import { report, startDir } from './config'
import { autoMemoryOn, io } from './io'
import { memoryFolder } from './lib/entry.mjs'
import { asksNote } from './lib/memory-check.mjs'
import { waitingNote } from './lib/memory-import.mjs'
import { isToldNothing } from './lib/memory.mjs'
import type { Place } from './lib/memory.mjs'
import { agentNote, indexNote } from './lib/memory-start.mjs'
import { factsNow, files, placeOf, rereadFacts } from './memory'
import { started } from './memory-give'

// Where Claude Code keeps its own memory of the project.
export async function builtinFolder($: EngineInterface): Promise<string | undefined> {
  const [{ transcriptPath }, dir] = await Promise.all([$.session.info(), startDir($)])
  return transcriptPath ? memoryFolder(transcriptPath, dir, io($)) : undefined
}
// Where Claude Code's own memory is on, it gives the session its list itself.
async function waiting($: EngineInterface, place: Place) {
  const source = await builtinFolder($)
  return source && !(await autoMemoryOn($)) ? waitingNote(place, source, files($)) : undefined
}

async function noteFor($: EngineInterface, agentId?: string): Promise<string | undefined> {
  try {
    const place = await placeOf($)
    if (!place) return undefined
    // If it fails now, all of it is still to come.
    started([], agentId)
    if (agentId === undefined) rereadFacts()
    const facts = await factsNow($)
    const note = await (agentId === undefined ? indexNote : agentNote)(facts, place, files($))
    started(facts, agentId)
    return note
  } catch (error) {
    report($, 'memory', error, agentId === undefined)
    return `${agentId === undefined ? ' ' : ''}empstack's memory of this project could not be read (${(error as Error)?.message ?? error}). ${agentId === undefined ? 'Tell the person at once, since you work without it.' : 'Say so in your report, since you work without it.'}`
  }
}

// Claude Code runs this hook for a subagent too, when that one compacts. Undefined with the memory off.
export async function memoryIndex($: EngineInterface, { agent_id, agent_type = '' }: { agent_id?: string; agent_type?: string }): Promise<string | undefined> {
  const place = await placeOf($).catch(() => undefined)
  if (place && agent_id !== undefined) {
    const note = await memoryForAgent($, agent_id, agent_type)
    return note ? ` ${note}` : ''
  }
  const notes = await Promise.all([
    noteFor($),
    place && waiting($, place).catch(error => void report($, 'memory import: waiting notes', error)),
    place && asksNote(place, files($)).catch(error => void report($, 'memory check: questions', error)),
  ])
  return notes.filter(Boolean).join('\n') || undefined
}

export async function memoryForAgent($: EngineInterface, agentId: string, type: string): Promise<string | undefined> {
  return isToldNothing(type) ? undefined : noteFor($, agentId)
}
