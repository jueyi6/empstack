// Which files of the memory this session opened, its subagents too, by file. Only the sidebar shows it.
// A compaction takes nothing off it, and it is kept by conversation, since the desktop app ends the process of an idle session.
import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { keepFor } from './kept'
import { folded } from './lib/paths.mjs'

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

// No call waits for it.
export function noteUsed($: EngineInterface, files: string[]) {
  void current($).then(({ sid, paths }) => {
    const before = paths.size
    for (const path of files) paths.add(folded(path))
    if (paths.size === before) return
    $.ui.invalidate('ui.render')
    saves = saves.then(() => keepFor($, USED, sid, [...paths])).catch(error => report($, 'memory: used', error))
  }).catch(error => report($, 'memory: used', error))
}
