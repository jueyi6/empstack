// What the main conversation and each subagent is told of the memory when its context starts, also after a compaction or /clear.
import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { autoMemoryOn } from './io'
import { asksNote } from './lib/memory-check.mjs'
import { waitingNote } from './lib/memory-import.mjs'
import { isToldNothing } from './lib/memory.mjs'
import type { Place } from './lib/memory.mjs'
import { agentNote, indexNote } from './lib/memory-start.mjs'
import { files, placeOf } from './memory'
import { factsNow, rereadFacts, started } from './memory-give'

let builtin: string | undefined
export const builtinFolder = () => builtin
// Where Claude Code's own memory is on, it gives the session its list itself.
async function waiting($: EngineInterface, place: Place, source: () => Promise<string | undefined>) {
  builtin = await source()
  return builtin && !(await autoMemoryOn($)) ? waitingNote(place, builtin, files($)) : undefined
}

// Claude Code runs this hook for a subagent too, when that one compacts. `source` finds the folder of its own memory.
export async function memoryIndex($: EngineInterface, source: () => Promise<string | undefined>, { agent_id, agent_type = '' }: { agent_id?: string; agent_type?: string }): Promise<string | undefined> {
  try {
    const place = await placeOf($)
    if (!place) return undefined
    if (agent_id !== undefined) {
      const note = await memoryForAgent($, agent_id, agent_type)
      return note ? ` ${note}` : ''
    }
    rereadFacts()
    const facts = await factsNow($)
    started(facts)
    const notes = await Promise.all([
      indexNote(facts, place, files($)),
      waiting($, place, source).catch(error => void report($, 'memory import: waiting notes', error)),
      asksNote(place, files($)).catch(error => void report($, 'memory check: questions', error)),
    ])
    return notes.filter(Boolean).join('\n')
  } catch (error) {
    report($, 'memory', error, true)
    return ` empstack's memory of this project could not be read (${(error as Error)?.message ?? error}). Tell the person at once, since you work without it.`
  }
}

export async function memoryForAgent($: EngineInterface, agentId: string, type: string): Promise<string | undefined> {
  const place = await placeOf($)
  if (!place || isToldNothing(type)) return undefined
  const facts = await factsNow($)
  started(facts, agentId)
  return agentNote(facts, place, files($))
}
