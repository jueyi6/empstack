// Which facts of the memory this session was given or read, its subagents too, by file. Only the sidebar shows it.
// A compaction takes nothing off it, and it is kept by conversation, since the desktop app ends the process of an idle session.
import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { keepFor } from './kept'
import type { Fact } from './lib/memory.mjs'

const USED = 'memory-used/'
let now: { sid: string; paths: Promise<Set<string>> } | undefined
let saves: Promise<unknown> = Promise.resolve()

async function current($: EngineInterface) {
  const sid: string = await $.session.id()
  const mine = now?.sid === sid ? now! : (now = { sid, paths: $.store.get(USED + sid).then((kept: unknown) => new Set<string>(Array.isArray(kept) ? kept : [])) })
  try {
    return { sid, paths: await mine.paths }
  } catch (error) {
    if (now === mine) now = undefined
    throw error
  }
}
export async function usedNow($: EngineInterface): Promise<ReadonlySet<string>> {
  return (await current($)).paths
}

// No call waits for it. Gives what takes it back, for facts that did not go through.
export function noteUsed($: EngineInterface, facts: Fact[]): () => void {
  const save = (sid: string, paths: Set<string>) => {
    $.ui.invalidate('ui.render')
    saves = saves.then(() => keepFor($, USED, sid, [...paths])).catch(error => report($, 'memory: used', error))
  }
  const noted = current($).then(({ sid, paths }) => {
    const fresh = facts.map(({ path }) => path).filter(path => !paths.has(path))
    if (!fresh.length) return undefined
    for (const path of fresh) paths.add(path)
    save(sid, paths)
    return () => {
      for (const path of fresh) paths.delete(path)
      save(sid, paths)
    }
  }).catch(error => void report($, 'memory: used', error))
  return () => void noted.then(undo => undo?.())
}
